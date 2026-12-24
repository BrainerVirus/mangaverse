/** After a refusal (a 429, or a gateway that does not allow the request yet) the source rests. */
export const REST_MS = 30 * 60 * 1000;

/** What Discover asks for on its own is never urgent, so it never waits long. */
export const BACKGROUND_LIMITS = { timeoutMs: 15_000, maxGateWaitMs: 10_000 } as const;

const restUntil = new Map<string, number>();

/** Leaves a source that refused alone for a while. These are extras: a failure is silent. */
export function rest(providerId: string): null {
  restUntil.set(providerId, Date.now() + REST_MS);
  return null;
}

/** Only background requests look at this: what the user opens always asks. */
export function isResting(providerId: string): boolean {
  return (restUntil.get(providerId) ?? 0) > Date.now();
}
