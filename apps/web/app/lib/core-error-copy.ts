import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { i18n } from '@/i18n/runtime';

type ErrorDetails = Readonly<Record<string, string | number | boolean | null>> | undefined;

/**
 * Localized copy for core-produced AppError codes (`@app/extensions` and the
 * manifest/recipe codes its install paths surface). `@app/extensions` keeps
 * the English `message` as the internal fallback; English rendering keeps that
 * exact fallback, while another locale substitutes catalog copy keyed by the
 * stable code. Unknown codes and caller-written messages pass through.
 */
const E = {
  fetchAborted: msg({
    id: 'extensions.coreError.fetch.aborted',
    message: 'The request was cancelled.',
  }),
  fetchFailed: msg({
    id: 'extensions.coreError.fetch.failed',
    message: 'Could not fetch the document.',
  }),
  fetchHttpError: msg({
    id: 'extensions.coreError.fetch.httpError',
    message: 'The server answered with HTTP {status}.',
  }),
  fetchCodeResponse: msg({
    id: 'extensions.coreError.fetch.codeResponse',
    message: 'Refusing a response that looks like executable script.',
  }),
  fetchTimeout: msg({
    id: 'extensions.coreError.fetch.timeout',
    message: 'The request timed out.',
  }),
  fetchBodyTooLarge: msg({
    id: 'extensions.coreError.fetch.bodyTooLarge',
    message: 'The document exceeds {limit} bytes.',
  }),
  fetchInvalidJson: msg({
    id: 'extensions.coreError.fetch.invalidJson',
    message: 'The response was not valid JSON.',
  }),
  unsafeOrigin: msg({
    id: 'extensions.coreError.policy.unsafeOrigin',
    message: 'Manifest URLs must point to a public HTTPS host without credentials.',
  }),
  manifestBadUrl: msg({
    id: 'extensions.coreError.manifest.badUrl',
    message: 'Manifest URL is not a valid URL.',
  }),
  manifestUnsafeScheme: msg({
    id: 'extensions.coreError.manifest.unsafeScheme',
    message: 'Manifest URL must use https.',
  }),
  manifestCodeUrl: msg({
    id: 'extensions.coreError.manifest.codeUrl',
    message: 'Executable code URLs cannot be used as manifest installs in this phase.',
  }),
  providerManifestInvalid: msg({
    id: 'extensions.coreError.provider.manifestInvalid',
    message: 'The provider manifest is not valid.',
  }),
  recipeInvalid: msg({
    id: 'extensions.coreError.recipe.invalid',
    message: 'The recipe is not valid.',
  }),
  recipeUnsupportedVersion: msg({
    id: 'extensions.coreError.recipe.unsupportedVersion',
    message: 'The recipe schema version is not supported.',
  }),
  recipeDocumentTooLarge: msg({
    id: 'extensions.coreError.recipe.documentTooLarge',
    message: 'The recipe document is too large.',
  }),
  recipeDesktopOnly: msg({
    id: 'extensions.coreError.policy.recipeDesktopOnly',
    message: 'Community recipes run on desktop or web; on web they can only make GET requests.',
  }),
  runtimeMismatch: msg({
    id: 'extensions.coreError.policy.runtimeMismatch',
    message: 'This extension does not support this platform.',
  }),
  unsupportedPermission: msg({
    id: 'extensions.coreError.policy.unsupportedPermission',
    message: 'This extension requests a permission the app does not support.',
  }),
  invalidVersion: msg({
    id: 'extensions.coreError.policy.invalidVersion',
    message: 'Compatibility version must use numeric dot-separated segments.',
  }),
  appVersionTooLow: msg({
    id: 'extensions.coreError.policy.appVersionTooLow',
    message: 'This extension requires a newer app version.',
  }),
  appVersionTooHigh: msg({
    id: 'extensions.coreError.policy.appVersionTooHigh',
    message: 'This extension requires an older app version.',
  }),
  protocolBadUrl: msg({
    id: 'extensions.coreError.protocol.badUrl',
    message: 'Pending install URL is not a supported https manifest URL.',
  }),
  registryMissingManifestUrl: msg({
    id: 'extensions.coreError.registry.missingManifestUrl',
    message: 'Registry entry requires a manifest URL.',
  }),
  registryInvalid: msg({
    id: 'extensions.coreError.registry.invalid',
    message: 'The registry document is not valid.',
  }),
  registryExportFailed: msg({
    id: 'extensions.coreError.registry.exportFailed',
    message: 'Could not export installed extensions.',
  }),
  importFailed: msg({
    id: 'extensions.coreError.import.failed',
    message: 'Could not import extensions.',
  }),
  importInvalid: msg({
    id: 'extensions.coreError.import.invalid',
    message: 'The import document is not valid.',
  }),
  importNotExtensionList: msg({
    id: 'extensions.coreError.import.notExtensionList',
    message: 'Only an extension export can install providers.',
  }),
  importUnsupportedVersion: msg({
    id: 'extensions.coreError.import.unsupportedVersion',
    message: 'Extension export version must be 1 or 2.',
  }),
  importProviderSkipped: msg({
    id: 'extensions.coreError.import.providerSkipped',
    message: 'The provider could not be reviewed and will be skipped.',
  }),
  installBadState: msg({
    id: 'extensions.coreError.install.badState',
    message: 'Install must be awaiting confirmation with a resolved manifest.',
  }),
  installReviewChanged: msg({
    id: 'extensions.coreError.install.reviewChanged',
    message: 'The manifest changed after review. Review it again before installing.',
  }),
  installRecipeConflict: msg({
    id: 'extensions.coreError.install.recipeConflict',
    message: 'A provider already uses this ID. Review recipe updates in Install recipe.',
  }),
  providersListFailed: msg({
    id: 'extensions.coreError.providers.listFailed',
    message: 'Could not list installed providers.',
  }),
  providersNotFound: msg({
    id: 'extensions.coreError.providers.notFound',
    message: 'Installed provider not found.',
  }),
  providersManifestIdMismatch: msg({
    id: 'extensions.coreError.providers.manifestIdMismatch',
    message: 'Manifest provider id must match the installed extension id.',
  }),
  providersRecipeUpdateRequiresReview: msg({
    id: 'extensions.coreError.providers.recipeUpdateRequiresReview',
    message: 'Review and update this provider through recipe install.',
  }),
  settingsBadLanguages: msg({
    id: 'extensions.coreError.settings.badLanguages',
    message: 'Enter at least one language for a language list, or choose another language option.',
  }),
  settingsBadRateLimit: msg({
    id: 'extensions.coreError.settings.badRateLimit',
    message: 'Rate limit must be a non-negative number.',
  }),
  settingsRateLimitTooHigh: msg({
    id: 'extensions.coreError.settings.rateLimitTooHigh',
    message: 'Rate limit must be at most {max}.',
  }),
  settingsInvalid: msg({
    id: 'extensions.coreError.settings.invalid',
    message: 'The provider settings are not valid.',
  }),
  settingsUnsupported: msg({
    id: 'extensions.coreError.settings.unsupported',
    message: 'This provider does not support that setting.',
  }),
  installHeld: msg({
    id: 'extensions.coreError.install.held',
    message:
      'This provider is on hold until you keep it or reinstall it from a verified source. Stored chapters stay readable.',
  }),
  installRevoked: msg({
    id: 'extensions.coreError.install.revoked',
    message:
      'This provider is revoked. Stored chapters stay readable; new provider calls are refused.',
  }),
  sourcePaused: msg({
    id: 'extensions.coreError.source.paused',
    message: 'This source is paused for now. Stored chapters stay readable.',
  }),
  sourceCatalogExpired: msg({
    id: 'extensions.coreError.source.catalogExpired',
    message:
      'The source list on this device is out of date. Connect to the internet and sign in to use this source again.',
  }),
  sourceNotPublished: msg({
    id: 'extensions.coreError.source.notPublished',
    message: 'This is not the version MangaVerse published for this source. Try again later.',
  }),
  sourceDesktopOnly: msg({
    id: 'extensions.coreError.source.desktopOnly',
    message: 'This source is available only in the MangaVerse desktop app.',
  }),
  installDecisionNotApplicable: msg({
    id: 'extensions.coreError.install.decisionNotApplicable',
    message: 'This provider is verified or already has this decision.',
  }),
  installLifecycleStoreInvalid: msg({
    id: 'extensions.coreError.install.lifecycleStoreInvalid',
    message: 'The device install decisions are not valid.',
  }),
  installLifecycleStoreFailed: msg({
    id: 'extensions.coreError.install.lifecycleStoreFailed',
    message: 'Could not access the device install decisions.',
  }),
  installReinstallSubstitution: msg({
    id: 'extensions.coreError.install.reinstallSubstitution',
    message: 'This recipe is for a different provider. Reinstall must replace the same provider.',
  }),
  installReinstallUnsigned: msg({
    id: 'extensions.coreError.install.reinstallUnsigned',
    message: 'Reinstall needs a signed recipe that passes publisher verification.',
  }),
  recipeChecksumChanged: msg({
    id: 'extensions.coreError.recipe.checksumChanged',
    message: 'The recipe changed after review. Review it again before installing.',
  }),
  recipeIdConflict: msg({
    id: 'extensions.coreError.recipe.idConflict',
    message: 'A provider already uses this ID.',
  }),
  recipePreviousInvalid: msg({
    id: 'extensions.coreError.recipe.previousInvalid',
    message: 'The installed recipe is no longer valid, so it cannot be updated safely.',
  }),
  recipeInvalidStored: msg({
    id: 'extensions.coreError.recipe.invalidStored',
    message: 'The stored recipe no longer matches its install record. Review and reinstall it.',
  }),
  dbStaleReview: msg({
    id: 'extensions.coreError.db.staleReview',
    message: 'The installed provider changed. Review the recipe again before installing.',
  }),
  updateNotInstalled: msg({
    id: 'extensions.coreError.update.notInstalled',
    message: 'Provider is not installed.',
  }),
  updateNotNewer: msg({
    id: 'extensions.coreError.update.notNewer',
    message: 'Remote manifest is not a newer valid version.',
  }),
  updateReviewChanged: msg({
    id: 'extensions.coreError.update.reviewChanged',
    message: 'The update changed or was not reviewed. Check for updates again.',
  }),
  publisherKeyInvalid: msg({
    id: 'extensions.coreError.catalog.publisherKeyInvalid',
    message:
      'The publisher key is not valid. Enter bounded identifiers and canonical base64url for a 32-byte Ed25519 public key; public keys only.',
  }),
  publisherKeyPrivate: msg({
    id: 'extensions.coreError.catalog.publisherKeyPrivate',
    message: 'Private key material is never accepted or stored. Enter only a publisher public key.',
  }),
  publisherKeyUnknownField: msg({
    id: 'extensions.coreError.catalog.publisherKeyUnknownField',
    message: 'Only publisherId, keyId and publicKey are accepted; unknown fields are refused.',
  }),
  keySubstitution: msg({
    id: 'extensions.coreError.catalog.keySubstitution',
    message:
      'The publisher key does not match the trusted key. Possible key substitution (man-in-the-middle); the key was refused.',
  }),
  keyRevoked: msg({
    id: 'extensions.coreError.catalog.keyRevoked',
    message: 'The publisher key has been revoked.',
  }),
  keyFingerprintMismatch: msg({
    id: 'extensions.coreError.catalog.keyFingerprintMismatch',
    message: 'The confirmed fingerprint does not match the presented publisher key.',
  }),
  keyConflict: msg({
    id: 'extensions.coreError.catalog.keyConflict',
    message: 'Conflicting records use one publisher key id.',
  }),
  keyUnknown: msg({
    id: 'extensions.coreError.catalog.keyUnknown',
    message: 'The descriptor key id is not trusted.',
  }),
  keyNotYetValid: msg({
    id: 'extensions.coreError.catalog.keyNotYetValid',
    message: 'The publisher key is not yet valid.',
  }),
  keyExpired: msg({
    id: 'extensions.coreError.catalog.keyExpired',
    message: 'The publisher key has expired.',
  }),
  keyPublisherMismatch: msg({
    id: 'extensions.coreError.catalog.keyPublisherMismatch',
    message: 'The signing key does not belong to the descriptor publisher.',
  }),
  keyRotationInvalid: msg({
    id: 'extensions.coreError.catalog.keyRotationInvalid',
    message: 'The publisher key rotation chain is not valid.',
  }),
  trustRootInvalid: msg({
    id: 'extensions.coreError.catalog.trustRootInvalid',
    message: 'The publisher trust root is not valid.',
  }),
  trustStateInvalid: msg({
    id: 'extensions.coreError.catalog.trustStateInvalid',
    message: 'Stored catalog trust state is invalid; signed installs remain refused.',
  }),
  trustStoreFailed: msg({
    id: 'extensions.coreError.catalog.trustStoreFailed',
    message: 'Could not access the device catalog trust state.',
  }),
  signatureRequired: msg({
    id: 'extensions.coreError.catalog.signatureRequired',
    message: 'A signed descriptor requires a publisher signature.',
  }),
  descriptorInvalid: msg({
    id: 'extensions.coreError.catalog.descriptorInvalid',
    message: 'The signed descriptor is not valid.',
  }),
  descriptorExpired: msg({
    id: 'extensions.coreError.catalog.descriptorExpired',
    message: 'The descriptor has expired.',
  }),
  descriptorNotYetValid: msg({
    id: 'extensions.coreError.catalog.descriptorNotYetValid',
    message: 'The descriptor is not yet valid.',
  }),
  digestRevoked: msg({
    id: 'extensions.coreError.catalog.digestRevoked',
    message: 'This descriptor digest has been revoked.',
  }),
  signatureInvalid: msg({
    id: 'extensions.coreError.catalog.signatureInvalid',
    message: 'The descriptor signature is invalid for this publisher key.',
  }),
  cryptoUnsupported: msg({
    id: 'extensions.coreError.catalog.cryptoUnsupported',
    message: 'Publisher key verification is not supported by this runtime.',
  }),
  revisionRollback: msg({
    id: 'extensions.coreError.catalog.revisionRollback',
    message: 'A newer descriptor revision is already accepted for this publisher and provider.',
  }),
  revisionConflict: msg({
    id: 'extensions.coreError.catalog.revisionConflict',
    message: 'A different descriptor digest already uses this revision.',
  }),
  artifactRequired: msg({
    id: 'extensions.coreError.catalog.artifactRequired',
    message: 'A signed descriptor needs its recipe artifact or its artifact URL.',
  }),
  artifactMismatch: msg({
    id: 'extensions.coreError.catalog.artifactMismatch',
    message: 'The document does not match its signed descriptor.',
  }),
  artifactDigestMismatch: msg({
    id: 'extensions.coreError.catalog.artifactDigestMismatch',
    message: 'The recipe artifact does not match the signed descriptor digest.',
  }),
  hostVersionInvalid: msg({
    id: 'extensions.coreError.catalog.hostVersionInvalid',
    message: 'The host version cannot verify this signed descriptor minimum version.',
  }),
  hostTooOld: msg({
    id: 'extensions.coreError.catalog.hostTooOld',
    message: 'This signed descriptor requires a newer app version.',
  }),
  logsFailure: msg({
    id: 'extensions.coreError.logs.failure',
    message: 'Provider operation failed.',
  }),
} as const satisfies Record<string, MessageDescriptor>;

