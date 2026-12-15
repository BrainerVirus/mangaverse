import { createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  DESKTOP_IMAGE_DECODE_CAPABILITIES,
  isPageStoreKey,
  MAX_PAGE_STORE_BYTES,
} from '@app/platform';
import {
  clampDisplayMaxEdge,
  DISPLAY_DOWNSCALE_QUERY,
  gateImageBytes,
  IMAGE_HEADER_SNIFF_BYTES,
  ImageGateError,
  type ImageDecodeCapabilities,
  type ImageGateResult,
} from '@app/shared';
import { z } from 'zod';

import { createDisplayCopyCache, type DisplayCopy, type DisplayCopyCache } from './page-display.js';

// Main owns cached page bytes (spec 04 X5, X13). A page is two files under the store root,
// both named by the SHA-256 of its blob key: `<id>` holds the bytes and `<id>.json` the key,
// MIME type and the bytes' own SHA-256. The renderer only ever sees `page://store/<id>`; no path reaches a URL, and
// the key stays in the sidecar so cache maintenance can enumerate what is stored.

export const PAGE_SCHEME = 'page';
const PAGE_HOST = 'store';

/** Privileges for `protocol.registerSchemesAsPrivileged`, which must run before app ready. */
export const PAGE_SCHEME_PRIVILEGES = {
  scheme: PAGE_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
} as const;

/** Only decodable image types are stored or served; anything else would let a page become a document. */
const PAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

const PAGE_ID = /^[0-9a-f]{64}$/;
const DISPLAY_QUERY = new RegExp(`^\\?${DISPLAY_DOWNSCALE_QUERY}=([0-9]{1,5})$`);
const SIDECAR_SUFFIX = '.json';
const TEMP_SUFFIX = '.tmp';

export function pageIdForKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

export function pageUrlForId(id: string): string {
  return `${PAGE_SCHEME}://${PAGE_HOST}/${id}`;
}

/**
 * The desktop admission gate: bytes are sniffed (never trusted from the
 * declared header), and the resolved format must be in the shipped Electron
 * profile. The canonical sniffed MIME is what gets stored and served.
 */
export function pageImageGate(
  declared: string,
  bytes: Uint8Array,
  capabilities: ImageDecodeCapabilities = DESKTOP_IMAGE_DECODE_CAPABILITIES,
): ImageGateResult {
  return gateImageBytes({ bytes, declaredMimeType: declared, capabilities });
}

/** The canonical stored MIME when the bytes pass the gate, else undefined. */
export function pageMimeType(
  declared: string,
  bytes: Uint8Array,
  capabilities: ImageDecodeCapabilities = DESKTOP_IMAGE_DECODE_CAPABILITIES,
): string | undefined {
  const gate = pageImageGate(declared, bytes, capabilities);
  return gate.ok ? gate.mimeType : undefined;
}

const pageSidecarSchema = z.strictObject({
  key: z.string().refine(isPageStoreKey),
  mimeType: z.string().refine((value) => PAGE_MIME_TYPES.has(value)),
  // Absent in sidecars written before the store recorded it; those are checked by size only.
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});

type PageSidecar = z.output<typeof pageSidecarSchema>;

// A sidecar that is unreadable, not JSON or not this shape names no page.
const parseSidecar = (text: string): Promise<PageSidecar | undefined> =>
  Promise.resolve(text)
    .then((value) => pageSidecarSchema.safeParse(JSON.parse(value)).data)
    .catch(() => undefined);

/** A listing can name thousands of files; this many are open at once. */
const LIST_CONCURRENCY = 32;

async function mapBounded<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += LIST_CONCURRENCY) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- batching IS the bound: one bounded round per chunk
    // oxlint-disable-next-line eslint/no-await-in-loop
    results.push(...(await Promise.all(items.slice(offset, offset + LIST_CONCURRENCY).map(run))));
  }
  return results;
}

// O_NOFOLLOW refuses a final-component symlink at open; Windows has no such flag.
const NO_FOLLOW: number = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;

type PageStoreResolution =
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly mimeType: string;
      /** The page id, also the file name: what a display copy is cached under. */
      readonly id: string;
      /** A display copy at this clamped long-edge cap was asked for; the original otherwise. */
      readonly displayEdge?: number;
    }
  | { readonly kind: 'refused'; readonly status: 400 | 403 | 404 | 405 | 415 };

