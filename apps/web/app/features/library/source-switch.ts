/** Single-title hand-off to the migration flow, its source provider preselected. */
export interface ChooseAnotherSourceSearch {
  readonly ids: readonly string[];
  readonly source: string;
}

export function chooseAnotherSourceSearch(input: {
  readonly mangaId: string;
  readonly providerId: string;
}): ChooseAnotherSourceSearch {
  return { ids: [String(input.mangaId)], source: String(input.providerId) };
}

/**
 * Whether a title reading from `providerId` can move to another provider right
 * now: migration targets are installed, enabled providers other than the source.
 */
export function providerHasAlternateSource(
  providers: readonly { readonly id: string; readonly enabled: boolean }[],
  providerId: string | undefined,
): boolean {
  if (providerId === undefined) return false;
  return providers.some(
    (provider) => provider.enabled === true && String(provider.id) !== String(providerId),
  );
}
