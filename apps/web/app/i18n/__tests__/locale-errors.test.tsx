import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { PlatformCapabilities } from '@app/platform';
import { classifyAppError, UserFacingError, createAppError } from '@app/shared';
import { activateLocale } from '../runtime.js';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { LocalDbErrorBanner, PersistenceErrorBanner } from '@/components/PersistenceErrorBanner';
import { DiagnosticsPage } from '@/features/diagnostics/components/DiagnosticsPage';
import { BackupPage } from '@/features/backup';
import { actionFailureMessage, failureMessage } from '@/lib/app-feedback';
import { classifiedFailureText, networkCauseText } from '@/lib/failure-copy';
import { describeProviderFailure } from '@/lib/provider-failure';

vi.mock('@/providers/local-db-provider', () => ({
  usePersistenceError: () => 'disco lleno',
  useRetryPersistence: () => () => {},
  useLocalDbStatus: () => 'error',
  useLocalDbError: () => 'sin acceso',
  useLocalDbRetry: () => () => {},
}));

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

it('distinguishes gateway quota from upstream MangaDex limits with a localized countdown', async () => {
  const gatewayAccount = createAppError({
    code: 'platform.gateway-refused',
    message: 'Your shared gateway allowance is used up.',
    details: {
      status: 429,
      gatewayError: 'rate_limited',
      source: 'gateway_quota',
      scope: 'user_rate',
      retryAfterMs: 15_000,
      retryAfterSeconds: 15,
    },
  });
  const gatewayShared = createAppError({
    code: 'platform.gateway-refused',
    message: 'The shared gateway is at its limit right now.',
    details: {
      status: 503,
      gatewayError: 'budget_reached',
      source: 'gateway_quota',
      scope: 'budget',
      retryAfterSeconds: 45,
    },
  });
  const upstream = createAppError({
    code: 'platform.gateway-refused',
    message: 'MangaDex is limiting requests.',
    details: {
      status: 429,
      gatewayError: 'rate_limited',
      source: 'upstream_mangadex',
      scope: 'endpoint_parked',
      retryAfterSeconds: 12,
    },
  });

  expect(describeProviderFailure(gatewayAccount)).toMatchObject({
    kind: 'rate-limited',
    message: 'Your shared gateway allowance is used up. Try again in 15s.',
    rateLimit: { source: 'gateway_quota', scope: 'user_rate', retryAfterMs: 15_000 },
    retryAfterMs: 15_000,
  });
  expect(describeProviderFailure(gatewayShared).message).toBe(
    'The shared gateway is at its limit right now. Try again in 45s.',
  );
  expect(describeProviderFailure(upstream).message).toBe(
    'MangaDex is limiting requests. Try again in 12s.',
  );
  // A gateway quota must never read as the source's own rate limit.
  expect(describeProviderFailure(gatewayAccount).message).not.toContain('source is limiting');

  await activateLocale('es');
  expect(describeProviderFailure(gatewayAccount).message).toBe(
    'Se agotó tu cuota del gateway compartido. Vuelve a intentarlo en 15 s.',
  );
  expect(describeProviderFailure(upstream).message).toBe(
    'MangaDex está limitando las solicitudes. Vuelve a intentarlo en 12 s.',
  );
  await activateLocale('en');
});

it('localizes the classifier copy by code and cause, never by its English text', async () => {
  const offline = classifyAppError(new TypeError('Failed to fetch'), { online: false });
  const tls = classifyAppError({ code: 'network.tls', status: 503 }, { online: true });
  const fallback = classifyAppError(new Error('mystery'), { fallbackMessage: 'Copy de la ruta.' });
  const userFacing = classifyAppError(new UserFacingError('Escrito por la app.'));

  expect(classifiedFailureText(offline)).toBe("You're offline. Reconnect and try again.");
  expect(networkCauseText('dns')).toBe('network or DNS');

  await activateLocale('es');
  expect(classifiedFailureText(offline)).toBe(
    'Estás sin conexión. Vuelve a conectarte e inténtalo de nuevo.',
  );
  expect(classifiedFailureText(tls)).toBe('La conexión segura falló.');
  expect(classifiedFailureText(fallback)).toBe('Copy de la ruta.');
  expect(classifiedFailureText(userFacing)).toBe('Escrito por la app.');
  expect(networkCauseText('dns')).toBe('red o DNS');
  expect(failureMessage(new Error('disk is full'))).toBe(
    'Este dispositivo no tiene espacio de almacenamiento. Libera espacio y vuelve a intentarlo.',
  );
  // A result whose code is a classifier kind carried the classifier's English copy.
  expect(
    actionFailureMessage(
      {
        code: 'storage-full',
        message: 'This device is out of storage. Free some space and try again.',
      },
      'Copia de respaldo.',
    ),
  ).toBe(
    'Este dispositivo no tiene espacio de almacenamiento. Libera espacio y vuelve a intentarlo.',
  );
  // Any other result code is user copy by contract and passes through.
  expect(actionFailureMessage({ code: 'backup.invalid', message: 'Texto propio.' }, 'x')).toBe(
    'Texto propio.',
  );
});

