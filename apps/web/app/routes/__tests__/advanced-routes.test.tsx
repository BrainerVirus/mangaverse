/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { err, ok } from '@app/shared';
import type * as DiagnosticsModule from '@/features/diagnostics/index.js';
import { activateLocale } from '@/i18n/runtime';

const mocks = vi.hoisted(() => ({
  db: { id: 'db' } as unknown,
  dbStatus: 'ready' as string,
  capabilities: { x: true } as unknown,
  adapter: { clipboard: { writeText: vi.fn<(text: string) => Promise<unknown>>() } },
  navigate: vi.fn<(...args: never[]) => Promise<void>>(),
  search: {} as Record<string, unknown>,
  childMatches: false,
  captured: {
    diagnostics: null as Record<string, unknown> | null,
    events: null as Record<string, unknown> | null,
    invites: null as Record<string, unknown> | null,
    migration: null as Record<string, unknown> | null,
    advancedRows: [] as string[],
  },
  inviteTransport: { marker: 'transport' },
  inviteListData: undefined as unknown,
  createAppInviteAdminTransport: vi.fn<(...args: any[]) => any>(),
  useInviteList: vi.fn<(transport: unknown) => { data?: unknown }>(),
  fetchDiagnosticsReport: vi.fn<(...args: never[]) => Promise<unknown>>(),
  diagnosticsReport: { report: true } as unknown,
  eventLogList: vi.fn<() => Promise<unknown>>(),
  eventLogClear: vi.fn<() => Promise<void>>(),
  eventLogExport: vi.fn<() => unknown>(),
  migrationController: { controller: true } as unknown,
  useMigrationController: vi.fn<(search: unknown) => unknown>(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createLazyFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => mocks.search,
      useParams: () => ({}),
    }),
    useNavigate: () => mocks.navigate,
    useChildMatches: ({ select }: { select: (m: unknown[]) => unknown }) =>
      select(mocks.childMatches ? [{ pathname: '/advanced/theme' }] : []),
    Link: ({ to, children }: Record<string, unknown>) => (
      <a href={String(to ?? '')}>{children as never}</a>
    ),
    Outlet: () => <div data-testid="advanced-outlet" />,
  };
});

vi.mock('@app/design-system', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    PageContainer: ({ children }: { children?: unknown }) => <main>{children as never}</main>,
    PageHeader: ({ title, description }: { title: string; description?: string }) => (
      <>
        <h1>{title}</h1>
        {description === undefined ? null : <p>{description}</p>}
      </>
    ),
    NavList: ({ children }: { children?: unknown }) => <nav>{children as never}</nav>,
    NavRow: ({ title, value }: { title: string; value?: string }) => {
      const text = value === undefined ? title : `${title}:${value}`;
      mocks.captured.advancedRows.push(text);
      return <div>{text}</div>;
    },
  };
});

vi.mock('@/features/invites', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createAppInviteAdminTransport: mocks.createAppInviteAdminTransport,
    useInviteList: (transport: unknown) => mocks.useInviteList(transport),
    InvitesPanel: (props: Record<string, unknown>) => {
      mocks.captured.invites = props;
      return <div data-testid="invites-panel" />;
    },
  };
});

vi.mock('@/features/diagnostics/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof DiagnosticsModule>();
  return {
    ...actual,
    createAppPlatformAdapter: () => mocks.adapter,
    fetchDiagnosticsReport: mocks.fetchDiagnosticsReport,
    DiagnosticsPage: (props: Record<string, unknown>) => {
      mocks.captured.diagnostics = props;
      return <div data-testid="diagnostics-page">{props['children'] as never}</div>;
    },
    EventLogSection: (props: Record<string, unknown>) => {
      mocks.captured.events = props;
      return <div data-testid="event-log" />;
    },
  };
});

vi.mock('../../lib/event-log.js', () => ({
  eventLog: {
    list: () => mocks.eventLogList(),
    clear: () => mocks.eventLogClear(),
    export: () => mocks.eventLogExport(),
  },
}));

vi.mock('@/features/migration/index.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    MigrationPage: (props: Record<string, unknown>) => {
      mocks.captured.migration = props;
      return <div data-testid="migration-page" />;
    },
  };
});

vi.mock('../../queries/use-migration-controller.js', () => ({
  useMigrationController: (search: unknown) => mocks.useMigrationController(search),
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDb: () => mocks.db,
  useLocalDbStatus: () => mocks.dbStatus,
}));

vi.mock('../../providers/platform-provider.js', () => ({
  usePlatform: () => ({ capabilities: mocks.capabilities }),
}));

