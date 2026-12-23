import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import type { ExtensionInstallWarning } from '@app/shared';
import { i18n } from '@/i18n/runtime';
import { coreErrorMessage } from '@/lib/core-error-copy';

/** Shared capability/permission ids → localized descriptors; storage stays enum-keyed. */
const CAPABILITY_LABELS: Readonly<Record<string, MessageDescriptor>> = {
  'discovery.search': msg({ id: 'extensions.capability.discovery.search', message: 'Search' }),
  'discovery.advancedSearch': msg({
    id: 'extensions.capability.discovery.advancedSearch',
    message: 'Advanced search',
  }),
  'discovery.latest': msg({
    id: 'extensions.capability.discovery.latest',
    message: 'Latest updates',
  }),
  'discovery.popular': msg({
    id: 'extensions.capability.discovery.popular',
    message: 'Popular titles',
  }),
  'discovery.browse': msg({
    id: 'extensions.capability.discovery.browse',
    message: 'Browse catalogs',
  }),
  'metadata.details': msg({
    id: 'extensions.capability.metadata.details',
    message: 'Series details',
  }),
  'metadata.chapters': msg({
    id: 'extensions.capability.metadata.chapters',
    message: 'Chapter lists',
  }),
  'metadata.pages': msg({ id: 'extensions.capability.metadata.pages', message: 'Page images' }),
  'metadata.recommendations': msg({
    id: 'extensions.capability.metadata.recommendations',
    message: 'Recommendations',
  }),
  'metadata.relatedTitles': msg({
    id: 'extensions.capability.metadata.relatedTitles',
    message: 'Related titles',
  }),
  'metadata.tags': msg({ id: 'extensions.capability.metadata.tags', message: 'Tags' }),
  'metadata.languages': msg({
    id: 'extensions.capability.metadata.languages',
    message: 'Languages',
  }),
  'auth.login': msg({ id: 'extensions.capability.auth.login', message: 'Login' }),
  'auth.logout': msg({ id: 'extensions.capability.auth.logout', message: 'Logout' }),
  'auth.library': msg({
    id: 'extensions.capability.auth.library',
    message: 'Remote library',
  }),
  'content.nsfw': msg({ id: 'extensions.capability.content.nsfw', message: 'Mature content' }),
  'content.ratingFilter': msg({
    id: 'extensions.capability.content.ratingFilter',
    message: 'Content rating filters',
  }),
  'content.tagFilter': msg({
    id: 'extensions.capability.content.tagFilter',
    message: 'Tag filters',
  }),
  'download.chapters': msg({
    id: 'extensions.capability.download.chapters',
    message: 'Chapter downloads',
  }),
  'download.pages': msg({
    id: 'extensions.capability.download.pages',
    message: 'Page downloads',
  }),
  'tracking.sync': msg({
    id: 'extensions.capability.tracking.sync',
    message: 'Progress sync',
  }),
  'tracking.link': msg({
    id: 'extensions.capability.tracking.link',
    message: 'External tracking links',
  }),
  'ops.officialApi': msg({
    id: 'extensions.capability.ops.officialApi',
    message: 'Official API',
  }),
  'ops.scraping': msg({ id: 'extensions.capability.ops.scraping', message: 'Web scraping' }),
  'ops.antiBot': msg({
    id: 'extensions.capability.ops.antiBot',
    message: 'Anti-bot measures',
  }),
};

const PERMISSION_LABELS: Readonly<Record<string, MessageDescriptor>> = {
  'network.http': msg({ id: 'extensions.permission.network.http', message: 'HTTP network' }),
  'network.websocket': msg({
    id: 'extensions.permission.network.websocket',
    message: 'WebSocket network',
  }),
  'storage.local': msg({ id: 'extensions.permission.storage.local', message: 'Local storage' }),
  'storage.read': msg({ id: 'extensions.permission.storage.read', message: 'Read storage' }),
  'storage.write': msg({ id: 'extensions.permission.storage.write', message: 'Write storage' }),
};

const PERMISSION_DESCRIPTIONS: Readonly<Record<string, MessageDescriptor>> = {
  'network.http': msg({
    id: 'extensions.permission.network.http.description',
    message: 'Access remote servers over HTTP or HTTPS.',
  }),
  'network.websocket': msg({
    id: 'extensions.permission.network.websocket.description',
    message: 'Use WebSocket connections.',
  }),
  'storage.local': msg({
    id: 'extensions.permission.storage.local.description',
    message: 'Persist small amounts of data locally.',
  }),
  'storage.read': msg({
    id: 'extensions.permission.storage.read.description',
    message: 'Read stored provider data.',
  }),
  'storage.write': msg({
    id: 'extensions.permission.storage.write.description',
    message: 'Write stored provider data.',
  }),
};

