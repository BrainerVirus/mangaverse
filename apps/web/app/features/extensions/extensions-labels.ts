import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { NetworkCause } from '@app/shared';
import type {
  ContentFlagsGridLabels,
  ExtensionsPageLabels,
  InstallPreviewLabels,
  InstallProviderDialogLabels,
  KeyTrustPromptLabels,
  ManualPublisherKeyDialogLabels,
  ProviderDetailPageLabels,
  ProviderSettingsFormLabels,
  ProviderTrustBadgeLabels,
  ProviderTrustNoticeLabels,
  RecipeContentFlag,
  RecipeInstallDialogLabels,
  RegistryImportDialogLabels,
} from '@app/extensions';
import {
  extensionActivityMessage,
  extensionCapabilityLabel,
  extensionHealthCheckLabel,
  extensionHealthCheckReason,
  extensionPermissionDescription,
  extensionPermissionLabel,
  extensionWarningText,
} from './extensions-data-copy.js';
import { localized } from '@/lib/localized-text';

// Shared design-system chrome copy; these ids already exist in the catalog.
const CLOSE = msg({ id: 'chrome.close', message: 'Close' });
const RETRY = msg({ id: 'state.error.retry', message: 'Retry' });
// Shared design-system list announcement copy; these ids already exist in the catalog.
const LIST_LOADING = msg({ id: 'chrome.listAnnouncements.loading', message: 'Loading' });
const LIST_NO_RESULTS = msg({ id: 'chrome.listAnnouncements.noResults', message: 'No results' });
const LIST_RESULTS = msg({
  id: 'chrome.listAnnouncements.results',
  message: '{count, plural, one {# result} other {# results}}',
});
const LIST_REMOVED = msg({ id: 'chrome.listAnnouncements.removed', message: '{label} removed' });
const EMPTY_NO_PROVIDER_TITLE = msg({
  id: 'state.empty.noProvider.title',
  message: 'No provider installed',
});
const EMPTY_NO_PROVIDER_DESCRIPTION = msg({
  id: 'state.empty.noProvider.description',
  message: 'Install a provider to start discovering and reading manga.',
});
const EMPTY_PROVIDER_NOT_FOUND_TITLE = msg({
  id: 'state.empty.providerNotFound.title',
  message: 'Provider not found',
});
const EMPTY_PROVIDER_NOT_FOUND_DESCRIPTION = msg({
  id: 'state.empty.providerNotFound.description',
  message:
    'This provider is not installed on this device. It may have been removed, or the link is wrong.',
});

/**
 * Extensions package copy as catalog descriptors. `@app/extensions` keeps its
 * English defaults and has no Lingui dependency; the web wrappers resolve this
 * table once per locale and pass each component's `labels` prop. Every status,
 * health, trust and level choice is keyed by its stored code, never by English
 * display text.
 */
