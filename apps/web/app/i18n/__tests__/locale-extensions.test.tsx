// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';
import type { InstalledProviderSummary, ProviderDetailData } from '@app/extensions';
import { i18n, activateLocale } from '@/i18n/runtime';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  LocalizedExtensionsPage,
  LocalizedProviderDetailPage,
  extensionsPackageLabels,
  extensionsPackageLabelsForLocale,
} from '@/features/extensions';

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

describe('extensions package label seam catalogs', () => {
  it('resolves the extension labels deterministically in English and Spanish', async () => {
    await activateLocale('en');
    const en = extensionsPackageLabels(i18n);
    expect(en.page.providerCount(1)).toBe('1 installed provider');
    expect(en.page.providerCount(3)).toBe('3 installed providers');
    expect(en.page.unreachable('dns')).toBe('Unreachable: network or DNS');
    expect(en.page.toggleProvider('Demo', true)).toBe('Disable Demo');
    expect(en.page.health.broken).toBe('Broken');
    expect(en.detail.reportStatus('degraded')).toBe('degraded');
    expect(en.detail.checkStatus('fail')).toBe('fail');
    expect(en.detail.logLevel('warn')).toBe('warn');
    expect(en.detail.updateCheckMessage('available', '2.0.0', 'Update available: v2.0.0.')).toBe(
      'Update available: v2.0.0.',
    );
    expect(en.detail.updateCheckMessage('up-to-date', '1.0.0', undefined)).toBe(
      'Update check: up-to-date.',
    );
    expect(en.detail.activityEmpty('warn')).toBe('No warnings recorded for this provider.');
    expect(en.detail.lastCheck('Jan 2')).toBe('Last check: Jan 2');
    expect(en.detail.contentFlagAria('nsfw')).toBe('NSFW content flag');
    expect(en.detail.unreachableAria('Demo', 'timeout')).toBe(
      'Demo unreachable: the source timed out',
    );
    expect(en.settingsForm.defaultSortLabel('latest')).toBe('Latest updates');
    expect(en.settingsForm.defaultSortLabel('custom')).toBe('custom');
    expect(en.settingsForm.ratings.safe).toBe('Safe');
    expect(en.keyTrust.status('first-use', false)).toBe('Not yet trusted');
    expect(en.keyTrust.rotationFrom('old')).toBe('Signed rotation from key old.');
    expect(en.trustNotice.unsignedHeldBody(true)).toContain(
      ', or reinstall it from a signed source',
    );
    expect(en.trustNotice.holdDialogTitle('Demo')).toBe('Put Demo on hold?');
    expect(en.installPreview.signatureText('verified', 'key-1', undefined)).toBe(
      'Verified (Ed25519, key-1)',
    );
    expect(en.recipe.signatureText('verified', 'key-1', 2, 'official')).toBe(
      'Verified Ed25519 (key key-1, revision 2)',
    );
    expect(en.recipe.contentFlagChange('nsfw', true, false)).toBe('nsfw: yes → no');
    expect(en.registry.signedEntry('pub', 'key-1', '2', true)).toBe(
      'Signed · pub · key key-1 · rev 2 · key unverified',
    );
    expect(en.registry.providerEntryCount(1)).toBe('1 provider entry');
    expect(en.manualKey.errorTitle('extensions.catalog.key_conflict')).toBe(
      'Publisher key conflict',
    );
    expect(en.manualKey.savedFingerprintLabel('pinned')).toBe('Pinned key fingerprint');
    expect(extensionsPackageLabels(i18n).page.unreachable('dns')).toBe(en.page.unreachable('dns'));
    expect(extensionsPackageLabelsForLocale(i18n)).toBe(extensionsPackageLabelsForLocale(i18n));

    await activateLocale('es');
    const es = extensionsPackageLabels(i18n);
    expect(es.page.providerCount(1)).toBe('1 proveedor instalado');
    expect(es.page.providerCount(3)).toBe('3 proveedores instalados');
    expect(es.page.unreachable('dns')).toBe('Inalcanzable: red o DNS');
    expect(es.page.toggleProvider('Demo', true)).toBe('Desactivar Demo');
    expect(es.page.health.broken).toBe('Roto');
    expect(es.detail.reportStatus('degraded')).toBe('degradado');
    expect(es.detail.checkStatus('fail')).toBe('fallido');
    expect(es.detail.logLevel('warn')).toBe('aviso');
    expect(es.detail.updateCheckMessage('available', '2.0.0', undefined)).toBe(
      'Actualización disponible: v2.0.0.',
    );
    expect(es.detail.updateCheckMessage('up-to-date', '1.0.0', undefined)).toBe(
      'El proveedor está actualizado en v1.0.0.',
    );
    expect(es.detail.activityEmpty('warn')).toBe(
      'No hay advertencias registradas para este proveedor.',
    );
    expect(es.detail.lastCheck('2 ene')).toBe('Última comprobación: 2 ene');
    expect(es.detail.contentFlagAria('nsfw')).toBe('Indicador de contenido: NSFW');
    expect(es.detail.unreachableAria('Demo', 'timeout')).toBe(
      'Demo inalcanzable: la fuente agotó el tiempo de espera',
    );
    expect(es.settingsForm.defaultSortLabel('latest')).toBe('Últimas actualizaciones');
    expect(es.settingsForm.ratings.safe).toBe('Seguro');
    expect(es.keyTrust.heading).toBe('Verificación de la clave del editor');
    expect(es.keyTrust.status('first-use', true)).toBe('Primer uso (sin verificar)');
    expect(es.keyTrust.rotationFrom('old')).toBe('Rotación firmada desde la clave old.');
    expect(es.trustNotice.unsignedHeldBody(true)).toContain('reinstálalo desde una fuente firmada');
    expect(es.trustNotice.holdDialogTitle('Demo')).toBe('¿Poner Demo en espera?');
    expect(es.installPreview.signatureText('verified', 'key-1', undefined)).toBe(
      'Verificada (Ed25519, key-1)',
    );
    expect(es.recipe.signatureText('verified', 'key-1', 2, 'trusted-custom')).toBe(
      'Verificada Ed25519 (clave key-1, revisión 2) · clave personalizada de confianza por canal externo',
    );
    expect(es.recipe.contentFlagChange('suggestive', false, true)).toBe('sugestivo: no → sí');
    expect(es.registry.signedEntry('pub', 'key-1', '2', true)).toBe(
      'Firmado · pub · clave key-1 · rev 2 · clave sin verificar',
    );
    expect(es.registry.providerEntryCount(1)).toBe('1 entrada de proveedor');
    expect(es.manualKey.errorTitle('extensions.catalog.key_substitution')).toBe(
      'Posible sustitución de clave (ataque de intermediario)',
    );
    expect(es.manualKey.savedFingerprintLabel('pinned')).toBe('Huella de la clave fijada');
    expect(extensionsPackageLabelsForLocale(i18n)).not.toBe(
      extensionsPackageLabelsForLocale({ ...i18n, locale: 'en' } as typeof i18n),
    );
  });

  it('renders the Spanish extensions page and provider detail copy from the catalog', async () => {
    await activateLocale('es');
    const manifest: ProviderManifest = {
      id: toProviderId('demo'),
      name: 'Demo',
      version: '1.0.0',
      source: { url: 'https://demo.example', publisher: 'Estudio' },
      compatibility: { platforms: ['web'] },
      capabilities: { 'discovery.search': true, 'metadata.languages': true },
      permissions: ['network.http'],
      languages: [],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
    };
    const summary: InstalledProviderSummary = {
      id: 'demo',
      name: 'Demo',
      version: '1.0.0',
      enabled: true,
      health: 'broken',
      capabilityCount: 2,
      languages: [],
      sourceUrl: 'https://demo.example',
      isRecipe: false,
      recipeWebBlocked: false,
      trust: {
        trustClass: 'official-bundled',
        decision: null,
        needsDecision: false,
        heldByDefault: false,
        refused: null,
        canReinstall: false,
        canDecline: false,
        canHold: false,
      },
    };
    const { unmount } = render(
      <LocaleScope>
        <LocalizedExtensionsPage
          data={{ providers: [summary], registries: [] }}
          isLoading={false}
          isError={false}
          selectedProviderId="demo"
          providerFailures={{ demo: 'dns' }}
          onOpenProvider={() => {}}
          onInstallProvider={() => {}}
          onInstallRecipe={() => {}}
          onImportRegistry={() => {}}
          onTrustPublisherKey={() => {}}
          onExportExtensions={() => {}}
          onToggleEnabled={() => {}}
        />
      </LocaleScope>,
    );
    expect(screen.getByRole('region', { name: 'Extensiones' })).toBeInTheDocument();
    expect(screen.getByText('1 proveedor instalado')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Proveedores instalados' })).toBeInTheDocument();
    expect(screen.getAllByText('Roto').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Integrada').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Inalcanzable: red o DNS').length).toBeGreaterThan(0);
    expect(screen.getByRole('switch', { name: 'Desactivar Demo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Añadir fuente' })).toBeInTheDocument();
    unmount();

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
        warnings: [],
      },
      capabilities: [{ key: 'discovery.search', label: 'Search', enabled: true }],
      permissions: [
        { key: 'network.http', label: 'HTTP network', description: 'Access remote servers.' },
      ],
      settings: {},
    };
    const health = {
      report: null,
      isChecking: false,
      error: null,
      canRunNetworkCheck: false,
      includeNetwork: false,
      onIncludeNetworkChange: () => {},
      onRun: () => {},
      lastCheckedAt: null,
    };
    const update = {
      check: null,
      isChecking: false,
      error: null,
      onCheck: () => {},
      onApply: () => {},
      isApplying: false,
    };
    render(
      <LocaleScope>
        <LocalizedProviderDetailPage
          providerId="demo"
          data={detail}
          isLoading={false}
          isError={false}
          onBack={() => {}}
          onToggleEnabled={() => {}}
          onSaveSettings={() => {}}
          onRemove={() => {}}
          health={health}
          update={update}
        />
      </LocaleScope>,
    );
    expect(screen.getByRole('region', { name: 'Detalles del proveedor' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Volver a extensiones' })).toBeInTheDocument();
    expect(screen.getAllByText('Degradado').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Desactivar proveedor' })).toBeInTheDocument();
    expect(screen.getByText('Resumen')).toBeInTheDocument();
    expect(
      screen.getByText('Metadatos de instalación y plataformas compatibles.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Ejecutar comprobación de estado' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Aún no se ha ejecutado ninguna comprobación de estado.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'No hay ninguna URL de manifiesto registrada para este proveedor, por lo que no se pueden comprobar actualizaciones.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Ajustes del proveedor')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar ajustes' })).toBeInTheDocument();
  });
});
