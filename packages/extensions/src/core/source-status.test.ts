import { describe, expect, it } from 'vitest';
import { createDrizzleFromSqlJs, getAppSetting, upsertAppSetting } from '@app/db';
import { createSqlJsHarness } from '@app/db/testing';
import { appSettingSyncPolicy, createAppError } from '@app/shared';

import {
  SOURCE_STATUS_SETTING_KEY,
  countsAsSourceFailure,
  forgetSourceStatus,
  isSourceBroken,
  loadSourceStatuses,
  recordConnection,
  recordSourceFailure,
  recordSourceSuccess,
} from './source-status.js';

const START = Date.parse('2026-12-22T10:00:00.000Z');
const MINUTE = 60_000;
const at = (minutes: number): number => START + minutes * MINUTE;
const iso = (minutes: number): string => new Date(at(minutes)).toISOString();

const serverError = createAppError({
  code: 'extensions.sdk.request.http_error',
  message: 'HTTP 500.',
  details: { status: 500 },
});

type Db = Awaited<ReturnType<typeof createSqlJsHarness>>['db'];

async function fail(db: Db, minutes: number, error: unknown = serverError, providerId = 'src') {
  await recordSourceFailure(db, { providerId, operation: 'search', error, now: at(minutes) });
}

async function broken(db: Db, providerId = 'src'): Promise<boolean> {
  return isSourceBroken((await loadSourceStatuses(db))[providerId]);
}

describe('broken-source thresholds', () => {
  it('Given three failures in a row over ten minutes, Then the source is broken since the first', async () => {
    const { db } = await createSqlJsHarness();
    await fail(db, 0);
    await fail(db, 5);
    expect(await broken(db)).toBe(false);
    await fail(db, 10);

    expect(await broken(db)).toBe(true);
    expect((await loadSourceStatuses(db))['src']).toEqual({
      firstFailureAt: iso(0),
      lastFailureAt: iso(10),
      failureCount: 3,
    });
  });

  it('Given only two failures, however far apart, Then the source is not broken', async () => {
    const { db } = await createSqlJsHarness();
    await fail(db, 0);
    await fail(db, 600);
    expect(await broken(db)).toBe(false);
  });

  it('Given a burst shorter than ten minutes, Then it breaks only once a failure crosses the span', async () => {
    const { db } = await createSqlJsHarness();
    for (const minutes of [0, 0.1, 0.2, 0.3, 9.5, 9.99]) await fail(db, minutes);
    expect(await broken(db)).toBe(false);
    await fail(db, 10);
    expect(await broken(db)).toBe(true);
  });

  it('Given one success between failures, Then the count starts again', async () => {
    const { db } = await createSqlJsHarness();
    await fail(db, 0);
    await fail(db, 6);
    await recordSourceSuccess(db, 'src', at(7));
    await fail(db, 12);
    await fail(db, 13);
    expect(await broken(db)).toBe(false);
    expect((await loadSourceStatuses(db))['src']).toMatchObject({
      firstFailureAt: iso(12),
      failureCount: 2,
      lastSuccessAt: iso(7),
    });
  });

  it('Given a broken source, When one call succeeds, Then it is cleared', async () => {
    const { db } = await createSqlJsHarness();
    for (const minutes of [0, 5, 10]) await fail(db, minutes);
    await recordSourceSuccess(db, 'src', at(11));
    expect(await broken(db)).toBe(false);
    expect((await loadSourceStatuses(db))['src']).toEqual({
      failureCount: 0,
      lastSuccessAt: iso(11),
    });
  });

  it('Given one broken source, Then another source is unaffected', async () => {
    const { db } = await createSqlJsHarness();
    for (const minutes of [0, 5, 10]) await fail(db, minutes);
    await fail(db, 10, serverError, 'other');
    expect(await broken(db, 'other')).toBe(false);
  });

  it('Given the device clock moved back, Then the streak restarts instead of spanning the jump', async () => {
    const { db } = await createSqlJsHarness();
    await fail(db, 600);
    await fail(db, 601);
    await fail(db, 0);
    expect((await loadSourceStatuses(db))['src']).toMatchObject({
      firstFailureAt: iso(0),
      failureCount: 1,
    });
  });

  it('Given overlapping outcomes, Then none is lost', async () => {
    const { db } = await createSqlJsHarness();
    await Promise.all([fail(db, 0), fail(db, 1), fail(db, 10), fail(db, 10, serverError, 'b')]);
    expect(await broken(db)).toBe(true);
    expect((await loadSourceStatuses(db))['b']?.failureCount).toBe(1);
  });
});

