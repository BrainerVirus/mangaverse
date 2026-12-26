export type {
  ExtensionInstallAction,
  ExtensionInstallPreview,
  ExtensionInstallReducer,
  ExtensionInstallSession,
  ExtensionInstallSource,
  ExtensionInstallStep,
} from './install-types.js';
export {
  buildInstallPreview,
  createExtensionInstallSession,
  transitionExtensionInstall,
} from './install-session.js';
export { fetchAndValidateManifestFromUrl, fetchManifestFromUrl } from './manifest-fetch.js';
export type { ExtensionFetchEnvironment } from './manifest-fetch.js';
export {
  prepareManualExtensionInstall,
  prepareProtocolExtensionInstall,
  prepareRegistryExtensionInstall,
} from './prepare-install.js';
export type { RegistryProviderEntry } from './prepare-install.js';
export type { ExtensionInstallPolicy } from './install-policy.js';
export { desktopOnlyError, validateManifestInstallPolicy } from './install-policy.js';
export { confirmExtensionInstall } from './confirm-install.js';
export type { ExtensionCoreDependencies } from './confirm-install.js';
export {
  confirmExtensionImport,
  exportExtensionRegistryData,
  fetchExtensionImportDocumentFromUrl,
  fetchExtensionRegistryDocumentFromUrl,
  importExtensionRegistry,
  parseExtensionImportDocument,
  parseExtensionRegistryDocument,
  prepareExtensionImport,
  verifyExtensionImportPreview,
} from './registry-import.js';
export type {
  ExtensionImportKind,
  ExtensionImportPreview,
  ExtensionListImportPreparation,
  ExtensionListImportResult,
  ExtensionListImportSession,
  ExtensionListProviderEntry,
  ExtensionRegistryExport,
  ExtensionRegistryExportEntry,
  ExtensionRegistryImportDocument,
  ExtensionRegistryImportResult,
} from './registry-import.js';
export {
  disableInstalledProvider,
  enableInstalledProvider,
  listInstalledProviders,
  markProviderBroken,
  markProviderUnavailable,
  uninstallInstalledProvider,
  updateInstalledProviderManifest,
} from './providers-ops.js';
export { getProviderSettings, saveProviderSettings } from './settings-persistence.js';
export type { ExtensionSettingsDependencies } from './settings-persistence.js';
export { buildCapabilityDisplay, buildPermissionDisplay } from './display.js';
export type { CapabilityDisplayRow, PermissionDisplayRow } from './display.js';
export { validateProviderSettings } from './settings.js';
export type { ProviderSettingsValues } from './settings.js';
export {
  clearProviderActivity,
  getProviderActivitySummary,
  listProviderActivity,
  recordExtensionLog,
  recordProviderFailure,
  resetExtensionLogThrottle,
  sanitizeLogDetails,
  sanitizeLogMessage,
} from './extension-logs.js';
export type {
  ExtensionLogCounts,
  ExtensionLogEntry,
  ExtensionLogInput,
  ExtensionLogLevel,
  ProviderActivitySummary,
  ProviderOperation,
} from './extension-logs.js';
export {
  SOURCE_STATUS_SETTING_KEY,
  isSourceBroken,
  loadSourceStatuses,
  recordConnection,
  recordSourceFailure,
  recordSourceSuccess,
} from './source-status.js';
export type { SourceFailureInput, SourceStatus, SourceStatuses } from './source-status.js';
export { parseSemver, compareSemver, runProviderHealthCheck } from './health-check.js';
export type {
  ProviderHealthCheckDependencies,
  ProviderHealthCheckItem,
  ProviderHealthCheckReasonCode,
  ProviderHealthCheckReasonParams,
  ProviderHealthCheckReport,
  ProviderHealthCheckStatus,
  ProviderHealthStatus,
} from './health-check.js';
export {
  applyProviderUpdate,
  checkAllProviderUpdates,
  checkProviderUpdate,
  compareInstalledWithCatalog,
} from './update-check.js';
export { buildRecipeTransportPolicy } from './recipe-transport.js';
export type {
  ProviderUpdateCheck,
  ProviderUpdateDependencies,
  ProviderUpdateAdditions,
  ProviderUpdateReviewReason,
  ProviderUpdateStatus,
} from './update-check.js';
export {
  RECIPE_DEFAULT_RATE_LIMIT_RPM,
  buildRecipeUpdateDiff,
  canonicalRecipeJson,
  recipeCapabilityKey,
  recipeChecksum,
  recipeToManifest,
} from './recipe-manifest.js';
export type { RecipeUpdateDiff } from './recipe-manifest.js';
export {
  confirmRecipeInstall,
  checkInstalledRecipe,
  installedRecipe,
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
} from './recipe-install.js';
export {
  INSTALL_LIFECYCLE_SETTING_KEY,
  checkReinstallReview,
  classifyInstall,
  declineUnverifiedInstall,
  holdUnverifiedInstall,
  loadInstallLifecycles,
  loadUninstallIntentProviderIds,
  toProviderTrustSummary,
  clearUninstallIntent,
} from './install-lifecycle.js';
export type { InstallLifecycle, InstallTrustClass } from './install-lifecycle.js';
export type {
  RecipeInstallAuthenticity,
  RecipeInstallDependencies,
  RecipeInstallInput,
  RecipeInstallReview,
} from './recipe-install.js';

