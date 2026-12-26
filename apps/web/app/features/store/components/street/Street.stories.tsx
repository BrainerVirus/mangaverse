import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { useMemo, type ReactNode } from 'react';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';

import { applyThemeToRoot, clearAppliedTheme } from '@/features/theme/apply-theme.js';
import { LocaleScope } from '@/i18n/LocaleScope.js';
import type { Locale } from '@/i18n/locale.js';
import { activateLocale } from '@/i18n/runtime.js';

import { SHOP_STATES, shopSource } from '../shop/shop-fixtures.js';
import { SourceQuickLook } from './SourceQuickLook.js';
import { StreetPlaceholder, StreetView } from './StreetView.js';

const actions = {
  install: fn(),
  explore: fn(),
  applyUpdate: fn(),
  reviewUpdate: fn(),
  check: fn(),
  refresh: fn(),
  updateApp: fn(),
  manage: fn(),
};
const EVERY_STATE = Object.entries(SHOP_STATES).map(([key, source]) => ({
  ...source,
  id: key,
  pitch: 'New chapters of manga and webtoons every day, read by the people who translate them.',
}));
const LANGUAGES = [['es'], ['en'], ['ru']] as const;
const KINDS = ['manga', 'manhwa', 'webtoon', 'comic'] as const;
const HUNDRED = Array.from({ length: 100 }, (_, index) =>
  shopSource({
    id: `source-${index}`,
    name: `Source ${index}`,
    languages: LANGUAGES[index % 3]!,
    kind: KINDS[index % 4]!,
    palette: null,
  }),
);

/** The way to the list is a link, so the street needs a router; it goes nowhere. */
function Routed({ children }: { readonly children: ReactNode }) {
  const router = useMemo(
    () =>
      createRouter({
        routeTree: createRootRoute({ component: () => children }),
        history: createMemoryHistory(),
      }),
    [children],
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a story-only router, not the app's registered one.
  return <RouterProvider router={router as never} />;
}

const meta = {
  title: 'Store/Street',
  component: StreetView,
  args: {
    sources: EVERY_STATE,
    contentLanguages: { kind: 'only', tags: ['es', 'en'] },
    actions,
    offline: false,
    isBusy: () => false,
    openId: undefined,
    startShop: null,
    startStreet: null,
    onArrive: fn(),
    onOpen: fn(),
    onQuickLook: fn(),
  },
  decorators: [
    (Story, { globals }) => {
      applyThemeToRoot(document.documentElement, {
        themeId: String(globals['mangaTheme']),
        dark: globals['theme'] === 'dark',
      });
      return (
        <LocaleScope>
          <Routed>
            <Story />
          </Routed>
        </LocaleScope>
      );
    },
  ],
  beforeEach: async ({ globals }) => {
    await activateLocale(globals['locale'] as Locale);
    return () => clearAppliedTheme(document.documentElement);
  },
} satisfies Meta<typeof StreetView>;

export default meta;
type Story = StoryObj<typeof meta>;

const heightOf = (testId: string) => screen.getByTestId(testId).getBoundingClientRect().height;

/** Walking past every state moves nothing under the street. */
export const EveryState: Story = {
  play: async () => {
    const dock = heightOf('street-dock');
    const [first] = within(screen.getByTestId('street-road')).getAllByRole('button');
    first!.focus();
    const seen = new Set<string | null>();
    for (let step = 0; step < EVERY_STATE.length; step += 1) {
      seen.add(document.activeElement!.textContent);
      await expect(heightOf('street-dock')).toBe(dock);
      await userEvent.keyboard('{ArrowRight}');
    }
    await expect(seen.size).toBe(EVERY_STATE.length);
  },
};
export const Dark: Story = { globals: { theme: 'dark' } };
export const SumiTone: Story = { globals: { mangaTheme: 'sumi-tone' } };
export const SumiGlass: Story = { globals: { mangaTheme: 'sumi-glass' } };
export const Gekiga: Story = { globals: { mangaTheme: 'gekiga', theme: 'dark' } };
export const ShojoBloom: Story = { globals: { mangaTheme: 'shojo-bloom' } };
export const NeonYatai: Story = { globals: { mangaTheme: 'neon-yatai', theme: 'dark' } };
export const MechaDraft: Story = { globals: { mangaTheme: 'mecha-draft', theme: 'dark' } };
export const German: Story = { globals: { locale: 'de' } };
export const Japanese: Story = { globals: { locale: 'ja' } };

/** A hundred shops: all of them named, only the ones nearby drawn, wherever the reader is. */
export const HundredShops: Story = {
  args: { sources: HUNDRED },
  play: async ({ canvasElement }) => {
    const road = within(canvasElement).getByTestId('street-road');
    await expect(within(road).getAllByRole('button')).toHaveLength(100);
    const width = road.scrollWidth;
    const shops = [...road.querySelectorAll('[data-stop]')];
    for (const part of [0, 0.31, 0.77, 1]) {
      road.scrollLeft = part * (width - road.clientWidth);
      await waitFor(async () => {
        const { left, right } = road.getBoundingClientRect();
        const isSeen = (shop: Element) => {
          const box = shop.getBoundingClientRect();
          return box.right > left + 1 && box.left < right - 1;
        };
        const drawn = shops.filter((shop) => shop.querySelector('svg text') !== null);
        const seen = shops.filter(isSeen);
        await expect(seen.length).toBeGreaterThan(0);
        await expect(seen.filter((shop) => !drawn.includes(shop))).toEqual([]);
        await expect(drawn.length).toBeLessThanOrEqual(seen.length + 6);
      });
      // A shop that is not drawn keeps its box.
      await expect(road.scrollWidth).toBe(width);
    }
  },
};

export const OneShop: Story = { args: { sources: [SHOP_STATES.bundled] } };

/** The loading street has the boxes of the one that replaces it. */
export const Loading: Story = {
  render: (args) => (
    <div className="flex flex-col gap-10">
      <StreetPlaceholder />
      <StreetView {...args} sources={[SHOP_STATES.bundled, SHOP_STATES.available]} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const loading = canvas.getByTestId('store-loading');
    const street = canvas.getByTestId('store-street');
    const heights = (parts: Iterable<Element>) =>
      [...parts].map((part) => part.getBoundingClientRect().height);
    // The first child of the loading street is only its spoken status.
    await expect(heights([...loading.children].slice(1))).toEqual(heights(street.children));
  },
};

export const QuickLook: Story = {
  render: () => (
    <SourceQuickLook
      open
      source={{ ...SHOP_STATES.paused, description: 'Classic comics, scanned page by page.' }}
      actions={actions}
      offline={false}
      busy={false}
      onOpenDetails={fn()}
      onHide={fn()}
      onClose={fn()}
      onPresence={fn()}
    />
  ),
  play: async () => {
    await expect(await screen.findByRole('dialog', { name: 'Faro Comics' })).toBeVisible();
  },
};
