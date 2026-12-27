import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';

import { applyThemeToRoot, clearAppliedTheme } from '@/features/theme/apply-theme.js';
import { LocaleScope } from '@/i18n/LocaleScope.js';
import type { Locale } from '@/i18n/locale.js';
import { activateLocale } from '@/i18n/runtime.js';

import type { StoreSource } from '../../model/store-source.js';
import { Shop } from './Shop.js';
import { ShopPlaceholder } from './ShopPlaceholder.js';
import { SHOP_STATES, shopSource } from './shop-fixtures.js';

type Globals = Readonly<Record<string, unknown>>;

/** Paints the chosen manga theme with the app's own theme layer (toolbar: Manga theme). */
function applyMangaTheme(globals: Globals): void {
  applyThemeToRoot(document.documentElement, {
    themeId: String(globals['mangaTheme']),
    dark: globals['theme'] === 'dark',
  });
}

function Street({ children }: { readonly children: ReactNode }) {
  return <ul className="grid grid-cols-1 gap-6 sm:grid-cols-3 lg:grid-cols-5">{children}</ul>;
}

function Shops({ sources }: { readonly sources: readonly (readonly [string, StoreSource])[] }) {
  return (
    <Street>
      {sources.map(([key, source]) => (
        <li key={key}>
          <Shop source={source} data-state={key} />
        </li>
      ))}
    </Street>
  );
}

/** Every painted word stays on its sign, whatever the theme's face or the language. */
async function expectSignsToFit(canvasElement: HTMLElement): Promise<void> {
  await document.fonts.ready;
  const spills = [...canvasElement.querySelectorAll<SVGTextElement>('svg text')].filter((text) => {
    const sign = text.parentElement?.querySelector<SVGGraphicsElement>(
      ':scope > rect, :scope > circle',
    );
    const isName = text.getAttribute('font-family') !== null;
    if (isName) return text.getBBox().width > 260;
    if (!sign || text.parentElement?.tagName !== 'g') return false;
    const inner = text.getBBox();
    const outer = sign.getBBox();
    return (
      inner.width > outer.width ||
      inner.y < outer.y - 2 ||
      inner.y + inner.height > outer.y + outer.height + 4
    );
  });
  await expect(spills.map((text) => text.textContent)).toEqual([]);
}

const onClick = fn();

const meta = {
  title: 'Store/Shop',
  component: Shop,
  args: { source: SHOP_STATES.available, onClick },
  decorators: [
    (Story, { globals }) => {
      applyMangaTheme(globals);
      return (
        <LocaleScope>
          <Story />
        </LocaleScope>
      );
    },
  ],
  beforeEach: async ({ globals }) => {
    onClick.mockClear();
    await activateLocale(globals['locale'] as Locale);
    return () => clearAppliedTheme(document.documentElement);
  },
  render: (args) => (
    <div className="w-72 max-w-full">
      <Shop {...args} />
    </div>
  ),
} satisfies Meta<typeof Shop>;

export default meta;
type Story = StoryObj<typeof meta>;

function state(source: StoreSource, name: string): Story {
  return {
    args: { source },
    play: async ({ canvasElement }) => {
      await expect(within(canvasElement).getByRole('button', { name })).toBeVisible();
      await expectSignsToFit(canvasElement);
    },
  };
}

export const Available: Story = state(
  SHOP_STATES.available,
  'Librería Tinta, Manga, Spanish, English, Not installed, Web & Desktop',
);
export const Installed: Story = state(
  SHOP_STATES.installed,
  'Kumo Scans, Manhwa, Spanish, Installed, Web & Desktop',
);
export const Update: Story = state(
  SHOP_STATES.update,
  'Hoshi Reader, Manga, English, Update 1.4.0 ready, Web & Desktop',
);
/** The seal on the parcel: the update asks for something new. */
export const UpdateToReview: Story = state(
  SHOP_STATES.updateToReview,
  'Hoshi Reader, Manga, English, Update 1.4.0 to review, Web & Desktop',
);
export const NotResponding: Story = state(
  SHOP_STATES.notResponding,
  'Faro Comics, Comic, English, Installed, Not responding, Since Feb 14, 2027',
);
export const UpdateWhileBroken: Story = state(
  SHOP_STATES.updateWhileBroken,
  'Faro Comics, Comic, English, Update 1.1.0 ready, Not responding, Since Feb 14, 2027',
);
export const Paused: Story = state(
  SHOP_STATES.paused,
  'Faro Comics, Comic, English, Installed, Paused, The site is moving to a new address. We will open again when its pages load well.',
);
export const DesktopOnly: Story = state(
  SHOP_STATES.desktopOnly,
  'Volga Read, Manga, Russian, Not installed, Desktop only',
);
export const NeedsAppUpdate: Story = state(
  SHOP_STATES.needsAppUpdate,
  'Nube Toons, Webtoon, Spanish, Not installed, Needs a newer app',
);
export const Adult: Story = state(
  SHOP_STATES.adult,
  'Medianoche, Manhwa, Spanish, English, Adults only, Not installed, Web & Desktop',
);
export const Draft: Story = state(
  SHOP_STATES.draft,
  'Papel Vivo, Manga, Spanish, English, Draft, Not installed, Web & Desktop',
);
export const LocalRecipe: Story = state(
  SHOP_STATES.local,
  'My recipe, Spanish, English, Yours · unsigned, Installed',
);
export const MangaDex: Story = state(
  SHOP_STATES.bundled,
  'MangaDex, Manga, 7 languages, Comes with the app, Installed, Web & Desktop',
);