import { Route as AdvancedRoute } from '../advanced.lazy.js';
import { Route as InvitesRoute } from '../advanced.invites.lazy.js';
import { Route as DiagnosticsRoute } from '../advanced.diagnostics.lazy.js';
import { Route as MigrationRoute } from '../advanced.migration.lazy.js';

const Advanced = (AdvancedRoute.options as { component: () => JSX.Element }).component;
const Invites = (InvitesRoute.options as { component: () => JSX.Element }).component;
const Diagnostics = (DiagnosticsRoute.options as { component: () => JSX.Element }).component;
const Migration = (MigrationRoute.options as { component: () => JSX.Element }).component;

function renderWithClient(element: JSX.Element) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  return {
    invalidate,
    ...render(<QueryClientProvider client={client}>{element}</QueryClientProvider>),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db = { id: 'db' };
  mocks.dbStatus = 'ready';
  mocks.capabilities = { x: true };
  mocks.adapter = {
    clipboard: { writeText: vi.fn<(...args: any[]) => any>(async () => ok(undefined)) },
  };
  mocks.navigate.mockResolvedValue(undefined);
  mocks.search = {};
  mocks.childMatches = false;
  mocks.captured = {
    diagnostics: null,
    events: null,
    invites: null,
    migration: null,
    advancedRows: [],
  };
  mocks.inviteTransport = { marker: 'transport' };
  mocks.inviteListData = { ok: true, value: { invitees: [] } };
  mocks.createAppInviteAdminTransport.mockReturnValue(mocks.inviteTransport);
  mocks.useInviteList.mockImplementation(() => ({ data: mocks.inviteListData }));
  mocks.diagnosticsReport = { report: true };
  mocks.fetchDiagnosticsReport.mockImplementation(async () => mocks.diagnosticsReport);
  mocks.eventLogList.mockResolvedValue([{ id: 'event' }]);
  mocks.eventLogClear.mockResolvedValue(undefined);
  mocks.eventLogExport.mockReturnValue('exported');
  mocks.migrationController = { controller: true };
  mocks.useMigrationController.mockImplementation((search: unknown) => ({
    controller: search,
  }));
});

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

