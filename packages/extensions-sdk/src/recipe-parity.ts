import { webTrafficHeaders, type AppResult } from '@app/shared';

import { readImageHeader } from './image-header.js';
import {
  createRecipeTestGate,
  isRecipeCausedTransportCode,
  runRecipeTest,
  waitForRecipeTestTurn,
  type RecipeTestOperationReport,
  type RecipeTestOptions,
  type RecipeTestReport,
} from './recipe-test.js';
import {
  RECIPE_DEFAULT_TIMEOUT_MS,
  type Recipe,
  type RecipeOperationName,
} from './recipe/index.js';

/**
 * Whether a source works like the one built into the app: its lists, covers and pages, complete
 * chapter lists and ids that stay the same. A source is not ready to publish until it does.
 */
type RecipeParityCheckName =
  | 'operations'
  | 'latest'
  | 'popular'
  | 'covers'
  | 'pages'
  | 'chapters'
  | 'ids'
  | 'languages';

interface RecipeParityCheck {
  readonly name: RecipeParityCheckName;
  /** A warning needs a person to look at the site; it does not fail the run. */
  readonly status: 'ok' | 'warning' | 'failed';
  readonly message: string;
  /** Structured code with no URL or site text, safe for public health issues. */
  readonly code?: string;
  readonly httpStatus?: number;
}

