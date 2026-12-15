import { listInstalledExtensions } from '@app/db/browser';
import { loadProviderSettings } from '@app/extensions';
import {
  contentSelectionResolutionKey,
  getDefaultAppSettings,
  providerApprovalRevision,
  resolveProviderCallSelection,
  type ContentSelectionResolution,
} from '@app/shared';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { getAppSettings } from '@/data/settings-repository';

/**
 * The query-key scope of a provider call: the normalized effective content
 * selection (winning source + canonical effective tags) and the install's
 * approval revision. Persisted manga/chapter identity never includes either;
 * they scope only language- and approval-dependent provider query caches.
 */
interface ProviderQueryScope {
  readonly providerId: string;
  readonly approvalRevision: string;
  readonly resolution: ContentSelectionResolution;
  readonly scopeKey: string;
  readonly noMatch: boolean;
  readonly available: readonly string[];
}

export function providerQueryScopeKey(input: {
  readonly approvalRevision: string;
  readonly resolution: ContentSelectionResolution;
}): string {
  return `${input.approvalRevision}|${contentSelectionResolutionKey(input.resolution)}`;
}

export interface ProviderScopeTarget {
  readonly providerId: string;
  readonly label?: string | undefined;
}

export interface ProviderQueryScopeEntry extends ProviderQueryScope {
  readonly label: string;
}

/**
 * Resolves provider call scopes from local SQLite only: app setting, each
 * provider's override and the installed manifest's declared languages. No
 * network call and no refresh spend.
 */
export async function fetchProviderQueryScopes(
  db: LocalDataHandle,
  targets: readonly ProviderScopeTarget[],
  options: { readonly searchLanguage?: string | undefined } = {},
): Promise<readonly ProviderQueryScopeEntry[]> {
  const [settings, installed] = await Promise.all([
    getAppSettings(db).catch(() => getDefaultAppSettings()),
    listInstalledExtensions(db).catch(() => []),
  ]);
  return Promise.all(
    targets.map(async (target) => {
      const entry = installed.find(
        (candidate) => String(candidate.manifest.id) === target.providerId,
      );
      const manifest = entry?.manifest;
      const providerSettings = await loadProviderSettings(db, target.providerId);
      const call = resolveProviderCallSelection({
        app: settings.contentLanguages,
        override: providerSettings.contentSelection,
        declaredLanguages: manifest?.languages ?? [],
        ...(options.searchLanguage === undefined ? {} : { searchLanguage: options.searchLanguage }),
      });
      const approvalRevision =
        manifest === undefined ? 'missing' : providerApprovalRevision(manifest);
      return {
        providerId: target.providerId,
        label: target.label ?? manifest?.name ?? target.providerId,
        approvalRevision,
        resolution: call.resolution,
        scopeKey: providerQueryScopeKey({ approvalRevision, resolution: call.resolution }),
        noMatch: call.resolution.noMatch,
        available: call.resolution.available,
      };
    }),
  );
}

/** One provider's scope; `undefined` when it is not installed. */
export async function fetchProviderQueryScope(
  db: LocalDataHandle,
  providerId: string,
): Promise<ProviderQueryScopeEntry | undefined> {
  return (await fetchProviderQueryScopes(db, [{ providerId }]))[0];
}