const D = {
  // Shared labels used by more than one extension surface.
  cancel: msg({ id: 'extensions.shared.cancel', message: 'Cancel' }),
  version: msg({ id: 'extensions.shared.version', message: 'Version' }),
  publisher: msg({ id: 'extensions.shared.publisher', message: 'Publisher' }),
  languages: msg({ id: 'extensions.shared.languages', message: 'Languages' }),
  capabilities: msg({ id: 'extensions.shared.capabilities', message: 'Capabilities' }),
  contentFlags: msg({ id: 'extensions.shared.contentFlags', message: 'Content flags' }),
  noneDeclared: msg({ id: 'extensions.shared.noneDeclared', message: 'None declared' }),
  source: msg({ id: 'extensions.shared.source', message: 'Source' }),
  signature: msg({ id: 'extensions.shared.signature', message: 'Signature' }),
  permissions: msg({ id: 'extensions.shared.permissions', message: 'Permissions' }),
  networkDomains: msg({ id: 'extensions.shared.networkDomains', message: 'Network domains' }),
  unknown: msg({ id: 'extensions.shared.unknown', message: 'Unknown' }),
  installedProviders: msg({
    id: 'extensions.shared.installedProviders',
    message: 'Installed providers',
  }),
  platforms: msg({ id: 'extensions.shared.platforms', message: 'Platforms' }),
  recipe: msg({ id: 'extensions.shared.recipe', message: 'Recipe' }),
  enabled: msg({ id: 'extensions.shared.enabled', message: 'Enabled' }),
  disabled: msg({ id: 'extensions.shared.disabled', message: 'Disabled' }),
  disableProvider: msg({ id: 'extensions.shared.disableProvider', message: 'Disable provider' }),
  enableProvider: msg({ id: 'extensions.shared.enableProvider', message: 'Enable provider' }),
  viewSource: msg({ id: 'extensions.shared.viewSource', message: 'View source' }),
  unverified: msg({ id: 'extensions.shared.unverified', message: 'Unverified' }),
  updates: msg({ id: 'extensions.shared.updates', message: 'Updates' }),
  manifestUrl: msg({ id: 'extensions.shared.manifestUrl', message: 'Manifest URL' }),
  loading: msg({ id: 'extensions.shared.loading', message: 'Loading…' }),
  load: msg({ id: 'extensions.shared.load', message: 'Load' }),
  confirmInstall: msg({ id: 'extensions.shared.confirmInstall', message: 'Confirm install' }),
  trustPublisherKey: msg({
    id: 'extensions.shared.trustPublisherKey',
    message: 'Trust a publisher key',
  }),
  official: msg({ id: 'extensions.shared.official', message: 'Official' }),

  // Shared health badge copy keyed by stored health code.
  healthOk: msg({ id: 'extensions.shared.health.ok', message: 'Healthy' }),
  healthDegraded: msg({ id: 'extensions.shared.health.degraded', message: 'Degraded' }),
  healthBroken: msg({ id: 'extensions.shared.health.broken', message: 'Broken' }),
  healthUnknown: msg({ id: 'extensions.shared.health.unknown', message: 'Unknown' }),

  // Content flags grid.
  flagsNsfw: msg({ id: 'extensions.flags.nsfw', message: 'NSFW' }),
  flagsSuggestive: msg({ id: 'extensions.flags.suggestive', message: 'Suggestive' }),
  flagsViolence: msg({ id: 'extensions.flags.violence', message: 'Violence' }),
  flagsYes: msg({ id: 'extensions.flags.yes', message: 'Yes' }),
  flagsNo: msg({ id: 'extensions.flags.no', message: 'No' }),

  // Publisher key trust prompt.
  keyTrustHeading: msg({
    id: 'extensions.keyTrust.heading',
    message: 'Publisher key verification',
  }),
  keyTrustStatusTrusted: msg({ id: 'extensions.keyTrust.status.trusted', message: 'Trusted' }),
  keyTrustStatusFirstUseRecorded: msg({
    id: 'extensions.keyTrust.status.firstUseRecorded',
    message: 'First use (unverified)',
  }),
  keyTrustStatusFirstUseUnrecorded: msg({
    id: 'extensions.keyTrust.status.firstUseUnrecorded',
    message: 'Not yet trusted',
  }),
  keyTrustStatusPinned: msg({
    id: 'extensions.keyTrust.status.pinned',
    message: 'Pinned (unverified)',
  }),
  keyTrustStatusOfficial: msg({ id: 'extensions.keyTrust.status.official', message: 'Official' }),
  keyTrustDescTrusted: msg({
    id: 'extensions.keyTrust.description.trusted',
    message: 'This publisher key is trusted after explicit out-of-band fingerprint verification.',
  }),
  keyTrustDescFirstUseRecorded: msg({
    id: 'extensions.keyTrust.description.firstUseRecorded',
    message:
      'First use: this fingerprint was recorded as an unverified continuity pin. A first-use pin ensures continuity, not authorship.',
  }),
  keyTrustDescFirstUseUnrecorded: msg({
    id: 'extensions.keyTrust.description.firstUseUnrecorded',
    message:
      'This fingerprint is computed from the key you entered. Nothing is recorded or trusted until you confirm out of band.',
  }),
  keyTrustDescPinned: msg({
    id: 'extensions.keyTrust.description.pinned',
    message:
      'This fingerprint matches the saved pin, but the key has not been verified out of band.',
  }),
  keyTrustDescOfficial: msg({
    id: 'extensions.keyTrust.description.official',
    message: 'This key matches the shipped official trust root.',
  }),
  keyTrustKeyId: msg({ id: 'extensions.keyTrust.keyId', message: 'Key ID' }),
  keyTrustFingerprint: msg({
    id: 'extensions.keyTrust.fingerprint',
    message: 'Key fingerprint (SHA-256, grouped)',
  }),
  keyTrustRotation: msg({ id: 'extensions.keyTrust.rotation', message: 'Rotation' }),
  keyTrustRotationFrom: msg({
    id: 'extensions.keyTrust.rotationFrom',
    message: 'Signed rotation from key {keyId}.',
  }),
  keyTrustCompareTitle: msg({
    id: 'extensions.keyTrust.compareTitle',
    message: 'Compare the fingerprint out of band',
  }),
  keyTrustCompareBody: msg({
    id: 'extensions.keyTrust.compareBody',
    message:
      'Verify this fingerprint with the publisher through a separate trusted channel. Trusting the key is a separate decision from installing or importing, and it installs nothing.',
  }),
  keyTrustTrustKey: msg({ id: 'extensions.keyTrust.trustKey', message: 'Trust this key' }),
  keyTrustTrustKeyHelp: msg({
    id: 'extensions.keyTrust.trustKeyHelp',
    message: 'You can leave the key unverified; the fingerprint stays pinned for continuity.',
  }),

  // Provider trust badge.
  trustBadgeRevoked: msg({ id: 'extensions.trustBadge.revoked', message: 'Revoked' }),
  trustBadgeHeld: msg({ id: 'extensions.trustBadge.held', message: 'On hold' }),
  trustBadgePaused: msg({ id: 'extensions.trustBadge.paused', message: 'Paused' }),
  trustBadgeBuiltIn: msg({ id: 'extensions.trustBadge.builtIn', message: 'Built-in' }),

  // Provider trust notice.
  trustNoticeRevokedTitle: msg({
    id: 'extensions.trustNotice.revokedTitle',
    message: 'Provider revoked',
  }),
  trustNoticeRevokedBody: msg({
    id: 'extensions.trustNotice.revokedBody',
    message:
      'Its version or publisher key is on a revocation list, so new searches, updates and downloads are refused. Chapters already stored on this device stay readable. Reinstall a verified version or uninstall it.',
  }),
  trustNoticeUnsignedHeldTitle: msg({
    id: 'extensions.trustNotice.unsignedHeldTitle',
    message: 'Unsigned provider on hold',
  }),
  trustNoticeUnsignedHeldBodyReinstall: msg({
    id: 'extensions.trustNotice.unsignedHeldBody.reinstall',
    message:
      'It was installed without a publisher signature, so it makes no new provider calls until you choose. Keep it as it is to use it, or reinstall it from a signed source. Chapters already stored on this device stay readable.',
  }),
  trustNoticeUnsignedHeldBodyKeep: msg({
    id: 'extensions.trustNotice.unsignedHeldBody.keep',
    message:
      'It was installed without a publisher signature, so it makes no new provider calls until you choose. Keep it as it is to use it. Chapters already stored on this device stay readable.',
  }),
  trustNoticeHeldTitle: msg({
    id: 'extensions.trustNotice.heldTitle',
    message: 'Provider on hold',
  }),
  trustNoticeHeldBodyReinstall: msg({
    id: 'extensions.trustNotice.heldBody.reinstall',
    message:
      'You put it on hold, so new provider calls are refused until you keep it or reinstall it from a signed source. Trusting its publisher key later does not lift the hold. Chapters already stored on this device stay readable.',
  }),
  trustNoticeHeldBodyKeep: msg({
    id: 'extensions.trustNotice.heldBody.keep',
    message:
      'You put it on hold, so new provider calls are refused until you keep it. Trusting its publisher key later does not lift the hold. Chapters already stored on this device stay readable.',
  }),
  trustNoticePausedTitle: msg({
    id: 'extensions.trustNotice.pausedTitle',
    message: 'Source paused',
  }),
  trustNoticePausedBody: msg({
    id: 'extensions.trustNotice.pausedBody',
    message:
      'MangaVerse paused this source, so it makes no new calls for now. Chapters already stored on this device stay readable.',
  }),
  trustNoticeUnsignedReason: msg({
    id: 'extensions.trustNotice.unsignedReason',
    message: 'It was installed without a publisher signature.',
  }),
  trustNoticeUnverifiedKeyReason: msg({
    id: 'extensions.trustNotice.unverifiedKeyReason',
    message: 'Its publisher key has not been verified out of band on this device.',
  }),
  trustNoticeKeptUnverifiedTitle: msg({
    id: 'extensions.trustNotice.keptUnverifiedTitle',
    message: 'Kept as unverified',
  }),
  trustNoticeKeptUnverifiedBodyReinstall: msg({
    id: 'extensions.trustNotice.keptUnverifiedBody.reinstall',
    message:
      '{reason} You chose to keep it as it is. You can still reinstall it from a signed source or put it on hold.',
  }),
  trustNoticeKeptUnverifiedBodyKeep: msg({
    id: 'extensions.trustNotice.keptUnverifiedBody.keep',
    message: '{reason} You chose to keep it as it is. You can still put it on hold.',
  }),
  trustNoticeUnverifiedTitle: msg({
    id: 'extensions.trustNotice.unverifiedTitle',
    message: 'Unverified provider',
  }),
  trustNoticeUnverifiedBody: msg({
    id: 'extensions.trustNotice.unverifiedBody',
    message:
      '{reason} Nothing changes until you choose: reinstall it from a signed source, keep it as it is, or put it on hold so it makes no new provider calls.',
  }),
  trustNoticeReinstall: msg({
    id: 'extensions.trustNotice.reinstall',
    message: 'Reinstall from a signed source',
  }),
  trustNoticeKeepAsIs: msg({ id: 'extensions.trustNotice.keepAsIs', message: 'Keep as is' }),
  trustNoticePutOnHold: msg({ id: 'extensions.trustNotice.putOnHold', message: 'Put on hold' }),
  trustNoticeHoldDialogTitle: msg({
    id: 'extensions.trustNotice.holdDialogTitle',
    message: 'Put {providerName} on hold?',
  }),
  trustNoticeHoldDialogBodyReinstall: msg({
    id: 'extensions.trustNotice.holdDialogBody.reinstall',
    message:
      'It stays installed and its stored chapters stay readable, but it makes no new provider calls until you keep it or reinstall it from a verified source. Turning it on again does not lift the hold.',
  }),
  trustNoticeHoldDialogBodyKeep: msg({
    id: 'extensions.trustNotice.holdDialogBody.keep',
    message:
      'It stays installed and its stored chapters stay readable, but it makes no new provider calls until you keep it. Turning it on again does not lift the hold.',
  }),

  // Provider settings form.
  settingsProviderDefault: msg({
    id: 'extensions.settingsForm.providerDefault',
    message: 'Provider default',
  }),
  settingsContentLanguages: msg({
    id: 'extensions.settingsForm.contentLanguages',
    message: 'Content languages',
  }),
  settingsContentLanguagesDescription: msg({
    id: 'extensions.settingsForm.contentLanguagesDescription',
    message:
      'Inherit follows the app setting. A list requests only those translations; all accepts every translation the provider publishes.',
  }),
  settingsUseAppSetting: msg({
    id: 'extensions.settingsForm.useAppSetting',
    message: 'Use app setting',
  }),
  settingsSelectedLanguages: msg({
    id: 'extensions.settingsForm.selectedLanguages',
    message: 'Selected languages',
  }),
  settingsAllLanguages: msg({
    id: 'extensions.settingsForm.allLanguages',
    message: 'All languages',
  }),
  settingsSelectedLanguagesDescription: msg({
    id: 'extensions.settingsForm.selectedLanguagesDescription',
    message: "Comma-separated language codes for this provider's chapters and translations.",
  }),
  settingsSelectedLanguagesPlaceholder: msg({
    id: 'extensions.settingsForm.selectedLanguagesPlaceholder',
    message: 'en, ja',
  }),
  settingsContentRatings: msg({
    id: 'extensions.settingsForm.contentRatings',
    message: 'Content ratings',
  }),
  settingsRatingsDescription: msg({
    id: 'extensions.settingsForm.ratingsDescription',
    message:
      'Leave every rating off to use the provider default. Turning NSFW off in app settings still limits results to safe and suggestive.',
  }),
  settingsRatingSafe: msg({ id: 'extensions.settingsForm.rating.safe', message: 'Safe' }),
  settingsRatingSuggestive: msg({
    id: 'extensions.settingsForm.rating.suggestive',
    message: 'Suggestive',
  }),
  settingsRatingMature: msg({ id: 'extensions.settingsForm.rating.mature', message: 'Mature' }),
  settingsRatingExplicit: msg({
    id: 'extensions.settingsForm.rating.explicit',
    message: 'Explicit',
  }),
  settingsAllowMature: msg({
    id: 'extensions.settingsForm.allowMatureContent',
    message: 'Allow mature content',
  }),
  settingsAllowMatureDescription: msg({
    id: 'extensions.settingsForm.allowMatureContentDescription',
    message: "Request the provider's mature ratings when the app also allows explicit content.",
  }),
  settingsIncludedTags: msg({
    id: 'extensions.settingsForm.includedTags',
    message: 'Included tags',
  }),
  settingsIncludedTagsDescription: msg({
    id: 'extensions.settingsForm.includedTagsDescription',
    message: 'Comma-separated tag identifiers the provider understands. Empty includes every tag.',
  }),
  settingsIncludedTagsPlaceholder: msg({
    id: 'extensions.settingsForm.includedTagsPlaceholder',
    message: 'tag-id-a, tag-id-b',
  }),
  settingsExcludedTags: msg({
    id: 'extensions.settingsForm.excludedTags',
    message: 'Excluded tags',
  }),
  settingsExcludedTagsDescription: msg({
    id: 'extensions.settingsForm.excludedTagsDescription',
    message: "Comma-separated tag identifiers to hide from this provider's results.",
  }),
  settingsExcludedTagsPlaceholder: msg({
    id: 'extensions.settingsForm.excludedTagsPlaceholder',
    message: 'tag-id-a, tag-id-b',
  }),
  settingsRegionLocale: msg({
    id: 'extensions.settingsForm.regionLocale',
    message: 'Region / locale',
  }),
  settingsRegionLocaleDescription: msg({
    id: 'extensions.settingsForm.regionLocaleDescription',
    message: "Preferred region for this provider's catalog.",
  }),
  settingsDefaultSort: msg({ id: 'extensions.settingsForm.defaultSort', message: 'Default sort' }),
  settingsDefaultSortDescription: msg({
    id: 'extensions.settingsForm.defaultSortDescription',
    message:
      'How search results are ordered before any filters. Browse sections keep their own order.',
  }),
  settingsSortLatest: msg({
    id: 'extensions.settingsForm.sort.latest',
    message: 'Latest updates',
  }),
  settingsSortPopular: msg({ id: 'extensions.settingsForm.sort.popular', message: 'Popular' }),
  settingsProviderOptions: msg({
    id: 'extensions.settingsForm.providerOptions',
    message: 'Provider options',
  }),
  settingsRateLimit: msg({
    id: 'extensions.settingsForm.rateLimit',
    message: 'Rate limit override (requests per minute)',
  }),
  settingsRateLimitDescription: msg({
    id: 'extensions.settingsForm.rateLimitDescription',
    message: 'Requests allowed per minute. Empty uses the provider default.',
  }),
  settingsRateLimitDescriptionWithDefault: msg({
    id: 'extensions.settingsForm.rateLimitDescriptionWithDefault',
    message: 'Requests allowed per minute. Empty uses the provider default of {requestsPerMinute}.',
  }),
  settingsAuthentication: msg({
    id: 'extensions.settingsForm.authentication',
    message: 'Authentication',
  }),
  settingsAuthenticationSession: msg({
    id: 'extensions.settingsForm.authenticationSession',
    message: 'The provider reports an active session on this device.',
  }),
  settingsAuthenticationPlaceholder: msg({
    id: 'extensions.settingsForm.authenticationPlaceholder',
    message:
      'Provider sign-in is not available in this build. This placeholder is saved for when it is.',
  }),
  settingsNotSavedTitle: msg({
    id: 'extensions.settingsForm.notSavedTitle',
    message: 'Settings not saved',
  }),
  settingsSaved: msg({ id: 'extensions.settingsForm.saved', message: 'Settings saved.' }),
  settingsValidationBadLanguages: msg({
    id: 'extensions.settingsForm.validation.badLanguages',
    message: 'Enter at least one language for a language list, or choose another language option.',
  }),
  settingsValidationBadRateLimit: msg({
    id: 'extensions.settingsForm.validation.badRateLimit',
    message: 'Rate limit must be a non-negative number.',
  }),
  settingsResetToDefaults: msg({
    id: 'extensions.settingsForm.resetToDefaults',
    message: 'Reset to defaults',
  }),
  settingsSave: msg({ id: 'extensions.settingsForm.saveSettings', message: 'Save settings' }),
  settingsSectionTitle: msg({
    id: 'extensions.settingsForm.sectionTitle',
    message: 'Provider settings',
  }),
  settingsSectionDescription: msg({
    id: 'extensions.settingsForm.sectionDescription',
    message:
      'Only settings this provider declares are shown; saved values apply to the next provider request.',
  }),

  // Extensions page.
  pageUnreachable: msg({
    id: 'extensions.page.unreachable',
    message: 'Unreachable: {phrase}',
  }),
  pageToggleDisable: msg({
    id: 'extensions.page.toggleProvider.disable',
    message: 'Disable {name}',
  }),
  pageToggleEnable: msg({
    id: 'extensions.page.toggleProvider.enable',
    message: 'Enable {name}',
  }),
  pageExportFailed: msg({ id: 'extensions.page.exportFailed', message: 'Export failed' }),
  pageExportedWithWarnings: msg({
    id: 'extensions.page.exportedWithWarnings',
    message: 'Exported with warnings',
  }),
  pageImportWarnings: msg({
    id: 'extensions.page.importFinishedWithWarnings',
    message: 'Import finished with warnings',
  }),
  pageRecipeUnavailable: msg({
    id: 'extensions.page.recipeUnavailableOnWeb',
    message: 'Desktop only',
  }),
  pageSourceUrl: msg({ id: 'extensions.page.sourceUrl', message: 'Source URL' }),
  pageCapabilityCount: msg({
    id: 'extensions.page.capabilityCount',
    message: '{count} declared',
  }),
  pageNoLanguages: msg({
    id: 'extensions.page.noLanguagesDeclared',
    message: 'No languages declared',
  }),
  pageProviderSettingsAndOperations: msg({
    id: 'extensions.page.providerSettingsAndOperations',
    message: 'Provider settings and operations',
  }),
  pageProviderDetailsHint: msg({
    id: 'extensions.page.providerDetailsHint',
    message: 'Provider settings, update checks and uninstall are available in provider details.',
  }),
  pageExporting: msg({ id: 'extensions.page.exporting', message: 'Exporting…' }),
  pageExportExtensions: msg({
    id: 'extensions.page.exportExtensions',
    message: 'Export extensions',
  }),
  pageImportedRegistries: msg({
    id: 'extensions.page.importedRegistries',
    message: 'Imported registries',
  }),
  pageRegistriesDescription: msg({
    id: 'extensions.page.registriesDescription',
    message:
      'Registry documents saved on this device. Their entries are not installed; install a provider from its manifest URL to use it.',
  }),
  pageProviderCountOne: msg({
    id: 'extensions.page.providerCount.one',
    message: '1 installed provider',
  }),
  pageProviderCountOther: msg({
    id: 'extensions.page.providerCount.other',
    message: '{count} installed providers',
  }),
  pageAddSource: msg({ id: 'extensions.page.addSource', message: 'Add source' }),
  pageAddSourceDescription: msg({
    id: 'extensions.page.addSourceDescription',
    message: 'Choose how to add a trusted provider source or trust a publisher key.',
  }),
  pageFromUrl: msg({ id: 'extensions.page.fromUrl', message: 'From a URL' }),
  pageInstallRecipe: msg({ id: 'extensions.page.installRecipe', message: 'Install a recipe' }),
  pageImportRegistry: msg({ id: 'extensions.page.importRegistry', message: 'Import a registry' }),
  pageChooseProvider: msg({
    id: 'extensions.page.chooseProviderPrompt',
    message: 'Choose a provider to review its source, version, capabilities, languages and status.',
  }),
  pageLoadErrorTitle: msg({
    id: 'extensions.page.loadErrorTitle',
    message: 'Could not load extensions',
  }),
  pageLoadErrorMessage: msg({
    id: 'extensions.page.loadErrorMessage',
    message: 'Installed providers failed to load. Try again in a moment.',
  }),
  pageExtensionsTitle: msg({ id: 'extensions.page.extensionsTitle', message: 'Extensions' }),
  pageThirdPartyWarning: msg({
    id: 'extensions.page.thirdPartyWarning',
    message: 'Sources run third-party code. Only add sources you trust.',
  }),
  pageInstallProvider: msg({
    id: 'extensions.page.installProvider',
    message: 'Install provider',
  }),
  pageRecipeSuffix: msg({ id: 'extensions.page.recipeSuffix', message: 'Recipe' }),
  pageUnavailableOnWeb: msg({
    id: 'extensions.page.unavailableOnWebSuffix',
    message: 'Unavailable on web',
  }),

  pageUpdateAvailable: msg({
    id: 'extensions.page.updateAvailable',
    message: 'Update available',
  }),
  pageReviewUpdate: msg({ id: 'extensions.page.reviewUpdate', message: 'Review update' }),
  pageUpdateFailed: msg({ id: 'extensions.page.updateFailedTitle', message: 'Update failed' }),
  pageReviewDomains: msg({
    id: 'extensions.page.reviewReason.domains',
    message: 'It reaches new network domains.',
  }),
  pageReviewPermissions: msg({
    id: 'extensions.page.reviewReason.permissions',
    message: 'It requests new permissions.',
  }),
  pageReviewContentFlags: msg({
    id: 'extensions.page.reviewReason.contentFlags',
    message: 'It adds content flags.',
  }),
  pageReviewPublisherKey: msg({
    id: 'extensions.page.reviewReason.publisherKey',
    message: 'Its publisher key changed or cannot be matched to the installed one.',
  }),
  pageReviewRefused: msg({
    id: 'extensions.page.reviewReason.providerRefused',
    message: 'This provider is on hold or revoked.',
  }),
  pageReviewWebAccess: msg({
    id: 'extensions.page.reviewReason.webAccess',
    message:
      'This version is not approved for the web app, so the provider would stop working here.',
  }),
  pageCheckUpToDate: msg({
    id: 'extensions.page.checkSummary.upToDate',
    message: 'All providers are up to date.',
  }),
  pageCheckNotOffered: msg({
    id: 'extensions.page.checkSummary.notOffered',
    message: 'No updates found. Some sources get no updates on this device right now.',
  }),
  pageCheckAvailable: msg({
    id: 'extensions.page.checkSummary.available',
    message: 'Updates are available.',
  }),
  pageCheckPartial: msg({
    id: 'extensions.page.checkSummary.partial',
    message: 'Some providers could not be checked.',
  }),
  pageCheckFailed: msg({
    id: 'extensions.page.checkSummary.failed',
    message: 'Could not check any provider for updates.',
  }),
  pageCheckNothing: msg({
    id: 'extensions.page.checkSummary.nothing',
    message: 'No installed provider records a manifest URL to check.',
  }),
  pageCheckOffline: msg({
    id: 'extensions.page.checkSummary.offline',
    message: 'You are offline. Check again when you reconnect.',
  }),

  // Provider detail page.
  detailReportOk: msg({ id: 'extensions.detail.reportStatus.ok', message: 'ok' }),
  detailReportDegraded: msg({ id: 'extensions.detail.reportStatus.degraded', message: 'degraded' }),
  detailReportBroken: msg({ id: 'extensions.detail.reportStatus.broken', message: 'broken' }),
  detailCheckPass: msg({ id: 'extensions.detail.checkStatus.pass', message: 'pass' }),
  detailCheckFail: msg({ id: 'extensions.detail.checkStatus.fail', message: 'fail' }),
  detailCheckDegraded: msg({ id: 'extensions.detail.checkStatus.degraded', message: 'degraded' }),
  detailCheckSkipped: msg({ id: 'extensions.detail.checkStatus.skipped', message: 'skipped' }),
  detailLogInfo: msg({ id: 'extensions.detail.logLevel.info', message: 'info' }),
  detailLogWarn: msg({ id: 'extensions.detail.logLevel.warn', message: 'warn' }),
  detailLogError: msg({ id: 'extensions.detail.logLevel.error', message: 'error' }),
  detailProviderDetails: msg({
    id: 'extensions.detail.providerDetails',
    message: 'Provider details',
  }),
  detailBackToExtensions: msg({
    id: 'extensions.detail.backToExtensions',
    message: 'Back to extensions',
  }),
  detailUnreachableBadge: msg({ id: 'extensions.detail.unreachableBadge', message: 'Unreachable' }),
  detailUnreachableAria: msg({
    id: 'extensions.detail.unreachableAria',
    message: '{providerName} unreachable: {causePhrase}',
  }),
  detailUninstallTitle: msg({
    id: 'extensions.detail.uninstallTitle',
    message: 'Uninstall {providerName}?',
  }),
  detailUninstallBody: msg({
    id: 'extensions.detail.uninstallBody',
    message:
      'This removes the provider record and its saved settings from this device. Your library, manga entries, and reading progress stay. You can install the provider again from its manifest URL.',
  }),
  detailUninstallBuiltInBody: msg({
    id: 'extensions.detail.uninstallBuiltInBody',
    message:
      'This removes the provider record and its saved settings from this device. Your library, manga entries, and reading progress stay. Because this provider is built in, it will not be installed again after a restart or app update, and a backup restore does not bring it back. Only clearing the app’s local data restores it.',
  }),
  detailUninstalling: msg({ id: 'extensions.detail.uninstalling', message: 'Uninstalling…' }),
  detailUninstallProvider: msg({
    id: 'extensions.detail.uninstallProvider',
    message: 'Uninstall provider',
  }),
  detailUninstall: msg({ id: 'extensions.detail.uninstall', message: 'Uninstall' }),
  detailHealthCheckTitle: msg({
    id: 'extensions.detail.healthCheckTitle',
    message: 'Health check',
  }),
  detailHealthCheckDescription: msg({
    id: 'extensions.detail.healthCheckDescription',
    message:
      "Runs static checks on the install, runtime binding and declared capabilities. The optional network check runs the provider's search once and is off by default.",
  }),
  detailChecking: msg({ id: 'extensions.detail.checking', message: 'Checking…' }),
  detailRetryHealthCheck: msg({
    id: 'extensions.detail.retryHealthCheck',
    message: 'Retry health check',
  }),
  detailRunHealthCheck: msg({
    id: 'extensions.detail.runHealthCheck',
    message: 'Run health check',
  }),
  detailIncludeNetworkCheck: msg({
    id: 'extensions.detail.includeNetworkCheck',
    message: 'Include network check (runs provider search)',
  }),
  detailNoHealthCheckYet: msg({
    id: 'extensions.detail.noHealthCheckYet',
    message: 'No health check has run yet.',
  }),
  detailLastCheck: msg({
    id: 'extensions.detail.lastCheck',
    message: 'Last check: {formattedDate}',
  }),
  detailHealthCheckFailed: msg({
    id: 'extensions.detail.healthCheckFailedTitle',
    message: 'Health check failed',
  }),
  detailHealthCheckResults: msg({
    id: 'extensions.detail.healthCheckResults',
    message: 'Health check results',
  }),
  detailOverall: msg({ id: 'extensions.detail.overall', message: 'Overall' }),
  detailUpdatesDescription: msg({
    id: 'extensions.detail.updatesDescription',
    message: 'Checks the recorded manifest URL; nothing is installed until you confirm.',
  }),
  detailRetryUpdateCheck: msg({
    id: 'extensions.detail.retryUpdateCheck',
    message: 'Retry update check',
  }),
  detailCheckForUpdates: msg({
    id: 'extensions.detail.checkForUpdates',
    message: 'Check for updates',
  }),
  detailUpdateToVersion: msg({
    id: 'extensions.detail.updateToVersion',
    message: 'Update to v{version}',
  }),
  detailNoManifestUrl: msg({
    id: 'extensions.detail.noManifestUrl',
    message: 'No manifest URL is recorded for this provider, so updates cannot be checked.',
  }),
  detailUpdateCheckFailed: msg({
    id: 'extensions.detail.updateCheckFailedTitle',
    message: 'Update check failed',
  }),
  detailUpdateCheckAvailable: msg({
    id: 'extensions.detail.updateCheck.available',
    message: 'Update available: v{remoteVersion}.',
  }),
  detailUpdateCheckUpToDate: msg({
    id: 'extensions.detail.updateCheck.upToDate',
    message: 'Provider is up to date at v{remoteVersion}.',
  }),
  detailUpdateCheckOlder: msg({
    id: 'extensions.detail.updateCheck.older',
    message: 'Remote version v{remoteVersion} is older than the installed version.',
  }),
  detailUpdateCheckNoManifestUrl: msg({
    id: 'extensions.detail.updateCheck.noManifestUrl',
    message: 'No manifest URL is recorded for this provider, so updates cannot be checked.',
  }),
  detailUpdateCheckNotOffered: msg({
    id: 'extensions.detail.updateCheck.notOffered',
    message: 'MangaVerse has no update for this source on this device.',
  }),
  detailUpdateCheckInvalid: msg({
    id: 'extensions.detail.updateCheck.invalid',
    message: 'The update check result is not valid.',
  }),
  detailUpdateCheckNetworkError: msg({
    id: 'extensions.detail.updateCheck.networkError',
    message: 'Network error while checking for updates.',
  }),
  detailUpdateCheckCancelled: msg({
    id: 'extensions.detail.updateCheck.cancelled',
    message: 'Update check cancelled.',
  }),
  detailUpdateCheckGeneric: msg({
    id: 'extensions.detail.updateCheck.generic',
    message: 'Update check: {status}.',
  }),
  detailNoUpdateCheckYet: msg({
    id: 'extensions.detail.noUpdateCheckYet',
    message: 'No update check has run yet.',
  }),
  detailUpdateConfirmTitle: msg({
    id: 'extensions.detail.updateConfirmTitle',
    message: 'Update {providerName} to v{version}?',
  }),
  detailUpdateConfirmBody: msg({
    id: 'extensions.detail.updateConfirmBody',
    message:
      'The provider manifest is replaced with the validated remote manifest. Enabled state and saved settings stay as they are.',
  }),
  detailUpdating: msg({ id: 'extensions.detail.updating', message: 'Updating…' }),
  detailUpdateProvider: msg({
    id: 'extensions.detail.updateProvider',
    message: 'Update provider',
  }),
  detailFilterByLevel: msg({
    id: 'extensions.detail.filterByLevel',
    message: 'Filter activity by level',
  }),
  detailFilterAllLevels: msg({
    id: 'extensions.detail.filterAllLevels',
    message: 'All levels',
  }),
  detailFilterInfo: msg({ id: 'extensions.detail.filterInfo', message: 'Info' }),
  detailFilterWarnings: msg({
    id: 'extensions.detail.filterWarnings',
    message: 'Warnings',
  }),
  detailFilterErrors: msg({ id: 'extensions.detail.filterErrors', message: 'Errors' }),
  detailActivityEmptyAll: msg({
    id: 'extensions.detail.activityEmpty.all',
    message: 'No activity recorded for this provider.',
  }),
  detailActivityEmptyInfo: msg({
    id: 'extensions.detail.activityEmpty.info',
    message: 'No info recorded for this provider.',
  }),
  detailActivityEmptyWarn: msg({
    id: 'extensions.detail.activityEmpty.warn',
    message: 'No warnings recorded for this provider.',
  }),
  detailActivityEmptyError: msg({
    id: 'extensions.detail.activityEmpty.error',
    message: 'No errors recorded for this provider.',
  }),
  detailActivityTitle: msg({
    id: 'extensions.detail.activityTitle',
    message: 'Recent activity',
  }),
  detailActivityDescription: msg({
    id: 'extensions.detail.activityDescription',
    message: 'Provider operations, failures and health checks stored on this device.',
  }),
  detailExportActivity: msg({
    id: 'extensions.detail.exportActivity',
    message: 'Export activity',
  }),
  detailClearing: msg({ id: 'extensions.detail.clearing', message: 'Clearing…' }),
  detailClearActivity: msg({
    id: 'extensions.detail.clearActivity',
    message: 'Clear activity',
  }),
  detailActivityLoadFailed: msg({
    id: 'extensions.detail.activityLoadFailedTitle',
    message: 'Could not load activity',
  }),
  detailActivityEntries: msg({
    id: 'extensions.detail.activityEntries',
    message: 'Provider activity entries',
  }),
  detailWebAccess: msg({ id: 'extensions.detail.webAccess', message: 'Web access' }),
  detailDesktopAppOnly: msg({
    id: 'extensions.detail.desktopAppOnly',
    message: 'Desktop app only',
  }),
  detailChecksumIntegrityOnly: msg({
    id: 'extensions.detail.checksumIntegrityOnly',
    message: 'Checksum (integrity only)',
  }),
  detailProviderWarningsTitle: msg({
    id: 'extensions.detail.providerWarningsTitle',
    message: 'Provider warnings',
  }),
  detailOverviewTitle: msg({ id: 'extensions.detail.overviewTitle', message: 'Overview' }),
  detailOverviewDescription: msg({
    id: 'extensions.detail.overviewDescription',
    message: 'Install metadata and supported platforms.',
  }),
  detailInstalled: msg({ id: 'extensions.detail.installed', message: 'Installed' }),
  detailLoadErrorTitle: msg({
    id: 'extensions.detail.loadErrorTitle',
    message: 'Could not load provider',
  }),
  detailLoadErrorMessage: msg({
    id: 'extensions.detail.loadErrorMessage',
    message: 'Provider details failed to load. Try again in a moment.',
  }),
  detailCapabilitiesDescription: msg({
    id: 'extensions.detail.capabilitiesDescription',
    message: 'Features exposed by this provider.',
  }),
  detailNoEnabledCapabilities: msg({
    id: 'extensions.detail.noEnabledCapabilities',
    message: 'No enabled capabilities.',
  }),
  detailDisabledCapabilities: msg({
    id: 'extensions.detail.disabledCapabilities',
    message: 'Disabled: {list}',
  }),
  detailPermissionsDescription: msg({
    id: 'extensions.detail.permissionsDescription',
    message: 'Network and storage access requested by the provider.',
  }),
  detailContentFlagsDescription: msg({
    id: 'extensions.detail.contentFlagsDescription',
    message: 'Mature content support declared in the manifest.',
  }),
  detailContentFlagAria: msg({
    id: 'extensions.detail.contentFlagAria',
    message: '{name} content flag',
  }),
  detailAffectedTitlesTitle: msg({
    id: 'extensions.detail.affectedTitlesTitle',
    message: 'Affected titles',
  }),
  detailAffectedTitlesDescription: msg({
    id: 'extensions.detail.affectedTitlesDescription',
    message:
      'Library titles that use this provider. Choose another source to switch one to another provider.',
  }),
  detailAffectedTitlesCount: msg({
    id: 'extensions.detail.affectedTitlesCount',
    message:
      '{count, plural, one {# library title uses this provider} other {# library titles use this provider}}',
  }),
  detailAffectedTitlesEmpty: msg({
    id: 'extensions.detail.affectedTitlesEmpty',
    message: 'No library titles use this provider.',
  }),
  detailAffectedTitlesLoadErrorTitle: msg({
    id: 'extensions.detail.affectedTitlesLoadErrorTitle',
    message: 'Could not load affected titles',
  }),
  detailAffectedTitlesListAria: msg({
    id: 'extensions.detail.affectedTitlesListAria',
    message: 'Affected library titles',
  }),
  detailAffectedTitlesShowAll: msg({
    id: 'extensions.detail.affectedTitlesShowAll',
    message: 'Show all {count}',
  }),
  detailAffectedTitlesShowFewer: msg({
    id: 'extensions.detail.affectedTitlesShowFewer',
    message: 'Show fewer',
  }),
  detailAffectedTitlesFailed: msg({ id: 'library.updates.failed', message: 'Failed' }),
  detailAffectedTitlesSkipped: msg({ id: 'library.updates.skipped', message: 'Skipped' }),

  // Shared source-health action copy used by Extensions detail and update failures.
  sourceHealthChooseSource: msg({
    id: 'sourceHealth.chooseSource',
    message: 'Choose another source',
  }),
  sourceHealthChooseSourceAria: msg({
    id: 'sourceHealth.chooseSourceAria',
    message: 'Choose another source for {title}',
  }),
  sourceHealthNoAlternate: msg({
    id: 'sourceHealth.noAlternate',
    message:
      'No other provider is installed and enabled. Add one in Extensions, then choose another source.',
  }),
  sourceHealthManageProviders: msg({
    id: 'sourceHealth.manageProviders',
    message: 'Manage providers',
  }),

  // Install provider dialog and shared install preview.
  previewCapabilityLimitations: msg({
    id: 'extensions.installPreview.capabilityLimitations',
    message: 'Capability limitations',
  }),
  previewLimitationNotSupported: msg({
    id: 'extensions.installPreview.limitation.notSupported',
    message: '{capability}: not supported',
  }),
  previewLimitationWithRestriction: msg({
    id: 'extensions.installPreview.limitation.withRestriction',
    message: '{capability}: {restriction}',
  }),
  previewNoNetworkAccess: msg({
    id: 'extensions.installPreview.noNetworkAccess',
    message: 'No network access',
  }),
  previewChecksum: msg({ id: 'extensions.installPreview.checksum', message: 'Checksum' }),
  previewChecksumPresent: msg({
    id: 'extensions.installPreview.checksum.presentUnverified',
    message: 'Present (unverified)',
  }),
  previewChecksumNotProvided: msg({
    id: 'extensions.installPreview.checksum.notProvided',
    message: 'Not provided',
  }),
  previewSignaturePresent: msg({
    id: 'extensions.installPreview.signature.unverifiedPresent',
    message: 'Unverified (present)',
  }),
  previewSignatureNotProvided: msg({
    id: 'extensions.installPreview.signature.unverifiedNotProvided',
    message: 'Unverified (not provided)',
  }),
  previewSignatureVerified: msg({
    id: 'extensions.installPreview.signature.verified',
    message: 'Verified (Ed25519, {keyId})',
  }),
  previewSignatureUnverifiedKey: msg({
    id: 'extensions.installPreview.signature.unverifiedKey',
    message: 'Signature valid (Ed25519, {keyId}) · publisher key unverified',
  }),
  previewUnknownKey: msg({ id: 'extensions.installPreview.unknownKey', message: 'unknown key' }),
  previewMatureContentTitle: msg({
    id: 'extensions.installPreview.matureContentTitle',
    message: 'Mature content',
  }),
  previewMatureContentBody: msg({
    id: 'extensions.installPreview.matureContentBody',
    message:
      'This provider declares {list} content. Content from this provider may not be suitable for all readers.',
  }),
  previewReviewWarningsTitle: msg({
    id: 'extensions.installPreview.reviewWarningsTitle',
    message: 'Review warnings',
  }),
  installTitle: msg({ id: 'extensions.installDialog.title', message: 'Install provider' }),
  installDescription: msg({
    id: 'extensions.installDialog.description',
    message:
      'Enter a manifest URL to review capabilities, permissions, and content flags before installing.',
  }),
  installFailedTitle: msg({
    id: 'extensions.installDialog.installFailedTitle',
    message: 'Install failed',
  }),
  installFetching: msg({ id: 'extensions.installDialog.fetching', message: 'Fetching…' }),
  installReviewManifest: msg({
    id: 'extensions.installDialog.reviewManifest',
    message: 'Review manifest',
  }),

  // Recipe install dialog.
  recipeInstallTitle: msg({
    id: 'extensions.recipeDialog.installRecipeTitle',
    message: 'Install recipe',
  }),
  recipeReviewUpdateTitle: msg({
    id: 'extensions.recipeDialog.reviewUpdateTitle',
    message: 'Review recipe update',
  }),
  recipeDescription: msg({
    id: 'extensions.recipeDialog.description',
    message:
      'A recipe is validated data, never code. Review its name, source, version, domains, languages, content flags, capabilities and checksum before anything is installed.',
  }),
  recipeJson: msg({ id: 'extensions.recipeDialog.recipeJson', message: 'Recipe JSON' }),
  recipeFile: msg({ id: 'extensions.recipeDialog.recipeFile', message: 'Recipe file' }),
  recipeUrl: msg({ id: 'extensions.recipeDialog.recipeUrl', message: 'Recipe URL' }),
  recipeReviewing: msg({ id: 'extensions.recipeDialog.reviewing', message: 'Reviewing…' }),
  recipeReviewRecipe: msg({ id: 'extensions.recipeDialog.reviewRecipe', message: 'Review recipe' }),
  recipeApplying: msg({ id: 'extensions.recipeDialog.applying', message: 'Applying…' }),
  recipeApplyUpdate: msg({ id: 'extensions.recipeDialog.applyUpdate', message: 'Apply update' }),
  recipeRejectedTitle: msg({
    id: 'extensions.recipeDialog.recipeRejectedTitle',
    message: 'Recipe rejected',
  }),
  recipeReinstallTitle: msg({
    id: 'extensions.recipeDialog.reinstallTitle',
    message: 'Reinstall {providerName}',
  }),
  recipeReinstallBody: msg({
    id: 'extensions.recipeDialog.reinstallBody',
    message:
      'Choose a signed recipe for this same provider. It must pass publisher verification, including a fingerprint check for a key this device has not seen. Nothing changes until you confirm.',
  }),
  recipeManualUpdates: msg({
    id: 'extensions.recipeDialog.manualUpdates',
    message: 'Manual (paste or file)',
  }),
  recipeChecksum: msg({
    id: 'extensions.recipeDialog.checksum',
    message: 'Checksum (SHA-256, integrity only)',
  }),
  recipeWasVersion: msg({
    id: 'extensions.recipeDialog.wasVersion',
    message: ' (was v{version})',
  }),
  recipeSignatureUnverified: msg({
    id: 'extensions.recipeDialog.signature.unverified',
    message: 'Unverified — unsigned manual recipe',
  }),
  recipeSignatureVerified: msg({
    id: 'extensions.recipeDialog.signature.verified',
    message: 'Verified Ed25519 (key {keyId}, revision {revision})',
  }),
  recipeSignatureTrustedCustom: msg({
    id: 'extensions.recipeDialog.signature.trustedCustom',
    message: 'Verified Ed25519 (key {keyId}, revision {revision}) · custom key trusted out of band',
  }),
  recipeSignatureUnverifiedKey: msg({
    id: 'extensions.recipeDialog.signature.unverifiedKey',
    message:
      'Signature valid Ed25519 (key {keyId}, revision {revision}) · publisher key unverified',
  }),
  recipeDomainsChangedTitle: msg({
    id: 'extensions.recipeDialog.domainsChangedTitle',
    message: 'Network domains changed',
  }),
  recipeDomainsChangedBody: msg({
    id: 'extensions.recipeDialog.domainsChangedBody',
    message: 'Review the hosts this update can reach before applying it.',
  }),
  recipeDomainsAdded: msg({
    id: 'extensions.recipeDialog.domainsAdded',
    message: 'Domains added',
  }),
  recipeDomainsRemoved: msg({
    id: 'extensions.recipeDialog.domainsRemoved',
    message: 'Domains removed',
  }),
  recipeCapabilitiesAdded: msg({
    id: 'extensions.recipeDialog.capabilitiesAdded',
    message: 'Capabilities added',
  }),
  recipeCapabilitiesRemoved: msg({
    id: 'extensions.recipeDialog.capabilitiesRemoved',
    message: 'Capabilities removed',
  }),
  recipeLanguagesAdded: msg({
    id: 'extensions.recipeDialog.languagesAdded',
    message: 'Languages added',
  }),
  recipeLanguagesRemoved: msg({
    id: 'extensions.recipeDialog.languagesRemoved',
    message: 'Languages removed',
  }),
  recipeContentFlagsChanged: msg({
    id: 'extensions.recipeDialog.contentFlagsChanged',
    message: 'Content flags changed',
  }),
  recipeContentFlagChange: msg({
    id: 'extensions.recipeDialog.contentFlagChange',
    message: '{flagLabel}: {fromLabel} → {toLabel}',
  }),
  recipeFlagNsfw: msg({ id: 'extensions.recipeDialog.flag.nsfw', message: 'nsfw' }),
  recipeFlagSuggestive: msg({
    id: 'extensions.recipeDialog.flag.suggestive',
    message: 'suggestive',
  }),
  recipeFlagViolence: msg({ id: 'extensions.recipeDialog.flag.violence', message: 'violence' }),
  recipeValueYes: msg({ id: 'extensions.recipeDialog.value.yes', message: 'yes' }),
  recipeValueNo: msg({ id: 'extensions.recipeDialog.value.no', message: 'no' }),
  recipeNoVisibleChanges: msg({
    id: 'extensions.recipeDialog.noVisibleChanges',
    message: 'No user-visible changes. Confirming still replaces the stored document.',
  }),

  // Registry import dialog.
  registryTitle: msg({
    id: 'extensions.registryDialog.title',
    message: 'Import registry or extensions',
  }),
  registryDescription: msg({
    id: 'extensions.registryDialog.description',
    message:
      'Paste a registry document, an exported extension list, a JSON file, or a URL. Everything is previewed before anything is saved, and no provider code runs on import.',
  }),
  registryImportFailed: msg({
    id: 'extensions.registryDialog.importFailedTitle',
    message: 'Import failed',
  }),
  registryFileReadFailed: msg({
    id: 'extensions.registryDialog.fileReadFailedTitle',
    message: 'Could not read file',
  }),
  registryFileReadError: msg({
    id: 'extensions.registryDialog.fileReadError',
    message: 'The selected file could not be read as text.',
  }),
  registryJsonLabel: msg({
    id: 'extensions.registryDialog.jsonLabel',
    message: 'Registry or extension JSON',
  }),
  registryFileLabel: msg({ id: 'extensions.registryDialog.fileLabel', message: 'JSON file' }),
  registryUrlLabel: msg({ id: 'extensions.registryDialog.urlLabel', message: 'Document URL' }),
  registrySkippedTitle: msg({
    id: 'extensions.registryDialog.skippedTitle',
    message: 'Skipped or review',
  }),
  registryFallbackName: msg({
    id: 'extensions.registryDialog.registryFallbackName',
    message: 'Registry',
  }),
  registryEntryCountOne: msg({
    id: 'extensions.registryDialog.providerEntryCount.one',
    message: '1 provider entry',
  }),
  registryEntryCountOther: msg({
    id: 'extensions.registryDialog.providerEntryCount.other',
    message: '{count} provider entries',
  }),
  registrySignedEntry: msg({
    id: 'extensions.registryDialog.signedEntry',
    message: 'Signed · {publisherId} · key {keyId} · rev {revision}',
  }),
  registrySignedEntryUnverified: msg({
    id: 'extensions.registryDialog.signedEntryUnverified',
    message: 'Signed · {publisherId} · key {keyId} · rev {revision} · key unverified',
  }),
  registryUnverifiedSignature: msg({
    id: 'extensions.registryDialog.unverifiedSignature',
    message: 'Unverified (signature not verified)',
  }),
  registryUnverifiedUnsigned: msg({
    id: 'extensions.registryDialog.unverifiedUnsigned',
    message: 'Unverified (unsigned)',
  }),
  registryOnly: msg({ id: 'extensions.registryDialog.registryOnly', message: 'Registry only' }),
  registryOnlyBody: msg({
    id: 'extensions.registryDialog.registryOnlyBody',
    message:
      "Saving stores this registry's name and URL. It adds no provider entries and installs no provider code.",
  }),
  registryCheckingManifests: msg({
    id: 'extensions.registryDialog.checkingManifests',
    message: 'Checking provider manifests…',
  }),
  registryCheckingManifestsBody: msg({
    id: 'extensions.registryDialog.checkingManifestsBody',
    message: 'Fetching and validating each manifest before anything is saved.',
  }),
  registryInstallCountOne: msg({
    id: 'extensions.registryDialog.providerInstallCount.one',
    message: '1 provider to install',
  }),
  registryInstallCountOther: msg({
    id: 'extensions.registryDialog.providerInstallCount.other',
    message: '{count} providers to install',
  }),
  registryManifestsReadyBody: msg({
    id: 'extensions.registryDialog.manifestsReadyBody',
    message: 'Manifests were fetched and validated. Nothing is installed until you confirm.',
  }),
  registryRegistriesToSave: msg({
    id: 'extensions.registryDialog.registriesToSave',
    message: 'Registries to save: {list}',
  }),
  registryEnabledAfterImport: msg({
    id: 'extensions.registryDialog.enabledAfterImport',
    message: 'Enabled after import',
  }),
  registryDisabledAfterImport: msg({
    id: 'extensions.registryDialog.disabledAfterImport',
    message: 'Disabled after import',
  }),
  registryUpdatesFromTo: msg({
    id: 'extensions.registryDialog.updatesFromTo',
    message: 'Updates {from} → {to}',
  }),
  registryChecking: msg({ id: 'extensions.registryDialog.checking', message: 'Checking…' }),
  registryPreviewButton: msg({
    id: 'extensions.registryDialog.previewButton',
    message: 'Preview',
  }),
  registryImportRegistry: msg({
    id: 'extensions.registryDialog.importRegistry',
    message: 'Import registry',
  }),
  registryImportExtensions: msg({
    id: 'extensions.registryDialog.importExtensions',
    message: 'Import extensions',
  }),

  // Manual publisher key dialog.
  manualKeyTitle: msg({
    id: 'extensions.manualKeyDialog.title',
    message: 'Trust a publisher key',
  }),
  manualKeyDescription: msg({
    id: 'extensions.manualKeyDialog.description',
    message:
      "Enter a custom publisher's public key to compute its fingerprint. Compare the fingerprint out of band before trusting it. Public keys only; trusting a key installs no provider and is stored only on this device.",
  }),
  manualKeyDone: msg({ id: 'extensions.manualKeyDialog.done', message: 'Done' }),
  manualKeyComputing: msg({ id: 'extensions.manualKeyDialog.computing', message: 'Computing…' }),
  manualKeyShowFingerprint: msg({
    id: 'extensions.manualKeyDialog.showFingerprint',
    message: 'Show fingerprint',
  }),
  manualKeyStartOver: msg({ id: 'extensions.manualKeyDialog.startOver', message: 'Start over' }),
  manualKeyPublisherId: msg({
    id: 'extensions.manualKeyDialog.publisherId',
    message: 'Publisher ID',
  }),
  manualKeyPublisherPlaceholder: msg({
    id: 'extensions.manualKeyDialog.publisherPlaceholder',
    message: 'custom-publisher',
  }),
  manualKeyKeyIdPlaceholder: msg({
    id: 'extensions.manualKeyDialog.keyIdPlaceholder',
    message: 'publisher-key-2026',
  }),
  manualKeyPublicKey: msg({
    id: 'extensions.manualKeyDialog.publicKey',
    message: 'Public key (base64url, 32-byte Ed25519)',
  }),
  manualKeyPublicKeyPlaceholder: msg({
    id: 'extensions.manualKeyDialog.publicKeyPlaceholder',
    message: '43-character base64url public key',
  }),
  manualKeyOfficialTitle: msg({
    id: 'extensions.manualKeyDialog.officialKeyTitle',
    message: 'Official publisher key',
  }),
  manualKeyOfficialBody: msg({
    id: 'extensions.manualKeyDialog.officialKeyBody',
    message:
      'This key matches the shipped official trust root. No trust record is written and no action is needed.',
  }),
  manualKeyErrorSubstitution: msg({
    id: 'extensions.manualKeyDialog.errorTitle.keySubstitution',
    message: 'Possible key substitution (man-in-the-middle)',
  }),
  manualKeyErrorRevoked: msg({
    id: 'extensions.manualKeyDialog.errorTitle.keyRevoked',
    message: 'Publisher key revoked',
  }),
  manualKeyErrorFingerprintMismatch: msg({
    id: 'extensions.manualKeyDialog.errorTitle.fingerprintMismatch',
    message: 'Fingerprint mismatch',
  }),
  manualKeyErrorInvalid: msg({
    id: 'extensions.manualKeyDialog.errorTitle.publisherKeyInvalid',
    message: 'Invalid publisher key',
  }),
  manualKeyErrorConflict: msg({
    id: 'extensions.manualKeyDialog.errorTitle.keyConflict',
    message: 'Publisher key conflict',
  }),
  manualKeyErrorFallback: msg({
    id: 'extensions.manualKeyDialog.errorTitle.fallback',
    message: 'Could not trust publisher key',
  }),
  manualKeySavedOfficial: msg({
    id: 'extensions.manualKeyDialog.savedFingerprint.official',
    message: 'Official key fingerprint',
  }),
  manualKeySavedPinned: msg({
    id: 'extensions.manualKeyDialog.savedFingerprint.pinned',
    message: 'Pinned key fingerprint',
  }),
  manualKeySavedConfirmed: msg({
    id: 'extensions.manualKeyDialog.savedFingerprint.confirmed',
    message: 'Confirmed key fingerprint',
  }),
  manualKeyEnteredFingerprint: msg({
    id: 'extensions.manualKeyDialog.enteredFingerprint',
    message: 'Entered key fingerprint',
  }),

  // Existing failure-copy descriptors reused for localized cause phrases.
  causeOffline: msg({ id: 'error.phrase.offline', message: "you're offline" }),
  causeDns: msg({ id: 'error.phrase.dns', message: 'network or DNS' }),
  causeTimeout: msg({ id: 'error.phrase.timeout', message: 'the source timed out' }),
  causeRefused: msg({ id: 'error.phrase.refused', message: 'the connection was refused' }),
  causeTls: msg({ id: 'error.phrase.tls', message: 'the secure connection failed' }),
  causeRateLimited: msg({
    id: 'error.phrase.rateLimited',
    message: 'the source is rate limiting requests',
  }),
  causeServer: msg({ id: 'error.phrase.server', message: 'the source returned an error' }),
  causeBlocked: msg({ id: 'error.phrase.blocked', message: 'the network is blocking it' }),
  causeUnknown: msg({ id: 'error.phrase.unknown', message: 'the source did not respond' }),
} as const satisfies Record<string, MessageDescriptor>;