describe('what counts as a source failure', () => {
  const error = (code: string, details: Record<string, string | number> = {}) =>
    createAppError({ code, message: 'x', details });
  const counts = (cause: unknown, options: Record<string, unknown> = {}): boolean =>
    countsAsSourceFailure({ providerId: 'src', operation: 'search', error: cause, ...options });

  it.each([
    ['a 5xx', serverError],
    ['a 403 page', error('extensions.sdk.request.http_error', { status: 403 })],
    ['a timeout', error('extensions.sdk.request.timeout')],
    ['a dead domain', error('network.dns-failed')],
    ['a missing node', error('extensions.sdk.parse.missing_node')],
    ['a recipe parse failure', error('extensions.recipe.parse.missing')],
    ['a site that moved to another domain', error('extensions.recipe.rpc.request_denied')],
    [
      'a recipe request the source failed',
      error('extensions.recipe.transport.failed', {
        transport: 'extensions.sdk.request.http_error',
        status: 502,
      }),
    ],
    ['a provider that threw while reading the page', new TypeError('undefined is not iterable')],
  ])('counts %s', (_name, cause) => {
    expect(counts(cause)).toBe(true);
  });

  it.each([
    ['a 429', error('extensions.sdk.request.http_error', { status: 429 })],
    ['our own rate gate', error('extensions.sdk.ratelimit.blocked', { retryAfterMs: 5 })],
    ['a gateway quota', error('platform.gateway-refused', { gatewayError: 'budget_reached' })],
    ['a gateway policy', error('platform.gateway-refused', { gatewayError: 'plan_not_found' })],
    ['an expired session', error('platform.session-expired')],
    ['a gateway that did not answer', error('platform.io-failed')],
    [
      'a gateway refusal inside a recipe',
      error('extensions.recipe.transport.failed', {
        transport: 'platform.gateway-refused',
        status: 403,
      }),
    ],
    [
      'a 429 inside a recipe',
      error('extensions.recipe.transport.failed', {
        transport: 'extensions.sdk.request.http_error',
        status: 429,
      }),
    ],
    ['a cancelled recipe job', error('extensions.recipe.rpc.cancelled')],
    ['an aborted request', error('extensions.sdk.request.aborted')],
    ['an AbortError', new DOMException('stop', 'AbortError')],
    ['a wrapped cancel', new Error('x', { cause: new DOMException('stop', 'AbortError') })],
    ['a crashed recipe worker', error('extensions.recipe.rpc.worker_crashed')],
    ['our own request budget', error('extensions.recipe.limit.budget')],
    ['an address the app itself blocks', error('network.request-denied')],
    ['a language the source does not have', error('provider.content.no_match')],
    ['a full disk', error('platform.storage-full')],
    ['the local database', error('db.write_failed')],
    ['a language the recipe does not offer', error('extensions.recipe.language.unsupported')],
    ['a recipe newer than the app', error('extensions.recipe.unsupported_version')],
    ['a desktop-only recipe on web', error('extensions.recipe.desktop_only')],
    ['an operation the recipe lacks', error('extensions.recipe.operation.unsupported')],
    ['a request the recipe was not granted', error('extensions.recipe.grant.denied')],
    ['a data host that timed out', error('data-host.timeout')],
    ['a data host that is gone', error('data-host.unavailable')],
    ['a data host that crashed', error('data-host.crashed')],
    ['a replaced recipe', error('extensions.recipe.rpc.stale')],
    ['a recipe worker that waited too long', error('extensions.recipe.rpc.timeout')],
    ['a recipe that asked too often', error('extensions.recipe.rpc.request_limit')],
    ['a recipe that did not load', error('extensions.recipe.rpc.load_failed')],
    ['a private address the app blocks', error('network.blocked-address')],
    ['a site the source did not declare', error('network.blocked-url')],
    ['an address that is not a web address', error('network.invalid-url')],
    ['a recipe for another engine', error('extensions.recipe.rpc.version_mismatch')],
    ['a recipe whose digest changed', error('extensions.recipe.rpc.digest_mismatch')],
    ['a recipe worker that cannot start', error('extensions.recipe.rpc.worker_unavailable')],
  ])('ignores %s', (_name, cause) => {
    expect(counts(cause)).toBe(false);
  });

  it('ignores anything while the device is offline or after the caller cancelled', () => {
    const controller = new AbortController();
    controller.abort();
    expect(counts(serverError, { online: false })).toBe(false);
    expect(counts(serverError, { signal: controller.signal })).toBe(false);
  });

  it('ignores a 404 for one title but counts it for a whole listing', () => {
    const missing = error('extensions.sdk.request.http_error', { status: 404 });
    for (const operation of ['details', 'chapters', 'pages']) {
      expect(counts(missing, { operation })).toBe(false);
    }
    for (const operation of ['search', 'discover', 'health']) {
      expect(counts(missing, { operation })).toBe(true);
    }
  });

  it('Given only ignored failures, Then nothing is stored and a streak is left as it was', async () => {
    const { db } = await createSqlJsHarness();
    const limited = error('extensions.sdk.request.http_error', { status: 429 });
    await fail(db, 0, limited);
    expect(await getAppSetting(db, SOURCE_STATUS_SETTING_KEY)).toBeUndefined();
    await fail(db, 1);
    await fail(db, 30, limited);
    expect((await loadSourceStatuses(db))['src']).toMatchObject({
      failureCount: 1,
      lastFailureAt: iso(1),
    });
  });
});