export interface RecipeParityImageRequest {
  readonly kind: 'cover' | 'page';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

type RecipeParityFetchImage = (
  request: RecipeParityImageRequest,
  waitForTurn: () => Promise<void>,
) => Promise<AppResult<{ readonly status: number; readonly body: Uint8Array }>>;

export interface RecipeParityOptions extends RecipeTestOptions {
  readonly fetchImage: RecipeParityFetchImage;
  readonly onCheck?: (check: RecipeParityCheck) => void;
}

export interface RecipeParityReport {
  readonly outcome: RecipeTestReport['outcome'];
  readonly test: RecipeTestReport;
  readonly checks: readonly RecipeParityCheck[];
}

type Row = Readonly<Record<string, unknown>>;
type Verdict = Pick<RecipeParityCheck, 'status' | 'message' | 'code' | 'httpStatus'>;

const good = (message: string): Verdict => ({ status: 'ok', message });
const doubt = (message: string): Verdict => ({ status: 'warning', message });
const bad = (
  message: string,
  extra?: { readonly code?: string; readonly httpStatus?: number },
): Verdict => ({
  status: 'failed',
  message,
  ...(extra?.code !== undefined ? { code: extra.code } : {}),
  ...(extra?.httpStatus !== undefined ? { httpStatus: extra.httpStatus } : {}),
});

/** Covers and pages smaller than this are a spacer or a "not found" picture. */
const SMALLEST_SIDE = 60;
/** A list that stops at a round number, with no paging in the recipe, may have a second page. */
const PAGE_SIZES = new Set([10, 12, 15, 20, 24, 25, 30, 40, 48, 50, 60, 75, 96, 100, 200, 250]);

const text = (row: Row | undefined, field: string): string | undefined => {
  const value = row?.[field];
  return typeof value === 'string' && value !== '' ? value : undefined;
};
const rowsOf = (report: RecipeTestOperationReport | undefined): readonly Row[] =>
  (report?.results ?? []) as readonly Row[];
const texts = (rows: readonly Row[], field: string): string[] =>
  rows.map((row) => text(row, field)).filter((value) => value !== undefined);

const CORE_PARITY_OPERATIONS: readonly RecipeOperationName[] = [
  'search',
  'detail',
  'chapters',
  'pages',
  'browseLatest',
  'browsePopular',
];

function checkOperations(recipe: Recipe): Verdict {
  const declared = recipe.operations as Readonly<Record<string, unknown>>;
  const missing = CORE_PARITY_OPERATIONS.filter((name) => declared[name] === undefined);
  return missing.length === 0
    ? good('Search, latest, popular, details, chapters and pages are all there.')
    : bad(`The recipe has no ${missing.join(', ')}.`);
}

/**
 * How many chapters have another number than their title. The engine counts the rows when it
 * cannot read a number, which can turn the list around without any error.
 */
function misnumbered(rows: readonly Row[]): number {
  return rows.filter((row) => {
    const inTitle = /\d+(?:\.\d+)?/.exec(text(row, 'title') ?? '')?.[0];
    return inTitle !== undefined && Number(inTitle) !== row['index'];
  }).length;
}

function checkChapters(recipe: Recipe, report: RecipeTestOperationReport | undefined): Verdict {
  const rows = rowsOf(report);
  const numbers = rows.map((row) => row['index']).filter(Number.isFinite);
  const lowest = Math.min(...(numbers as number[]));
  const count = `${rows.length} chapters`;
  if (report?.incomplete === 'partial' || report?.incomplete === 'no-progress') {
    return bad(`Only part of the chapter list loads (${report.incomplete}).`);
  }
  // Seasons and names with a number make a few differ.
  const wrong = misnumbered(rows);
  if (wrong * 2 > rows.length) {
    return bad(`${wrong} of ${count} have another number than their title: check \`index\`.`);
  }
  if (report?.incomplete !== undefined) {
    return good(`${count} in the first part; the app loads the rest when asked.`);
  }
  const chapters = (recipe.operations as Readonly<Record<string, unknown>>)['chapters'];
  const hasPages = typeof chapters === 'object' && chapters !== null && 'pagination' in chapters;
  if (!hasPages && PAGE_SIZES.has(rows.length)) {
    return doubt(`Exactly ${count} and no paging in the recipe: look for a second page.`);
  }
  if (lowest > 2 && Number.isFinite(lowest)) {
    return doubt(`${count}, but the first one is number ${lowest}: look for older ones.`);
  }
  return good(`${count}, from number ${lowest}.`);
}

function checkLanguages(recipe: Recipe, chapters: readonly Row[]): Verdict {
  const used = [...new Set(texts(chapters, 'language'))];
  const unknown = used.filter((language) => !recipe.languages.includes(language));
  if (unknown.length > 0) {
    return bad(`Chapters come in ${unknown.join(', ')}, which the recipe does not list.`);
  }
  if (recipe.languages.length > 1 && used.length === 0) {
    return doubt('The recipe lists several languages, but chapters do not say theirs.');
  }
  return good(`Chapters are in ${(used.length > 0 ? used : recipe.languages).join(', ')}.`);
}

/** An id that is an address breaks when the site moves; a repeated one hides a title. */
function idProblem(kind: string, ids: readonly string[]): string | undefined {
  const address = ids.find((id) => id.includes('://') || id.startsWith('/'));
  if (address !== undefined) return `A ${kind} id is an address: ${address}`;
  const seen = new Set<string>();
  const repeated = ids.find((id) => seen.size === seen.add(id).size);
  return repeated === undefined ? undefined : `Two ${kind}s have the id ${repeated}.`;
}

/** The header the app sends with covers: the site's own address, when the recipe asks for it. */
function coverReferer(recipe: Recipe): string | undefined {
  if (!('imageReferer' in recipe) || recipe.imageReferer !== 'origin') return undefined;
  return `${new URL(recipe.source).origin}/`;
}

/** The first, the one in the middle and the last. */
function pick<T>(items: readonly T[]): readonly T[] {
  const places = new Set([0, Math.floor((items.length - 1) / 2), items.length - 1]);
  return [...places].flatMap((place) => items[place] ?? []);
}

function gateFor(options: RecipeTestOptions) {
  return (
    options.gate ??
    (options.paceMs === 0
      ? undefined
      : createRecipeTestGate({
          ...(options.paceMs !== undefined ? { paceMs: options.paceMs } : {}),
          ...(options.now !== undefined ? { now: options.now } : {}),
          ...(options.sleep !== undefined ? { sleep: options.sleep } : {}),
        }))
  );
}

async function checkImages(
  kind: RecipeParityImageRequest['kind'],
  images: readonly { readonly url: string; readonly referer?: string | undefined }[],
  {
    fetchImage,
    userAgent,
    waitForTurn,
  }: {
    readonly fetchImage: RecipeParityFetchImage;
    readonly userAgent: string;
    readonly waitForTurn: () => Promise<void>;
  },
): Promise<{ readonly verdict: Verdict; readonly unreachable?: boolean }> {
  if (images.length === 0) {
    return { verdict: bad('No picture to download.', { code: 'recipe-parity.no-image' }) };
  }
  const sizes: string[] = [];
  const bodies = new Set<string>();
  for (const { url, referer } of images) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- paced sequentially per host
    await waitForTurn();
    // oxlint-disable-next-line eslint/no-await-in-loop -- paced sequentially per host
    const answer = await fetchImage(
      {
        kind,
        url,
        headers: {
          ...webTrafficHeaders('image', { userAgent }),
          ...(referer !== undefined ? { referer } : {}),
        },
        timeoutMs: RECIPE_DEFAULT_TIMEOUT_MS,
      },
      waitForTurn,
    );
    if (!answer.ok) {
      return {
        verdict: bad(`${url} did not download: ${answer.error.message}`, {
          code: answer.error.code,
        }),
        unreachable: !isRecipeCausedTransportCode(answer.error.code),
      };
    }
    const { status, body } = answer.value;
    if (status === 429 || status >= 500) {
      return {
        verdict: bad(`${url} answered HTTP ${status}: the site is busy. Run it again later.`, {
          code: 'extensions.sdk.request.http_error',
          httpStatus: status,
        }),
        unreachable: true,
      };
    }
    if (status !== 200) {
      const hint = referer === undefined ? ' It may need `imageReferer`.' : '';
      return {
        verdict: bad(`${url} answered HTTP ${status}.${status === 403 ? hint : ''}`, {
          code: 'extensions.sdk.request.http_error',
          httpStatus: status,
        }),
      };
    }
    const image = readImageHeader(body);
    if (image === null) {
      return {
        verdict: bad(`${url} is not a picture the app can show.`, {
          code: 'recipe-parity.not-an-image',
        }),
      };
    }
    if (!image.isComplete) {
      return {
        verdict: bad(`${url} is cut short.`, { code: 'recipe-parity.truncated-image' }),
      };
    }
    if (Math.min(image.width, image.height) < SMALLEST_SIDE) {
      return {
        verdict: bad(`${url} is only ${image.width}×${image.height}.`, {
          code: 'recipe-parity.image-too-small',
        }),
      };
    }
    sizes.push(`${image.format} ${image.width}×${image.height}`);
    bodies.add(`${body.byteLength}:${body.subarray(0, 4_096).join()}`);
  }
  if (images.length > 1 && bodies.size === 1) {
    return {
      verdict: bad('Every picture is the same one, so the site may be refusing them.', {
        code: 'recipe-parity.duplicate-images',
      }),
    };
  }
  return { verdict: good(`Downloaded ${sizes.join(', ')}.`) };
}