const CORE_ERROR_DESCRIPTORS: Readonly<Record<string, MessageDescriptor>> = {
  'extensions.core.fetch.aborted': E.fetchAborted,
  'extensions.core.fetch.failed': E.fetchFailed,
  'extensions.core.fetch.http_error': E.fetchHttpError,
  'extensions.core.fetch.code_response': E.fetchCodeResponse,
  'extensions.core.fetch.timeout': E.fetchTimeout,
  'extensions.core.fetch.body_too_large': E.fetchBodyTooLarge,
  'extensions.core.fetch.invalid_json': E.fetchInvalidJson,
  'extensions.core.policy.unsafe_origin': E.unsafeOrigin,
  'extensions.sdk.manifest.bad_url': E.manifestBadUrl,
  'extensions.sdk.manifest.unsafe_scheme': E.manifestUnsafeScheme,
  'extensions.sdk.manifest.code_url': E.manifestCodeUrl,
  'provider.manifest.invalid': E.providerManifestInvalid,
  'extensions.recipe.invalid': E.recipeInvalid,
  'extensions.recipe.unsupported_version': E.recipeUnsupportedVersion,
  'extensions.recipe.document_too_large': E.recipeDocumentTooLarge,
  'extensions.core.policy.recipe_desktop_only': E.recipeDesktopOnly,
  'extensions.core.policy.runtime_mismatch': E.runtimeMismatch,
  'extensions.core.policy.unsupported_permission': E.unsupportedPermission,
  'extensions.core.policy.invalid_version': E.invalidVersion,
  'extensions.core.policy.app_version_too_low': E.appVersionTooLow,
  'extensions.core.policy.app_version_too_high': E.appVersionTooHigh,
  'extensions.core.protocol.bad_url': E.protocolBadUrl,
  'extensions.core.registry.missing_manifest_url': E.registryMissingManifestUrl,
  'extensions.core.registry.invalid': E.registryInvalid,
  'extensions.core.registry.export_failed': E.registryExportFailed,
  'extensions.core.import.failed': E.importFailed,
  'extensions.core.import.invalid': E.importInvalid,
  'extensions.core.import.not_extension_list': E.importNotExtensionList,
  'extensions.core.import.unsupported_version': E.importUnsupportedVersion,
  'extensions.core.import.provider_skipped': E.importProviderSkipped,
  'extensions.core.install.bad_state': E.installBadState,
  'extensions.core.install.review_changed': E.installReviewChanged,
  'extensions.core.install.recipe_conflict': E.installRecipeConflict,
  'extensions.core.providers.list_failed': E.providersListFailed,
  'extensions.core.providers.not_found': E.providersNotFound,
  'extensions.core.providers.manifest_id_mismatch': E.providersManifestIdMismatch,
  'extensions.core.providers.recipe_update_requires_review': E.providersRecipeUpdateRequiresReview,
  'extensions.core.settings.bad_languages': E.settingsBadLanguages,
  'extensions.core.settings.bad_rate_limit': E.settingsBadRateLimit,
  'extensions.core.settings.invalid': E.settingsInvalid,
  'extensions.core.settings.unsupported': E.settingsUnsupported,
  'extensions.install.held': E.installHeld,
  'extensions.install.revoked': E.installRevoked,
  'extensions.source.paused': E.sourcePaused,
  'extensions.source.catalog_expired': E.sourceCatalogExpired,
  'extensions.source.not_published': E.sourceNotPublished,
  'extensions.recipe.desktop_only': E.sourceDesktopOnly,
  'extensions.install.decision_not_applicable': E.installDecisionNotApplicable,
  'extensions.install.lifecycle_store_invalid': E.installLifecycleStoreInvalid,
  'extensions.install.lifecycle_store_failed': E.installLifecycleStoreFailed,
  'extensions.install.reinstall_substitution': E.installReinstallSubstitution,
  'extensions.install.reinstall_unsigned': E.installReinstallUnsigned,
  'extensions.recipe.install.checksum_changed': E.recipeChecksumChanged,
  'extensions.recipe.install.id_conflict': E.recipeIdConflict,
  'extensions.recipe.install.previous_invalid': E.recipePreviousInvalid,
  'extensions.recipe.install.invalid_stored_recipe': E.recipeInvalidStored,
  'db.extensions.stale_review': E.dbStaleReview,
  'extensions.update.not_installed': E.updateNotInstalled,
  'extensions.update.not_newer': E.updateNotNewer,
  'extensions.update.review_changed': E.updateReviewChanged,
  'extensions.catalog.publisher_key_invalid': E.publisherKeyInvalid,
  'extensions.catalog.key_substitution': E.keySubstitution,
  'extensions.catalog.key_revoked': E.keyRevoked,
  'extensions.catalog.key_fingerprint_mismatch': E.keyFingerprintMismatch,
  'extensions.catalog.key_conflict': E.keyConflict,
  'extensions.catalog.key_unknown': E.keyUnknown,
  'extensions.catalog.key_not_yet_valid': E.keyNotYetValid,
  'extensions.catalog.key_expired': E.keyExpired,
  'extensions.catalog.key_publisher_mismatch': E.keyPublisherMismatch,
  'extensions.catalog.key_rotation_invalid': E.keyRotationInvalid,
  'extensions.catalog.trust_root_invalid': E.trustRootInvalid,
  'extensions.catalog.trust_state_invalid': E.trustStateInvalid,
  'extensions.catalog.trust_store_failed': E.trustStoreFailed,
  'extensions.catalog.signature_required': E.signatureRequired,
  'extensions.catalog.descriptor_invalid': E.descriptorInvalid,
  'extensions.catalog.descriptor_expired': E.descriptorExpired,
  'extensions.catalog.descriptor_not_yet_valid': E.descriptorNotYetValid,
  'extensions.catalog.digest_revoked': E.digestRevoked,
  'extensions.catalog.signature_invalid': E.signatureInvalid,
  'extensions.catalog.crypto_unsupported': E.cryptoUnsupported,
  'extensions.catalog.revision_rollback': E.revisionRollback,
  'extensions.catalog.revision_conflict': E.revisionConflict,
  'extensions.catalog.artifact_required': E.artifactRequired,
  'extensions.catalog.artifact_mismatch': E.artifactMismatch,
  'extensions.catalog.artifact_digest_mismatch': E.artifactDigestMismatch,
  'extensions.catalog.host_version_invalid': E.hostVersionInvalid,
  'extensions.catalog.host_too_old': E.hostTooOld,
  'extensions.logs.failure': E.logsFailure,
};