export interface PageStore {
  /** Writes the page, replacing any earlier copy, and returns its `page://` URL. */
  put(key: string, bytes: Uint8Array, declaredMimeType: string): Promise<string>;
  /**
   * The page's URL when both its bytes and sidecar are stored and the stored
   * header bytes pass the gate with the sidecar MIME, else undefined. A pre-gate
   * row with lying metadata throws `ImageGateError` (typed, no URL issued).
   */
  urlFor(key: string): Promise<string | undefined>;
  /**
   * The digest and size of the stored bytes, so an importer can compare them to its source.
   * Undefined when the bytes are missing or no longer match the digest their sidecar recorded.
   */
  verify(key: string): Promise<{ readonly sha256: string; readonly byteSize: number } | undefined>;
  delete(key: string): Promise<void>;
  /**
   * Keys with a committed sidecar. Removes leftovers of interrupted writes on the way. A
   * listed key's bytes may since have been lost; `verify` it before trusting the file.
   */
  listKeys(): Promise<string[]>;
  /**
   * Maps a `page://` request to a stored file, refusing anything else. A legacy
   * file whose first header bytes fail the gate with its recorded MIME is
   * refused with 415 before the body is served.
   */
  resolve(requestUrl: string, method?: string): Promise<PageStoreResolution>;
}

