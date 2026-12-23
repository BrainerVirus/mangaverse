// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';
import type { AppError } from '@app/shared';
import type {
  ExtensionImportPreview,
  ExtensionInstallPreview,
  PublisherKeyTrustInfo,
  RecipeInstallReview,
} from '../../core/index.js';
import type {
  InstalledProviderSummary,
  ProviderDetailData,
  ProviderTrustSummary,
} from '../../types.js';
import { ContentFlagsGrid } from '../ContentFlagsGrid.js';
import { KeyTrustPrompt } from '../KeyTrustPrompt.js';
import { ProviderTrustBadge, ProviderTrustNotice } from '../ProviderTrustNotice.js';
import { ProviderSettingsForm } from '../ProviderSettingsForm.js';
import { ExtensionsPage } from '../ExtensionsPage.js';
import { ProviderDetailPage } from '../ProviderDetailPage.js';
import { InstallProviderDialog } from '../InstallProviderDialog.js';
import { RecipeInstallDialog } from '../RecipeInstallDialog.js';
import { RegistryImportDialog } from '../RegistryImportDialog.js';
import { ManualPublisherKeyDialog } from '../ManualPublisherKeyDialog.js';
import {
  DEFAULT_EXTENSIONS_PAGE_LABELS,
  DEFAULT_INSTALL_PREVIEW_LABELS,
  DEFAULT_INSTALL_PROVIDER_DIALOG_LABELS,
  DEFAULT_MANUAL_PUBLISHER_KEY_DIALOG_LABELS,
  DEFAULT_PROVIDER_DETAIL_PAGE_LABELS,
  DEFAULT_PROVIDER_SETTINGS_FORM_LABELS,
  DEFAULT_PROVIDER_TRUST_BADGE_LABELS,
  DEFAULT_PROVIDER_TRUST_NOTICE_LABELS,
  DEFAULT_RECIPE_INSTALL_DIALOG_LABELS,
  DEFAULT_REGISTRY_IMPORT_DIALOG_LABELS,
} from '../../index.js';
import { DEFAULT_CONTENT_FLAGS_GRID_LABELS } from '../ContentFlagsGrid.js';
import { DEFAULT_KEY_TRUST_PROMPT_LABELS } from '../KeyTrustPrompt.js';

afterEach(cleanup);

const MANIFEST: ProviderManifest = {
  id: toProviderId('demo'),
  name: 'Demo Provider',
  version: '1.0.0',
  source: { url: 'https://demo.example', publisher: 'Demo Publisher' },
  compatibility: { platforms: ['web'] },
  capabilities: {
    'metadata.languages': true,
    'content.nsfw': true,
    'content.ratingFilter': true,
    'content.tagFilter': true,
    'auth.login': true,
  },
  capabilityDetails: [{ key: 'ops.officialApi', supported: true, rateLimitRpm: 40 }],
  settingsSupport: { defaultSorts: ['latest', 'popular'], providerOptionKeys: ['quality'] },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: true, suggestive: false, violence: true },
};

const FIRST_USE_TRUST: PublisherKeyTrustInfo = {
  publisherId: 'custom-publisher',
  keyId: 'custom-key-1',
  algorithm: 'Ed25519',
  publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
  fingerprint: 'dBGrIDHriRriGJrsBWMU8WZCq_r46XoR5wWRt3sBxeo',
  displayFingerprint: 'dBGr IDHr iRri GJrs BWMU 8Q',
  status: 'first-use',
  trusted: false,
  rotatedFromKeyId: 'old-key',
  record: {
    keyId: 'custom-key-1',
    publisherId: 'custom-publisher',
    algorithm: 'Ed25519',
    publicKey: 'wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k',
    status: 'active',
  },
};