/** Codes whose descriptor varies by a structured `details` marker. */
function specialDescriptor(code: string, details: ErrorDetails): MessageDescriptor | undefined {
  if (code === 'extensions.core.settings.bad_rate_limit' && details?.['reason'] === 'too_high') {
    return E.settingsRateLimitTooHigh;
  }
  if (code === 'extensions.catalog.publisher_key_invalid') {
    if (details?.['reason'] === 'private_key_material') return E.publisherKeyPrivate;
    if (details?.['reason'] === 'unknown_field') return E.publisherKeyUnknownField;
  }
  return undefined;
}

function paramsFor(code: string, details: ErrorDetails): Record<string, unknown> | undefined {
  if (details === undefined) return undefined;
  if (code === 'extensions.core.fetch.http_error') {
    return details['status'] === undefined ? undefined : { status: details['status'] };
  }
  if (code === 'extensions.core.fetch.body_too_large') {
    return details['limit'] === undefined ? undefined : { limit: details['limit'] };
  }
  if (code === 'extensions.core.settings.bad_rate_limit' && details['reason'] === 'too_high') {
    return details['max'] === undefined ? undefined : { max: details['max'] };
  }
  return undefined;
}

/**
 * The localized text for a core-owned AppError, or the core English fallback
 * when the code is unknown or the active locale is English. Never returns a
 * raw code.
 */
export function coreErrorMessage(
  code: string,
  fallbackMessage: string,
  details?: ErrorDetails,
): string {
  if (i18n.locale === 'en') return fallbackMessage;
  const descriptor = specialDescriptor(code, details) ?? CORE_ERROR_DESCRIPTORS[code];
  if (descriptor === undefined) return fallbackMessage;
  const params = paramsFor(code, details);
  if (params === undefined) return i18n._(descriptor);
  return (
    i18n._ as unknown as (descriptor: MessageDescriptor, values?: Record<string, unknown>) => string
  )(descriptor, params);
}
