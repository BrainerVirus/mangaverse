import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import type { ProviderUpdateCheck } from '@app/extensions';
import type { ReactNode } from 'react';
import { expect, fn, screen, within } from 'storybook/test';

import { applyThemeToRoot, clearAppliedTheme } from '@/features/theme/apply-theme.js';
import { LocaleScope } from '@/i18n/LocaleScope.js';
import type { Locale } from '@/i18n/locale.js';
import { activateLocale } from '@/i18n/runtime.js';

import type { StoreActions } from '../model/store-actions.js';
import type { SourceFacts } from '../model/store-page.js';
import { SHOP_STATES, shopSource } from './shop/shop-fixtures.js';
import { SourceDetails } from './SourceDetails.js';
import { SourceReviewDialog } from './SourceReviewDialog.js';
import { StoreDirectory, StoreDirectoryPlaceholder } from './StoreDirectory.js';
import { StoreStatus, StoreTooNew } from './StoreStatus.js';

const actions: StoreActions = {
  install: fn(),
  explore: fn(),
  applyUpdate: fn(),
  reviewUpdate: fn(),
  check: fn(),
  refresh: fn(),
  updateApp: fn(),
  manage: fn(),
};
const FACTS: SourceFacts = {
  address: 'https://family.example/signed/libreria-tinta-1.1.0.json',
  publisher: 'family',
  verified: true,
  permissions: ['network.http', 'storage.local'],
  domains: ['tinta.example', 'images.tinta.example'],
  capabilities: ['discovery.search', 'discovery.latest', 'metadata.details', 'metadata.pages'],
  contentFlags: { nsfw: false, suggestive: true, violence: false },
  checksum: '3b1f'.repeat(16),
  publishedAt: '2026-12-01T12:00:00Z',
  platforms: ['desktop', 'web'],
};
const UPDATE = {
  providerId: 'hoshi',
  checkedAt: '2027-02-14T12:00:00.000Z',
  status: 'available',
  currentVersion: '1.3.0',
  remoteVersion: '1.4.0',
  requiresConfirmation: true,
  reviewReasons: ['domains'],
  additions: { domains: ['new.hoshi.example'], permissions: [], contentFlags: [] },
} satisfies Partial<ProviderUpdateCheck>;
const SOURCES = Object.entries(SHOP_STATES).map(([key, source]) => ({ ...source, id: key }));

/** The rows are links, so they need a router; it goes nowhere. */
function Routed({ children }: { readonly children: ReactNode }) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => children }),
    history: createMemoryHistory(),
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a story-only router, not the app's registered one.
  return <RouterProvider router={router as never} />;
}

function Directory({ count }: { readonly count?: number }) {
  const sources =
    count === undefined
      ? SOURCES
      : Array.from({ length: count }, (_, index) =>
          shopSource({
            id: `source-${index}`,
            name: `Source ${index}`,
            palette: null,
            kind: (['manga', 'manhwa', 'webtoon', 'comic'] as const)[index % 4]!,
          }),
        );
  return (
    <Routed>
      <StoreDirectory sources={sources} contentLanguages={{ kind: 'only', tags: ['es', 'en'] }} />
    </Routed>
  );
}

const meta = {
  title: 'Store/Screens',
  decorators: [
    (Story, { globals }) => {
      applyThemeToRoot(document.documentElement, {
        themeId: String(globals['mangaTheme']),
        dark: globals['theme'] === 'dark',
      });
      return (
        <LocaleScope>
          <Story />
        </LocaleScope>
      );
    },
  ],
  beforeEach: async ({ globals }) => {
    await activateLocale(globals['locale'] as Locale);
    return () => clearAppliedTheme(document.documentElement);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every state in one list. A badge that does not fit beside its name goes under it. */
export const List: Story = {
  render: () => <Directory />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findAllByRole('link');
    const rows = [...canvasElement.querySelectorAll('[data-source]')];
    await expect(rows).toHaveLength(SOURCES.length);
    await expect(rows.filter((row) => row.scrollWidth > row.clientWidth)).toEqual([]);
  },
};
export const ListDark: Story = { ...List, globals: { theme: 'dark' } };
export const ListSumiTone: Story = { ...List, globals: { mangaTheme: 'sumi-tone' } };
export const ListSumiGlass: Story = { ...List, globals: { mangaTheme: 'sumi-glass' } };
export const ListGekiga: Story = {
  ...List,
  globals: { mangaTheme: 'gekiga', theme: 'dark' },
};
export const ListShojoBloom: Story = { ...List, globals: { mangaTheme: 'shojo-bloom' } };
export const ListNeonYatai: Story = {
  ...List,
  globals: { mangaTheme: 'neon-yatai', theme: 'dark' },
};
export const ListMechaDraft: Story = {
  ...List,
  globals: { mangaTheme: 'mecha-draft', theme: 'dark' },
};
export const ListGerman: Story = { ...List, globals: { locale: 'de' } };
export const ListPseudo: Story = { ...List, globals: { locale: 'en-XA' } };

/** A long street splits by type. */
export const FortySources: Story = { render: () => <Directory count={40} /> };
export const Loading: Story = { render: () => <StoreDirectoryPlaceholder /> };

const status = (state: Parameters<typeof StoreStatus>[0]['state']): Story => ({
  render: () => (
    <Routed>
      <StoreStatus state={state} canSignIn onRetry={fn()} />
    </Routed>
  ),
});
export const SignedOut: Story = status('signed-out');
export const Offline: Story = status('offline');
export const Failed: Story = status('failed');
export const Empty: Story = status('empty');
export const TooNew: Story = { render: () => <StoreTooNew onUpdate={fn()} /> };

const details = (source: (typeof SOURCES)[number]): Story => ({
  render: () => (
    <SourceDetails
      open
      docked={false}
      source={source}
      facts={FACTS}
      others={source.notRespondingSince === null ? undefined : { language: 'English', onSee: fn() }}
      actions={actions}
      offline={false}
      busy={false}
      onClose={fn()}
      onSettled={fn()}
    />
  ),
  play: async () => {
    await expect(await screen.findByRole('dialog', { name: source.name })).toBeVisible();
  },
});
export const DetailsAvailable: Story = details({
  ...SHOP_STATES.available,
  description: 'A small library with new chapters every week.',
  releaseNotes: 'Search is faster.',
});
export const DetailsNotResponding: Story = details(SHOP_STATES.notResponding);

const review = (mode: 'install' | 'update'): Story => ({
  render: () => (
    <SourceReviewDialog
      open
      mode={mode}
      source={mode === 'install' ? SHOP_STATES.available : SHOP_STATES.updateToReview}
      facts={FACTS}
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fields the dialog reads.
      update={mode === 'install' ? undefined : (UPDATE as unknown as ProviderUpdateCheck)}
      status="ready"
      onConfirm={fn()}
      onRetry={fn()}
      onClose={fn()}
    />
  ),
  play: async () => {
    await expect(await screen.findByRole('dialog')).toBeVisible();
  },
});
export const ReviewInstall: Story = review('install');
export const ReviewUpdate: Story = review('update');
