import { z } from 'zod';
import { postAuth } from '@/lib/browser-data-host/auth-store.js';

export type InviteLinkState =
  | { readonly kind: 'open'; readonly email: string; readonly expiresAt: string }
  | { readonly kind: 'gone' };

const GONE: InviteLinkState = { kind: 'gone' };

const answer = z.union([
  z.object({
    ok: z.literal(true),
    value: z.object({ email: z.string().min(1), expiresAt: z.string().min(1) }),
  }),
  z.object({ ok: z.literal(false), code: z.literal('invite-gone') }),
]);

export const inviteLinkQueryKey = (token: string) => ['invite-link', token] as const;

/** Whose invite this is, without using it. Rejects when the server cannot say. */
export async function readInviteLink(token: string): Promise<InviteLinkState> {
  if (token === '') return GONE;
  const reply = answer.safeParse(
    await postAuth('invite', crypto.randomUUID(), { invite: token }),
  ).data;
  if (reply === undefined) throw new Error('The invite could not be checked.');
  return reply.ok ? { kind: 'open', ...reply.value } : GONE;
}