describe('failures that may be this device having no connection', () => {
  const error = (code: string, details: Record<string, string | number> = {}) =>
    createAppError({ code, message: 'x', details });
  const inRecipe = (transport: string) =>
    error('extensions.recipe.transport.failed', { transport });
  const dnsFailed = error('network.dns-failed');

  const unproven: readonly (readonly [string, unknown])[] = [
    ['a DNS failure', dnsFailed],
    ['a transport failure', error('network.transport-error')],
    ['a refused connection', error('network.connect-refused')],
    ['a dropped connection', error('network.reset')],
    ['a TLS failure', error('network.tls')],
    ['a transport timeout', error('network.timeout')],
    ['a request timeout', error('extensions.sdk.request.timeout')],
    ['a recipe out of time', error('extensions.recipe.limit.time')],
    ['a DNS failure inside a recipe', inRecipe('network.dns-failed')],
    ['a timeout inside a recipe', inRecipe('extensions.sdk.request.timeout')],
    ['an untyped fetch failure inside a recipe', inRecipe('extensions.sdk.unknown')],
    ['a browser fetch failure', new TypeError('Failed to fetch')],
    ['a wrapped fetch failure', new Error('x', { cause: new TypeError('Failed to fetch') })],
    ['a TimeoutError', new DOMException('slow', 'TimeoutError')],
  ];

  it.each(unproven)(
    'Given %s in every source and no answer from any, Then none is broken',
    async (_name, cause) => {
      const { db } = await createSqlJsHarness();
      for (const minutes of [0, 5, 10, 15]) {
        for (const id of ['a', 'b', 'c']) await fail(db, minutes, cause, id);
      }
      expect(await loadSourceStatuses(db)).toEqual({});
    },
  );

  it.each(unproven)(
    'Given %s while another source answers, Then only the dead source is broken',
    async (_name, cause) => {
      const { db } = await createSqlJsHarness();
      for (const minutes of [0, 5, 10]) {
        await recordSourceSuccess(db, 'alive', at(minutes));
        await fail(db, minutes + 0.5, cause, 'dead');
      }
      expect(await broken(db, 'dead')).toBe(true);
      expect(await broken(db, 'alive')).toBe(false);
    },
  );

  it('Given the other source answers just after, Then the failure counts at the time it happened', async () => {
    const { db } = await createSqlJsHarness();
    for (const minutes of [0, 5, 10]) {
      await fail(db, minutes, dnsFailed, 'dead');
      await recordSourceSuccess(db, 'alive', at(minutes + 0.5));
    }
    expect((await loadSourceStatuses(db))['dead']).toEqual({
      firstFailureAt: iso(0),
      lastFailureAt: iso(10),
      failureCount: 3,
    });
  });

  it('Given another source answers with an error page or a 429, Then that also proves the connection', async () => {
    const { db } = await createSqlJsHarness();
    const limited = error('extensions.sdk.request.http_error', { status: 429 });
    await fail(db, 0, serverError, 'other');
    await fail(db, 1, dnsFailed, 'dead');
    await fail(db, 6, dnsFailed, 'dead');
    await fail(db, 7, limited, 'other');
    await recordConnection(db, at(10));
    await fail(db, 11, dnsFailed, 'dead');
    expect(await broken(db, 'dead')).toBe(true);
  });

  it('Given a refusal made on this device, Then its status proves no connection', async () => {
    const { db } = await createSqlJsHarness();
    await fail(db, 0, dnsFailed, 'dead');
    await fail(db, 1, error('platform.gateway-refused', { status: 405 }), 'other');
    expect(await loadSourceStatuses(db)).toEqual({});
  });

  it('Given the connection drops after an answer, Then the outage never breaks a source', async () => {
    const { db } = await createSqlJsHarness();
    await recordSourceSuccess(db, 'alive', at(0));
    for (const minutes of [1, 2, 4, 8, 11, 12, 30]) await fail(db, minutes, dnsFailed);
    expect(await broken(db)).toBe(false);
    // Back online: only the newest failure can be next to the answer.
    await recordSourceSuccess(db, 'alive', at(60));
    expect(await broken(db)).toBe(false);
  });

  it('Given retries at both ends of one outage, Then each source counts one failure per end', async () => {
    const { db } = await createSqlJsHarness();
    const ids = ['a', 'b', 'alive'];
    await recordSourceSuccess(db, 'alive', at(0));
    for (const minutes of [0.5, 1, 1.5, 59]) {
      for (const id of ids) await fail(db, minutes, dnsFailed, id);
    }
    for (const minutes of [60, 60.2, 60.4]) {
      await recordConnection(db, at(minutes));
      for (const id of ids) await fail(db, minutes + 0.1, dnsFailed, id);
    }
    const statuses = await loadSourceStatuses(db);
    for (const id of ids) {
      expect(isSourceBroken(statuses[id])).toBe(false);
      expect(statuses[id]?.failureCount).toBe(2);
    }
  });

  it.each([
    ['exactly two minutes before', 0, 2, 1],
    ['more than two minutes before', 0, 2.01, undefined],
    ['exactly two minutes after', 2, 0, 1],
    ['more than two minutes after', 2.01, 0, undefined],
  ])(
    'Given an answer %s the failure, Then it counts only inside the window',
    async (_name, answeredAt, failedAt, count) => {
      const { db } = await createSqlJsHarness();
      if (answeredAt < failedAt) await recordConnection(db, at(answeredAt));
      await fail(db, failedAt, dnsFailed);
      if (answeredAt > failedAt) await recordConnection(db, at(answeredAt));
      expect((await loadSourceStatuses(db))['src']?.failureCount).toBe(count);
    },
  );

  it('Given repeated failures wait for one answer, Then they count once', async () => {
    const { db } = await createSqlJsHarness();
    for (const minutes of [0, 0.5, 1]) await fail(db, minutes, dnsFailed);
    await recordConnection(db, at(1.5));
    expect((await loadSourceStatuses(db))['src']).toMatchObject({
      firstFailureAt: iso(1),
      failureCount: 1,
    });
  });

  it('Given the source itself answers next, Then its waiting failure is dropped', async () => {
    const { db } = await createSqlJsHarness();
    await fail(db, 0, dnsFailed);
    await recordSourceSuccess(db, 'src', at(0.5));
    await recordConnection(db, at(1));
    expect((await loadSourceStatuses(db))['src']).toEqual({
      failureCount: 0,
      lastSuccessAt: iso(0.5),
    });
  });

  it('Given the source is uninstalled, Then its waiting failure goes too', async () => {
    const { db } = await createSqlJsHarness();
    await fail(db, 0, dnsFailed);
    await forgetSourceStatus(db, 'src');
    await recordConnection(db, at(1));
    expect(await loadSourceStatuses(db)).toEqual({});
  });

  it('Given the clock moved back past the last answer, Then that answer proves nothing', async () => {
    const { db } = await createSqlJsHarness();
    await recordConnection(db, at(600));
    await fail(db, 0, dnsFailed);
    expect(await loadSourceStatuses(db)).toEqual({});
  });

  it.each([
    ['an HTTP error', serverError],
    ['a redirect to an undeclared site', error('network.redirect-refused')],
    ['too many redirects', error('network.redirect-limit')],
    ['too large a page', error('network.body-too-large')],
    ['an empty page', error('network.empty-body')],
    ['an HTTP error without its status', error('network.http-status')],
    ['too many cookies', error('network.cookie-limit')],
    ['a page that no longer parses', error('extensions.recipe.parse.missing')],
    ['a moved domain in a recipe', error('extensions.recipe.rpc.request_denied')],
  ])('Given %s, Then the site answered and no other source is needed', async (_name, cause) => {
    const { db } = await createSqlJsHarness();
    for (const minutes of [0, 5, 10]) await fail(db, minutes, cause);
    expect(await broken(db)).toBe(true);
  });
});