it('renders the local storage error banners from the Spanish catalog', async () => {
  await activateLocale('es');
  render(
    <>
      <PersistenceErrorBanner />
      <LocalDbErrorBanner />
    </>,
  );

  expect(screen.getByText('Falló el guardado local')).toBeVisible();
  expect(
    screen.getByText(
      'Los cambios recientes aún no están guardados en este dispositivo: disco lleno',
    ),
  ).toBeVisible();
  expect(screen.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  expect(screen.getByText('No se pudo abrir la biblioteca local')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Reabrir la base de datos' })).toBeVisible();
});

const CAPABILITIES = { runtime: 'web', opfs: true } as unknown as PlatformCapabilities;

it('renders the diagnostics page from the Spanish catalog', async () => {
  await activateLocale('es');
  render(
    <DiagnosticsPage
      isLoading={false}
      isError={false}
      report={{
        generatedAt: '2026-05-23T00:00:00.000Z',
        appName: 'MangaVerse',
        appVersion: '0.0.1',
        runtime: 'web',
        capabilities: CAPABILITIES,
        platformSnapshot: { userDataConfigured: false } as never,
        storageEstimate: { quota: undefined, usage: 512, persisted: true } as never,
        localService: { running: false, host: null, port: null },
        localData: null,
        localDatabaseReady: false,
      }}
      capabilities={CAPABILITIES}
      onRefresh={() => {}}
      onCopyReport={() => {}}
    />,
  );

  expect(screen.getByRole('region', { name: 'Diagnósticos' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Actualizar diagnósticos' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Copiar informe' })).toBeVisible();
  expect(screen.getByText('Base de datos no disponible')).toBeVisible();
  expect(screen.getByText('no configurada')).toBeVisible();
  expect(screen.getByText('desconocido')).toBeVisible();
  expect(screen.getAllByText('sí').length).toBeGreaterThan(0);
  expect(screen.getAllByText('n/d')).toHaveLength(2);
  // Capability keys are identifiers, shown as written.
  expect(screen.getByText('opfs')).toBeVisible();
});

it('renders design-system state defaults from the Spanish catalog through the app wrappers', async () => {
  await activateLocale('es');
  render(
    <>
      <ErrorState title="Título" message="Mensaje" onRetry={() => {}} onBack={() => {}} />
      <EmptyState type="no-results" />
    </>,
  );

  expect(screen.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Volver' })).toBeVisible();
  expect(screen.getByText('No se encontraron resultados')).toBeInTheDocument();
  expect(
    screen.getByText('Prueba a ajustar la búsqueda o explora otro contenido.'),
  ).toBeInTheDocument();
  expect(screen.queryByText('Retry')).toBeNull();
  expect(screen.queryByText('No results found')).toBeNull();
});

it('renders restore preview issues by code from the Spanish catalog', async () => {
  await activateLocale('es');
  render(
    <BackupPage
      isLoading={false}
      isError={false}
      preview={{
        backupOk: true,
        backupIssues: [],
        previewIssues: [
          {
            code: 'restore.destructive.themes_removed',
            message: 'Restoring this backup would remove every local custom theme.',
            severity: 'info',
          },
          {
            code: 'restore.setting_field_refused',
            message: 'Backup setting app.secret is not eligible for restore and was refused.',
            severity: 'warning',
            details: { path: 'app.secret' },
          },
          { code: 'restore.future_issue', message: 'A future data-layer note.', severity: 'info' },
        ],
        schemaVersion: 5,
        counts: {
          libraryEntries: 1,
          categories: 0,
          categoryMemberships: 0,
          chapters: 0,
          chapterReadStates: 0,
          readingHistory: 0,
          migrationHistory: 0,
          libraryViews: 0,
          releaseEvents: 0,
          releaseBaselines: 0,
        },
      }}
      onExport={() => {}}
      onSelectFile={() => {}}
      onRestore={() => {}}
      onClearPreview={() => {}}
      onDismissRestoreStatus={() => {}}
    />,
  );

  expect(screen.getByRole('region', { name: 'Copia de seguridad y restauración' })).toBeVisible();
  expect(
    screen.getByText(
      'Restaurar esta copia de seguridad eliminaría todos los temas personalizados locales.',
    ),
  ).toBeVisible();
  expect(
    screen.getByText(
      'El ajuste app.secret de la copia de seguridad no se puede restaurar y se rechazó.',
    ),
  ).toBeVisible();
  // An unknown code keeps the data layer's text instead of going blank.
  expect(screen.getByText('A future data-layer note.')).toBeVisible();
  expect(screen.getByText('1 aviso')).toBeVisible();
  expect(screen.getByText('Restaurar 1 título')).toBeInTheDocument();
});
