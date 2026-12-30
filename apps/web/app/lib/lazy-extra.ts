import { lazy, type ComponentType } from 'react';

/** The waits between tries: a dropped request comes back at once, a dead network within a minute. */
const RETRY_WAITS_MS = [300, 2_000, 10_000, 45_000] as const;

const Nothing = () => null;

interface ExtraModule {
  readonly default: ComponentType;
}

/** Loads a part, trying again on failure. It never rejects: a part that stays away shows nothing. */
async function loadExtra(
  load: () => Promise<ExtraModule>,
  waits: readonly number[] = RETRY_WAITS_MS,
): Promise<ExtraModule> {
  const [wait, ...rest] = waits;
  return load().catch(async () => {
    if (wait === undefined) return { default: Nothing };
    await new Promise((resolve) => setTimeout(resolve, wait));
    return loadExtra(load, rest);
  });
}

/**
 * `lazy` for a part the page works without: a prompt, a palette, a details sheet. With plain `lazy`
 * one lost script request throws in the shell and replaces the whole app with the error page.
 */
export const lazyExtra = (load: () => Promise<ExtraModule>) => lazy(() => loadExtra(load));
