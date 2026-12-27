import { describe, expect, it } from 'vitest';
import {
  createSupabaseSyncTransport,
  createSyncCaller,
  SyncPushTooLargeError,
  SyncRequestError,
  SyncStorageFullError,
  SyncUpdateNeededError,
} from './transport.js';

const CONFIG = { restUrl: 'http://sync.test/rest/v1', anonKey: 'anon', accessToken: 'token' };

function respond(status: number, body: unknown): typeof fetch {
  return async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
}

describe('Supabase sync transport', () => {
  it('never forwards a server echo of credentials into diagnostics', async () => {
    const transport = createSupabaseSyncTransport({
      ...CONFIG,
      fetchImpl: respond(401, { message: 'Bearer private-token' }),
    });
    await expect(transport.push({ records: [], generation: 0 })).rejects.toThrow(
      'Request refused.',
    );
  });
  it('maps SG002 to a typed too-large error instead of a generation mismatch', async () => {
    const transport = createSupabaseSyncTransport({
      ...CONFIG,
      fetchImpl: respond(400, { code: 'SG002', message: 'push batch exceeds the 8 MiB limit' }),
    });
    const push = transport.push({ records: [], generation: 0 });
    await expect(push).rejects.toBeInstanceOf(SyncPushTooLargeError);
    await expect(push).rejects.toMatchObject({ name: 'SyncPushTooLargeError', status: 400 });
  });

  it('keeps SG001 as a generation-mismatch outcome with the DETAIL generation', async () => {
    const transport = createSupabaseSyncTransport({
      ...CONFIG,
      fetchImpl: respond(400, {
        code: 'SG001',
        message: 'sync account generation mismatch',
        details: '3',
      }),
    });
    await expect(transport.push({ records: [], generation: 0 })).resolves.toEqual({
      kind: 'generation-mismatch',
      generation: 3,
    });
  });

  it('maps SG009 to a typed storage-full error with the limit from DETAIL', async () => {
    const transport = createSupabaseSyncTransport({
      ...CONFIG,
      fetchImpl: respond(400, {
        code: 'SG009',
        message: 'encrypted account storage limit exceeded',
        details: '33554432',
      }),
    });
    const push = transport.push({ records: [], generation: 0 });
    await expect(push).rejects.toBeInstanceOf(SyncStorageFullError);
    await expect(push).rejects.toMatchObject({
      name: 'SyncStorageFullError',
      status: 400,
      limitBytes: 33_554_432,
    });
  });

  it('maps SG009 without numeric DETAIL to SyncStorageFullError with undefined limitBytes', async () => {
    const transport = createSupabaseSyncTransport({
      ...CONFIG,
      fetchImpl: respond(400, {
        code: 'SG009',
        message: 'encrypted account storage limit exceeded',
      }),
    });
    const push = transport.push({ records: [], generation: 0 });
    await expect(push).rejects.toBeInstanceOf(SyncStorageFullError);
    await expect(push).rejects.toMatchObject({
      name: 'SyncStorageFullError',
      status: 400,
      limitBytes: undefined,
    });
  });

  it('maps SG009 on push_sealed to SyncStorageFullError with code and limitBytes', async () => {
    const call = createSyncCaller({
      ...CONFIG,
      fetchImpl: respond(400, {
        code: 'SG009',
        message: 'encrypted account storage limit exceeded',
        details: '33554432',
      }),
    });
    const push = call('push_sealed', {
      p_rows: [],
      p_generation: 0,
      p_key_no: 1,
      p_write_proof: 'proof',
    });
    await expect(push).rejects.toBeInstanceOf(SyncStorageFullError);
    await expect(push).rejects.toMatchObject({
      name: 'SyncStorageFullError',
      status: 400,
      code: 'SG009',
      limitBytes: 33_554_432,
    });
  });

  it('maps SG006 on readable pull/push to SyncUpdateNeededError', async () => {
    const transport = createSupabaseSyncTransport({
      ...CONFIG,
      fetchImpl: respond(400, {
        code: 'SG006',
        message: 'update needed: this account is encrypted',
      }),
    });
    const pull = transport.pull({ cursor: 0, limit: 10 });
    await expect(pull).rejects.toBeInstanceOf(SyncUpdateNeededError);
    await expect(pull).rejects.toMatchObject({
      name: 'SyncUpdateNeededError',
      status: 400,
      code: 'SG006',
    });
  });

  it('leaves every other push failure as a generic request error', async () => {
    const transport = createSupabaseSyncTransport({
      ...CONFIG,
      fetchImpl: respond(500, { message: 'boom' }),
    });
    const push = transport.push({ records: [], generation: 0 });
    await expect(push).rejects.toBeInstanceOf(SyncRequestError);
    await expect(push).rejects.not.toBeInstanceOf(SyncPushTooLargeError);
    await expect(push).rejects.not.toBeInstanceOf(SyncStorageFullError);
  });
});