const readsCovers = ({ operations }: Recipe): boolean =>
  JSON.stringify([operations.search, operations.detail]).includes('"coverUrl"');

/**
 * Runs search, details, chapters and pages, then downloads and checks one page and one cover.
 * Keeps daily health checks modest (~6 requests per source) while testing the full app path.
 */
export async function runRecipeImageCheck(
  recipe: Recipe,
  { fetchImage, onCheck, ...options }: RecipeParityOptions,
): Promise<RecipeParityReport> {
  const gate = gateFor(options);
  const waitForTurn = async (): Promise<void> => {
    if (gate !== undefined) await waitForRecipeTestTurn(gate);
  };
  const test = await runRecipeTest(recipe, {
    ...options,
    ...(gate !== undefined ? { gate } : {}),
  });
  const checks: RecipeParityCheck[] = [];
  if (test.outcome !== 'pass') return { outcome: test.outcome, test, checks };

  const deps = { fetchImage, userAgent: options.userAgent, waitForTurn };
  const add = (
    name: 'pages' | 'covers',
    result: Awaited<ReturnType<typeof checkImages>>,
  ): RecipeParityReport['outcome'] => {
    const check: RecipeParityCheck = { name, ...result.verdict };
    checks.push(check);
    onCheck?.(check);
    if (result.unreachable === true) return 'site-unreachable';
    return check.status === 'failed' ? 'recipe-problem' : 'pass';
  };

  const pagesOp = test.operations.find(({ operation }) => operation === 'pages');
  if (pagesOp !== undefined) {
    const [page] = rowsOf(pagesOp);
    const url = text(page, 'imageUrl') ?? '';
    const images = [{ url, referer: text(page, 'referer') }];
    const outcome = add('pages', await checkImages('page', images, deps));
    if (outcome !== 'pass') return { outcome, test, checks };
  }

  // Some sites have no covers in their lists, and any site has one title whose cover is gone.
  const referer = coverReferer(recipe);
  const [first, second] = texts(test.operations.flatMap(rowsOf), 'coverUrl');
  if (first === undefined) {
    // A recipe that reads covers and finds none is broken, or the site changed.
    if (!readsCovers(recipe)) return { outcome: 'pass', test, checks };
    const verdict = bad('No title has a cover: check `coverUrl`.', {
      code: 'recipe-parity.no-covers',
    });
    return { outcome: add('covers', { verdict }), test, checks };
  }
  let cover = await checkImages('cover', [{ url: first, referer }], deps);
  if (cover.verdict.status === 'failed' && cover.unreachable !== true && second !== undefined) {
    cover = await checkImages('cover', [{ url: second, referer }], deps);
  }
  return { outcome: add('covers', cover), test, checks };
}

