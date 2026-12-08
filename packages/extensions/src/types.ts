import type {
  CapabilityDisplayRow,
  PermissionDisplayRow,
  ProviderSettingsValues,
} from './core/index.js';
import type { ExtensionInstallMetadata, ExtensionRegistryEntry, NetworkCause } from '@app/shared';

export interface InstalledProviderSummary {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly enabled: boolean;
  readonly health: ExtensionInstallMetadata['health'];
  readonly sourceUrl: string;
  readonly languages: readonly string[];
  readonly capabilityCount: number;
  /** True when the provider is a validated recipe rather than a code package. */
  readonly isRecipe: boolean;
  /**
   * A recipe installed on the web without owner approval. Its metadata is kept
   * and it can be enabled, but no provider call may run until approved.
   */
  readonly recipeWebBlocked: boolean;
}

/** Providers currently marked unreachable, by provider id, with the classified cause. */
export type ProviderUnreachableCauses = Readonly<Record<string, NetworkCause>>;

export interface ExtensionsPageData {
  readonly providers: readonly InstalledProviderSummary[];
  readonly registries: readonly ExtensionRegistryEntry[];
}

export interface ProviderDetailData {
  readonly provider: ExtensionInstallMetadata;
  readonly capabilities: readonly CapabilityDisplayRow[];
  readonly permissions: readonly PermissionDisplayRow[];
  readonly settings: ProviderSettingsValues;
}
