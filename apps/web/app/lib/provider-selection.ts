import type { LocalDataHandle } from '@/data/local-data-handle';
import { getAppSettings } from '@/data/settings-repository';
import {
  getDefaultAppSettings,
  resolveProviderCallSelection,
  type ContentSelection,
  type ProviderCallSelection,
  type ProviderSettingsValues,
} from '@app/shared';

/**
 * The live-binding half of the one content-selection resolution: read the app
 * choice locally, let an explicit provider override win, and intersect with the
 * source's declared languages. A settings read failure falls back to the app
 * defaults, so a stale record never turns into a provider outage.
 */
export async function loadProviderCallSelection(input: {
  readonly db: LocalDataHandle;
  readonly manifestLanguages?: readonly string[] | undefined;
  readonly settings: ProviderSettingsValues;
  readonly searchLanguage?: string | undefined;
  /** The title's own chapter languages, for a call about one title's chapters. */
  readonly title?: ContentSelection | undefined;
}): Promise<ProviderCallSelection> {
  const app = await getAppSettings(input.db).catch(() => getDefaultAppSettings());
  return resolveProviderCallSelection({
    app: app.contentLanguages,
    override: input.settings.contentSelection,
    title: input.title,
    declaredLanguages: input.manifestLanguages ?? [],
    ...(input.searchLanguage === undefined ? {} : { searchLanguage: input.searchLanguage }),
  });
}
