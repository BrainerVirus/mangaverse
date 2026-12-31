import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { EyeOff, ShieldAlert } from '../src/icons/index.js';
import { expect, within } from 'storybook/test';
import { Badge } from '../src/index.js';
import { keysOf } from './keys-of.js';

/** The stamp variants drive the controls; `caution` (glyph required by type) has its own stories. */
type StampBadgeProps = Exclude<ComponentProps<typeof Badge>, { variant: 'caution' }>;
type BadgeVariant = NonNullable<ComponentProps<typeof Badge>['variant']>;
type BadgeSize = NonNullable<ComponentProps<typeof Badge>['size']>;

// Badge keeps its variants inline, so the story iterates exhaustive records: a new variant or size
// fails the typecheck here until the story shows it.
const VARIANTS: Record<BadgeVariant, true> = {
  default: true,
  outline: true,
  secondary: true,
  soft: true,
  destructive: true,
  success: true,
  caution: true,
};
const SIZES: Record<BadgeSize, true> = { default: true, meta: true, glyph: true };
const variants = keysOf(VARIANTS);
const sizes = keysOf(SIZES);

const meta = {
  title: 'Primitives/Badge',
  component: Badge,
  args: { children: 'Ongoing' },
  argTypes: {
    variant: { control: 'inline-radio', options: variants },
    size: { control: 'inline-radio', options: sizes },
    as: { control: 'inline-radio', options: ['div', 'span'] },
  },
} satisfies Meta<StampBadgeProps>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A publication status badge on a series card. */
export const Default: Story = {};

/** Every variant at each size. `glyph` is meant for an icon alone; see `Caution`. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-3">
      {sizes.map((size) => (
        <div key={size} className="flex flex-wrap items-center gap-2">
          {variants.map((variant) =>
            variant === 'caution' ? (
              <Badge
                key={variant}
                {...args}
                size={size}
                variant={variant}
                icon={<EyeOff aria-hidden="true" />}
              >
                {variant} · {size}
              </Badge>
            ) : (
              <Badge key={variant} {...args} size={size} variant={variant}>
                {variant} · {size}
              </Badge>
            ),
          )}
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getAllByText(/·/)).toHaveLength(
      variants.length * sizes.length,
    );
  },
};

/** The badges the app actually shows: a count, a content flag, a failure and a language. */
export const States: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <Badge size="meta" variant="secondary">
        214 items
      </Badge>
      <Badge variant="outline">EN</Badge>
      <Badge variant="destructive">Source offline</Badge>
      <Badge>New chapter</Badge>
      <Badge variant="caution" icon={<EyeOff aria-hidden="true" />}>
        Suggestive
      </Badge>
    </div>
  ),
};

/**
 * `caution` beside the primary stamp: a content rating is an ink outline on the surface with a
 * leading glyph, so it never reads as the "unread" stamp and never relies on colour alone.
 */
export const Caution: Story = {
  render: () => (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge>3 unread</Badge>
        <Badge variant="caution" icon={<EyeOff aria-hidden="true" />}>
          Suggestive
        </Badge>
        <Badge variant="caution" icon={<ShieldAlert aria-hidden="true" />}>
          Erotica
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge size="meta">3 unread</Badge>
        <Badge size="meta" variant="caution" icon={<EyeOff aria-hidden="true" />}>
          Suggestive
        </Badge>
        <Badge size="glyph" variant="caution" icon={<EyeOff aria-hidden="true" />}>
          <span className="sr-only">Suggestive</span>
        </Badge>
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [rating] = canvas.getAllByText('Suggestive');
    const [unread] = canvas.getAllByText('3 unread');
    if (rating === undefined || unread === undefined) throw new Error('missing badges');
    // The rating no longer shares the unread stamp's fill, and its glyph leads the text.
    await expect(getComputedStyle(rating).backgroundColor).not.toBe(
      getComputedStyle(unread).backgroundColor,
    );
    await expect(rating.firstElementChild?.tagName.toLowerCase()).toBe('svg');
  },
};

/** `caution` under the dark token set. */
export const CautionDark: Story = { ...Caution, globals: { theme: 'dark' } };

/**
 * `as="span"` keeps a badge valid inside phrasing content such as a `<button>` (a `div` there is
 * invalid HTML). The styles are the same; only the element changes. The default stays `div`.
 */
export const InsideButton: Story = {
  render: () => (
    <button type="button" className="inline-flex items-center gap-2 text-sm font-medium">
      Hanko Pop
      <Badge as="span" size="meta" variant="outline">
        Current
      </Badge>
    </button>
  ),
  play: async ({ canvasElement }) => {
    const badge = within(canvasElement).getByText('Current');
    await expect(badge.tagName).toBe('SPAN');
    await expect(badge.closest('button')?.querySelector('div, p')).toBeNull();
  },
};

/** The badges under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: badges are opaque, so nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/** A row of badges in a 390px column wraps instead of overflowing. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <div className="flex max-w-sm flex-wrap gap-2">
      {[
        'Action',
        'Adventure',
        'Slice of life',
        'Psychological',
        'Supernatural',
        'Award winner',
      ].map((genre) => (
        <Badge key={genre} {...args} variant="outline">
          {genre}
        </Badge>
      ))}
    </div>
  ),
};
