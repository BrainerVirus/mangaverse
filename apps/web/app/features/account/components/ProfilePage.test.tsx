/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { LocalDatabaseSummary } from '@/data/diagnostics-repository';
import type { InviteAdminTransport } from '@/features/invites';
import type { SyncOverview } from '@/features/sync';
import { activateLocale } from '@/i18n/runtime';
import { ProfilePage } from './ProfilePage.js';

const mockOverview = vi.hoisted((): { current: SyncOverview } => ({
  current: {
    configured: true,
    available: true,
    signedIn: true,
    accountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    lastAccountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    email: 'reader@example.com',
    lastSyncedAt: '2027-01-02T01:00:00Z',
    pending: 0,
    hasUnsentEdits: false,
    generationStopped: false,
    keyNeeded: false,
    keySetupNeeded: false,
    encrypted: true,
    uploadLocalData: true,
  },
}));

const mockSummary: LocalDatabaseSummary = {
  libraryEntryCount: 12,
  mangaIdentityCount: 15,
  installedExtensionCount: 4,
  enabledExtensionCount: 4,
  brokenExtensionCount: 0,
  categoryCount: 3,
  providerSettingsCount: 2,
  extensionLogCount: 0,
  extensionErrorLogCount: 0,
};

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, className }: { children?: ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

vi.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ settings: { themeId: 'paper-ink' } }),
}));

vi.mock('@/lib/use-active-pet.js', () => ({
  useActivePet: () => 'sumi',
}));

vi.mock('@/data/diagnostics-repository', () => ({
  summarizeLocalDatabase: vi.fn<() => Promise<LocalDatabaseSummary>>(async () => mockSummary),
}));

vi.mock('@/features/sync', () => ({
  SyncSettingsSection: () => <div data-testid="sync-settings-section" />,
  formatLastSync: () => 'Just now',
  loadSyncOverview: vi.fn<() => Promise<SyncOverview>>(async () => mockOverview.current),
  readSyncConfig: () => ({ url: 'https://sync.example', anonKey: 'anon' }),
  runSyncNow: vi.fn<() => Promise<{ kind: 'synced'; pushed: number; pulled: number }>>(
    async () => ({ kind: 'synced', pushed: 0, pulled: 0 }),
  ),
  syncQueryKeys: {
    all: ['sync'] as const,
    overview: () => ['sync', 'overview'] as const,
  },
}));

function renderProfile(inviteTransport: InviteAdminTransport | null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ProfilePage db={{} as never} dbReady inviteTransport={inviteTransport} isDesktop={false} />
    </QueryClientProvider>,
  );
}

beforeAll(() => activateLocale('en'));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makeTransport(list: InviteAdminTransport['list']): InviteAdminTransport {
  return {
    list,
    invite: vi.fn<InviteAdminTransport['invite']>(),
    resend: vi.fn<InviteAdminTransport['resend']>(),
    disable: vi.fn<InviteAdminTransport['disable']>(),
    enable: vi.fn<InviteAdminTransport['enable']>(),
    remove: vi.fn<InviteAdminTransport['remove']>(),
  };
}

describe('ProfilePage', () => {
  it('renders identity, reading snapshot, and sync section while hiding the admin panel for non-owners', async () => {
    const nonOwnerTransport = makeTransport(
      vi.fn<InviteAdminTransport['list']>(async () => ({
        ok: false as const,
        code: 'unavailable' as const,
      })),
    );

    renderProfile(nonOwnerTransport);

    expect(await screen.findByText('reader@example.com')).toBeInTheDocument();
    expect(screen.getByText('Encrypted')).toBeInTheDocument();
    expect(screen.getByText('Auto-sync active')).toBeInTheDocument();
    expect(screen.getByText('Library titles')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('Categories')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByTestId('sync-settings-section')).toBeInTheDocument();
    expect(screen.queryByText('Admin panel')).toBeNull();
  });

  it('shows the Admin badge and Admin panel summary with link to /advanced/invites for owners', async () => {
    const ownerTransport = makeTransport(
      vi.fn<InviteAdminTransport['list']>(async () => ({
        ok: true as const,
        value: {
          selfId: 'owner-1',
          invitees: [
            {
              userId: 'owner-1',
              email: 'owner@example.com',
              status: 'active' as const,
              hasSyncMarker: true,
              gatewayDisabled: false,
              lastSignInAt: '2027-01-01T00:00:00Z',
              disabledAt: null,
            },
            {
              userId: 'user-2',
              email: 'friend@example.com',
              status: 'invited' as const,
              hasSyncMarker: true,
              gatewayDisabled: false,
              lastSignInAt: null,
              disabledAt: null,
            },
          ],
        },
      })),
    );

    renderProfile(ownerTransport);

    expect(await screen.findByText('Admin panel')).toBeInTheDocument();
    expect(screen.getByText('Admin')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Manage users & invites' });
    expect(link).toHaveAttribute('href', '/advanced/invites');
  });
});
