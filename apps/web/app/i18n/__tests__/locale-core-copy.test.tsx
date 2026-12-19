// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  classifyAppError,
  toExtensionInstallId,
  toProviderId,
  type ProviderManifest,
} from '@app/shared';
import type { ProviderDetailData } from '@app/extensions';
import { i18n, activateLocale } from '../runtime.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import { actionFailureMessage } from '@/lib/app-feedback';
import { coreErrorMessage } from '@/lib/core-error-copy';
import { failureDetailsText } from '@/lib/failure-copy';
import { extensionsPackageLabels } from '@/features/extensions';
import {
  extensionActivityMessage,
  extensionCapabilityLabel,
  extensionHealthCheckLabel,
  extensionHealthCheckReason,
  extensionPermissionDescription,
  extensionPermissionLabel,
  extensionWarningText,
} from '@/features/extensions/extensions-data-copy';
import {
  LocalizedManualPublisherKeyDialog,
  LocalizedProviderDetailPage,
} from '@/features/extensions';

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

describe('core-data copy seam web mapping', () => {
  it('localizes coded core errors in Spanish, fixes the rate-limit save error and falls back for unknown codes', async () => {
    const tooHigh = {
      code: 'extensions.core.settings.bad_rate_limit',
      message: 'rateLimitOverrideRpm must be at most 10000.',
      details: { reason: 'too_high', max: 10000 },
    };
    await activateLocale('es');
    expect(actionFailureMessage(tooHigh, 'Fallback.')).toBe(
      'El límite de peticiones debe ser como máximo 10000.',
    );
    expect(actionFailureMessage(tooHigh, 'Fallback.')).not.toBe(tooHigh.message);
    expect(
      actionFailureMessage(
        {
          code: 'extensions.core.settings.bad_rate_limit',
          message: 'rateLimitOverrideRpm must be a non-negative number.',
        },
        'Fallback.',
      ),
    ).toBe('El límite de peticiones debe ser un número no negativo.');
    expect(
      coreErrorMessage(
        'extensions.catalog.publisher_key_invalid',
        'Private key material is never accepted or stored. Enter only a publisher public key.',
        { reason: 'private_key_material' },
      ),
    ).toBe(
      'Nunca se aceptan ni se almacenan claves privadas. Introduce solo la clave pública del editor.',
    );
    expect(
      coreErrorMessage('extensions.core.fetch.http_error', 'manifest fetch failed with HTTP 503.', {
        status: 503,
      }),
    ).toBe('El servidor respondió con HTTP 503.');
    // An unknown code keeps the caller's message, never the raw id.
    expect(coreErrorMessage('custom.code', 'Mensaje propio.', undefined)).toBe('Mensaje propio.');
    expect(coreErrorMessage('unknown.code', 'Fallback.', undefined)).toBe('Fallback.');

    await activateLocale('en');
    expect(actionFailureMessage(tooHigh, 'Fallback.')).toBe(tooHigh.message);
  });

  it('localizes capability, permission, health, activity and warning copy by stable keys', async () => {
    await activateLocale('en');
    expect(extensionCapabilityLabel('discovery.search')).toBe('Search');
    expect(extensionPermissionLabel('network.http')).toBe('HTTP network');
    expect(extensionPermissionDescription('network.http')).toBe(
      'Access remote servers over HTTP or HTTPS.',
    );
    expect(
      extensionHealthCheckReason(
        'runtime_binding_missing',
        undefined,
        'No runtime binding is registered.',
      ),
    ).toBe('No runtime binding is registered.');
    expect(extensionWarningText({ code: 'x', message: 'Legacy warning.' })).toBe('Legacy warning.');

    await activateLocale('es');
    expect(extensionCapabilityLabel('discovery.search')).toBe('Búsqueda');
    expect(extensionCapabilityLabel('discovery.latest')).toBe('Últimas actualizaciones');
    expect(extensionCapabilityLabel('discovery.popular')).toBe('Títulos populares');
    expect(extensionCapabilityLabel('unknown.capability')).toBe('unknown.capability');
    expect(extensionPermissionLabel('network.http')).toBe('Red HTTP');
    expect(extensionPermissionDescription('network.http')).toBe(
      'Accede a servidores remotos mediante HTTP o HTTPS.',
    );
    expect(extensionHealthCheckLabel('runtime', 'Runtime binding')).toBe('Enlace de ejecución');
    expect(extensionHealthCheckLabel('unknown-check', 'Fallback')).toBe('Fallback');
    expect(
      extensionHealthCheckReason('capability_count', { count: 2 }, '2 declared capabilities.'),
    ).toBe('2 capacidades declaradas.');
    expect(
      extensionHealthCheckReason(
        'duplicate_capability_details',
        { key: 'ops.officialApi' },
        'Duplicate capability details for ops.officialApi.',
      ),
    ).toBe('Hay detalles de capacidad duplicados para ops.officialApi.');
    expect(extensionHealthCheckReason('unknown_code', undefined, 'Fallback reason.')).toBe(
      'Fallback reason.',
    );
    expect(
      extensionActivityMessage(
        'extensions.health.broken',
        'Health check: 1 passed, 1 failed, 0 degraded.',
        {
          passed: 1,
          failed: 1,
          degraded: 0,
        },
      ),
    ).toBe('Comprobación de estado: 1 correctas, 1 fallidas, 0 degradadas.');
    expect(
      extensionActivityMessage('extensions.ops.installed', 'Installed provider v2.0.0.', {
        version: '2.0.0',
      }),
    ).toBe('Instalado v2.0.0.');
    expect(extensionActivityMessage('custom.log', 'Custom fallback.', null)).toBe(
      'Custom fallback.',
    );
    expect(
      extensionWarningText({
        code: 'extensions.core.registry.bad_entry',
        message: 'Entry 1 is missing a manifest URL.',
        messageKey: 'extensions.warning.registry.entryMissingManifestUrl',
        params: { index: 1 },
      }),
    ).toBe('A la entrada 1 le falta la URL del manifiesto.');
    expect(
      extensionWarningText({
        code: 'extensions.core.import.providerSkipped',
        message: 'Demo could not be reviewed and will be skipped.',
        messageKey: 'extensions.warning.import.providerSkipped',
        params: { name: 'Demo' },
      }),
    ).toBe('No se pudo revisar Demo y se omitirá.');
    expect(extensionWarningText({ code: 'custom.code', message: 'Legacy text.' })).toBe(
      'Legacy text.',
    );
    const labels = extensionsPackageLabels(i18n);
    expect(
      labels.registry.warningText({
        code: 'extensions.core.registry.bad_entry',
        message: 'Entry 1 is missing a manifest URL.',
        messageKey: 'extensions.warning.registry.entryMissingManifestUrl',
        params: { index: 1 },
      }),
    ).toBe('A la entrada 1 le falta la URL del manifiesto.');
    expect(
      labels.installPreview.warningText({
        code: 'extensions.core.registry.bad_entry',
        message: 'Entry 1 is missing a manifest URL.',
        messageKey: 'extensions.warning.registry.entryMissingManifestUrl',
        params: { index: 1 },
      }),
    ).toBe('A la entrada 1 le falta la URL del manifiesto.');
  });

  it('renders Spanish provider detail data labels, health reasons, activity messages and warnings', async () => {
    await activateLocale('es');
    const manifest: ProviderManifest = {
      id: toProviderId('demo'),
      name: 'Demo',
      version: '1.0.0',
      source: { url: 'https://demo.example' },
      compatibility: { platforms: ['web'] },
      capabilities: { 'discovery.search': true, 'metadata.details': false },
      permissions: ['network.http'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
    };
    const detail: ProviderDetailData = {
      provider: {
        id: toExtensionInstallId('demo'),
        manifest,
        sourceUrl: 'https://demo.example',
        installedVersion: '1.0.0',
        enabled: true,
        installedAt: '2026-01-01T00:00:00.000Z',
        state: 'installed',
        health: 'degraded',
        warnings: [
          {
            code: 'extensions.core.registry.bad_entry',
            message: 'Entry 1 is missing a manifest URL.',
            severity: 'warning',
            messageKey: 'extensions.warning.registry.entryMissingManifestUrl',
            params: { index: 1 },
          },
        ],
      },
      capabilities: [
        { key: 'discovery.search', enabled: true },
        { key: 'metadata.details', enabled: false },
      ],
      permissions: [{ key: 'network.http' }],
      settings: {},
    };
    const health = {
      report: {
        providerId: 'demo',
        checkedAt: '2026-01-01T00:00:00.000Z',
        status: 'degraded' as const,
        checks: [
          {
            id: 'runtime',
            label: 'Runtime binding',
            status: 'fail' as const,
            reason: 'No runtime binding is registered.',
            reasonCode: 'runtime_binding_missing' as const,
          },
        ],
        networkChecked: false,
      },
      isChecking: false,
      error: null,
      canRunNetworkCheck: true,
      includeNetwork: false,
      onIncludeNetworkChange: () => {},
      onRun: () => {},
      lastCheckedAt: null,
    };
    const activity = {
      logs: [
        {
          id: 'log-1',
          providerId: 'demo',
          level: 'error' as const,
          code: 'extensions.health.broken',
          message: 'Health check: 1 passed, 1 failed, 0 degraded.',
          details: { passed: 1, failed: 1, degraded: 0 },
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      counts: { total: 1, info: 0, errors: 1, warnings: 0 },
      isLoading: false,
      error: null,
      level: 'all' as const,
      onLevelChange: () => {},
      onClear: () => {},
      isClearing: false,
    };
    render(
      <LocaleScope>
        <LocalizedProviderDetailPage
          providerId="demo"
          data={detail}
          isLoading={false}
          isError={false}
          onToggleEnabled={() => {}}
          onSaveSettings={() => {}}
          onRemove={() => {}}
          health={health}
          activity={activity}
        />
      </LocaleScope>,
    );

    expect(screen.getByText('Búsqueda')).toBeVisible();
    expect(screen.getByText('Desactivadas: Detalles de la serie')).toBeVisible();
    expect(screen.getByText('Red HTTP')).toBeVisible();
    expect(screen.getByText('Accede a servidores remotos mediante HTTP o HTTPS.')).toBeVisible();
    expect(screen.getByText('A la entrada 1 le falta la URL del manifiesto.')).toBeVisible();
    expect(screen.getByText('Enlace de ejecución')).toBeVisible();
    expect(screen.getByText('No hay ningún enlace de ejecución registrado.')).toBeVisible();
    expect(
      screen.getByText('Comprobación de estado: 1 correctas, 1 fallidas, 0 degradadas.'),
    ).toBeVisible();
  });

  it('renders the manual publisher key error message from the Spanish catalog and keeps unknown fallbacks', async () => {
    await activateLocale('es');
    const base = {
      open: true,
      onOpenChange: () => {},
      preview: null,
      trusted: null,
      isLoading: false,
      onPreview: () => {},
      onTrustKey: () => {},
      onReset: () => {},
    };
    const first = render(
      <LocaleScope>
        <LocalizedManualPublisherKeyDialog
          {...base}
          error={{
            code: 'extensions.catalog.key_revoked',
            message: 'The publisher key has been revoked.',
          }}
        />
      </LocaleScope>,
    );
    expect(screen.getByText('La clave del editor ha sido revocada.')).toBeVisible();
    expect(screen.queryByText('The publisher key has been revoked.')).toBeNull();
    first.unmount();

    render(
      <LocaleScope>
        <LocalizedManualPublisherKeyDialog
          {...base}
          error={{ code: 'custom.unknown', message: 'Mensaje de reserva.' }}
        />
      </LocaleScope>,
    );
    expect(screen.getByText('Mensaje de reserva.')).toBeVisible();
    expect(screen.queryByText('custom.unknown')).toBeNull();
  });

  it('localizes the redacted failure summary by cause and keeps the classifier fallback', async () => {
    const failure = classifyAppError({ code: 'network.tls', status: 503 }, { online: true });
    expect(failureDetailsText(failure)).toBe(
      'Cause: tls · Code: provider-unavailable · Status: 503',
    );
    await activateLocale('es');
    expect(failureDetailsText(failure)).toBe(
      'Causa: tls · Código: provider-unavailable · Estado: 503',
    );
    expect(extensionsPackageLabels(i18n).settingsForm.validationError('unknown', 'Fallback.')).toBe(
      'Fallback.',
    );
  });
});
