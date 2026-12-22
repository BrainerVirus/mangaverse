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

  it('forgets one source and keeps the rest', async () => {
    const { db } = await createSqlJsHarness();
    await fail(db, 0);
    await fail(db, 0, serverError, 'other');
    await forgetSourceStatus(db, 'src');
    expect(Object.keys(await loadSourceStatuses(db))).toEqual(['other']);
  });
});