/** Health check labels keyed by the stable check id. */
const HEALTH_CHECK_LABELS: Readonly<Record<string, MessageDescriptor>> = {
  installed: msg({ id: 'extensions.healthCheck.label.installed', message: 'Install record' }),
  manifest: msg({ id: 'extensions.healthCheck.label.manifest', message: 'Manifest' }),
  version: msg({ id: 'extensions.healthCheck.label.version', message: 'Version' }),
  'source-url': msg({ id: 'extensions.healthCheck.label.sourceUrl', message: 'Source URL' }),
  'manifest-url': msg({
    id: 'extensions.healthCheck.label.manifestUrl',
    message: 'Manifest URL',
  }),
  enabled: msg({ id: 'extensions.healthCheck.label.enabled', message: 'Enabled' }),
  runtime: msg({ id: 'extensions.healthCheck.label.runtime', message: 'Runtime binding' }),
  capabilities: msg({ id: 'extensions.healthCheck.label.capabilities', message: 'Capabilities' }),
  network: msg({ id: 'extensions.healthCheck.label.network', message: 'Network' }),
};

/** Health check reasons keyed by the core reason code; params fill placeholders. */
const HEALTH_CHECK_REASONS: Readonly<Record<string, MessageDescriptor>> = {
  not_installed: msg({
    id: 'extensions.healthCheck.reason.notInstalled',
    message: 'Provider is not installed.',
  }),
  manifest_invalid: msg({
    id: 'extensions.healthCheck.reason.manifestInvalid',
    message: 'Manifest is invalid.',
  }),
  manifest_no_capability: msg({
    id: 'extensions.healthCheck.reason.manifestNoCapability',
    message: 'Manifest declares no enabled capability.',
  }),
  duplicate_capability_details: msg({
    id: 'extensions.healthCheck.reason.duplicateCapabilityDetails',
    message: 'Duplicate capability details for {key}.',
  }),
  capability_details_undeclared: msg({
    id: 'extensions.healthCheck.reason.capabilityDetailsUndeclared',
    message: 'Capability details declare {key}, which the manifest does not enable.',
  }),
  capability_count: msg({
    id: 'extensions.healthCheck.reason.capabilityCount',
    message: '{count, plural, one {# declared capability.} other {# declared capabilities.}}',
  }),
  version_invalid_semver: msg({
    id: 'extensions.healthCheck.reason.versionInvalidSemver',
    message: 'Installed version is not valid semver.',
  }),
  version_mismatch: msg({
    id: 'extensions.healthCheck.reason.versionMismatch',
    message: 'Installed version does not match the manifest version.',
  }),
  version_value: msg({
    id: 'extensions.healthCheck.reason.versionValue',
    message: 'v{version}',
  }),
  source_url_invalid: msg({
    id: 'extensions.healthCheck.reason.sourceUrlInvalid',
    message: 'Source URL must be an http(s) URL.',
  }),
  manifest_url_missing: msg({
    id: 'extensions.healthCheck.reason.manifestUrlMissing',
    message: 'No manifest URL recorded; updates are unavailable.',
  }),
  manifest_url_invalid: msg({
    id: 'extensions.healthCheck.reason.manifestUrlInvalid',
    message: 'Manifest URL must be an http(s) URL.',
  }),
  provider_disabled_checks_skipped: msg({
    id: 'extensions.healthCheck.reason.providerDisabledChecksSkipped',
    message: 'Provider is disabled; remote checks are skipped.',
  }),
  runtime_registry_missing: msg({
    id: 'extensions.healthCheck.reason.runtimeRegistryMissing',
    message: 'No runtime registry was supplied.',
  }),
  runtime_binding_missing: msg({
    id: 'extensions.healthCheck.reason.runtimeBindingMissing',
    message: 'No runtime binding is registered.',
  }),
  network_check_unavailable: msg({
    id: 'extensions.healthCheck.reason.networkCheckUnavailable',
    message: 'Network check is unavailable while the provider is disabled or structurally broken.',
  }),
  network_responded: msg({
    id: 'extensions.healthCheck.reason.networkResponded',
    message: 'Provider responded.',
  }),
  network_check_cancelled: msg({
    id: 'extensions.healthCheck.reason.networkCheckCancelled',
    message: 'Network check was cancelled.',
  }),
  network_request_failed: msg({
    id: 'extensions.healthCheck.reason.networkRequestFailed',
    message: 'Provider request failed.',
  }),
};