export function createPageStore(root: string): PageStore {
  // Ids between their first write and their sidecar rename: a listing must not reap them.
  const writing = new Map<string, number>();
  // Per-id queue: a put, a delete and a sweep's delete decision for one id never interleave.
  const locks = new Map<string, Promise<void>>();
  const withLock = <T>(id: string, run: () => Promise<T>): Promise<T> => {
    const result = (locks.get(id) ?? Promise.resolve()).then(run);
    // The tail never rejects, so one failed task cannot block or poison the next.
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    locks.set(id, tail);
    void tail.then(() => {
      if (locks.get(id) === tail) locks.delete(id);
    });
    return result;
  };
  let ready: Promise<string> | undefined;
  // A resolved root is reused while it holds; a rejected attempt is forgotten so the next call retries.
  const realRoot = () => {
    if (ready === undefined) {
      const pending = mkdir(root, { recursive: true }).then(() => realpath(root));
      ready = pending;
      pending.catch(() => {
        if (ready === pending) ready = undefined;
      });
    }
    return ready;
  };

  /**
   * Runs `run` against the root. When the directory vanished since it was cached (`ENOENT`),
   * the cache is dropped, the root recreated and `run` repeated once; a second failure stands.
   */
  const withRoot = <T>(run: (dir: string) => Promise<T>): Promise<T> => {
    const used = realRoot();
    return used.then(run).then(undefined, (error: unknown) => {
      if (!(
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ENOENT'
      )) {
        throw error;
      }
      if (ready === used) ready = undefined;
      return realRoot().then(run);
    });
  };

  const readSidecar = async (dir: string, id: string) => {
    const path = join(dir, `${id}${SIDECAR_SUFFIX}`);
    // `O_NOFOLLOW` is a no-op on Windows, so the sidecar is checked with lstat too.
    const stats = await lstat(path).catch(() => null);
    if (stats === null || stats.isSymbolicLink() || !stats.isFile()) return undefined;
    const text = await readFile(path, {
      encoding: 'utf8',
      flag: constants.O_RDONLY | NO_FOLLOW,
    }).catch(() => undefined);
    return text === undefined ? undefined : await parseSidecar(text);
  };

  /** A regular file, not a symlink, whose canonical path is directly under the root. */
  const isStoredFile = async (dir: string, name: string) => {
    const path = join(dir, name);
    const stats = await lstat(path).catch(() => null);
    if (stats === null || !stats.isFile()) return false;
    return (await realpath(path).catch(() => null)) === path;
  };

  /**
   * Reads at most the gate's header window (64 bytes) at offset 0 through a
   * ranged handle read; the rest of the stored blob is never loaded. O_NOFOLLOW
   * closes the final-component symlink race on the same open.
   */
  const readStoredHeader = async (path: string): Promise<Uint8Array | undefined> => {
    const handle = await open(path, constants.O_RDONLY | NO_FOLLOW).catch(() => null);
    if (handle === null) return undefined;
    const buffer = Buffer.alloc(IMAGE_HEADER_SNIFF_BYTES);
    const read = await handle.read(buffer, 0, IMAGE_HEADER_SNIFF_BYTES, 0).catch(() => undefined);
    await handle.close().catch(() => undefined);
    if (read === undefined || read.bytesRead === 0) return undefined;
    return buffer.subarray(0, read.bytesRead);
  };

  /** The page's own stored bytes decide the format; the sidecar MIME is only declared. */
  const gateStoredHeader = async (
    dir: string,
    id: string,
    declaredMimeType: string,
  ): Promise<ImageGateResult | undefined> => {
    const header = await readStoredHeader(join(dir, id));
    if (header === undefined) return undefined;
    return gateImageBytes({
      bytes: header,
      declaredMimeType,
      capabilities: DESKTOP_IMAGE_DECODE_CAPABILITIES,
    });
  };

  const writeAtomic = async (path: string, data: Uint8Array | string) => {
    const temp = `${path}.${randomBytes(6).toString('hex')}${TEMP_SUFFIX}`;
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, path);
  };

  return {
    async put(key, bytes, declaredMimeType) {
      if (!isPageStoreKey(key)) throw new Error('Not a page store key.');
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_PAGE_STORE_BYTES) {
        throw new Error('Page size is out of bounds.');
      }
      const gate = pageImageGate(declaredMimeType, bytes);
      if (!gate.ok) throw new ImageGateError(gate.failure);
      const mimeType = gate.mimeType;
      const id = pageIdForKey(key);
      // The root is settled outside the id's lock; a retry after a vanished root locks again.
      await withRoot((dir) =>
        withLock(id, async () => {
          writing.set(id, (writing.get(id) ?? 0) + 1);
          try {
            // Any earlier sidecar goes first, so a crash before the new one lands leaves bytes
            // with no sidecar (swept, 404) and never new bytes beside a stale sidecar.
            await rm(join(dir, `${id}${SIDECAR_SUFFIX}`), { force: true });
            // Bytes before sidecar: a sidecar always points at complete bytes.
            await writeAtomic(join(dir, id), bytes);
            await writeAtomic(
              join(dir, `${id}${SIDECAR_SUFFIX}`),
              JSON.stringify({
                key,
                mimeType,
                sha256: createHash('sha256').update(bytes).digest('hex'),
              } satisfies PageSidecar),
            );
          } finally {
            const remaining = (writing.get(id) ?? 1) - 1;
            if (remaining <= 0) writing.delete(id);
            else writing.set(id, remaining);
          }
        }),
      );
      return pageUrlForId(id);
    },

    async urlFor(key) {
      if (!isPageStoreKey(key)) return undefined;
      const dir = await realRoot();
      const id = pageIdForKey(key);
      const sidecar = await readSidecar(dir, id);
      if (sidecar?.key !== key || !(await isStoredFile(dir, id))) return undefined;
      // Serve-time byte gate: a pre-gate row can carry a lie in its sidecar MIME.
      const gate = await gateStoredHeader(dir, id, sidecar.mimeType);
      if (gate === undefined) return undefined;
      if (!gate.ok) throw new ImageGateError(gate.failure);
      return pageUrlForId(id);
    },

    async verify(key) {
      if (!isPageStoreKey(key)) return undefined;
      const dir = await realRoot();
      const id = pageIdForKey(key);
      const sidecar = await readSidecar(dir, id);
      if (sidecar?.key !== key || !(await isStoredFile(dir, id))) return undefined;
      const bytes = await readFile(join(dir, id), {
        flag: constants.O_RDONLY | NO_FOLLOW,
      }).catch(() => undefined);
      if (bytes === undefined) return undefined;
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (sidecar.sha256 !== undefined && sidecar.sha256 !== sha256) return undefined;
      return { sha256, byteSize: bytes.byteLength };
    },

    async delete(key) {
      if (!isPageStoreKey(key)) throw new Error('Not a page store key.');
      const dir = await realRoot();
      const id = pageIdForKey(key);
      await withLock(id, async () => {
        // Sidecar first: once it is gone the page is no longer listed or served.
        await rm(join(dir, `${id}${SIDECAR_SUFFIX}`), { force: true });
        await rm(join(dir, id), { force: true });
      });
    },

    async listKeys() {
      const { dir, names } = await withRoot(async (found) => ({
        dir: found,
        names: new Set(await readdir(found)),
      }));
      const keys: string[] = [];
      const leftovers: string[] = [];
      const sidecarIds: string[] = [];
      for (const name of names) {
        const id = name.split('.')[0]!;
        // Only the store's own names are touched; anything else in the directory is left be.
        if (!PAGE_ID.test(id) || writing.has(id)) continue;
        if (name.endsWith(TEMP_SUFFIX)) {
          // An interrupted write: nothing in flight owns it.
          leftovers.push(name);
        } else if (name === id && !names.has(`${id}${SIDECAR_SUFFIX}`)) {
          // Bytes whose sidecar never landed, or was deleted first, are unreachable.
          leftovers.push(name);
        } else if (name === `${id}${SIDECAR_SUFFIX}`) {
          sidecarIds.push(id);
        }
      }
      await mapBounded(leftovers, (name) => {
        // The readdir snapshot is stale by now: a put may have started or finished since.
        // Decide on the disk as it is, under the id's lock so no put can land between the
        // check and the delete.
        const id = name.split('.')[0]!;
        return withLock(id, async () => {
          if (writing.has(id)) return;
          const sidecar =
            name === id && (await lstat(join(dir, `${id}${SIDECAR_SUFFIX}`)).catch(() => null));
          if (sidecar) return;
          await rm(join(dir, name), { force: true });
        });
      });
      const sidecars = await mapBounded(sidecarIds, (id) => readSidecar(dir, id));
      const invalid: string[] = [];
      for (const [index, sidecar] of sidecars.entries()) {
        if (sidecar !== undefined && pageIdForKey(sidecar.key) === sidecarIds[index]) {
          keys.push(sidecar.key);
        } else {
          invalid.push(sidecarIds[index]!);
        }
      }
      // A sidecar that is torn or names another id can never be served or listed, so it and
      // its bytes are leftovers too. Re-read under the id's lock: a put may have rewritten it.
      await mapBounded(invalid, (id) =>
        withLock(id, async () => {
          if (writing.has(id)) return;
          const again = await readSidecar(dir, id);
          if (again !== undefined && pageIdForKey(again.key) === id) return;
          // Sidecar first, as in delete. A directory under either name is not ours to remove.
          for (const name of [`${id}${SIDECAR_SUFFIX}`, id]) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- two names, in order
            const stats = await lstat(join(dir, name)).catch(() => null);
            // react-doctor-disable-next-line react-doctor/async-await-in-loop -- the order is the point
            if (stats !== null && !stats.isDirectory()) await rm(join(dir, name), { force: true });
          }
        }),
      );
      return keys;
    },

    async resolve(requestUrl, method = 'GET') {
      if (method !== 'GET' && method !== 'HEAD') return { kind: 'refused', status: 405 };
      if (!URL.canParse(requestUrl)) return { kind: 'refused', status: 400 };
      const url = new URL(requestUrl);
      if (url.protocol !== `${PAGE_SCHEME}:` || url.host !== PAGE_HOST) {
        return { kind: 'refused', status: 403 };
      }
      if (url.hash !== '') return { kind: 'refused', status: 400 };
      // The only query is one display cap in plain digits. It never reaches the path: the
      // file is still named by the id below, under every check that follows.
      const display = DISPLAY_QUERY.exec(url.search);
      if (url.search !== '' && display === null) return { kind: 'refused', status: 400 };
      // The id is the whole path: one segment of 64 lowercase hex characters. Anything
      // else, encoded separators, dot segments and NUL included, is not an id.
      const id = url.pathname.slice(1);
      if (!PAGE_ID.test(id)) return { kind: 'refused', status: 403 };

      const dir = await realRoot();
      const sidecar = await readSidecar(dir, id);
      if (sidecar === undefined || pageIdForKey(sidecar.key) !== id) {
        return { kind: 'refused', status: 404 };
      }
      const path = join(dir, id);
      const stats = await lstat(path).catch(() => null);
      if (stats === null) return { kind: 'refused', status: 404 };
      if (stats.isSymbolicLink()) return { kind: 'refused', status: 403 };
      if (!stats.isFile()) return { kind: 'refused', status: 404 };
      // A symlinked store directory leaves the lstat clean; the canonical path must match.
      if ((await realpath(path).catch(() => null)) !== path) {
        return { kind: 'refused', status: 403 };
      }
      const gate = await gateStoredHeader(dir, id, sidecar.mimeType);
      if (gate === undefined) return { kind: 'refused', status: 404 };
      if (!gate.ok) return { kind: 'refused', status: 415 };
      return {
        kind: 'file',
        path,
        mimeType: gate.mimeType,
        id,
        ...(display === null ? {} : { displayEdge: clampDisplayMaxEdge(Number(display[1])) }),
      };
    },
  };
}

