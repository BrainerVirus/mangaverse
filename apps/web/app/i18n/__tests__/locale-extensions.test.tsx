// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';
import type {
  ExtensionInstallSession,
  InstalledProviderSummary,
  ProviderDetailData,
  RecipeInstallReview,
} from '@app/extensions';
import { i18n, activateLocale } from '@/i18n/runtime';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  LocalizedExtensionsPage,
  LocalizedInstallProviderDialog,
  LocalizedProviderDetailPage,
  LocalizedRecipeInstallDialog,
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
    expect(en.page.capabilityCount(1)).toBe('1 declared');
    expect(en.page.capabilityCount(2)).toBe('2 declared');
    expect(en.page.retry).toBe('Retry');
    expect(en.page.emptyNoProviderTitle).toBe('No provider installed');
    expect(en.page.emptyNoProviderDescription).toBe(
      'Install a provider to start discovering and reading manga.',
    );
    expect(en.detail.retry).toBe('Retry');
    expect(en.detail.close).toBe('Close');
    expect(en.detail.providerNotFoundTitle).toBe('Provider not found');
    expect(en.detail.providerNotFoundDescription).toBe(
      'This provider is not installed on this device. It may have been removed, or the link is wrong.',
    );
    expect(en.detail.uninstallBuiltInBody).toContain(
      'will not be installed again after a restart or app update',
    );
    expect(en.trustNotice.close).toBe('Close');
    expect(en.install.close).toBe('Close');
    expect(en.recipe.close).toBe('Close');
    expect(en.registry.close).toBe('Close');
    expect(en.manualKey.close).toBe('Close');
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
    expect(en.settingsForm.ratings.suggestive).toBe('Suggestive');
    expect(en.settingsForm.selectAnnouncements.loading).toBe('Loading');
    expect(en.settingsForm.selectAnnouncements.noResults).toBe('No results');
    expect(en.settingsForm.selectAnnouncements.results?.(1)).toBe('1 result');
    expect(en.settingsForm.selectAnnouncements.results?.(2)).toBe('2 results');
    expect(en.settingsForm.selectAnnouncements.removed?.('Demo')).toBe('Demo removed');
    expect(
      en.settingsForm.validationError('extensions.core.settings.bad_languages', 'Fallback.'),
    ).toBe('Enter at least one language for a language list, or choose another language option.');
    expect(
      en.settingsForm.validationError('extensions.core.settings.bad_rate_limit', 'Fallback.'),
    ).toBe('Rate limit must be a non-negative number.');
    expect(en.settingsForm.validationError('unknown.code', 'Fallback.')).toBe('Fallback.');
    expect(en.recipe.contentFlagChange('suggestive', false, true)).toBe('suggestive: no → yes');
    expect(en.keyTrust.status('first-use', false)).toBe('Not yet trusted');
    expect(en.keyTrust.rotationFrom('old')).toBe('Signed rotation from key old.');
    expect(en.trustNotice.unsignedHeldBody(true)).toContain(
      ', or reinstall it from a signed source',
    );
    expect(en.trustNotice.holdDialogTitle('Demo')).toBe('Put Demo on hold?');
    expect(en.installPreview.signatureText('verified', 'key-1', undefined)).toBe(
      'Verified (Ed25519, key-1)',
    );
    expect(en.installPreview.capabilityLabel('discovery.latest')).toBe('Latest updates');
    expect(en.installPreview.capabilityLabel('unknown.capability')).toBe('unknown.capability');
    expect(en.installPreview.permissionLabel('network.http')).toBe('HTTP network');
    expect(en.installPreview.limitationText('Latest updates')).toBe(
      'Latest updates: not supported',
    );
    expect(en.installPreview.limitationText('Latest updates', 'No chapters')).toBe(
      'Latest updates: No chapters',
    );
    expect(en.recipe.permissionLabel('storage.local')).toBe('Local storage');
    expect(en.recipe.capabilityLabel('discovery.search')).toBe('Search');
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
    expect(es.page.capabilityCount(1)).toBe('1 declarada');
    expect(es.page.capabilityCount(2)).toBe('2 declaradas');
    expect(es.page.retry).toBe('Reintentar');
    expect(es.page.emptyNoProviderTitle).toBe('No hay ningún proveedor instalado');
    expect(es.page.emptyNoProviderDescription).toBe(
      'Instala un proveedor para empezar a descubrir y leer manga.',
    );
    expect(es.detail.retry).toBe('Reintentar');
    expect(es.detail.close).toBe('Cerrar');
    expect(es.detail.providerNotFoundTitle).toBe('Proveedor no encontrado');
    expect(es.detail.providerNotFoundDescription).toBe(
      'Este proveedor no está instalado en este dispositivo. Puede que se haya eliminado o que el enlace sea incorrecto.',
    );
    expect(es.detail.uninstallBuiltInBody).toContain(
      'no se volverá a instalar tras reiniciar o actualizar la aplicación',
    );
    expect(es.trustNotice.close).toBe('Cerrar');
    expect(es.install.close).toBe('Cerrar');
    expect(es.recipe.close).toBe('Cerrar');
    expect(es.registry.close).toBe('Cerrar');
    expect(es.manualKey.close).toBe('Cerrar');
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
    expect(es.settingsForm.defaultSortLabel('popular')).toBe('Populares');
    expect(es.detail.capabilityLabel('discovery.latest')).toBe('Últimas actualizaciones');
    expect(es.detail.capabilityLabel('discovery.popular')).toBe('Títulos populares');
    expect(es.detail.capabilityLabel('discovery.browse')).toBe('Explorar catálogos');
    expect(es.settingsForm.ratings.safe).toBe('Seguro');
    expect(es.settingsForm.ratings.suggestive).toBe('Sugerente');
    expect(es.settingsForm.selectAnnouncements.loading).toBe('Cargando');
    expect(es.settingsForm.selectAnnouncements.noResults).toBe('Sin resultados');
    expect(es.settingsForm.selectAnnouncements.results?.(1)).toBe('1 resultado');
    expect(es.settingsForm.selectAnnouncements.results?.(2)).toBe('2 resultados');
    expect(es.settingsForm.selectAnnouncements.removed?.('Demo')).toBe('Quitado: Demo');
    expect(es.contentFlags.suggestive).toBe('Sugerente');
    expect(
      es.settingsForm.validationError('extensions.core.settings.bad_languages', 'Fallback.'),
    ).toBe('Introduce al menos un idioma para una lista de idiomas o elige otra opción de idioma.');
    expect(
      es.settingsForm.validationError('extensions.core.settings.bad_rate_limit', 'Fallback.'),
    ).toBe('El límite de peticiones debe ser un número no negativo.');
    expect(es.settingsForm.validationError('unknown.code', 'Fallback.')).toBe('Fallback.');
    expect(es.keyTrust.heading).toBe('Verificación de la clave del editor');
    expect(es.keyTrust.status('first-use', true)).toBe('Primer uso (sin verificar)');
    expect(es.keyTrust.rotationFrom('old')).toBe('Rotación firmada desde la clave old.');
    expect(es.trustNotice.unsignedHeldBody(true)).toContain('reinstálalo desde una fuente firmada');
    expect(es.trustNotice.holdDialogTitle('Demo')).toBe('¿Poner Demo en espera?');
    expect(es.installPreview.signatureText('verified', 'key-1', undefined)).toBe(
      'Verificada (Ed25519, key-1)',
    );
    expect(es.installPreview.capabilityLabel('discovery.latest')).toBe('Últimas actualizaciones');
    expect(es.installPreview.permissionLabel('network.http')).toBe('Red HTTP');
    expect(es.installPreview.limitationText('Últimas actualizaciones')).toBe(
      'Últimas actualizaciones: no disponible',
    );
    expect(es.installPreview.limitationText('Últimas actualizaciones', 'Solo local')).toBe(
      'Últimas actualizaciones: Solo local',
    );
    expect(es.recipe.permissionLabel('storage.local')).toBe('Almacenamiento local');
    expect(es.recipe.capabilityLabel('discovery.search')).toBe('Búsqueda');
    expect(es.recipe.signatureText('verified', 'key-1', 2, 'trusted-custom')).toBe(
      'Verificada Ed25519 (clave key-1, revisión 2) · clave personalizada de confianza por canal externo',
    );
    expect(es.recipe.contentFlagChange('suggestive', false, true)).toBe('sugerente: no → sí');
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
    expect(screen.getByText('2 declaradas')).toBeInTheDocument();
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
      capabilities: [{ key: 'discovery.search', enabled: true }],
      permissions: [{ key: 'network.http' }],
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

  it('renders the Spanish plural count, empty state and retry chrome in the localized mounts', async () => {
    await activateLocale('es');
    const provider: InstalledProviderSummary = {
      id: 'demo',
      name: 'Demo',
      version: '1.0.0',
      enabled: true,
      health: 'ok',
      capabilityCount: 1,
      languages: ['en'],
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
    const first = render(
      <LocaleScope>
        <LocalizedExtensionsPage
          data={{ providers: [provider], registries: [] }}
          isLoading={false}
          isError={false}
          selectedProviderId="demo"
          providerFailures={{}}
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
    expect(screen.getByText('1 declarada')).toBeInTheDocument();
    expect(screen.queryByText('1 declaradas')).toBeNull();
    first.unmount();

    const empty = render(
      <LocaleScope>
        <LocalizedExtensionsPage
          data={{ providers: [], registries: [] }}
          isLoading={false}
          isError={false}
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
    expect(screen.getByText('No hay ningún proveedor instalado')).toBeInTheDocument();
    expect(
      screen.getByText('Instala un proveedor para empezar a descubrir y leer manga.'),
    ).toBeInTheDocument();
    empty.unmount();

    render(
      <LocaleScope>
        <LocalizedExtensionsPage
          data={undefined}
          isLoading={false}
          isError
          onRetryLoad={() => {}}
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
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });

  it('renders Spanish capability, permission and limitation labels in the install and recipe previews', async () => {
    await activateLocale('es');
    const session: ExtensionInstallSession = {
      step: 'awaitingConfirmation',
      preview: {
        providerName: 'Demo',
        providerId: 'demo',
        version: '1.0.0',
        sourceUrl: 'https://demo.example',
        domains: ['api.demo.example'],
        platforms: ['web'],
        capabilities: { 'discovery.search': true },
        capabilityDetails: [
          {
            key: 'discovery.latest',
            supported: false,
            knownRestrictions: ['Solo catálogo local'],
          },
        ],
        capabilityLimitations: [
          'discovery.latest: not supported',
          'discovery.latest: Solo catálogo local',
        ],
        permissions: ['network.http', 'storage.local'],
        languages: ['en'],
        contentFlags: { nsfw: false, suggestive: false, violence: false },
        checksumStatus: 'absent',
        signatureStatus: 'absent',
        warnings: [],
      },
      warnings: [],
    };
    const install = render(
      <LocaleScope>
        <LocalizedInstallProviderDialog
          open
          onOpenChange={() => {}}
          manifestUrl="https://demo.example/manifest.json"
          onManifestUrlChange={() => {}}
          session={session}
          isLoading={false}
          errorMessage={null}
          onFetchManifest={() => {}}
          onConfirmInstall={() => {}}
          onCancel={() => {}}
        />
      </LocaleScope>,
    );
    expect(screen.getByText('Búsqueda')).toBeVisible();
    expect(screen.getByText('Red HTTP, Almacenamiento local')).toBeVisible();
    expect(screen.getByText('Últimas actualizaciones: no disponible')).toBeVisible();
    expect(screen.getByText('Últimas actualizaciones: Solo catálogo local')).toBeVisible();
    expect(screen.queryByText(/discovery\.latest/)).toBeNull();
    expect(screen.queryByText(/network\.http/)).toBeNull();
    install.unmount();

    const review: RecipeInstallReview = {
      state: 'install',
      recipe: { id: 'demo-recipe' } as RecipeInstallReview['recipe'],
      providerId: 'demo-recipe',
      name: 'Demo Recipe',
      version: '1.0.0',
      previousVersion: null,
      sourceUrl: 'https://demo.example',
      checksum: 'a'.repeat(64),
      domains: ['api.demo.example'],
      permissions: ['network.http', 'storage.local'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search', 'browseLatest'],
      manifestUrl: null,
      update: null,
      authenticity: { status: 'unverified', reason: 'unsigned-manual' },
    };
    render(
      <LocaleScope>
        <LocalizedRecipeInstallDialog
          open
          onOpenChange={() => {}}
          review={review}
          isLoading={false}
          errorMessage={null}
          onReviewText={() => {}}
          onReviewUrl={() => {}}
          onReviewFile={() => {}}
          onConfirm={() => {}}
          onCancel={() => {}}
        />
      </LocaleScope>,
    );
    expect(screen.getByText('Red HTTP, Almacenamiento local')).toBeVisible();
    expect(screen.getByText('Búsqueda, Últimas actualizaciones')).toBeVisible();
    expect(screen.queryByText(/network\.http/)).toBeNull();
    expect(screen.queryByText(/browseLatest/)).toBeNull();
  });
});