/** Activity log message templates keyed by the stored log code. */
const ACTIVITY_MESSAGES: Readonly<Record<string, MessageDescriptor>> = {
  'extensions.health.ok': msg({
    id: 'extensions.activity.health',
    message: 'Health check: {passed} passed, {failed} failed, {degraded} degraded.',
  }),
  'extensions.health.degraded': msg({
    id: 'extensions.activity.health',
    message: 'Health check: {passed} passed, {failed} failed, {degraded} degraded.',
  }),
  'extensions.health.broken': msg({
    id: 'extensions.activity.health',
    message: 'Health check: {passed} passed, {failed} failed, {degraded} degraded.',
  }),
  'extensions.ops.installed': msg({
    id: 'extensions.activity.installed',
    message: 'Installed v{version}.',
  }),
  'extensions.ops.updated': msg({
    id: 'extensions.activity.updated',
    message: 'Updated to v{version}.',
  }),
  'extensions.ops.uninstalled': msg({
    id: 'extensions.activity.uninstalled',
    message: 'Provider uninstalled.',
  }),
  'extensions.ops.legacy_declined': msg({
    id: 'extensions.activity.legacyDeclined',
    message: 'Kept this unverified provider by explicit choice.',
  }),
  'extensions.ops.legacy_held': msg({
    id: 'extensions.activity.legacyHeld',
    message: 'Put this unverified provider on hold until it is reinstalled.',
  }),
  'extensions.update_check.available': msg({
    id: 'extensions.activity.updateCheck.available',
    message: 'Update check: an update is available.',
  }),
  'extensions.update_check.up-to-date': msg({
    id: 'extensions.activity.updateCheck.upToDate',
    message: 'Update check: the provider is up to date.',
  }),
  'extensions.update_check.older': msg({
    id: 'extensions.activity.updateCheck.older',
    message: 'Update check: the remote version is older than the installed version.',
  }),
  'extensions.update_check.no-manifest-url': msg({
    id: 'extensions.activity.updateCheck.noManifestUrl',
    message: 'Update check: no manifest URL is recorded.',
  }),
  'extensions.update_check.not-offered': msg({
    id: 'extensions.activity.updateCheck.notOffered',
    message: 'Update check: no update is offered for this source.',
  }),
  'extensions.update_check.invalid': msg({
    id: 'extensions.activity.updateCheck.invalid',
    message: 'Update check: the result is not valid.',
  }),
  'extensions.update_check.network-error': msg({
    id: 'extensions.activity.updateCheck.networkError',
    message: 'Update check: network error.',
  }),
  'extensions.update_check.cancelled': msg({
    id: 'extensions.activity.updateCheck.cancelled',
    message: 'Update check cancelled.',
  }),
  'extensions.logs.failure': msg({
    id: 'extensions.activity.failure',
    message: 'Provider operation failed.',
  }),
};

/** Install/registry warnings keyed by their stable messageKey descriptor. */
const WARNING_MESSAGES: Readonly<Record<string, MessageDescriptor>> = {
  'extensions.warning.registry.entryNotObject': msg({
    id: 'extensions.warning.registry.entryNotObject',
    message: 'Entry {index} is not an object.',
  }),
  'extensions.warning.registry.entryMissingName': msg({
    id: 'extensions.warning.registry.entryMissingName',
    message: 'Entry {index} is missing a provider name.',
  }),
  'extensions.warning.registry.entryMissingManifestUrl': msg({
    id: 'extensions.warning.registry.entryMissingManifestUrl',
    message: 'Entry {index} is missing a manifest URL.',
  }),
  'extensions.warning.registry.entryInvalidManifestUrl': msg({
    id: 'extensions.warning.registry.entryInvalidManifestUrl',
    message: 'Entry {index} has an invalid manifest URL.',
  }),
  'extensions.warning.import.registryNotObject': msg({
    id: 'extensions.warning.import.registryNotObject',
    message: 'Registry {index} is not an object.',
  }),
  'extensions.warning.import.registryNeedsNameUrl': msg({
    id: 'extensions.warning.import.registryNeedsNameUrl',
    message: 'Registry {index} needs a name and URL.',
  }),
  'extensions.warning.import.registryInvalidUrl': msg({
    id: 'extensions.warning.import.registryInvalidUrl',
    message: 'Registry {index} has an invalid URL.',
  }),
  'extensions.warning.import.providerMissingName': msg({
    id: 'extensions.warning.import.providerMissingName',
    message: 'Extension {index} is missing a provider name.',
  }),
  'extensions.warning.import.providerMissingManifestUrl': msg({
    id: 'extensions.warning.import.providerMissingManifestUrl',
    message: '{name} has no recorded manifest URL and will be skipped.',
  }),
  'extensions.warning.import.providerInvalidManifestUrl': msg({
    id: 'extensions.warning.import.providerInvalidManifestUrl',
    message: '{name} has an invalid manifest URL and will be skipped.',
  }),
  'extensions.warning.import.providerSkipped': msg({
    id: 'extensions.warning.import.providerSkipped',
    message: '{name} could not be reviewed and will be skipped.',
  }),
  'extensions.warning.import.providerFailed': msg({
    id: 'extensions.warning.import.providerFailed',
    message: 'Could not install {name}.',
  }),
  'extensions.warning.export.missingManifestUrl': msg({
    id: 'extensions.warning.export.missingManifestUrl',
    message:
      '{name} has no recorded manifest URL and will be skipped on import. Reinstall it from its manifest URL to include it.',
  }),
};

