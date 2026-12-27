export {
  ExtensionsPage,
  DEFAULT_EXTENSIONS_PAGE_LABELS,
  type ExtensionsUpdateState,
  type ExtensionsUpdateCheckSummary,
  type ExtensionsPageLabels,
  type ExtensionsPageProps,
} from './components/ExtensionsPage.js';
export { UpdateReviewList } from './components/UpdateReviewList.js';
export {
  ContentFlagsGrid,
  DEFAULT_CONTENT_FLAGS_GRID_LABELS,
  type ContentFlagsGridLabels,
} from './components/ContentFlagsGrid.js';
export {
  KeyTrustPrompt,
  DEFAULT_KEY_TRUST_PROMPT_LABELS,
  type KeyTrustPromptLabels,
} from './components/KeyTrustPrompt.js';
export {
  ProviderTrustBadge,
  ProviderTrustNotice,
  DEFAULT_PROVIDER_TRUST_BADGE_LABELS,
  DEFAULT_PROVIDER_TRUST_NOTICE_LABELS,
  type ProviderTrustBadgeLabels,
  type ProviderTrustNoticeLabels,
} from './components/ProviderTrustNotice.js';
export {
  ProviderDetailPage,
  DEFAULT_PROVIDER_DETAIL_PAGE_LABELS,
  type ProviderDetailPageLabels,
  type ProviderDetailPageProps,
  type ProviderActivityState,
  type ProviderHealthState,
  type ProviderUpdateState,
  type ProviderAffectedTitle,
  type ProviderAffectedTitleStatus,
  type ProviderAffectedTitlesState,
  type ActivityLevelFilter,
} from './components/ProviderDetailPage.js';
export {
  ProviderSettingsForm,
  DEFAULT_PROVIDER_SETTINGS_FORM_LABELS,
  type ContentRatingOption,
  type ProviderSettingsFormLabels,
  type ProviderSettingsFormProps,
} from './components/ProviderSettingsForm.js';
export {
  RegistryImportDialog,
  DEFAULT_REGISTRY_IMPORT_DIALOG_LABELS,
  type RegistryImportDialogLabels,
  type RegistryImportDialogProps,
} from './components/RegistryImportDialog.js';
export {
  InstallProviderDialog,
  DEFAULT_INSTALL_PREVIEW_LABELS,
  DEFAULT_INSTALL_PROVIDER_DIALOG_LABELS,
  type InstallPreviewLabels,
  type InstallProviderDialogLabels,
  type InstallProviderDialogProps,
} from './components/InstallProviderDialog.js';
export {
  RecipeInstallDialog,
  DEFAULT_RECIPE_INSTALL_DIALOG_LABELS,
  type RecipeContentFlag,
  type RecipeInstallDialogLabels,
  type RecipeInstallDialogProps,
} from './components/RecipeInstallDialog.js';
export {
  ManualPublisherKeyDialog,
  DEFAULT_MANUAL_PUBLISHER_KEY_DIALOG_LABELS,
  type ManualPublisherKeyDialogLabels,
  type ManualPublisherKeyDialogProps,
} from './components/ManualPublisherKeyDialog.js';
export { fetchExtensionsPage, demoInstallMetadata } from './fetch-extensions-page.js';
export { fetchProviderDetail } from './fetch-provider-detail.js';
export { fetchProviderUiInfo, type ProviderUiInfo } from './fetch-provider-ui-info.js';
export {
  applyExplicitContentGate,
  loadProviderSettings,
  updateProviderSettings,
} from './provider-settings.js';
export {
  draftFromSettings,
  emptyProviderSettingsDraft,
  hasEditableProviderSettings,
  providerSettingsSelectionPreview,
  providerSettingsSupport,
  settingsFromDraft,
} from './settings-draft.js';
export type { ProviderSettingsDraft, ProviderSettingsSupportView } from './settings-draft.js';
export {
  declineUnverifiedProvider,
  holdUnverifiedProvider,
  removeProvider,
  setProviderEnabled,
} from './provider-actions.js';
export {
  clearProviderActivity,
  fetchProviderActivity,
  fetchProviderActivitySummary,
  type ExtensionLogCounts,
  type ExtensionLogEntry,
  type ExtensionLogLevel,
  type ProviderActivitySummary,
} from './provider-activity.js';
export {
  isSourceBroken,
  loadSourceStatuses,
  recordConnection,
  recordProviderFailure,
  recordSourceFailure,
  recordSourceSuccess,
  type SourceFailureInput,
  type SourceStatus,
  type SourceStatuses,
} from './core/index.js';
export {
  applyProviderUpdate,
  checkAllProviderUpdates,
  checkProviderUpdate,
  runProviderHealthCheck,
  type ProviderHealthCheckItem,
  type ProviderHealthCheckReport,
  type ProviderHealthCheckStatus,
  type ProviderHealthStatus,
  type ProviderUpdateCheck,
  type ProviderUpdateAdditions,
  type ProviderUpdateReviewReason,
  type ProviderUpdateStatus,
} from './core/index.js';
export {
  confirmProviderInstall,
  createExtensionInstallSession,
  prepareManualProviderInstall,
  transitionExtensionInstall,
} from './install-provider.js';
export type { ExtensionInstallSession } from './install-provider.js';
export {
  confirmRecipeInstall,
  installedRecipe,
  markProviderUnavailable,
  prepareRecipeInstall,
  prepareRecipeInstallFromUrl,
  RECIPE_DEFAULT_RATE_LIMIT_RPM,
  recipeChecksum,
  checkReinstallReview,
  loadInstallLifecycles,
  type InstallLifecycle,
  type RecipeInstallReview,
} from './core/index.js';
export {
  createRecipeProvider,
  isRecipeStructuralFailure,
  recipeDiscoverGenres,
  recipeDiscoverSections,
  type CreateRecipeProviderOptions,
} from './recipe-provider.js';
export {
  createRecipeRuntimeHost,
  type RecipeRunEvent,
  type RecipeRuntimeHost,
  type RecipeRuntimeHostOptions,
  type RecipeWorkerFactory,
  type RecipeWorkerTransport,
} from './recipe-runtime-host.js';
export type {
  RecipeRuntimeInstallation,
  RecipeRuntimePort,
  RecipeRuntimeRunContext,
} from './recipe-runtime.js';
export {
  createRecipeIdentityMapping,
  parseRecipeAppMangaId,
  toRecipeAppMangaId,
  type RecipeIdentityMapping,
} from './recipe-identity.js';
export { extensionsQueryKeys } from './query-keys.js';
export type {
  ExtensionsPageData,
  InstalledProviderSummary,
  ProviderDetailData,
  ProviderTrustSummary,
  ProviderUnreachableCauses,
} from './types.js';
export { downloadJson } from './download-json.js';
export {
  confirmExtensionImport,
  exportExtensionRegistryData,
  fetchExtensionImportDocumentFromUrl,
  fetchExtensionRegistryDocumentFromUrl,
  importExtensionRegistry,
  parseExtensionImportDocument,
  parseExtensionRegistryDocument,
  pinCustomPublisherKey,
  prepareExtensionImport,
  previewManualPublisherKey,
  trustCustomPublisherKey,
  trustManualPublisherKey,
  verifyExtensionImportPreview,
} from './core/index.js';
export type {
  ExtensionImportPreview,
  ExtensionListImportPreparation,
  ExtensionListImportResult,
  ExtensionListProviderEntry,
  ExtensionRegistryExport,
  ExtensionRegistryImportResult,
  ManualPublisherKeyInput,
  ManualPublisherKeyPreview,
  PublisherKeyTrustInfo,
} from './core/index.js';
