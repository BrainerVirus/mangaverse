import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { ThemePreview } from '../src/index.js';
import { INVERTED_THEME, THEMES, TOKEN_THEME } from './theme-fixtures.js';
import { present } from './present.js';

const meta = {
  title: 'Patterns/ThemePreview',
  component: ThemePreview,
  args: { theme: TOKEN_THEME },
  render: (args) => (
    <div className="w-72">
      <ThemePreview {...args} />
    </div>
  ),
} satisfies Meta<typeof ThemePreview>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A miniature of one theme: name, surface swatches, a card line, the reader stage, status pills. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const preview = canvasElement.querySelector<HTMLElement>('[data-theme-preview]');
    const root = getComputedStyle(document.documentElement);
    // The theme's background reaches the preview through `--theme-preview-color`.
    await expect(getComputedStyle(present(preview)).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    await expect(root.getPropertyValue('--background')).not.toBe('');
    await expect(within(canvasElement).getByText(TOKEN_THEME.name)).toBeVisible();
  },
};

/** Two definitions side by side: the preview paints only what the definition carries. */
export const Variants: Story = {
  render: () => (
    <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
      {THEMES.map((theme) => (
        <ThemePreview key={theme.id} theme={theme} />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const [first, second] = Array.from(
      canvasElement.querySelectorAll<HTMLElement>('[data-theme-preview]'),
    );
    await expect(getComputedStyle(present(first)).backgroundColor).not.toBe(
      getComputedStyle(present(second)).backgroundColor,
    );
    await expect(within(canvasElement).getByText(INVERTED_THEME.name)).toBeVisible();
  },
};

/** The token theme resolved under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: previews are opaque, so nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/** A long theme name in a 390px column stays inside the tile. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: { theme: { ...TOKEN_THEME, name: 'Midnight harbour with warm paper pages and teal ink' } },
  render: (args) => (
    <div className="max-w-sm">
      <ThemePreview {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const preview = canvasElement.querySelector<HTMLElement>('[data-theme-preview]');
    await expect(preview?.scrollWidth).toBeLessThanOrEqual(preview?.clientWidth ?? 0);
  },
};