async function playAllStates({ canvasElement }: { readonly canvasElement: HTMLElement }) {
  await expectSignsToFit(canvasElement);
  // One box for every state, so a state change moves nothing.
  const boxes = [...canvasElement.querySelectorAll('button')].map((shop) =>
    shop.getBoundingClientRect(),
  );
  for (const side of ['width', 'height'] as const) {
    const sizes = boxes.map((box) => box[side]);
    // Grid tracks land on fractions of a pixel, so equal boxes can differ by a 64th.
    await expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(0.1);
  }
}

/** All states together; the toolbar changes theme, appearance and language. */
export const AllStates: Story = {
  render: () => <Shops sources={Object.entries(SHOP_STATES)} />,
  play: playAllStates,
};

export const AllStatesDark: Story = { ...AllStates, globals: { theme: 'dark' } };
export const SumiTone: Story = { ...AllStates, globals: { mangaTheme: 'sumi-tone' } };
export const SumiGlass: Story = { ...AllStates, globals: { mangaTheme: 'sumi-glass' } };
export const Gekiga: Story = { ...AllStates, globals: { mangaTheme: 'gekiga', theme: 'dark' } };
export const ShojoBloom: Story = { ...AllStates, globals: { mangaTheme: 'shojo-bloom' } };
export const NeonYatai: Story = {
  ...AllStates,
  globals: { mangaTheme: 'neon-yatai', theme: 'dark' },
};
export const MechaDraft: Story = {
  ...AllStates,
  globals: { mangaTheme: 'mecha-draft', theme: 'dark' },
};
export const German: Story = { ...AllStates, globals: { locale: 'de' } };
export const Japanese: Story = { ...AllStates, globals: { locale: 'ja' } };

/** Names of any length and script, and many languages. */
export const LongNames: Story = {
  render: () => (
    <Shops
      sources={[
        'Die außergewöhnliche Bibliothek der verlorenen Bildergeschichten',
        'Donaudampfschifffahrtsgesellschaftskapitän',
        '週刊少年漫画図書館オンライン',
        'WWWWWW MMMMMM WWWWWW',
        'Ñ',
      ].map((name) => [
        name,
        shopSource({
          id: name,
          name,
          palette: null,
          languages: ['es', 'pt-BR', 'fil', 'zh-Hant', 'fr'],
          installedVersion: '1.0.0',
          state: { kind: 'update', version: '10.12.34-beta.5', needsReview: true },
        }),
      ])}
    />
  ),
  play: playAllStates,
};

/** Colours made from the id, for sources without a palette. */
export const DerivedPalettes: Story = {
  render: () => (
    <Shops
      sources={['papelvivo', 'onda', 'volga', 'cerezo', 'linterna'].map((id) => [
        id,
        shopSource({ id, name: id, palette: null }),
      ])}
    />
  ),
  play: async ({ canvasElement }) => {
    await expectSignsToFit(canvasElement);
    const palettes = [...canvasElement.querySelectorAll('button')].map((shop) => [
      ...new Set(
        [...shop.querySelectorAll('[fill^="#"]')].map((shape) => shape.getAttribute('fill')),
      ),
    ]);
    await expect(palettes).toHaveLength(5);
    for (const palette of palettes) await expect(palette.length).toBeGreaterThan(2);
    // Each id paints its own set of colours; two sets may still share one.
    const repeated = palettes.filter((palette) =>
      palettes.some((other) => other !== palette && palette.every((fill) => other.includes(fill))),
    );
    await expect(repeated).toEqual([]);
  },
};

/** The placeholder has the box of the shop that replaces it. */
export const Loading: Story = {
  render: () => (
    <Street>
      <li>
        <ShopPlaceholder />
      </li>
      <li>
        <Shop source={SHOP_STATES.available} />
      </li>
    </Street>
  ),
  play: async ({ canvasElement }) => {
    const [placeholder, shop] = [...canvasElement.querySelectorAll('li')].map((item) =>
      item.getBoundingClientRect(),
    );
    await expect(placeholder?.height).toBe(shop?.height);
  },
};

export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    const shop = within(canvasElement).getByRole('button');
    await userEvent.tab();
    await expect(shop).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    await expect(onClick).toHaveBeenCalledTimes(2);
  },
};