describe('extensions package label seam', () => {
  it('keeps the English defaults verbatim in the exported constants', () => {
    expect(DEFAULT_CONTENT_FLAGS_GRID_LABELS).toEqual({
      nsfw: 'NSFW',
      suggestive: 'Suggestive',
      violence: 'Violence',
      yes: 'Yes',
      no: 'No',
    });
    expect(DEFAULT_KEY_TRUST_PROMPT_LABELS.rotationFrom('old-key')).toBe(
      'Signed rotation from key old-key.',
    );
    expect(DEFAULT_PROVIDER_TRUST_BADGE_LABELS.builtIn).toBe('Built-in');
    expect(DEFAULT_PROVIDER_TRUST_NOTICE_LABELS.unsignedHeldBody(true)).toContain(
      ', or reinstall it from a signed source',
    );
    expect(DEFAULT_PROVIDER_SETTINGS_FORM_LABELS.defaultSortLabel('latest')).toBe('Latest updates');
    expect(DEFAULT_PROVIDER_SETTINGS_FORM_LABELS.defaultSortLabel('custom')).toBe('custom');
    expect(DEFAULT_PROVIDER_SETTINGS_FORM_LABELS.selectAnnouncements.loading).toBe('Loading');
    expect(DEFAULT_PROVIDER_SETTINGS_FORM_LABELS.selectAnnouncements.noResults).toBe('No results');
    expect(DEFAULT_PROVIDER_SETTINGS_FORM_LABELS.selectAnnouncements.results?.(1)).toBe('1 result');
    expect(DEFAULT_PROVIDER_SETTINGS_FORM_LABELS.selectAnnouncements.results?.(3)).toBe(
      '3 results',
    );
    expect(DEFAULT_PROVIDER_SETTINGS_FORM_LABELS.selectAnnouncements.removed?.('Demo')).toBe(
      'Demo removed',
    );
    expect(DEFAULT_EXTENSIONS_PAGE_LABELS.providerCount(1)).toBe('1 installed provider');
    expect(DEFAULT_EXTENSIONS_PAGE_LABELS.providerCount(3)).toBe('3 installed providers');
    expect(DEFAULT_PROVIDER_DETAIL_PAGE_LABELS.activityEmpty('warn')).toBe(
      'No warnings recorded for this provider.',
    );
    expect(
      DEFAULT_PROVIDER_DETAIL_PAGE_LABELS.updateCheckMessage('available', '2.0.0', undefined),
    ).toBe('Update check: available.');
    expect(DEFAULT_INSTALL_PREVIEW_LABELS.signatureText('verified', 'key', undefined)).toBe(
      'Verified (Ed25519, key)',
    );
    expect(DEFAULT_INSTALL_PROVIDER_DIALOG_LABELS.title).toBe('Install provider');
    expect(DEFAULT_INSTALL_PROVIDER_DIALOG_LABELS.close).toBe('Close');
    expect(DEFAULT_RECIPE_INSTALL_DIALOG_LABELS.close).toBe('Close');
    expect(DEFAULT_REGISTRY_IMPORT_DIALOG_LABELS.close).toBe('Close');
    expect(DEFAULT_MANUAL_PUBLISHER_KEY_DIALOG_LABELS.close).toBe('Close');
    expect(DEFAULT_PROVIDER_TRUST_NOTICE_LABELS.close).toBe('Close');
    expect(DEFAULT_PROVIDER_DETAIL_PAGE_LABELS.close).toBe('Close');
    expect(DEFAULT_PROVIDER_DETAIL_PAGE_LABELS.uninstallBuiltInBody).toContain(
      'will not be installed again after a restart or app update',
    );
    expect(DEFAULT_PROVIDER_DETAIL_PAGE_LABELS.uninstallBuiltInBody).toContain(
      'Only clearing the app’s local data restores it',
    );
    expect(DEFAULT_PROVIDER_DETAIL_PAGE_LABELS.retry).toBe('Retry');
    expect(DEFAULT_PROVIDER_DETAIL_PAGE_LABELS.providerNotFoundTitle).toBe('Provider not found');
    expect(DEFAULT_PROVIDER_DETAIL_PAGE_LABELS.providerNotFoundDescription).toBe(
      'This provider is not installed on this device. It may have been removed, or the link is wrong.',
    );
    expect(DEFAULT_EXTENSIONS_PAGE_LABELS.retry).toBe('Retry');
    expect(DEFAULT_EXTENSIONS_PAGE_LABELS.emptyNoProviderTitle).toBe('No provider installed');
    expect(DEFAULT_EXTENSIONS_PAGE_LABELS.emptyNoProviderDescription).toBe(
      'Install a provider to start discovering and reading manga.',
    );
    expect(
      DEFAULT_PROVIDER_SETTINGS_FORM_LABELS.validationError(
        'extensions.core.settings.bad_languages',
        'Fallback.',
      ),
    ).toBe('Fallback.');
    expect(DEFAULT_RECIPE_INSTALL_DIALOG_LABELS.contentFlagChange('nsfw', true, false)).toBe(
      'nsfw: yes → no',
    );
    expect(DEFAULT_REGISTRY_IMPORT_DIALOG_LABELS.providerEntryCount(1)).toBe('1 provider entry');
    expect(DEFAULT_REGISTRY_IMPORT_DIALOG_LABELS.signedEntry('pub', 'key', '2', true)).toBe(
      'Signed · pub · key key · rev 2 · key unverified',
    );
    expect(DEFAULT_MANUAL_PUBLISHER_KEY_DIALOG_LABELS.errorTitle('unknown')).toBe(
      'Could not trust publisher key',
    );
  });

  it('renders supplied labels verbatim across flags, key trust and trust notices', () => {
    render(
      <ContentFlagsGrid
        flags={{ nsfw: true, suggestive: false, violence: true }}
        labels={{
          nsfw: 'ADULTOS',
          suggestive: 'Sugerente',
          violence: 'Violencia',
          yes: 'Sí',
          no: 'No',
        }}
      />,
    );
    expect(screen.getByText('ADULTOS')).toBeInTheDocument();
    expect(screen.getAllByText('Sí')).toHaveLength(2);
    cleanup();

    render(
      <KeyTrustPrompt
        trust={FIRST_USE_TRUST}
        onTrustKey={() => {}}
        labels={{
          heading: 'Verificación de clave',
          status: (status, recorded) =>
            status === 'first-use' ? (recorded ? 'Primer uso' : 'Aún sin confiar') : status,
          description: (status, recorded) => `${status}:${String(recorded)}`,
          rotation: 'Rotación',
          rotationFrom: (keyId) => `Rotación firmada desde ${keyId}.`,
          trustKey: 'Confiar en esta clave',
          trustKeyHelp: 'Puedes dejarla sin verificar.',
        }}
      />,
    );
    expect(screen.getByText('Verificación de clave')).toBeInTheDocument();
    expect(screen.getByTestId('key-trust-status')).toHaveTextContent('Primer uso');
    expect(screen.getByText('first-use:true')).toBeInTheDocument();
    expect(screen.getByTestId('key-trust-rotation')).toHaveTextContent(
      'Rotación firmada desde old-key.',
    );
    expect(screen.getByRole('button', { name: 'Confiar en esta clave' })).toBeInTheDocument();
    cleanup();

    const held: ProviderTrustSummary = {
      trustClass: 'signed-unverified',
      decision: 'held',
      needsDecision: false,
      heldByDefault: false,
      refused: 'held',
      canReinstall: true,
      canDecline: true,
      canHold: false,
    };
    render(
      <>
        <ProviderTrustBadge
          trust={held}
          labels={{
            held: 'En espera',
            revoked: 'Revocada',
            builtIn: 'Integrada',
            unverified: 'Sin verificar',
          }}
        />
        <ProviderTrustNotice
          trust={held}
          providerName="Demo"
          onReinstall={() => {}}
          onDecline={() => {}}
          labels={{
            heldTitle: 'Proveedor en espera',
            heldBody: (canReinstall) => (canReinstall ? 'Cuerpo con reinstalación' : 'Cuerpo'),
            reinstallFromSignedSource: 'Reinstalar desde una fuente firmada',
            keepAsIs: 'Mantener tal cual',
          }}
        />
      </>,
    );
    expect(screen.getByTestId('provider-trust-badge')).toHaveTextContent('En espera');
    expect(screen.getByText('Proveedor en espera')).toBeInTheDocument();
    expect(screen.getByText('Cuerpo con reinstalación')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Reinstalar desde una fuente firmada' }),
    ).toBeInTheDocument();
  });

  it('renders supplied ProviderSettingsForm labels including enum-keyed ratings and sorts', () => {
    render(
      <ProviderSettingsForm
        manifest={MANIFEST}
        settings={{ defaultSort: 'latest' }}
        isSaving={false}
        isSaved={true}
        errorMessage={null}
        onSave={() => {}}
        labels={{
          sectionTitle: 'Ajustes del proveedor',
          sectionDescription: 'Descripción',
          contentLanguages: 'Idiomas de contenido',
          allowMatureContent: 'Permitir contenido para adultos',
          ratings: {
            safe: 'Seguro',
            suggestive: 'Sugerente',
            mature: 'Maduro',
            explicit: 'Explícito',
          },
          defaultSortLabel: (sort) => (sort === 'latest' ? 'Recientes' : 'Populares'),
          rateLimit: 'Límite de peticiones',
          rateLimitDescriptionWithDefault: (rpm) => `Vacío usa ${rpm} por defecto.`,
          settingsSaved: 'Ajustes guardados.',
          saveSettings: 'Guardar ajustes',
        }}
      />,
    );
    expect(screen.getByText('Ajustes del proveedor')).toBeInTheDocument();
    expect(screen.getByLabelText('Idiomas de contenido')).toBeInTheDocument();
    expect(screen.getByLabelText('Seguro')).toBeInTheDocument();
    expect(screen.getByLabelText('Límite de peticiones')).toBeInTheDocument();
    expect(screen.getByText('Vacío usa 40 por defecto.')).toBeInTheDocument();
    expect(screen.getByText('Ajustes guardados.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar ajustes' })).toBeInTheDocument();
  });

  it('renders supplied ExtensionsPage labels including provider counts and causes', () => {
    const provider: InstalledProviderSummary = {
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
    render(
      <ExtensionsPage
        data={{ providers: [provider], registries: [] }}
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
        labels={{
          health: { ok: 'Correcto', degraded: 'Degradado', broken: 'Roto', unknown: 'Desconocido' },
          unreachable: (cause) => `Inalcanzable (${cause})`,
          toggleProvider: (name, enabled) => `${enabled ? 'Desactivar' : 'Activar'} ${name}`,
          providerCount: (count) => `${count} proveedores instalados`,
          trustBadge: {
            revoked: 'Revocada',
            held: 'En espera',
            paused: 'En pausa',
            builtIn: 'Integrada',
            unverified: 'Sin verificar',
          },
          addSource: 'Añadir fuente',
          retry: 'Reintentar',
          emptyNoProviderTitle: 'No hay ningún proveedor instalado',
          emptyNoProviderDescription: 'Instala un proveedor para empezar.',
          capabilityCount: (count) => (count === 1 ? '1 declarada' : `${count} declaradas`),
          sourceUrl: 'URL de origen',
          version: 'Versión',
          capabilities: 'Capacidades',
          languages: 'Idiomas',
          noLanguagesDeclared: 'Sin idiomas declarados',
          providerSettingsAndOperations: 'Ajustes del proveedor',
          disableProvider: 'Desactivar proveedor',
          enableProvider: 'Activar proveedor',
          viewSource: 'Ver origen',
          providerDetailsHint: 'Pista',
        }}
      />,
    );
    expect(screen.getByText('1 proveedores instalados')).toBeInTheDocument();
    expect(screen.getAllByText('Roto').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Inalcanzable (dns)').length).toBeGreaterThan(0);
    expect(screen.getByRole('switch', { name: 'Desactivar Demo' })).toBeInTheDocument();
    expect(screen.getAllByText('Integrada').length).toBeGreaterThan(0);
    expect(screen.getByText('2 declaradas')).toBeInTheDocument();
    expect(screen.getByText('Sin idiomas declarados')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Añadir fuente' })).toBeInTheDocument();
  });

  it('renders supplied ExtensionsPage chrome labels for the error and empty states', () => {
    const first = render(
      <ExtensionsPage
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
        labels={{ retry: 'Reintentar' }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    first.unmount();

    render(
      <ExtensionsPage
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
        labels={{
          emptyNoProviderTitle: 'No hay ningún proveedor instalado',
          emptyNoProviderDescription: 'Instala un proveedor para empezar.',
        }}
      />,
    );
    expect(screen.getByText('No hay ningún proveedor instalado')).toBeInTheDocument();
    expect(screen.getByText('Instala un proveedor para empezar.')).toBeInTheDocument();
  });

  it('renders supplied ProviderDetailPage labels including enum-keyed statuses and causes', async () => {
    const user = userEvent.setup({ delay: null });
    const detail: ProviderDetailData = {
      provider: {
        id: toExtensionInstallId('demo'),
        manifest: MANIFEST,
        sourceUrl: 'https://demo.example',
        manifestUrl: 'https://demo.example/manifest.json',
        installedVersion: '1.0.0',
        enabled: true,
        installedAt: '2026-01-01T00:00:00.000Z',
        state: 'installed',
        health: 'degraded',
        warnings: [],
      },
      capabilities: [
        { key: 'metadata.languages', enabled: true },
        { key: 'content.nsfw', enabled: false },
      ],
      permissions: [{ key: 'network.http' }],
      settings: {},
    };
    const activity = {
      logs: [
        {
          id: 'log-1',
          providerId: 'demo',
          level: 'warn' as const,
          code: 'extensions.sdk.request.timeout',
          message: 'Timed out.',
          details: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      counts: { total: 1, info: 0, errors: 0, warnings: 1 },
      isLoading: false,
      error: null,
      level: 'warn' as const,
      onLevelChange: () => {},
      onClear: () => {},
      isClearing: false,
    };
    const health = {
      report: {
        providerId: 'demo',
        checkedAt: '2026-01-01T00:00:00.000Z',
        status: 'degraded' as const,
        checks: [{ id: 'manifest', label: 'Manifest', status: 'fail' as const }],
        networkChecked: false,
      },
      isChecking: false,
      error: null,
      canRunNetworkCheck: true,
      includeNetwork: false,
      onIncludeNetworkChange: () => {},
      onRun: () => {},
      lastCheckedAt: '2026-01-01T00:00:00.000Z',
    };
    const update = {
      check: {
        providerId: 'demo',
        status: 'available' as const,
        currentVersion: '1.0.0',
        remoteVersion: '2.0.0',
        checkedAt: '2026-01-01T00:00:00.000Z',
      },
      isChecking: false,
      error: null,
      onCheck: () => {},
      onApply: () => {},
      isApplying: false,
    };
    render(
      <ProviderDetailPage
        providerId="demo"
        data={detail}
        isLoading={false}
        isError={false}
        unreachableCause="timeout"
        onToggleEnabled={() => {}}
        onSaveSettings={() => {}}
        onRemove={() => {}}
        labels={{
          providerHealth: {
            ok: 'Correcto',
            degraded: 'Degradado',
            broken: 'Roto',
            unknown: 'Desconocido',
          },
          reportStatus: (status) => `Informe:${status}`,
          checkStatus: (status) => `Comprobación:${status}`,
          logLevel: (level) => `Nivel:${level}`,
          unreachableBadge: 'Inalcanzable',
          unreachableAria: (name, cause) => `${name} inalcanzable: ${cause}`,
          providerDetails: 'Detalles del proveedor',
          backToExtensions: 'Volver a extensiones',
          enabled: 'Activado',
          disabled: 'Desactivado',
          disableProvider: 'Desactivar proveedor',
          enableProvider: 'Activar proveedor',
          uninstall: 'Desinstalar',
          viewSource: 'Ver origen',
          uninstallTitle: (name) => `¿Desinstalar ${name}?`,
          uninstallBody: 'Cuerpo de desinstalación',
          cancel: 'Cancelar',
          uninstalling: 'Desinstalando…',
          uninstallProvider: 'Desinstalar proveedor',
          recipe: 'Receta',
          providerWarningsTitle: 'Avisos',
          overviewTitle: 'Resumen',
          overviewDescription: 'Descripción',
          publisher: 'Editor',
          unknown: 'Desconocido',
          platforms: 'Plataformas',
          languages: 'Idiomas',
          installed: 'Instalado',
          webAccess: 'Acceso web',
          desktopAppOnly: 'Solo escritorio',
          checksumIntegrityOnly: 'Suma de verificación',
          loadErrorTitle: 'Error',
          loadErrorMessage: 'Mensaje',
          retry: 'Reintentar',
          providerNotFoundTitle: 'Proveedor no encontrado',
          providerNotFoundDescription: 'Este proveedor no está instalado.',
          close: 'Cerrar',
          capabilitiesTitle: 'Capacidades',
          capabilitiesDescription: 'Desc',
          noEnabledCapabilities: 'Ninguna',
          disabledCapabilities: (labels) => `Desactivadas: ${labels.join(', ')}`,
          permissionsTitle: 'Permisos',
          permissionsDescription: 'Desc',
          contentFlagsTitle: 'Marcadores de contenido',
          contentFlagsDescription: 'Desc',
          contentFlagNames: { nsfw: 'ADULTOS', suggestive: 'Sugerente', violence: 'Violencia' },
          contentFlagAria: (flag) => `Indicador ${flag}`,
          healthCheckTitle: 'Comprobación de salud',
          healthCheckDescription: 'Desc',
          checking: 'Comprobando…',
          retryHealthCheck: 'Reintentar salud',
          runHealthCheck: 'Ejecutar salud',
          includeNetworkCheck: 'Incluir red',
          noHealthCheckYet: 'Sin comprobación',
          lastCheck: (date) => `Última: ${date}`,
          healthCheckFailedTitle: 'Salud fallida',
          healthCheckResults: 'Resultados de salud',
          overall: 'Global',
          updatesTitle: 'Actualizaciones',
          updatesDescription: 'Desc',
          retryUpdateCheck: 'Reintentar actualización',
          checkForUpdates: 'Buscar actualizaciones',
          updateToVersion: (version) => `Actualizar a v${version}`,
          noManifestUrl: 'Sin URL',
          updateCheckFailedTitle: 'Actualización fallida',
          updateCheckMessage: (status, remoteVersion, fallback) =>
            `Comprobación ${status} v${remoteVersion ?? '?'} ${fallback ?? ''}`.trim(),
          noUpdateCheckYet: 'Sin actualización',
          updateConfirmTitle: (name, version) => `Actualizar ${name} a v${version}?`,
          updateConfirmBody: 'Cuerpo',
          updating: 'Actualizando…',
          updateProvider: 'Actualizar proveedor',
          filterByLevel: 'Filtrar por nivel',
          filterAllLevels: 'Todos',
          filterInfo: 'Info',
          filterWarnings: 'Avisos',
          filterErrors: 'Errores',
          activityEmpty: (level) => `Vacío:${level}`,
          activityTitle: 'Actividad',
          activityDescription: 'Desc',
          exportActivity: 'Exportar actividad',
          clearing: 'Limpiando…',
          clearActivity: 'Limpiar actividad',
          activityLoadFailedTitle: 'Error de actividad',
          activityEntries: 'Entradas de actividad',
        }}
        activity={activity}
        health={health}
        update={update}
      />,
    );
    expect(screen.getByRole('region', { name: 'Detalles del proveedor' })).toBeInTheDocument();
    expect(screen.getAllByText('Degradado').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Desactivar proveedor' })).toBeInTheDocument();
    expect(screen.getByText('Inalcanzable')).toBeInTheDocument();
    expect(screen.getByText('Desactivadas: Mature content')).toBeInTheDocument();
    expect(screen.getByText('ADULTOS')).toBeInTheDocument();
    expect(screen.getByText('Informe:degraded')).toBeInTheDocument();
    expect(screen.getByText('Comprobación:fail')).toBeInTheDocument();
    expect(screen.getByText('Nivel:warn')).toBeInTheDocument();
    expect(screen.getByText('Comprobación available v2.0.0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actualizar a v2.0.0' })).toBeInTheDocument();
    expect(screen.getByText(/Última:/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Actualizar a v2.0.0' }));
    const updateDialog = await screen.findByRole('dialog');
    expect(within(updateDialog).getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
  });

  it('renders supplied ProviderDetailPage chrome labels for the load error and not-found states', () => {
    const labels = {
      retry: 'Reintentar',
      providerNotFoundTitle: 'Proveedor no encontrado',
      providerNotFoundDescription: 'Este proveedor no está instalado.',
    };
    const first = render(
      <ProviderDetailPage
        providerId="demo"
        data={undefined}
        isLoading={false}
        isError
        onRetryLoad={() => {}}
        onToggleEnabled={() => {}}
        onSaveSettings={() => {}}
        onRemove={() => {}}
        labels={labels}
      />,
    );
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    first.unmount();

    render(
      <ProviderDetailPage
        providerId="demo"
        data={null}
        isLoading={false}
        isError={false}
        onToggleEnabled={() => {}}
        onSaveSettings={() => {}}
        onRemove={() => {}}
        labels={labels}
      />,
    );
    expect(screen.getByText('Proveedor no encontrado')).toBeInTheDocument();
    expect(screen.getByText('Este proveedor no está instalado.')).toBeInTheDocument();
  });

  it('renders supplied dialog labels including parameterized preview, recipe, registry and key copy', () => {
    const installPreview: ExtensionInstallPreview = {
      providerName: 'Demo Provider',
      providerId: 'demo',
      version: '1.0.0',
      publisher: 'Demo Publisher',
      sourceUrl: 'https://demo.example',
      manifestUrl: 'https://demo.example/manifest.json',
      domains: [],
      platforms: ['web'],
      capabilities: { 'discovery.search': true },
      capabilityDetails: [{ key: 'discovery.latest', supported: false }],
      capabilityLimitations: [],
      permissions: ['network.http'],
      languages: ['en'],
      contentFlags: { nsfw: true, suggestive: false, violence: false },
      checksumStatus: 'absent',
      signatureStatus: 'verified',
      signatureKeyId: 'key-1',
      signatureKeyTrust: { ...FIRST_USE_TRUST, status: 'first-use' },
      warnings: [],
    };
    const { unmount } = render(
      <InstallProviderDialog
        open
        onOpenChange={() => {}}
        manifestUrl=""
        onManifestUrlChange={() => {}}
        session={{ step: 'awaitingConfirmation', preview: installPreview, warnings: [] }}
        isLoading={false}
        errorMessage={null}
        onFetchManifest={() => {}}
        onConfirmInstall={() => {}}
        onCancel={() => {}}
        labels={{
          title: 'Instalar proveedor',
          description: 'Descripción',
          close: 'Cerrar',
          manifestUrl: 'URL del manifiesto',
          installFailedTitle: 'Fallo',
          cancel: 'Cancelar',
          confirmInstall: 'Confirmar instalación',
          fetching: 'Obteniendo…',
          reviewManifest: 'Revisar manifiesto',
          preview: {
            flags: {
              ...DEFAULT_CONTENT_FLAGS_GRID_LABELS,
              nsfw: 'ADULTOS',
            },
            keyTrust: DEFAULT_KEY_TRUST_PROMPT_LABELS,
            version: 'Versión',
            publisher: 'Editor',
            unknown: 'Desconocido',
            source: 'Origen',
            manifestUrl: 'URL manifiesto',
            platforms: 'Plataformas',
            languages: 'Idiomas',
            capabilities: 'Capacidades',
            noneDeclared: 'Ninguna',
            capabilityLimitations: 'Limitaciones',
            capabilityLabel: () => 'Búsqueda',
            permissionLabel: () => 'Red HTTP',
            limitationText: (capability) => `${capability}: no disponible`,
            permissions: 'Permisos',
            networkDomains: 'Dominios',
            noNetworkAccess: 'Sin red',
            checksum: 'Suma',
            checksumStatus: (status) => `Estado:${status}`,
            signature: 'Firma',
            signatureText: (status, keyId, keyTrust) =>
              `Firma ${status} ${keyId} ${keyTrust ?? 'sin'}`,
            unknownKey: 'clave desconocida',
            contentFlagsTitle: 'Marcadores',
            matureContentTitle: 'Contenido adulto',
            matureContentBody: (flags) => `Contenido: ${flags.join(' / ')}`,
            reviewWarningsTitle: 'Avisos de revisión',
            warningText: (warning) => warning.message,
          },
        }}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Instalar proveedor' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.getByText('Estado:absent')).toBeInTheDocument();
    expect(screen.getByText('Búsqueda')).toBeInTheDocument();
    expect(screen.getByText('Red HTTP')).toBeInTheDocument();
    expect(screen.getByText('Búsqueda: no disponible')).toBeInTheDocument();
    expect(screen.getByTestId('install-signature')).toHaveTextContent(
      'Firma verified key-1 first-use',
    );
    expect(screen.getByText('Contenido: ADULTOS')).toBeInTheDocument();
    expect(screen.getByText('ADULTOS')).toBeInTheDocument();
    unmount();

    const review: RecipeInstallReview = {
      state: 'update',
      recipe: { id: 'recipe' } as RecipeInstallReview['recipe'],
      providerId: 'demo',
      name: 'Demo Recipe',
      version: '1.1.0',
      previousVersion: '1.0.0',
      sourceUrl: 'https://demo.example',
      checksum: 'a'.repeat(64),
      domains: ['demo.example'],
      permissions: ['network.http'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      manifestUrl: null,
      update: {
        changed: true,
        version: null,
        domainsAdded: [],
        domainsRemoved: [],
        capabilitiesAdded: [],
        capabilitiesRemoved: [],
        languagesAdded: [],
        languagesRemoved: [],
        contentFlagChanges: [{ flag: 'nsfw', from: true, to: false }],
        domainChange: false,
      },
      authenticity: {
        status: 'verified',
        registryId: 'official',
        publisherId: 'pub',
        keyId: 'key-1',
        revision: 2,
        keyTrust: { ...FIRST_USE_TRUST, status: 'official', trusted: true },
      },
    };
    render(
      <RecipeInstallDialog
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
        reinstall={{ providerName: 'Demo Recipe' }}
        labels={{
          installRecipeTitle: 'Instalar receta',
          reviewUpdateTitle: 'Revisar actualización de receta',
          description: 'Descripción',
          close: 'Cerrar',
          recipeJson: 'JSON de receta',
          recipeFile: 'Archivo de receta',
          recipeUrl: 'URL de receta',
          load: 'Cargar',
          cancel: 'Cancelar',
          loading: 'Cargando…',
          reviewing: 'Revisando…',
          reviewRecipe: 'Revisar receta',
          applying: 'Aplicando…',
          applyUpdate: 'Aplicar actualización',
          confirmInstall: 'Confirmar instalación',
          recipeRejectedTitle: 'Receta rechazada',
          reinstallTitle: (name) => `Reinstalar ${name}`,
          reinstallBody: 'Cuerpo de reinstalación',
          source: 'Origen',
          publisher: 'Editor',
          unverified: 'Sin verificar',
          signature: 'Firma',
          permissions: 'Permisos',
          permissionLabel: (key) => (key === 'network.http' ? 'Red HTTP' : key),
          capabilityLabel: (key) => (key === 'discovery.search' ? 'Búsqueda' : key),
          noneDeclared: 'Ninguna',
          updates: 'Actualizaciones',
          manualUpdates: 'Manual',
          version: 'Versión',
          languages: 'Idiomas',
          capabilities: 'Capacidades',
          networkDomains: 'Dominios',
          checksum: 'Suma',
          contentFlagsTitle: 'Marcadores',
          wasVersion: (version) => ` (antes v${version})`,
          signatureText: (status, keyId, revision, keyTrust) =>
            `Receta ${status} ${keyId ?? '?'} ${revision ?? '?'} ${keyTrust ?? '?'}`,
          domainsChangedTitle: 'Dominios cambiados',
          domainsChangedBody: 'Cuerpo',
          domainsAdded: 'Dominios añadidos',
          domainsRemoved: 'Dominios eliminados',
          capabilitiesAdded: 'Capacidades añadidas',
          capabilitiesRemoved: 'Capacidades eliminadas',
          languagesAdded: 'Idiomas añadidos',
          languagesRemoved: 'Idiomas eliminados',
          contentFlagsChanged: 'Marcadores cambiados',
          contentFlagChange: (flag, from, to) =>
            `${flag}: ${from ? 'sí' : 'no'} → ${to ? 'sí' : 'no'}`,
          noVisibleChanges: 'Sin cambios',
        }}
      />,
    );
    expect(
      screen.getByRole('dialog', { name: 'Revisar actualización de receta' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.getByText('Reinstalar Demo Recipe')).toBeInTheDocument();
    expect(screen.getByText('Red HTTP')).toBeInTheDocument();
    expect(screen.getByText('Búsqueda')).toBeInTheDocument();
    expect(screen.getByTestId('recipe-signature')).toHaveTextContent(
      'Receta verified key-1 2 official',
    );
    expect(screen.getByText('nsfw: sí → no')).toBeInTheDocument();
    expect(screen.getByText(/antes v1\.0\.0/)).toBeInTheDocument();
    cleanup();

    const registryPreview: ExtensionImportPreview = {
      kind: 'registry',
      registries: [{ name: 'Main', registryUrl: 'https://reg.example/index.json' }],
      entries: [{ name: 'A', manifestUrl: 'https://a.example/manifest.json' }],
      providers: [],
      warnings: [
        {
          code: 'extensions.core.registry.bad_entry',
          message: 'Entry 1 is invalid.',
          severity: 'warning',
        },
      ],
    };
    render(
      <RegistryImportDialog
        open
        onOpenChange={() => {}}
        jsonText=""
        onJsonTextChange={() => {}}
        url=""
        onUrlChange={() => {}}
        preview={registryPreview}
        preparation={null}
        isLoading={false}
        errorMessage={null}
        onPreviewText={() => {}}
        onPreviewUrl={() => {}}
        onConfirm={() => {}}
        onCancel={() => {}}
        labels={{
          title: 'Importar registro o extensiones',
          description: 'Descripción',
          close: 'Cerrar',
          importFailedTitle: 'Fallo',
          fileReadFailedTitle: 'Fallo de archivo',
          fileReadError: 'Error de archivo',
          jsonLabel: 'JSON de registro',
          fileLabel: 'Archivo JSON',
          urlLabel: 'URL del documento',
          loading: 'Cargando…',
          load: 'Cargar',
          skippedTitle: 'Omitidos o revisar',
          registryFallbackName: 'Registro',
          providerEntryCount: (count) => `${count} entradas de proveedor`,
          signedEntry: (publisherId, keyId, revision, keyUnverified) =>
            `Firmado · ${publisherId} · clave ${keyId} · rev ${revision}${
              keyUnverified ? ' · clave sin verificar' : ''
            }`,
          unverifiedSignature: 'Sin verificar (firma)',
          unverifiedUnsigned: 'Sin verificar (sin firma)',
          registryOnly: 'Solo registro',
          registryOnlyBody: 'Cuerpo de solo registro',
          checkingManifests: 'Comprobando manifiestos…',
          checkingManifestsBody: 'Cuerpo',
          providerInstallCount: (count) => `${count} proveedores a instalar`,
          manifestsReadyBody: 'Listo',
          registriesToSave: (names) => `Registros a guardar: ${names.join(', ')}`,
          enabledAfterImport: 'Activado tras importar',
          disabledAfterImport: 'Desactivado tras importar',
          updatesFromTo: (from, to) => `Actualiza ${from ?? '?'} → ${to ?? '?'}`,
          cancel: 'Cancelar',
          checking: 'Comprobando…',
          previewButton: 'Vista previa',
          importRegistry: 'Importar registro',
          importExtensions: 'Importar extensiones',
          keyTrust: {
            ...DEFAULT_KEY_TRUST_PROMPT_LABELS,
            trustKey: 'Confiar en esta clave',
          },
        }}
      />,
    );
    expect(
      screen.getByRole('dialog', { name: 'Importar registro o extensiones' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.getByText('1 entradas de proveedor')).toBeInTheDocument();
    expect(screen.getByText('Omitidos o revisar')).toBeInTheDocument();
    expect(screen.getByText('Solo registro')).toBeInTheDocument();
    expect(screen.getByText('Cuerpo de solo registro')).toBeInTheDocument();
    expect(screen.getByText('Sin verificar (sin firma)')).toBeInTheDocument();
    cleanup();

    const error: AppError = {
      code: 'extensions.catalog.key_substitution',
      message: 'Original message.',
      details: {
        pinnedFingerprint: 'PINNED',
        presentedFingerprint: 'PRESENTED',
      },
    };
    render(
      <ManualPublisherKeyDialog
        open
        onOpenChange={() => {}}
        preview={null}
        trusted={null}
        isLoading={false}
        error={error}
        onPreview={() => {}}
        onTrustKey={() => {}}
        onReset={() => {}}
        labels={{
          title: 'Confiar en una clave de editor',
          description: 'Descripción',
          close: 'Cerrar',
          done: 'Listo',
          cancel: 'Cancelar',
          computing: 'Calculando…',
          showFingerprint: 'Mostrar huella',
          startOver: 'Empezar de nuevo',
          publisherId: 'ID del editor',
          publisherPlaceholder: 'editor-personal',
          keyId: 'ID de la clave',
          keyIdPlaceholder: 'clave-2026',
          publicKey: 'Clave pública',
          publicKeyPlaceholder: '43 caracteres',
          officialKeyTitle: 'Clave oficial',
          officialKeyBody: 'Cuerpo',
          official: 'Oficial',
          publisher: 'Editor',
          fingerprint: 'Huella',
          errorTitle: (code) => `Error:${code}`,
          savedFingerprintLabel: (source) => `Guardada:${source}`,
          enteredFingerprint: 'Huella introducida',
        }}
      />,
    );
    expect(
      screen.getByRole('dialog', { name: 'Confiar en una clave de editor' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
    expect(screen.getByText('Error:extensions.catalog.key_substitution')).toBeInTheDocument();
    expect(screen.getByText('Guardada:pinned')).toBeInTheDocument();
    expect(screen.getByText('Huella introducida')).toBeInTheDocument();
    expect(screen.getByLabelText('Clave pública')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mostrar huella' })).toBeInTheDocument();
  });
});
