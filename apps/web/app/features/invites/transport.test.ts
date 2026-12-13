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

  it('invite returns the created flag and code outcome; a missing created reads false', async () => {
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(reply(200, { userId: 'u-1', created: true, codeRequest: 'sent' }))
        .mockResolvedValueOnce(reply(200, { userId: 'u-2', codeRequest: 'skipped' })),
    });

    await expect(transport.invite('one@example.test')).resolves.toEqual({
      ok: true,
      value: { userId: 'u-1', created: true, codeRequest: 'sent' },
    });
    await expect(transport.invite('two@example.test')).resolves.toEqual({
      ok: true,
      value: { userId: 'u-2', created: false, codeRequest: 'skipped' },
    });
  });

  it('invite and resend with malformed success bodies report upstream, never a partial result', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply(200, { userId: 'u-1', codeRequest: 'bogus' }))
      .mockResolvedValueOnce(reply(200, { codeRequest: 'sent' }))
      .mockResolvedValueOnce(reply(200, { userId: 42, codeRequest: 'sent' }))
      .mockResolvedValueOnce(reply(200, { unexpected: true }));
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl,
    });

    await expect(transport.invite('a@example.test')).resolves.toEqual({
      ok: false,
      code: 'upstream',
    });
    await expect(transport.invite('a@example.test')).resolves.toEqual({
      ok: false,
      code: 'upstream',
    });
    await expect(transport.invite('a@example.test')).resolves.toEqual({
      ok: false,
      code: 'upstream',
    });
    await expect(transport.resend('u-1')).resolves.toEqual({ ok: false, code: 'upstream' });
  });

  it('resend returns the code outcome', async () => {
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl: async () => reply(200, { codeRequest: 'rate_limited' }),
    });

    await expect(transport.resend('u-1')).resolves.toEqual({
      ok: true,
      value: { codeRequest: 'rate_limited' },
    });
  });

  it('enable maps the gateway listing states, with anything else unknown', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply(200, { gateway: 'unlisted' }))
      .mockResolvedValueOnce(reply(200, { gateway: 'listed' }))
      .mockResolvedValueOnce(reply(200, {}));
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl,
    });

    await expect(transport.enable('u-1')).resolves.toEqual({
      ok: true,
      value: { gatewayListed: false },
    });
    await expect(transport.enable('u-1')).resolves.toEqual({
      ok: true,
      value: { gatewayListed: true },
    });
    await expect(transport.enable('u-1')).resolves.toEqual({
      ok: true,
      value: { gatewayListed: null },
    });
  });

  it('a 404 on a non-list call keeps its stable error code instead of reading as unavailable', async () => {
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl: async () => reply(404, { error: 'not_found' }),
    });

    await expect(transport.resend('gone')).resolves.toEqual({ ok: false, code: 'not_found' });
  });

  it('a throwing or empty access-token source reports unavailable without fetching', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const throwing = createInviteAdminTransport({
      getAccessToken: async () => {
        throw new Error('token store closed');
      },
      fetchImpl,
    });
    const empty = createInviteAdminTransport({
      getAccessToken: async () => '',
      fetchImpl,
    });

    await expect(throwing.list()).resolves.toEqual({ ok: false, code: 'unavailable' });
    await expect(empty.list()).resolves.toEqual({ ok: false, code: 'unavailable' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('uses the configured endpoint when one is given', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => reply(200, { invitees: [] }));
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl,
      endpoint: '/custom/invite-admin',
    });

    await transport.list();
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/custom/invite-admin');
  });

  it('a 200 with an unreadable body reports upstream', async () => {
    const transport = createInviteAdminTransport({
      getAccessToken: async () => token(OWNER_ID),
      fetchImpl: async () => new Response('<html>ok-ish</html>', { status: 200 }),
    });

    await expect(transport.invite('a@example.test')).resolves.toEqual({
      ok: false,
      code: 'upstream',
    });
  });
});

describe('list parsing', () => {
  function transportWith(body: unknown, tokenValue = token(OWNER_ID)) {
    return createInviteAdminTransport({
      getAccessToken: async () => tokenValue,
      fetchImpl: async () => reply(200, body),
    });
  }

  it('a non-array invitees field reports upstream', async () => {
    await expect(transportWith({ invitees: 'nope' }).list()).resolves.toEqual({
      ok: false,
      code: 'upstream',
    });
  });

  it('any malformed invitee row makes the whole list upstream instead of dropping it', async () => {
    const badRows = [
      { ...ROW, userId: 42 },
      { ...ROW, email: undefined },
      { ...ROW, status: 'mystery' },
      { ...ROW, status: 7 },
      'not-an-object',
    ];
    for (const bad of badRows) {
      await expect(transportWith({ invitees: [ROW, bad] }).list()).resolves.toEqual({
        ok: false,
        code: 'upstream',
      });
    }
  });

  it('coerces marker and gateway fields strictly: only true and booleans survive', async () => {
    const rows = [
      { ...ROW, hasSyncMarker: 'yes', gatewayDisabled: 'no', lastSignInAt: 42, disabledAt: false },
      {
        ...ROW,
        userId: 'u-2',
        hasSyncMarker: true,
        gatewayDisabled: true,
        lastSignInAt: 't',
        disabledAt: 'd',
      },
    ];

    const result = await transportWith({ invitees: rows }).list();

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.invitees[0]).toMatchObject({
      hasSyncMarker: false,
      gatewayDisabled: null,
      lastSignInAt: null,
      disabledAt: null,
    });
    expect(result.value.invitees[1]).toMatchObject({
      hasSyncMarker: true,
      gatewayDisabled: true,
      lastSignInAt: 't',
      disabledAt: 'd',
    });
  });

  it('selfId is null for tokens without a readable sub claim, and lowercased otherwise', async () => {
    const noDots = await transportWith({ invitees: [] }, 'nodots').list();
    expect(noDots).toMatchObject({ ok: true, value: { selfId: null } });

    const garbage = await transportWith({ invitees: [] }, 'h.!!!.s').list();
    expect(garbage).toMatchObject({ ok: true, value: { selfId: null } });

    const numericSub = await transportWith(
      { invitees: [] },
      `h.${btoa(JSON.stringify({ sub: 42 })).replace(/=+$/, '')}.s`,
    ).list();
    expect(numericSub).toMatchObject({ ok: true, value: { selfId: null } });

    const upper = await transportWith({ invitees: [] }, token('ABC-DEF-123')).list();
    expect(upper).toMatchObject({ ok: true, value: { selfId: 'abc-def-123' } });
  });
});
