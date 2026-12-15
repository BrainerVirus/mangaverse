import type { AppError, ExtensionInstallWarning, ProviderManifest } from '@app/shared';
import type { PublisherKeyTrustInfo, SignedRecipeDescriptor } from './registry-signatures.js';

export type ExtensionInstallSource =
  | { readonly kind: 'manual'; readonly manifestUrl: string }
  | {
      readonly kind: 'registry';
      readonly registryUrl: string;
      readonly entryName: string;
      readonly manifestUrl: string;
    }
  | { readonly kind: 'protocol'; readonly manifestUrl: string; readonly rawHandoffUrl: string };

export type ExtensionInstallStep =
  | 'idle'
  | 'fetchingManifest'
  | 'manifestInvalid'
  | 'awaitingConfirmation'
  | 'installing'
  | 'installed'
  | 'failed'
  | 'cancelled';

export interface ExtensionInstallPreview {
  readonly providerName: string;
  readonly providerId: string;
  readonly version: string;
  readonly publisher?: string;
  readonly sourceUrl: string;
  readonly manifestUrl?: string;
  /** The manifest's declared network domains; empty means no network access. */
  readonly domains: readonly string[];
  readonly platforms: readonly string[];
  readonly capabilities: ProviderManifest['capabilities'];
  readonly capabilityDetails?: ProviderManifest['capabilityDetails'];
  readonly capabilityLimitations: readonly string[];
  readonly permissions: ProviderManifest['permissions'];
  readonly languages: readonly string[];
  readonly contentFlags: ProviderManifest['contentFlags'];
  readonly checksumStatus: 'absent' | 'present_unverified';
  readonly signatureStatus: 'absent' | 'present_unverified' | 'verified';
  readonly signaturePublisher?: string;
  readonly signatureKeyId?: string;
  readonly signatureRevision?: number;
  /** Publisher key fingerprint and trust state, present for signed descriptors. */
  readonly signatureKeyTrust?: PublisherKeyTrustInfo;
  readonly warnings: readonly ExtensionInstallWarning[];
}

export interface ExtensionInstallSession {
  readonly step: ExtensionInstallStep;
  readonly source?: ExtensionInstallSource;
  readonly manifest?: ProviderManifest;
  readonly preview?: ExtensionInstallPreview;
  readonly manifestFetchUrl?: string;
  readonly signedDescriptor?: SignedRecipeDescriptor;
  readonly lastError?: AppError;
  readonly warnings: readonly ExtensionInstallWarning[];
}

export type ExtensionInstallAction =
  | { readonly type: 'startFromManualUrl'; readonly url: string }
  | {
      readonly type: 'startFromRegistryEntry';
      readonly registryUrl: string;
      readonly entryName: string;
      readonly manifestUrl: string;
    }
  | {
      readonly type: 'startFromProtocolHandoff';
      readonly rawUrl: string;
      readonly resolvedManifestUrl: string;
    }
  | {
      readonly type: 'manifestFetched';
      readonly manifest: ProviderManifest;
      readonly preview: ExtensionInstallPreview;
      readonly source: ExtensionInstallSource;
      readonly signedDescriptor?: SignedRecipeDescriptor;
    }
  | { readonly type: 'manifestRejected'; readonly error: AppError }
  | { readonly type: 'confirm' }
  | { readonly type: 'cancel' }
  | { readonly type: 'installSucceeded' }
  | { readonly type: 'installFailed'; readonly error: AppError };

export type ExtensionInstallReducer = (
  session: ExtensionInstallSession,
  action: ExtensionInstallAction,
) => ExtensionInstallSession;
