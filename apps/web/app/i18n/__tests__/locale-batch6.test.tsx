import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import type * as MotionModule from '@app/design-system/motion';
import type { PlatformUpdateState } from '@app/platform';
import type { ThemeDefinition, ThemeSettings } from '@app/shared';
import { activateLocale } from '../runtime.js';
import { DesktopSidebar } from '@/components/shell/DesktopSidebar';
import { SearchPage } from '@/features/search/components/SearchPage';
import { UpdatesPage } from '@/features/updates';
import { InvitesPanel } from '@/features/invites/components/InvitesPanel';
import { NotFoundPage } from '@/components/StatusPages';
import { getBuiltInThemeDefinition } from '@/features/theme';
import { ThemeCustomizationPage } from '@/features/theme/components/ThemeCustomizationPage.js';
import { DesignSystemPage } from '@/components/design-system/DesignSystemPage';
import { ThemeProvider } from '@/providers/theme-provider.js';
import { useLayoutStore } from '@/stores/useLayoutStore.js';
import type { InviteAdminTransport } from '@/features/invites/transport.js';

vi.mock('@app/design-system/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof MotionModule>();
  return { ...actual, useGridStaggerReveal: () => ({ current: null }) };
});

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

async function renderWithRouter(node: React.ReactNode) {
  const root = createRootRoute({ component: () => <>{node}</> });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/library'] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router as never} />
      </QueryClientProvider>,
    );
    await router.load();
  });
}

