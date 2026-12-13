import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { Button, ListRow } from '../src/index.js';
import { keysOf } from './keys-of.js';

type Tone = NonNullable<ComponentProps<typeof ListRow>['tone']>;
type Padding = NonNullable<ComponentProps<typeof ListRow>['padding']>;

// ListRow keeps its tone and padding maps private; the exhaustive records fail the typecheck when
// either gains a key the story does not show.
const TONES: Record<Tone, true> = {
  plain: true,
  muted: true,
  outline: true,
  warning: true,
  accent: true,
  card: true,
  'accent-solid': true,
  nav: true,
};
const PADDINGS: Record<Padding, true> = { none: true, tight: true, sm: true, md: true, row: true };
const tones = keysOf(TONES);
const paddings = keysOf(PADDINGS);

function SourceRow({ name, detail }: { name: string; detail: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="type-label break-words">{name}</span>
        <span className="text-sm text-muted-foreground break-words">{detail}</span>
      </div>
      <Button variant="outline" size="sm">
        Open
      </Button>
    </div>
  );
}

const meta = {
  title: 'Patterns/ListRow',
  component: ListRow,
  args: { tone: 'muted', padding: 'md' },
  argTypes: {
    tone: { control: 'select', options: tones },
    padding: { control: 'select', options: paddings },
  },
  render: (args) => (
    <ul className="flex max-w-xl flex-col gap-2">
      <ListRow {...args} as="li">
        <SourceRow name="Local folder" detail="~/Comics · 48 series" />
      </ListRow>
      <ListRow {...args} as="li">
        <SourceRow name="Community registry" detail="12 providers · updated today" />
      </ListRow>
    </ul>
  ),
} satisfies Meta<typeof ListRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A list of sources, one matte row each. */
export const Default: Story = {};

/** Every tone at the default padding, then every padding on the muted tone. */
export const Variants: Story = {
  render: () => (
    <div className="flex max-w-xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        {tones.map((tone) => (
          <ListRow key={tone} tone={tone}>
            <span className="text-sm">tone: {tone}</span>
          </ListRow>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        {paddings.map((padding) => (
          <ListRow key={padding} padding={padding}>
            <span className="text-sm">padding: {padding}</span>
          </ListRow>
        ))}
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText(/^tone:/)).toHaveLength(tones.length);
    await expect(canvas.getAllByText(/^padding:/)).toHaveLength(paddings.length);
  },
};

/** The element choices: a list item, a section and a definition list for label/value tiles. */
export const States: Story = {
  render: () => (
    <div className="flex max-w-xl flex-col gap-4">
      <ListRow as="section" tone="warning" aria-label="Update available">
        <p className="text-sm">A newer version of this provider is available.</p>
      </ListRow>
      <ListRow as="dl" tone="outline" padding="row">
        <div className="flex justify-between gap-3 text-sm">
          <dt className="text-muted-foreground">Chapters read</dt>
          <dd>1,204</dd>
        </div>
      </ListRow>
    </div>
  ),
};

/**
 * The theme frame and touch height: `accent-solid` draws its border at the theme's `--edge-width`
 * in `--edge`, `card` sits on the theme's first elevation step, and the `row` padding holds a
 * one-line row between 44 and 52px.
 */
export const ThemeFrame: Story = {
  render: () => (
    <div className="flex max-w-xl flex-col gap-2">
      <ListRow tone="card" padding="row" data-testid="card">
        <span className="text-sm">Chapter 13 · The long gutter</span>
      </ListRow>
      <ListRow tone="accent-solid" padding="row" data-testid="accent-solid">
        <span className="text-sm">Chapter 12 · Ink before dawn</span>
      </ListRow>
      <ListRow tone="muted" padding="row" data-testid="muted">
        <span className="text-sm">Chapter 11 · Paper lanterns</span>
      </ListRow>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const root = getComputedStyle(document.documentElement);
    const edgeWidth = root.getPropertyValue('--edge-width').trim();
    const solid = canvas.getByTestId('accent-solid');
    await expect(getComputedStyle(solid).borderTopWidth).toBe(edgeWidth);
    await expect(solid).toHaveClass('border-edge');
    // The card tone sits on elevation 1: in Hanko Pop (the stories' theme) a 2px hard ink offset.
    await expect(getComputedStyle(canvas.getByTestId('card')).boxShadow).toContain(
      '2px 2px 0px 0px',
    );
    const heights = ['card', 'accent-solid', 'muted'].map(
      (id) => canvas.getByTestId(id).getBoundingClientRect().height,
    );
    await expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    await expect(Math.max(...heights)).toBeLessThanOrEqual(52);
  },
};

/** Tab walks the row actions in list order. */
export const KeyboardFocus: Story = {
  play: async ({ canvasElement }) => {
    const [first, second] = within(canvasElement).getAllByRole('button', { name: 'Open' });
    await userEvent.tab();
    await expect(first).toHaveFocus();
    await userEvent.tab();
    await expect(second).toHaveFocus();
  },
};

/** Tones under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: rows are matte, so nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/** Long names in a 390px column wrap and push the action to its own line. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: (args) => (
    <ul className="flex max-w-sm flex-col gap-2">
      <ListRow {...args} as="li">
        <SourceRow
          name="An exceptionally long provider name from a community registry"
          detail="https://registry.example.invalid/providers/with/a/very/long/path"
        />
      </ListRow>
    </ul>
  ),
};