/**
 * The `protocol.handle` callback. A request is served only when the app's own origin issued
 * it: `initiatorOrigin` is set by the browser, not the page, and is absent for requests no
 * frame made. Every response carries the CSP and nosniff; bodies stream from disk.
 */
export function createPageProtocolHandler(options: {
  readonly store: PageStore;
  readonly allowedOrigins: readonly string[];
  readonly contentSecurityPolicy: string;
  /**
   * Makes the display copy a `?display=<cap>` request asks for; absent, such a request gets
   * the original. Any failure, or `undefined`, also serves the original.
   */
  readonly resizeForDisplay?: (
    bytes: Buffer,
    mimeType: string,
    maxEdge: number,
  ) => DisplayCopy | undefined;
  readonly displayCopies?: DisplayCopyCache;
}): (request: Request) => Promise<Response> {
  const displayCopies = options.displayCopies ?? createDisplayCopyCache();
  const resizeForDisplay = options.resizeForDisplay;
  const baseHeaders = {
    'Content-Security-Policy': options.contentSecurityPolicy,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
  const refuse = (status: number) => new Response(null, { status, headers: baseHeaders });

  return async (request) => {
    const initiator = (request as Request & { readonly initiatorOrigin?: string }).initiatorOrigin;
    if (initiator === undefined || !options.allowedOrigins.includes(initiator)) {
      return refuse(403);
    }
    const resolution = await options.store.resolve(request.url, request.method);
    if (resolution.kind === 'refused') return refuse(resolution.status);

    const handle = await open(resolution.path, constants.O_RDONLY | NO_FOLLOW).catch(() => null);
    if (handle === null) return refuse(404);
    const stats = await handle.stat().catch(() => null);
    if (stats === null || !stats.isFile()) {
      await handle.close();
      return refuse(404);
    }
    if (resolution.displayEdge !== undefined && resizeForDisplay !== undefined) {
      const edge = resolution.displayEdge;
      // The size and mtime are part of the key, so a page rewritten in place is resized again.
      const key = `${resolution.id}:${String(edge)}:${String(stats.size)}:${String(stats.mtimeMs)}`;
      const copy = await displayCopies.get(key, () =>
        readFile(resolution.path, { flag: constants.O_RDONLY | NO_FOLLOW }).then((bytes) =>
          resizeForDisplay(bytes, resolution.mimeType, edge),
        ),
      );
      if (copy !== undefined) {
        await handle.close();
        const copyHeaders = {
          ...baseHeaders,
          'Content-Type': copy.mimeType,
          'Content-Length': String(copy.bytes.byteLength),
        };
        const body = request.method === 'HEAD' ? null : new Uint8Array(copy.bytes);
        return new Response(body, { status: 200, headers: copyHeaders });
      }
    }
    const headers = {
      ...baseHeaders,
      'Content-Type': resolution.mimeType,
      'Content-Length': String(stats.size),
    };
    if (request.method === 'HEAD') {
      await handle.close();
      return new Response(null, { status: 200, headers });
    }
    // The stream owns the handle and closes it when done or cancelled.
    const body = Readable.toWeb(createReadStream('', { fd: handle })) as ReadableStream<Uint8Array>;
    return new Response(body, { status: 200, headers });
  };
}