describe('Spanish batch 6 render probes', () => {
  it('renders the shell sidebar navigation from the Spanish catalog', async () => {
    await activateLocale('es');
    useLayoutStore.setState({ sidebarOpen: true, sidebarExpanded: true, deviceLayout: 'desktop' });
    await renderWithRouter(
      <ThemeProvider>
        <DesktopSidebar />
      </ThemeProvider>,
    );

    const nav = screen.getByRole('navigation', { name: 'Principal' });
    expect(within(nav).getByRole('link', { name: 'Descubrir' })).toBeVisible();
    expect(within(nav).getByRole('link', { name: 'Biblioteca' })).toBeVisible();
    expect(within(nav).getByRole('link', { name: 'Buscar' })).toBeVisible();
    expect(within(nav).getByRole('link', { name: 'Extensiones' })).toBeVisible();
    expect(within(nav).getByRole('link', { name: 'Ajustes' })).toBeVisible();
    expect(within(nav).getByRole('list', { name: 'Explorar' })).toBeVisible();
    expect(within(nav).getByRole('list', { name: 'Gestionar' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Contraer barra lateral' })).toBeVisible();
    expect(screen.getByRole('button', { name: /Saltar a…/ })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Tema: Hanko Pop, Claro' })).toBeVisible();
  });

  it('renders the search surface, filters and active chips from the Spanish catalog', async () => {
    await activateLocale('es');
    render(
      <SearchPage
        data={{ results: [], recentSearches: [], viewState: { query: 'berserk' } }}
        isLoading={false}
        isError={false}
        providers={[{ providerId: 'p1', label: 'Fuente A' }]}
        viewState={{
          query: 'berserk',
          filters: { providerId: 'p1', contentRating: 'safe', sort: 'latest' },
        }}
        onViewStateChange={() => {}}
        onOpenManga={() => {}}
      />,
    );

    expect(screen.getByRole('region', { name: 'Buscar' })).toBeVisible();
    expect(screen.getByRole('searchbox', { name: 'Buscar manga' })).toHaveAttribute(
      'placeholder',
      'Buscar manga…',
    );
    expect(screen.getByRole('region', { name: 'Filtros de búsqueda' })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Ordenar resultados' })).toBeVisible();
    expect(screen.getByLabelText('Etiquetas incluidas')).toBeVisible();
    expect(screen.getByLabelText('Etiquetas excluidas')).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Clasificación de contenido' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Quitar filtro de proveedor Fuente A' }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Quitar filtro de clasificación Seguro' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Quitar filtro de orden Recientes' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Borrar todos' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Buscar' })).toBeVisible();
  });

  it('renders the updates page from the Spanish catalog', async () => {
    await activateLocale('es');
    const state: PlatformUpdateState = {
      enabled: true,
      currentVersion: '0.0.4-nightly.20261109.2',
      lastCheckedAt: null,
      phase: { kind: 'idle' },
    };
    render(<UpdatesPage state={state} isDesktop onCheck={() => {}} onInstall={() => {}} />);

    expect(screen.getByRole('region', { name: 'Actualizaciones' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Actualizaciones' })).toBeVisible();
    expect(screen.getByRole('status').textContent).toBe(
      'Aún no se ha comprobado si hay actualizaciones',
    );
    expect(screen.getByRole('button', { name: 'Buscar actualizaciones' })).toBeVisible();
    expect(screen.getByText('Esta versión')).toBeVisible();
    expect(screen.getByText('Canal')).toBeVisible();
    expect(screen.getByText('Nocturna')).toBeVisible();
    expect(screen.getByText('Última comprobación')).toBeVisible();
    expect(screen.getByText('Aún no comprobado')).toBeVisible();
  });

  it('renders the invites panel and status labels from the Spanish catalog', async () => {
    await activateLocale('es');
    const transport = {
      list: vi.fn<InviteAdminTransport['list']>(async () => ({
        ok: true as const,
        value: {
          selfId: 'owner',
          invitees: [
            {
              userId: 'owner',
              email: 'owner@example.test',
              status: 'active' as const,
              hasSyncMarker: true,
              gatewayDisabled: false,
              lastSignInAt: null,
              disabledAt: null,
            },
            {
              userId: 'reader',
              email: 'reader@example.test',
              status: 'invited' as const,
              hasSyncMarker: true,
              gatewayDisabled: false,
              lastSignInAt: null,
              disabledAt: null,
            },
          ],
        },
      })),
      invite: vi.fn<InviteAdminTransport['invite']>(),
      resend: vi.fn<InviteAdminTransport['resend']>(),
      disable: vi.fn<InviteAdminTransport['disable']>(),
      enable: vi.fn<InviteAdminTransport['enable']>(),
      remove: vi.fn<InviteAdminTransport['remove']>(),
    } satisfies InviteAdminTransport;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <InvitesPanel transport={transport} />
      </QueryClientProvider>,
    );

    expect(screen.getByRole('region', { name: 'Invitaciones' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Invitaciones' })).toBeVisible();
    const reader = await screen.findByRole('listitem', { name: 'reader@example.test' });
    expect(screen.getByRole('heading', { name: 'Invitar a alguien' })).toBeVisible();
    expect(screen.getByLabelText('Dirección de correo')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Enviar invitación' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Cuentas invitadas' })).toBeVisible();
    expect(within(reader).getByText('Invitada')).toBeVisible();
    expect(within(reader).getByRole('button', { name: 'Reenviar código' })).toBeVisible();
    expect(within(reader).getByRole('button', { name: 'Deshabilitar' })).toBeVisible();
    expect(within(reader).getByRole('button', { name: 'Eliminar' })).toBeVisible();
  });

  it('renders the theme gallery chrome from the Spanish catalog while custom theme names stay as data', async () => {
    await activateLocale('es');
    const settings: ThemeSettings = { themeId: 'default', dark: false };
    const custom: ThemeDefinition = {
      ...getBuiltInThemeDefinition('sakura'),
      id: 'custom:sakura',
      name: 'My Sakura',
      basedOn: 'sakura',
    };
    render(
      <ThemeCustomizationPage
        settings={settings}
        isLoading={false}
        isError={false}
        customThemes={[custom]}
        onDuplicatePreset={() => {}}
        onChange={() => {}}
      />,
    );

    expect(screen.getByRole('region', { name: 'Tema' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Tema' })).toBeVisible();
    expect(screen.getByText('Temas integrados')).toBeVisible();
    expect(screen.getByText('Tus temas')).toBeVisible();
    expect(screen.getByRole('radiogroup', { name: 'Modo de color' })).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Oscuro' })).toHaveTextContent('Oscuro');
    expect(screen.queryByRole('switch', { name: 'Modo oscuro' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Seleccionar el tema My Sakura' })).toBeVisible();
    expect(screen.getByText('Tema personalizado · basado en sakura')).toBeVisible();
    expect(screen.getByText('Actual')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Seleccionar el tema Mínimo' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Seleccionar el tema Sistema' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Duplicar el tema Mínimo' })).toBeVisible();
    expect(
      screen.getByText('Superficies claras y oscuras equilibradas para la lectura diaria.'),
    ).toBeVisible();
    expect(
      screen.getByText('Sigue la preferencia de claro u oscuro de tu dispositivo.'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Select Minimal theme' })).toBeNull();
  });

  it('renders the not-found status surface and the design system page from the Spanish catalog', async () => {
    await activateLocale('es');
    await renderWithRouter(
      <>
        <NotFoundPage />
        <DesignSystemPage />
      </>,
    );

    expect(screen.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Volver a la biblioteca' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Sistema de diseño' })).toBeVisible();
    expect(screen.getByText('Materiales de cristal')).toBeVisible();
    expect(screen.getByText('Roles tipográficos')).toBeVisible();
    expect(screen.getByText('Estados de componentes')).toBeVisible();
  });
});