function formatDescriptor(descriptor: MessageDescriptor, params: Record<string, unknown>): string {
  if (Object.keys(params).length === 0) return i18n._(descriptor);
  return (
    i18n._ as unknown as (descriptor: MessageDescriptor, values?: Record<string, unknown>) => string
  )(descriptor, params);
}

export function extensionCapabilityLabel(key: string): string {
  const descriptor = CAPABILITY_LABELS[key];
  return descriptor === undefined ? key : i18n._(descriptor);
}

export function extensionPermissionLabel(key: string): string {
  const descriptor = PERMISSION_LABELS[key];
  return descriptor === undefined ? key : i18n._(descriptor);
}

export function extensionPermissionDescription(key: string): string {
  const descriptor = PERMISSION_DESCRIPTIONS[key];
  return descriptor === undefined ? '' : i18n._(descriptor);
}

export function extensionHealthCheckLabel(checkId: string, fallback: string): string {
  if (i18n.locale === 'en') return fallback;
  const descriptor = HEALTH_CHECK_LABELS[checkId];
  return descriptor === undefined ? fallback : i18n._(descriptor);
}

export function extensionHealthCheckReason(
  code: string | undefined,
  params: Readonly<Record<string, string | number>> | undefined,
  fallback: string | undefined,
): string {
  if (i18n.locale === 'en') return fallback ?? '';
  if (code === undefined) return fallback ?? '';
  const descriptor = HEALTH_CHECK_REASONS[code];
  if (descriptor === undefined) return fallback ?? '';
  return formatDescriptor(descriptor, params === undefined ? {} : { ...params });
}

export function extensionActivityMessage(
  code: string,
  message: string,
  details: Record<string, unknown> | null,
): string {
  if (i18n.locale === 'en') return message;
  const descriptor = ACTIVITY_MESSAGES[code];
  if (descriptor !== undefined) {
    const params: Record<string, unknown> = {};
    if (details !== null) {
      for (const key of ['version', 'passed', 'failed', 'degraded']) {
        if (details[key] !== undefined) params[key] = details[key];
      }
    }
    // The health template needs all three counts; old rows without them fall back to English.
    if (code.startsWith('extensions.health.') && params['passed'] === undefined) return message;
    return formatDescriptor(descriptor, params);
  }
  const errorDetails =
    details === null
      ? undefined
      : Object.fromEntries(
          Object.entries(details).filter(
            (entry): entry is [string, string | number | boolean | null] =>
              entry[1] === null ||
              typeof entry[1] === 'string' ||
              typeof entry[1] === 'number' ||
              typeof entry[1] === 'boolean',
          ),
        );
  return coreErrorMessage(code, message, errorDetails);
}

export function extensionWarningText(warning: ExtensionInstallWarning): string {
  if (i18n.locale === 'en') return warning.message;
  const descriptor =
    warning.messageKey === undefined ? undefined : WARNING_MESSAGES[warning.messageKey];
  if (descriptor !== undefined) {
    const params: Record<string, unknown> = {};
    if (warning.params !== undefined) {
      for (const [key, value] of Object.entries(warning.params)) params[key] = value;
    }
    return formatDescriptor(descriptor, params);
  }
  return coreErrorMessage(warning.code, warning.message);
}