const CAUSE_DESCRIPTORS: Readonly<Record<NetworkCause, MessageDescriptor>> = {
  offline: D.causeOffline,
  dns: D.causeDns,
  timeout: D.causeTimeout,
  refused: D.causeRefused,
  reset: D.causeRefused,
  tls: D.causeTls,
  'rate-limited': D.causeRateLimited,
  server: D.causeServer,
  blocked: D.causeBlocked,
  unknown: D.causeUnknown,
};

const HEALTH_DESCRIPTORS = {
  ok: D.healthOk,
  degraded: D.healthDegraded,
  broken: D.healthBroken,
  unknown: D.healthUnknown,
} as const;

const REPORT_STATUS_DESCRIPTORS = {
  ok: D.detailReportOk,
  degraded: D.detailReportDegraded,
  broken: D.detailReportBroken,
} as const;

const CHECK_STATUS_DESCRIPTORS = {
  pass: D.detailCheckPass,
  fail: D.detailCheckFail,
  degraded: D.detailCheckDegraded,
  skipped: D.detailCheckSkipped,
} as const;

const LOG_LEVEL_DESCRIPTORS = {
  info: D.detailLogInfo,
  warn: D.detailLogWarn,
  error: D.detailLogError,
} as const;

const FLAG_DESCRIPTORS = {
  nsfw: D.flagsNsfw,
  suggestive: D.flagsSuggestive,
  violence: D.flagsViolence,
} as const;