export {
  OFFICIAL_CATALOG_TRUST_ROOT,
  REFERENCE_PUBLISHER_ID,
  REFERENCE_PUBLISHER_KEY_ID,
  REFERENCE_PUBLISHER_PUBLIC_KEY,
} from './catalog-trust.js';
export {
  CATALOG_TRUST_STATE_SETTING_KEY,
  loadCatalogTrustState,
  pinCustomPublisherKey,
  saveCatalogTrustState,
  trustCustomPublisherKey,
} from './catalog-trust-store.js';
export { previewManualPublisherKey, trustManualPublisherKey } from './manual-publisher-key.js';
export type {
  ManualPublisherKeyPreview,
  PreviewManualPublisherKeyOptions,
  TrustManualPublisherKeyInput,
} from './manual-publisher-key.js';
export type {
  PinCustomPublisherKeyInput,
  TrustCustomPublisherKeyInput,
} from './catalog-trust-store.js';
export {
  CATALOG_TRUST_FORMAT_VERSION,
  DESCRIPTOR_FORMAT_VERSION,
  DESCRIPTOR_SIGNING_DOMAIN,
  KEY_ROTATION_SIGNING_DOMAIN,
  PUBLISHER_KEY_FINGERPRINT_DOMAIN,
  catalogKeyPinId,
  catalogKeyPinSchema,
  catalogTrustRootSchema,
  catalogTrustStateSchema,
  displayPublisherKeyFingerprint,
  emptyCatalogTrustState,
  keyRotationSigningText,
  manualPublisherKeyInputSchema,
  parseManualPublisherKeyInput,
  parseSignedRecipeDescriptor,
  publisherKeyFingerprint,
  publisherKeyFingerprintBytes,
  publisherKeyFingerprintText,
  publisherKeyRecordSchema,
  signedRecipeDescriptorSchema,
  validateCatalogTrustRoot,
  validateCatalogTrustState,
  verifyDescriptorAgainstRecipe,
  verifyEd25519Signature,
  verifyPresentedPublisherKey,
  verifySignedRecipeDescriptor,
} from './registry-signatures.js';
export type {
  CatalogKeyPin,
  CatalogRegistryTrust,
  CatalogRevisionRecord,
  CatalogTrustRoot,
  CatalogTrustState,
  CatalogVerificationOptions,
  KeyRotationStatement,
  ManualPublisherKeyInput,
  PresentedPublisherKeyCheck,
  PublisherKeyRecord,
  PublisherKeyTrustInfo,
  PublisherKeyTrustStatus,
  SignedRecipeDescriptor,
  VerifiedRecipeDescriptor,
} from './registry-signatures.js';
export type { ExtensionTrustDependencies, RegistryEntryVerification } from './prepare-install.js';
export { verifyExtensionRegistryEntries } from './registry-import.js';
export {
  SOURCE_CATALOG_FORMAT_VERSION,
  SOURCE_CATALOG_ID,
  SOURCE_CATALOG_MAX_BYTES,
  SOURCE_CATALOG_PUBLIC_KEYS,
  SOURCE_CATALOG_SIGNING_DOMAIN,
  SOURCE_CATALOG_SNAPSHOT_SETTING_KEY,
  loadSourceCatalog,
  refreshSourceCatalog,
  sealSourceCatalog,
  sourceCatalogSigningText,
  verifySourceCatalog,
} from './catalog/index.js';
export type {
  CatalogSource,
  LocalizedText,
  RejectedCatalogSource,
  SourceCatalogChannel,
  SourceCatalogFloor,
  SourceCatalogKeys,
  SourceCatalogPublicKey,
  SourceCatalogRefreshOptions,
  SourceCatalogRefreshOutcome,
  SourceCatalogSnapshot,
  SourceCatalogStoreOptions,
  SourceCatalogVerificationOptions,
  SourceWebRelease,
  VerifiedCatalogSource,
  VerifiedSourceCatalog,
} from './catalog/index.js';