describe('saved source status', () => {
  it('Given a broken source, When the app reloads, Then it is still broken since the same time', async () => {
    const { db, raw, sqlModule } = await createSqlJsHarness();
    for (const minutes of [0, 5, 10]) await fail(db, minutes);

    const reopened = createDrizzleFromSqlJs(new sqlModule.Database(raw.export()));

    const status = (await loadSourceStatuses(reopened))['src'];
    expect(isSourceBroken(status)).toBe(true);
    expect(status?.firstFailureAt).toBe(iso(0));
  });

  it('stays on this device', () => {
    expect(appSettingSyncPolicy(SOURCE_STATUS_SETTING_KEY)).toBe('device');
  });

  it('Given a healthy source, Then repeated successes are saved at most once an hour', async () => {
    const { db } = await createSqlJsHarness();
    await recordSourceSuccess(db, 'src', at(0));
    await recordSourceSuccess(db, 'src', at(59));
    expect((await loadSourceStatuses(db))['src']?.lastSuccessAt).toBe(iso(0));
    await recordSourceSuccess(db, 'src', at(60));
    expect((await loadSourceStatuses(db))['src']?.lastSuccessAt).toBe(iso(60));
  });

  it('Given a source that keeps failing, Then a burst is not one write per failure', async () => {
    const { db } = await createSqlJsHarness();
    for (const minutes of [0, 5, 10]) await fail(db, minutes);
    const before = await getAppSetting(db, SOURCE_STATUS_SETTING_KEY);
    for (const minutes of [10.1, 10.2, 10.9]) await fail(db, minutes);
    expect(await getAppSetting(db, SOURCE_STATUS_SETTING_KEY)).toEqual(before);
    await fail(db, 11);
    expect((await loadSourceStatuses(db))['src']?.lastFailureAt).toBe(iso(11));
  });

  it('Given a damaged value, Then it reads as empty and the next outcome replaces it', async () => {
    const { db } = await createSqlJsHarness();
    await upsertAppSetting(db, SOURCE_STATUS_SETTING_KEY, { sources: 'nope' });
    expect(await loadSourceStatuses(db)).toEqual({});
    await fail(db, 0);
    expect((await loadSourceStatuses(db))['src']?.failureCount).toBe(1);
  });

  it('Given the clock moved back behind the last success, Then the next success is still saved', async () => {
    const { db } = await createSqlJsHarness();
    await recordSourceSuccess(db, 'src', at(600));
    await recordSourceSuccess(db, 'src', at(0));
    expect((await loadSourceStatuses(db))['src']?.lastSuccessAt).toBe(iso(0));
  });

  it('Given one write fails, Then the caller hears it and the next write still lands', async () => {
    const { db, raw } = await createSqlJsHarness();
    raw.run('ALTER TABLE app_settings RENAME TO parked');
    const lost = fail(db, 0);
    // Queued behind the failing write, before it settles.
    const queued = fail(db, 1);
    const repaired = lost.catch(() => raw.run('ALTER TABLE parked RENAME TO app_settings'));
    const [first] = await Promise.allSettled([lost, queued, repaired]);
    expect(first.status).toBe('rejected');
    await fail(db, 2);
    expect((await loadSourceStatuses(db))['src']?.lastFailureAt).toBe(iso(2));
  });

  it('forgets one source and keeps the rest', async () => {
    const { db } = await createSqlJsHarness();
    await fail(db, 0);
    await fail(db, 0, serverError, 'other');
    await forgetSourceStatus(db, 'src');
    expect(Object.keys(await loadSourceStatuses(db))).toEqual(['other']);
  });
});