describe('/advanced route', () => {
  it('renders the outlet when a child page is active', () => {
    mocks.childMatches = true;
    const { getByTestId, queryByText } = renderWithClient(<Advanced />);
    expect(getByTestId('advanced-outlet')).toBeInTheDocument();
    expect(queryByText('Advanced')).toBeNull();
  });

  it('renders tools and reveals Invites only for owner success', async () => {
    renderWithClient(<Advanced />);
    await waitFor(() =>
      expect(mocks.captured.advancedRows.some((row) => row.startsWith('Invites'))).toBe(true),
    );
    expect(mocks.createAppInviteAdminTransport).toHaveBeenCalledWith(mocks.db);
    expect(mocks.useInviteList).toHaveBeenCalledWith(mocks.inviteTransport);
    expect(mocks.captured.advancedRows.some((row) => row.startsWith('Theme'))).toBe(true);

    cleanup();
    mocks.captured.advancedRows = [];
    mocks.inviteListData = { ok: false, error: { message: 'forbidden' } };
    renderWithClient(<Advanced />);
    await waitFor(() => expect(mocks.captured.advancedRows.length).toBeGreaterThan(0));
    expect(mocks.captured.advancedRows.some((row) => row.startsWith('Invites'))).toBe(false);

    cleanup();
    mocks.captured.advancedRows = [];
    mocks.dbStatus = 'loading';
    renderWithClient(<Advanced />);
    await waitFor(() => expect(mocks.useInviteList).toHaveBeenCalledWith(null));
    expect(mocks.createAppInviteAdminTransport).toHaveBeenCalledTimes(2);
  });

  it('renders the Spanish advanced chrome and owner invites row from the catalog', async () => {
    await activateLocale('es');
    renderWithClient(<Advanced />);
    await waitFor(() =>
      expect(
        mocks.captured.advancedRows.some((row) =>
          row.startsWith('Invitaciones:Invita a personas por correo y gestiona su acceso.'),
        ),
      ).toBe(true),
    );
    expect(screen.getByRole('heading', { name: 'Avanzado' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Avanzado' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Herramientas para personalizar temas, diagnosticar problemas y mover títulos entre proveedores.',
      ),
    ).toBeInTheDocument();
    expect(mocks.captured.advancedRows.some((row) => row.startsWith('Editor de temas:'))).toBe(
      true,
    );
    expect(screen.queryByText('Advanced')).toBeNull();
  });

  it('invites route builds a transport unless loading and passes it to the panel', async () => {
    const { unmount } = renderWithClient(<Invites />);
    await waitFor(() => expect(mocks.captured.invites?.transport).toBe(mocks.inviteTransport));
    unmount();

    vi.clearAllMocks();
    mocks.createAppInviteAdminTransport.mockReturnValue(mocks.inviteTransport);
    mocks.dbStatus = 'loading';
    renderWithClient(<Invites />);
    await waitFor(() => expect(mocks.captured.invites?.transport).toBeNull());
    expect(mocks.createAppInviteAdminTransport).not.toHaveBeenCalled();
  });
});

describe('/advanced/diagnostics route', () => {
  it('loads the report and event log and wires actions', async () => {
    const { invalidate } = renderWithClient(<Diagnostics />);
    await waitFor(() =>
      expect(mocks.captured.diagnostics?.report).toEqual(mocks.diagnosticsReport),
    );
    expect(mocks.fetchDiagnosticsReport).toHaveBeenCalledWith({
      adapter: mocks.adapter,
      capabilities: mocks.capabilities,
      db: mocks.db,
    });
    expect(mocks.captured.diagnostics).toMatchObject({
      isLoading: false,
      isError: false,
      isRefreshing: false,
      capabilities: mocks.capabilities,
    });
    await waitFor(() => expect(mocks.captured.events?.events).toEqual([{ id: 'event' }]));

    await act(async () => {
      (mocks.captured.diagnostics!.onRefresh as () => void)();
    });
    await waitFor(() => expect(mocks.fetchDiagnosticsReport).toHaveBeenCalledTimes(2));
    expect(invalidate).toHaveBeenCalled();

    await act(async () => {
      await (mocks.captured.diagnostics!.onCopyReport as (text: string) => Promise<void>)('text');
    });
    expect(mocks.adapter.clipboard.writeText).toHaveBeenCalledWith('text');

    await act(async () => {
      await (mocks.captured.events!.onClear as () => Promise<void>)();
    });
    expect(mocks.eventLogClear).toHaveBeenCalled();
    expect((mocks.captured.events!.onExport as () => unknown)()).toBe('exported');
  });

  it('propagates clipboard failure and reports db/report errors', async () => {
    mocks.adapter.clipboard.writeText.mockResolvedValue(err(new Error('clipboard failed')));
    mocks.eventLogList.mockResolvedValue(undefined);
    const { unmount } = renderWithClient(<Diagnostics />);
    await waitFor(() => expect(mocks.captured.diagnostics).not.toBeNull());
    await expect(
      (mocks.captured.diagnostics!.onCopyReport as (text: string) => Promise<void>)('text'),
    ).rejects.toThrow('clipboard failed');
    await waitFor(() => expect(mocks.captured.events?.events).toEqual([]));
    unmount();

    mocks.dbStatus = 'error';
    mocks.eventLogList.mockResolvedValue([]);
    renderWithClient(<Diagnostics />);
    await waitFor(() => expect(mocks.captured.diagnostics?.isError).toBe(true));
    expect(mocks.fetchDiagnosticsReport).toHaveBeenCalledWith({
      adapter: mocks.adapter,
      capabilities: mocks.capabilities,
      db: null,
    });
    expect(mocks.captured.diagnostics?.isLoading).toBe(false);
  });

  it('shows loading while the database is loading and handles report errors', async () => {
    mocks.dbStatus = 'loading';
    const { unmount } = renderWithClient(<Diagnostics />);
    await waitFor(() => expect(mocks.captured.diagnostics?.isLoading).toBe(true));
    expect(mocks.fetchDiagnosticsReport).not.toHaveBeenCalled();
    unmount();

    mocks.dbStatus = 'ready';
    mocks.fetchDiagnosticsReport.mockRejectedValue(new Error('report failed'));
    renderWithClient(<Diagnostics />);
    await waitFor(() => expect(mocks.captured.diagnostics?.isError).toBe(true));
    expect(mocks.captured.diagnostics?.report).toBeNull();
  });
});

describe('/advanced/migration route', () => {
  it('passes controller props and clears the handoff search', () => {
    mocks.search = { from: 'a' };
    renderWithClient(<Migration />);
    expect(mocks.useMigrationController).toHaveBeenCalledWith({ from: 'a' });
    expect(mocks.captured.migration).toMatchObject({ controller: { from: 'a' } });
    (mocks.captured.migration!.onClearHandoff as () => void)();
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/advanced/migration',
      search: {},
      replace: true,
    });
  });
});