export async function runRecipeParity(
  recipe: Recipe,
  { fetchImage, onCheck, ...options }: RecipeParityOptions,
): Promise<RecipeParityReport> {
  const gate = gateFor(options);
  const waitForTurn = async (): Promise<void> => {
    if (gate !== undefined) await waitForRecipeTestTurn(gate);
  };
  const run = (operation?: RecipeOperationName): Promise<RecipeTestReport> =>
    runRecipeTest(recipe, {
      ...options,
      ...(gate !== undefined ? { gate } : {}),
      ...(operation !== undefined ? { operation } : {}),
      sampleSize: Number.POSITIVE_INFINITY,
    });
  const checks: RecipeParityCheck[] = [];
  const add = (name: RecipeParityCheckName, verdict: Verdict): void => {
    const check = { name, ...verdict };
    checks.push(check);
    onCheck?.(check);
  };
  const outcomeOf = (reports: readonly RecipeTestReport[]): RecipeParityReport['outcome'] => {
    if (reports.some(({ outcome }) => outcome === 'recipe-problem')) return 'recipe-problem';
    if (reports.some(({ outcome }) => outcome === 'site-unreachable')) return 'site-unreachable';
    return checks.some(({ status }) => status === 'failed') ? 'recipe-problem' : 'pass';
  };
  const imageDeps = { fetchImage, userAgent: options.userAgent, waitForTurn };

  const test = await run();
  add('operations', checkOperations(recipe));
  if (test.outcome !== 'pass') return { outcome: outcomeOf([test]), test, checks };

  const found = (report: RecipeTestReport, name: RecipeOperationName) =>
    report.operations.find(({ operation }) => operation === name);
  const titles = rowsOf(test.operations[0]);
  const chapters = rowsOf(found(test, 'chapters'));
  const pages = rowsOf(found(test, 'pages'));
  add('chapters', checkChapters(recipe, found(test, 'chapters')));
  add('languages', checkLanguages(recipe, chapters));

  const reports = [test];
  const declared = recipe.operations as Readonly<Record<string, unknown>>;
  const sections = 'sections' in recipe ? recipe.sections : undefined;
  for (const [name, operation] of [
    ['latest', 'browseLatest'],
    ['popular', 'browsePopular'],
  ] as const) {
    if (declared[operation] === undefined || sections?.[name] === undefined) {
      add(
        name,
        bad(`Discover has no ${name} list from this source.`, { code: `recipe-parity.no-${name}` }),
      );
      continue;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop
    const list = await run(operation);
    reports.push(list);
    const problem = list.operations.flatMap(({ problems }) => problems)[0];
    const request = list.requests.filter((item) => item.operation === operation).at(-1);
    add(
      name,
      list.outcome === 'pass'
        ? good(`${list.operations[0]?.count ?? 0} titles.`)
        : bad(problem?.message ?? 'The list did not load.', {
            ...(problem?.code !== undefined ? { code: problem.code } : {}),
            ...(request?.status !== undefined ? { httpStatus: request.status } : {}),
          }),
    );
    if (list.outcome === 'site-unreachable') return { outcome: 'site-unreachable', test, checks };
  }

  const coverRows = [
    ...titles,
    ...reports.slice(1).flatMap((report) => report.operations.flatMap(rowsOf)),
    ...test.operations.flatMap(rowsOf),
  ];
  const covers = [...new Set(texts(coverRows, 'coverUrl'))].slice(0, 2);
  const coverResult = await checkImages(
    'cover',
    covers.map((url) => ({ url, referer: coverReferer(recipe) })),
    imageDeps,
  );
  add('covers', coverResult.verdict);
  if (coverResult.unreachable === true) return { outcome: 'site-unreachable', test, checks };

  const pageResult = await checkImages(
    'page',
    pick(pages).map((page) => ({
      url: text(page, 'imageUrl') ?? '',
      referer: text(page, 'referer'),
    })),
    imageDeps,
  );
  add('pages', pageResult.verdict);
  if (pageResult.unreachable === true) return { outcome: 'site-unreachable', test, checks };

  const titleIds = texts(titles, 'providerMangaId');
  const chapterIds = texts(chapters, 'id');
  const problem = idProblem('title', titleIds) ?? idProblem('chapter', chapterIds);
  if (problem !== undefined) add('ids', bad(problem, { code: 'recipe-parity.invalid-ids' }));
  else {
    const again = await run('chapters');
    reports.push(again);
    const later = new Set(texts(rowsOf(found(again, 'chapters')), 'id'));
    const lost = chapterIds.filter((id) => !later.has(id));
    add(
      'ids',
      again.outcome === 'pass' && lost.length > 0
        ? bad(`A second look changed ${lost.length} chapter ids, like ${lost[0]}.`, {
            code: 'recipe-parity.unstable-ids',
          })
        : good('The same after a second look.'),
    );
  }
  return { outcome: outcomeOf(reports), test, checks };
}
