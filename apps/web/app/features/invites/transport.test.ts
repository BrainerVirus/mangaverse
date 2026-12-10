import { describe, expect, it, vi } from 'vitest';
import { createInviteAdminTransport, INVITE_ADMIN_ENDPOINT } from './transport.js';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';

/** An unsigned JWT-shaped token; the client only reads `sub` for display. */
function token(sub: string): string {
  const payload = btoa(JSON.stringify({ sub })).replace(/=+$/, '');
  return `header.${payload}.signature`;
}

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const ROW = {
  userId: '22222222-2222-4222-8222-222222222222',
  email: 'reader@example.test',
  status: 'invited',
  emailConfirmed: true,
  hasSyncMarker: true,
  gatewayDisabled: null,
  createdAt: '2026-12-01T00:00:00Z',
  lastSignInAt: null,
  disabledAt: null,
};

describe('createInviteAdminTransport', () => {
  it('sends the bearer and action to the endpoint and reads the list with the caller id', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => reply(200, { invitees: [ROW] }));
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl,
    });

    const result = await transport.list();

    expect(result).toEqual({
      ok: true,
      value: {
        selfId: OWNER_ID,
        invitees: [
          {
            userId: ROW.userId,
            email: ROW.email,
            status: 'invited',
            hasSyncMarker: true,
            gatewayDisabled: null,
            lastSignInAt: null,
            disabledAt: null,
          },
        ],
      },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(INVITE_ADMIN_ENDPOINT);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${token(OWNER_ID)}`);
    expect(JSON.parse(String(init?.body))).toEqual({ action: 'list' });
  });

  it('makes no request without a session and reports unavailable', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const transport = createInviteAdminTransport({ getAccessToken: async () => null, fetchImpl });

    await expect(transport.list()).resolves.toEqual({ ok: false, code: 'unavailable' });
    await expect(transport.invite('a@example.test')).resolves.toEqual({
      ok: false,
      code: 'unavailable',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('treats the non-owner 404 on list as unavailable, the same as signed out', async () => {
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token('someone-else'),
      fetchImpl: async () => reply(404, { error: 'not_found' }),
    });

    await expect(transport.list()).resolves.toEqual({ ok: false, code: 'unavailable' });
  });

  it('passes through the stable error codes and hides anything else as upstream', async () => {
    const responses = [
      reply(400, { error: 'invalid_email' }),
      reply(409, { error: 'self' }),
      reply(500, { error: 'boom', message: 'secret detail' }),
      new Response('<html>bad gateway</html>', { status: 502 }),
    ];
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl: async () => responses.shift()!,
    });

    await expect(transport.invite('nope')).resolves.toEqual({ ok: false, code: 'invalid_email' });
    await expect(transport.disable(ROW.userId, ROW.email)).resolves.toEqual({
      ok: false,
      code: 'self',
    });
    await expect(transport.resend(ROW.userId)).resolves.toEqual({ ok: false, code: 'upstream' });
    await expect(transport.enable(ROW.userId)).resolves.toEqual({ ok: false, code: 'upstream' });
  });

  it('reports a request that never got a reply as a network failure', async () => {
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    });

    await expect(transport.list()).resolves.toEqual({ ok: false, code: 'network' });
  });

  it('sends confirm for disable and remove and reads their results', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { action: string };
      return body.action === 'disable'
        ? reply(200, {
            userId: ROW.userId,
            gateway: 'listed',
            marker: 'removed',
            data: 'kept',
            disabledAt: '2026-12-10T00:00:00Z',
          })
        : reply(200, { userId: ROW.userId, gateway: 'not_configured', data: 'deleted' });
    });
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl,
    });

    await expect(transport.disable(ROW.userId, ROW.email)).resolves.toEqual({
      ok: true,
      value: { disabledAt: '2026-12-10T00:00:00Z', gatewayListed: true },
    });
    await expect(transport.remove(ROW.userId, ROW.email)).resolves.toEqual({
      ok: true,
      value: { removed: true },
    });
    expect(fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { action: 'disable', userId: ROW.userId, confirm: ROW.email },
      { action: 'remove', userId: ROW.userId, confirm: ROW.email },
    ]);
  });
});