const RECIPE_FLAG_DESCRIPTORS = {
  nsfw: D.recipeFlagNsfw,
  suggestive: D.recipeFlagSuggestive,
  violence: D.recipeFlagViolence,
} as const;

export interface ExtensionsPackageLabels {
  readonly contentFlags: ContentFlagsGridLabels;
  readonly keyTrust: KeyTrustPromptLabels;
  readonly trustBadge: ProviderTrustBadgeLabels;
  readonly trustNotice: ProviderTrustNoticeLabels;
  readonly settingsForm: ProviderSettingsFormLabels;
  readonly page: ExtensionsPageLabels;
  readonly detail: ProviderDetailPageLabels;
  readonly installPreview: InstallPreviewLabels;
  readonly install: InstallProviderDialogLabels;
  readonly recipe: RecipeInstallDialogLabels;
  readonly registry: RegistryImportDialogLabels;
  readonly manualKey: ManualPublisherKeyDialogLabels;
}

const labelsByLocale = new Map<string, ExtensionsPackageLabels>();

/** Resolves every extensions package label from the active catalog, once per locale. */
export function extensionsPackageLabels(i18n: I18n): ExtensionsPackageLabels {
  const t = <T extends MessageDescriptor>(descriptor: T): string => i18n._(descriptor);
  // The runtime accepts a descriptor plus ICU values; its declaration overload
  // only exposes values on the message-id form.
  const tv = (descriptor: MessageDescriptor, values: Record<string, unknown>): string =>
    (
      i18n._ as unknown as (
        descriptor: MessageDescriptor,
        values?: Record<string, unknown>,
      ) => string
    )(descriptor, values);
  const causePhrase = (cause: NetworkCause): string => t(CAUSE_DESCRIPTORS[cause]);

  const contentFlags: ContentFlagsGridLabels = {
    nsfw: t(D.flagsNsfw),
    suggestive: t(D.flagsSuggestive),
    violence: t(D.flagsViolence),
    yes: t(D.flagsYes),
    no: t(D.flagsNo),
  };

  const keyTrust: KeyTrustPromptLabels = {
    heading: t(D.keyTrustHeading),
    status: (status, recorded) => {
      if (status === 'trusted-custom') return t(D.keyTrustStatusTrusted);
      if (status === 'first-use') {
        return t(recorded ? D.keyTrustStatusFirstUseRecorded : D.keyTrustStatusFirstUseUnrecorded);
      }
      if (status === 'official') return t(D.keyTrustStatusOfficial);
      return t(D.keyTrustStatusPinned);
    },
    description: (status, recorded) => {
      if (status === 'trusted-custom') return t(D.keyTrustDescTrusted);
      if (status === 'first-use') {
        return t(recorded ? D.keyTrustDescFirstUseRecorded : D.keyTrustDescFirstUseUnrecorded);
      }
      if (status === 'official') return t(D.keyTrustDescOfficial);
      return t(D.keyTrustDescPinned);
    },
    publisher: t(D.publisher),
    keyId: t(D.keyTrustKeyId),
    fingerprint: t(D.keyTrustFingerprint),
    rotation: t(D.keyTrustRotation),
    rotationFrom: (keyId) => tv(D.keyTrustRotationFrom, { keyId }),
    compareTitle: t(D.keyTrustCompareTitle),
    compareBody: t(D.keyTrustCompareBody),
    trustKey: t(D.keyTrustTrustKey),
    trustKeyHelp: t(D.keyTrustTrustKeyHelp),
  };

  const updateReviewReasons = {
    domains: t(D.pageReviewDomains),
    permissions: t(D.pageReviewPermissions),
    'content-flags': t(D.pageReviewContentFlags),
    'publisher-key': t(D.pageReviewPublisherKey),
    'provider-refused': t(D.pageReviewRefused),
    'web-access': t(D.pageReviewWebAccess),
  };

  const trustBadge: ProviderTrustBadgeLabels = {
    revoked: t(D.trustBadgeRevoked),
    held: t(D.trustBadgeHeld),
    paused: t(D.trustBadgePaused),
    builtIn: t(D.trustBadgeBuiltIn),
    unverified: t(D.unverified),
  };

  const trustNotice: ProviderTrustNoticeLabels = {
    revokedTitle: t(D.trustNoticeRevokedTitle),
    revokedBody: t(D.trustNoticeRevokedBody),
    unsignedHeldTitle: t(D.trustNoticeUnsignedHeldTitle),
    unsignedHeldBody: (canReinstall) =>
      t(canReinstall ? D.trustNoticeUnsignedHeldBodyReinstall : D.trustNoticeUnsignedHeldBodyKeep),
    heldTitle: t(D.trustNoticeHeldTitle),
    heldBody: (canReinstall) =>
      t(canReinstall ? D.trustNoticeHeldBodyReinstall : D.trustNoticeHeldBodyKeep),
    pausedTitle: t(D.trustNoticePausedTitle),
    pausedBody: t(D.trustNoticePausedBody),
    pausedReason: (reason) => localized(reason, i18n.locale),
    unsignedReason: t(D.trustNoticeUnsignedReason),
    unverifiedKeyReason: t(D.trustNoticeUnverifiedKeyReason),
    keptUnverifiedTitle: t(D.trustNoticeKeptUnverifiedTitle),
    keptUnverifiedBody: (reason, canReinstall) =>
      tv(
        canReinstall
          ? D.trustNoticeKeptUnverifiedBodyReinstall
          : D.trustNoticeKeptUnverifiedBodyKeep,
        { reason },
      ),
    unverifiedTitle: t(D.trustNoticeUnverifiedTitle),
    unverifiedBody: (reason) => tv(D.trustNoticeUnverifiedBody, { reason }),
    reinstallFromSignedSource: t(D.trustNoticeReinstall),
    keepAsIs: t(D.trustNoticeKeepAsIs),
    putOnHold: t(D.trustNoticePutOnHold),
    holdDialogTitle: (providerName) => tv(D.trustNoticeHoldDialogTitle, { providerName }),
    holdDialogBody: (canReinstall) =>
      t(canReinstall ? D.trustNoticeHoldDialogBodyReinstall : D.trustNoticeHoldDialogBodyKeep),
    close: t(CLOSE),
  };

  const settingsForm: ProviderSettingsFormLabels = {
    providerDefault: t(D.settingsProviderDefault),
    selectAnnouncements: {
      loading: t(LIST_LOADING),
      noResults: t(LIST_NO_RESULTS),
      results: (count) => tv(LIST_RESULTS, { count }),
      removed: (label) => tv(LIST_REMOVED, { label }),
    },
    contentLanguages: t(D.settingsContentLanguages),
    contentLanguagesDescription: t(D.settingsContentLanguagesDescription),
    useAppSetting: t(D.settingsUseAppSetting),
    selectedLanguages: t(D.settingsSelectedLanguages),
    allLanguages: t(D.settingsAllLanguages),
    selectedLanguagesDescription: t(D.settingsSelectedLanguagesDescription),
    selectedLanguagesPlaceholder: t(D.settingsSelectedLanguagesPlaceholder),
    contentRatings: t(D.settingsContentRatings),
    ratingsDescription: t(D.settingsRatingsDescription),
    ratings: {
      safe: t(D.settingsRatingSafe),
      suggestive: t(D.settingsRatingSuggestive),
      mature: t(D.settingsRatingMature),
      explicit: t(D.settingsRatingExplicit),
    },
    allowMatureContent: t(D.settingsAllowMature),
    allowMatureContentDescription: t(D.settingsAllowMatureDescription),
    includedTags: t(D.settingsIncludedTags),
    includedTagsDescription: t(D.settingsIncludedTagsDescription),
    includedTagsPlaceholder: t(D.settingsIncludedTagsPlaceholder),
    excludedTags: t(D.settingsExcludedTags),
    excludedTagsDescription: t(D.settingsExcludedTagsDescription),
    excludedTagsPlaceholder: t(D.settingsExcludedTagsPlaceholder),
    regionLocale: t(D.settingsRegionLocale),
    regionLocaleDescription: t(D.settingsRegionLocaleDescription),
    defaultSort: t(D.settingsDefaultSort),
    defaultSortDescription: t(D.settingsDefaultSortDescription),
    defaultSortLabel: (sort) => {
      if (sort === 'latest') return t(D.settingsSortLatest);
      if (sort === 'popular') return t(D.settingsSortPopular);
      return sort;
    },
    providerOptions: t(D.settingsProviderOptions),
    rateLimit: t(D.settingsRateLimit),
    rateLimitDescription: t(D.settingsRateLimitDescription),
    rateLimitDescriptionWithDefault: (requestsPerMinute) =>
      tv(D.settingsRateLimitDescriptionWithDefault, { requestsPerMinute }),
    authentication: t(D.settingsAuthentication),
    authenticationSession: t(D.settingsAuthenticationSession),
    authenticationPlaceholder: t(D.settingsAuthenticationPlaceholder),
    settingsNotSavedTitle: t(D.settingsNotSavedTitle),
    settingsSaved: t(D.settingsSaved),
    resetToDefaults: t(D.settingsResetToDefaults),
    saveSettings: t(D.settingsSave),
    sectionTitle: t(D.settingsSectionTitle),
    sectionDescription: t(D.settingsSectionDescription),
    validationError: (code, fallbackMessage) => {
      if (code === 'extensions.core.settings.bad_languages') {
        return t(D.settingsValidationBadLanguages);
      }
      if (code === 'extensions.core.settings.bad_rate_limit') {
        return t(D.settingsValidationBadRateLimit);
      }
      return fallbackMessage;
    },
  };

  const page: ExtensionsPageLabels = {
    trustBadge,
    health: {
      ok: t(HEALTH_DESCRIPTORS.ok),
      degraded: t(HEALTH_DESCRIPTORS.degraded),
      broken: t(HEALTH_DESCRIPTORS.broken),
      unknown: t(HEALTH_DESCRIPTORS.unknown),
    },
    unreachable: (cause) => tv(D.pageUnreachable, { phrase: causePhrase(cause) }),
    enabled: t(D.enabled),
    disabled: t(D.disabled),
    recipeSuffix: t(D.recipe),
    unavailableOnWebSuffix: t(D.pageUnavailableOnWeb),
    toggleProvider: (name, enabled) =>
      tv(enabled ? D.pageToggleDisable : D.pageToggleEnable, { name }),
    exportFailedTitle: t(D.pageExportFailed),
    exportedWithWarningsTitle: t(D.pageExportedWithWarnings),
    importFinishedWithWarningsTitle: t(D.pageImportWarnings),
    installedProviders: t(D.installedProviders),
    recipeUnavailableOnWeb: t(D.pageRecipeUnavailable),
    sourceUrl: t(D.pageSourceUrl),
    version: t(D.version),
    capabilities: t(D.capabilities),
    languages: t(D.languages),
    capabilityCount: (count) => tv(D.pageCapabilityCount, { count }),
    noLanguagesDeclared: t(D.pageNoLanguages),
    providerSettingsAndOperations: t(D.pageProviderSettingsAndOperations),
    disableProvider: t(D.disableProvider),
    enableProvider: t(D.enableProvider),
    viewSource: t(D.viewSource),
    providerDetailsHint: t(D.pageProviderDetailsHint),
    exporting: t(D.pageExporting),
    exportExtensions: t(D.pageExportExtensions),
    importedRegistries: t(D.pageImportedRegistries),
    registriesDescription: t(D.pageRegistriesDescription),
    providerCountLoading: t(D.installedProviders),
    providerCount: (count) =>
      count === 1 ? tv(D.pageProviderCountOne, { count }) : tv(D.pageProviderCountOther, { count }),
    addSource: t(D.pageAddSource),
    addSourceDescription: t(D.pageAddSourceDescription),
    retry: t(RETRY),
    emptyNoProviderTitle: t(EMPTY_NO_PROVIDER_TITLE),
    emptyNoProviderDescription: t(EMPTY_NO_PROVIDER_DESCRIPTION),
    fromUrl: t(D.pageFromUrl),
    installRecipe: t(D.pageInstallRecipe),
    importRegistry: t(D.pageImportRegistry),
    trustPublisherKey: t(D.trustPublisherKey),
    chooseProviderPrompt: t(D.pageChooseProvider),
    loadErrorTitle: t(D.pageLoadErrorTitle),
    loadErrorMessage: t(D.pageLoadErrorMessage),
    extensionsTitle: t(D.pageExtensionsTitle),
    thirdPartyWarning: t(D.pageThirdPartyWarning),
    installProvider: t(D.pageInstallProvider),
    updateAvailable: t(D.pageUpdateAvailable),
    checkForUpdates: t(D.detailCheckForUpdates),
    checkingForUpdates: t(D.detailChecking),
    updateToVersion: (version) => tv(D.detailUpdateToVersion, { version }),
    reviewUpdate: t(D.pageReviewUpdate),
    updatingProvider: t(D.detailUpdating),
    updateFailedTitle: t(D.pageUpdateFailed),
    updateCheckFailedTitle: t(D.detailUpdateCheckFailed),
    updateReviewReasons,
    permissionLabel: extensionPermissionLabel,
    contentFlagNames: {
      nsfw: t(D.flagsNsfw),
      suggestive: t(D.flagsSuggestive),
      violence: t(D.flagsViolence),
    },
    updateCheckSummary: {
      'up-to-date': t(D.pageCheckUpToDate),
      'not-offered': t(D.pageCheckNotOffered),
      available: t(D.pageCheckAvailable),
      partial: t(D.pageCheckPartial),
      failed: t(D.pageCheckFailed),
      nothing: t(D.pageCheckNothing),
      offline: t(D.pageCheckOffline),
    },
  };

  const detail: ProviderDetailPageLabels = {
    trustBadge,
    trustNotice,
    settingsForm,
    providerHealth: {
      ok: t(HEALTH_DESCRIPTORS.ok),
      degraded: t(HEALTH_DESCRIPTORS.degraded),
      broken: t(HEALTH_DESCRIPTORS.broken),
      unknown: t(HEALTH_DESCRIPTORS.unknown),
    },
    reportStatus: (status) => t(REPORT_STATUS_DESCRIPTORS[status]),
    checkStatus: (status) => t(CHECK_STATUS_DESCRIPTORS[status]),
    healthCheckLabel: extensionHealthCheckLabel,
    healthCheckReason: extensionHealthCheckReason,
    logLevel: (level) => t(LOG_LEVEL_DESCRIPTORS[level]),
    activityMessage: (entry) => extensionActivityMessage(entry.code, entry.message, entry.details),
    providerDetails: t(D.detailProviderDetails),
    backToExtensions: t(D.detailBackToExtensions),
    unreachableBadge: t(D.detailUnreachableBadge),
    unreachableAria: (providerName, cause) =>
      tv(D.detailUnreachableAria, { providerName, causePhrase: causePhrase(cause) }),
    uninstallTitle: (providerName) => tv(D.detailUninstallTitle, { providerName }),
    uninstallBody: t(D.detailUninstallBody),
    uninstallBuiltInBody: t(D.detailUninstallBuiltInBody),
    cancel: t(D.cancel),
    uninstalling: t(D.detailUninstalling),
    uninstallProvider: t(D.detailUninstallProvider),
    uninstall: t(D.detailUninstall),
    healthCheckTitle: t(D.detailHealthCheckTitle),
    healthCheckDescription: t(D.detailHealthCheckDescription),
    checking: t(D.detailChecking),
    retryHealthCheck: t(D.detailRetryHealthCheck),
    runHealthCheck: t(D.detailRunHealthCheck),
    includeNetworkCheck: t(D.detailIncludeNetworkCheck),
    noHealthCheckYet: t(D.detailNoHealthCheckYet),
    lastCheck: (formattedDate) => tv(D.detailLastCheck, { formattedDate }),
    healthCheckFailedTitle: t(D.detailHealthCheckFailed),
    healthCheckResults: t(D.detailHealthCheckResults),
    overall: t(D.detailOverall),
    updatesTitle: t(D.updates),
    updatesDescription: t(D.detailUpdatesDescription),
    retryUpdateCheck: t(D.detailRetryUpdateCheck),
    checkForUpdates: t(D.detailCheckForUpdates),
    updateToVersion: (version) => tv(D.detailUpdateToVersion, { version }),
    noManifestUrl: t(D.detailNoManifestUrl),
    updateCheckFailedTitle: t(D.detailUpdateCheckFailed),
    updateCheckMessage: (status, remoteVersion, fallback) => {
      // English keeps the provider-check message exactly as rendered before the
      // seam (the core fallback, or the package's status fallback).
      if (i18n.locale === 'en') {
        return fallback ?? tv(D.detailUpdateCheckGeneric, { status });
      }
      if (status === 'available' && remoteVersion !== undefined) {
        return tv(D.detailUpdateCheckAvailable, { remoteVersion });
      }
      if (status === 'up-to-date' && remoteVersion !== undefined) {
        return tv(D.detailUpdateCheckUpToDate, { remoteVersion });
      }
      if (status === 'older' && remoteVersion !== undefined) {
        return tv(D.detailUpdateCheckOlder, { remoteVersion });
      }
      if (status === 'no-manifest-url') return t(D.detailUpdateCheckNoManifestUrl);
      if (status === 'not-offered') return t(D.detailUpdateCheckNotOffered);
      if (status === 'invalid') return t(D.detailUpdateCheckInvalid);
      if (status === 'network-error') return t(D.detailUpdateCheckNetworkError);
      if (status === 'cancelled') return t(D.detailUpdateCheckCancelled);
      if (fallback !== undefined) return fallback;
      return tv(D.detailUpdateCheckGeneric, { status });
    },
    noUpdateCheckYet: t(D.detailNoUpdateCheckYet),
    updateConfirmTitle: (providerName, version) =>
      tv(D.detailUpdateConfirmTitle, { providerName, version }),
    updateConfirmBody: t(D.detailUpdateConfirmBody),
    updateReviewReasons,
    updating: t(D.detailUpdating),
    updateProvider: t(D.detailUpdateProvider),
    filterByLevel: t(D.detailFilterByLevel),
    filterAllLevels: t(D.detailFilterAllLevels),
    filterInfo: t(D.detailFilterInfo),
    filterWarnings: t(D.detailFilterWarnings),
    filterErrors: t(D.detailFilterErrors),
    activityEmpty: (level) => {
      if (level === 'all') return t(D.detailActivityEmptyAll);
      if (level === 'info') return t(D.detailActivityEmptyInfo);
      if (level === 'warn') return t(D.detailActivityEmptyWarn);
      return t(D.detailActivityEmptyError);
    },
    activityTitle: t(D.detailActivityTitle),
    activityDescription: t(D.detailActivityDescription),
    exportActivity: t(D.detailExportActivity),
    clearing: t(D.detailClearing),
    clearActivity: t(D.detailClearActivity),
    activityLoadFailedTitle: t(D.detailActivityLoadFailed),
    activityEntries: t(D.detailActivityEntries),
    webAccess: t(D.detailWebAccess),
    desktopAppOnly: t(D.detailDesktopAppOnly),
    checksumIntegrityOnly: t(D.detailChecksumIntegrityOnly),
    recipe: t(D.recipe),
    enabled: t(D.enabled),
    disabled: t(D.disabled),
    disableProvider: t(D.disableProvider),
    enableProvider: t(D.enableProvider),
    viewSource: t(D.viewSource),
    providerWarningsTitle: t(D.detailProviderWarningsTitle),
    warningText: extensionWarningText,
    overviewTitle: t(D.detailOverviewTitle),
    overviewDescription: t(D.detailOverviewDescription),
    publisher: t(D.publisher),
    unknown: t(D.unknown),
    platforms: t(D.platforms),
    languages: t(D.languages),
    installed: t(D.detailInstalled),
    loadErrorTitle: t(D.detailLoadErrorTitle),
    loadErrorMessage: t(D.detailLoadErrorMessage),
    retry: t(RETRY),
    providerNotFoundTitle: t(EMPTY_PROVIDER_NOT_FOUND_TITLE),
    providerNotFoundDescription: t(EMPTY_PROVIDER_NOT_FOUND_DESCRIPTION),
    close: t(CLOSE),
    capabilitiesTitle: t(D.capabilities),
    capabilitiesDescription: t(D.detailCapabilitiesDescription),
    noEnabledCapabilities: t(D.detailNoEnabledCapabilities),
    disabledCapabilities: (labels) => tv(D.detailDisabledCapabilities, { list: labels.join(', ') }),
    capabilityLabel: extensionCapabilityLabel,
    permissionsTitle: t(D.permissions),
    permissionsDescription: t(D.detailPermissionsDescription),
    permissionLabel: extensionPermissionLabel,
    permissionDescription: extensionPermissionDescription,
    contentFlagsTitle: t(D.contentFlags),
    contentFlagsDescription: t(D.detailContentFlagsDescription),
    contentFlagNames: {
      nsfw: t(D.flagsNsfw),
      suggestive: t(D.flagsSuggestive),
      violence: t(D.flagsViolence),
    },
    contentFlagAria: (flag) => tv(D.detailContentFlagAria, { name: t(FLAG_DESCRIPTORS[flag]) }),
    affectedTitlesTitle: t(D.detailAffectedTitlesTitle),
    affectedTitlesDescription: t(D.detailAffectedTitlesDescription),
    affectedTitlesCount: (count) => tv(D.detailAffectedTitlesCount, { count }),
    affectedTitlesEmpty: t(D.detailAffectedTitlesEmpty),
    affectedTitlesLoadErrorTitle: t(D.detailAffectedTitlesLoadErrorTitle),
    affectedTitlesListAria: t(D.detailAffectedTitlesListAria),
    affectedTitlesChooseSource: t(D.sourceHealthChooseSource),
    affectedTitlesChooseSourceAria: (title) => tv(D.sourceHealthChooseSourceAria, { title }),
    affectedTitlesNoAlternate: t(D.sourceHealthNoAlternate),
    affectedTitlesManageProviders: t(D.sourceHealthManageProviders),
    affectedTitlesFailed: t(D.detailAffectedTitlesFailed),
    affectedTitlesSkipped: t(D.detailAffectedTitlesSkipped),
    affectedTitlesShowAll: (count) => tv(D.detailAffectedTitlesShowAll, { count }),
    affectedTitlesShowFewer: t(D.detailAffectedTitlesShowFewer),
  };

  const installPreview: InstallPreviewLabels = {
    flags: contentFlags,
    keyTrust,
    version: t(D.version),
    publisher: t(D.publisher),
    unknown: t(D.unknown),
    source: t(D.source),
    manifestUrl: t(D.manifestUrl),
    platforms: t(D.platforms),
    languages: t(D.languages),
    capabilities: t(D.capabilities),
    capabilityLabel: extensionCapabilityLabel,
    permissionLabel: extensionPermissionLabel,
    limitationText: (capability, restriction) =>
      restriction === undefined
        ? tv(D.previewLimitationNotSupported, { capability })
        : tv(D.previewLimitationWithRestriction, { capability, restriction }),
    noneDeclared: t(D.noneDeclared),
    capabilityLimitations: t(D.previewCapabilityLimitations),
    permissions: t(D.permissions),
    networkDomains: t(D.networkDomains),
    noNetworkAccess: t(D.previewNoNetworkAccess),
    checksum: t(D.previewChecksum),
    checksumStatus: (status) =>
      t(status === 'present_unverified' ? D.previewChecksumPresent : D.previewChecksumNotProvided),
    signature: t(D.signature),
    signatureText: (status, keyId, keyTrustStatus) => {
      if (status === 'present_unverified') return t(D.previewSignaturePresent);
      if (status !== 'verified') return t(D.previewSignatureNotProvided);
      const untrustedCustom =
        keyTrustStatus !== undefined &&
        keyTrustStatus !== 'official' &&
        keyTrustStatus !== 'trusted-custom';
      return tv(untrustedCustom ? D.previewSignatureUnverifiedKey : D.previewSignatureVerified, {
        keyId,
      });
    },
    unknownKey: t(D.previewUnknownKey),
    contentFlagsTitle: t(D.contentFlags),
    matureContentTitle: t(D.previewMatureContentTitle),
    matureContentBody: (flags) => tv(D.previewMatureContentBody, { list: flags.join(', ') }),
    reviewWarningsTitle: t(D.previewReviewWarningsTitle),
    warningText: extensionWarningText,
  };

  const install: InstallProviderDialogLabels = {
    preview: installPreview,
    title: t(D.installTitle),
    description: t(D.installDescription),
    close: t(CLOSE),
    manifestUrl: t(D.manifestUrl),
    installFailedTitle: t(D.installFailedTitle),
    cancel: t(D.cancel),
    confirmInstall: t(D.confirmInstall),
    fetching: t(D.installFetching),
    reviewManifest: t(D.installReviewManifest),
  };

  const recipe: RecipeInstallDialogLabels = {
    keyTrust,
    contentFlags,
    installRecipeTitle: t(D.recipeInstallTitle),
    reviewUpdateTitle: t(D.recipeReviewUpdateTitle),
    description: t(D.recipeDescription),
    close: t(CLOSE),
    recipeJson: t(D.recipeJson),
    recipeFile: t(D.recipeFile),
    recipeUrl: t(D.recipeUrl),
    load: t(D.load),
    cancel: t(D.cancel),
    loading: t(D.loading),
    reviewing: t(D.recipeReviewing),
    reviewRecipe: t(D.recipeReviewRecipe),
    applying: t(D.recipeApplying),
    applyUpdate: t(D.recipeApplyUpdate),
    confirmInstall: t(D.confirmInstall),
    recipeRejectedTitle: t(D.recipeRejectedTitle),
    reinstallTitle: (providerName) => tv(D.recipeReinstallTitle, { providerName }),
    reinstallBody: t(D.recipeReinstallBody),
    source: t(D.source),
    publisher: t(D.publisher),
    unverified: t(D.unverified),
    signature: t(D.signature),
    permissions: t(D.permissions),
    permissionLabel: extensionPermissionLabel,
    capabilityLabel: extensionCapabilityLabel,
    noneDeclared: t(D.noneDeclared),
    updates: t(D.updates),
    manualUpdates: t(D.recipeManualUpdates),
    desktopOnly: t(D.pageRecipeUnavailable),
    version: t(D.version),
    languages: t(D.languages),
    capabilities: t(D.capabilities),
    networkDomains: t(D.networkDomains),
    checksum: t(D.recipeChecksum),
    contentFlagsTitle: t(D.contentFlags),
    wasVersion: (version) => tv(D.recipeWasVersion, { version }),
    signatureText: (status, keyId, revision, keyTrustStatus) => {
      if (status !== 'verified') return t(D.recipeSignatureUnverified);
      const values = { keyId: keyId ?? '', revision: revision ?? '' };
      if (keyTrustStatus === undefined || keyTrustStatus === 'official') {
        return tv(D.recipeSignatureVerified, values);
      }
      if (keyTrustStatus === 'trusted-custom') {
        return tv(D.recipeSignatureTrustedCustom, values);
      }
      return tv(D.recipeSignatureUnverifiedKey, values);
    },
    domainsChangedTitle: t(D.recipeDomainsChangedTitle),
    domainsChangedBody: t(D.recipeDomainsChangedBody),
    domainsAdded: t(D.recipeDomainsAdded),
    domainsRemoved: t(D.recipeDomainsRemoved),
    capabilitiesAdded: t(D.recipeCapabilitiesAdded),
    capabilitiesRemoved: t(D.recipeCapabilitiesRemoved),
    languagesAdded: t(D.recipeLanguagesAdded),
    languagesRemoved: t(D.recipeLanguagesRemoved),
    contentFlagsChanged: t(D.recipeContentFlagsChanged),
    contentFlagChange: (flag: RecipeContentFlag, from, to) =>
      tv(D.recipeContentFlagChange, {
        flagLabel: t(RECIPE_FLAG_DESCRIPTORS[flag]),
        fromLabel: t(from ? D.recipeValueYes : D.recipeValueNo),
        toLabel: t(to ? D.recipeValueYes : D.recipeValueNo),
      }),
    noVisibleChanges: t(D.recipeNoVisibleChanges),
  };

  const registry: RegistryImportDialogLabels = {
    preview: installPreview,
    keyTrust,
    title: t(D.registryTitle),
    description: t(D.registryDescription),
    close: t(CLOSE),
    importFailedTitle: t(D.registryImportFailed),
    fileReadFailedTitle: t(D.registryFileReadFailed),
    fileReadError: t(D.registryFileReadError),
    jsonLabel: t(D.registryJsonLabel),
    fileLabel: t(D.registryFileLabel),
    urlLabel: t(D.registryUrlLabel),
    loading: t(D.loading),
    load: t(D.load),
    skippedTitle: t(D.registrySkippedTitle),
    registryFallbackName: t(D.registryFallbackName),
    providerEntryCount: (count) =>
      count === 1
        ? tv(D.registryEntryCountOne, { count })
        : tv(D.registryEntryCountOther, { count }),
    signedEntry: (publisherId, keyId, revision, keyUnverified) =>
      tv(keyUnverified ? D.registrySignedEntryUnverified : D.registrySignedEntry, {
        publisherId,
        keyId,
        revision,
      }),
    unverifiedSignature: t(D.registryUnverifiedSignature),
    unverifiedUnsigned: t(D.registryUnverifiedUnsigned),
    registryOnly: t(D.registryOnly),
    registryOnlyBody: t(D.registryOnlyBody),
    checkingManifests: t(D.registryCheckingManifests),
    checkingManifestsBody: t(D.registryCheckingManifestsBody),
    providerInstallCount: (count) =>
      count === 1
        ? tv(D.registryInstallCountOne, { count })
        : tv(D.registryInstallCountOther, { count }),
    manifestsReadyBody: t(D.registryManifestsReadyBody),
    registriesToSave: (names) => tv(D.registryRegistriesToSave, { list: names.join(', ') }),
    enabledAfterImport: t(D.registryEnabledAfterImport),
    disabledAfterImport: t(D.registryDisabledAfterImport),
    updatesFromTo: (from, to) => tv(D.registryUpdatesFromTo, { from: from ?? '', to: to ?? '' }),
    cancel: t(D.cancel),
    checking: t(D.registryChecking),
    previewButton: t(D.registryPreviewButton),
    importRegistry: t(D.registryImportRegistry),
    importExtensions: t(D.registryImportExtensions),
    warningText: extensionWarningText,
  };

  const manualKey: ManualPublisherKeyDialogLabels = {
    keyTrust,
    title: t(D.manualKeyTitle),
    description: t(D.manualKeyDescription),
    close: t(CLOSE),
    done: t(D.manualKeyDone),
    cancel: t(D.cancel),
    computing: t(D.manualKeyComputing),
    showFingerprint: t(D.manualKeyShowFingerprint),
    startOver: t(D.manualKeyStartOver),
    publisherId: t(D.manualKeyPublisherId),
    publisherPlaceholder: t(D.manualKeyPublisherPlaceholder),
    keyId: t(D.keyTrustKeyId),
    keyIdPlaceholder: t(D.manualKeyKeyIdPlaceholder),
    publicKey: t(D.manualKeyPublicKey),
    publicKeyPlaceholder: t(D.manualKeyPublicKeyPlaceholder),
    officialKeyTitle: t(D.manualKeyOfficialTitle),
    officialKeyBody: t(D.manualKeyOfficialBody),
    official: t(D.official),
    publisher: t(D.publisher),
    fingerprint: t(D.keyTrustFingerprint),
    errorTitle: (code) => {
      if (code === 'extensions.catalog.key_substitution') return t(D.manualKeyErrorSubstitution);
      if (code === 'extensions.catalog.key_revoked') return t(D.manualKeyErrorRevoked);
      if (code === 'extensions.catalog.key_fingerprint_mismatch') {
        return t(D.manualKeyErrorFingerprintMismatch);
      }
      if (code === 'extensions.catalog.publisher_key_invalid') return t(D.manualKeyErrorInvalid);
      if (code === 'extensions.catalog.key_conflict') return t(D.manualKeyErrorConflict);
      return t(D.manualKeyErrorFallback);
    },
    savedFingerprintLabel: (source) => {
      if (source === 'official') return t(D.manualKeySavedOfficial);
      if (source === 'pinned') return t(D.manualKeySavedPinned);
      return t(D.manualKeySavedConfirmed);
    },
    enteredFingerprint: t(D.manualKeyEnteredFingerprint),
  };

  return {
    contentFlags,
    keyTrust,
    trustBadge,
    trustNotice,
    settingsForm,
    page,
    detail,
    installPreview,
    install,
    recipe,
    registry,
    manualKey,
  };
}

/**
 * The label set for the active locale. The cache keeps object identity stable
 * across route rerenders so memoized package rows do not re-render for a fresh
 * prop object, and returns the next locale's objects after a language switch.
 */
export function extensionsPackageLabelsForLocale(i18n: I18n): ExtensionsPackageLabels {
  const cached = labelsByLocale.get(i18n.locale);
  if (cached !== undefined) return cached;
  const labels = extensionsPackageLabels(i18n);
  labelsByLocale.set(i18n.locale, labels);
  return labels;
}
