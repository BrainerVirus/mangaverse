import type {
  CapabilityDisplayRow,
  LocalizedText,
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
  /** Manifest compatibility only. Web recipes run direct GETs, never gateway requests. */
  readonly recipeWebBlocked: boolean;
  /** Blocked on web only until this device gets a current catalogue. */
  readonly webApprovalExpired?: boolean;
  /** S15 cutover trust and lifecycle state; absent only in fixtures that predate it. */
  readonly trust?: ProviderTrustSummary;
}

/**
 * Serializable view of `InstallLifecycle` for UI: the trust class, the user's
 * explicit decision and which cutover actions the row offers.
 */
export interface ProviderTrustSummary {
  readonly trustClass:
    | 'official-bundled'
    | 'signed-trusted'
    | 'signed-unverified'
    | 'unsigned'
    | 'revoked';
  readonly decision: 'declined' | 'held' | null;
  readonly needsDecision: boolean;
  /** Why new provider calls are refused, or null when they may start. */
  readonly refused: 'held' | 'revoked' | 'paused' | null;
  /** The owner's reason while the source is paused, when it can be read. */
  readonly pausedReason?: LocalizedText | null;
  /** Held because an unsigned row has no decision yet, not by the user's choice. */
  readonly heldByDefault: boolean;
  readonly canReinstall: boolean;
  readonly canDecline: boolean;
  readonly canHold: boolean;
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
  readonly trust?: ProviderTrustSummary;
}
