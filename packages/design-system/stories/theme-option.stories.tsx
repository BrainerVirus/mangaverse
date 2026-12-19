import type { Meta, StoryObj } from '@storybook/react-vite';
import { useReducer } from 'react';
import type { ComponentProps } from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Button, ThemeOption, ThemePreview } from '../src/index.js';
import { THEMES, TOKEN_THEME } from './theme-fixtures.js';

const onSelect = fn();
const DEFAULT_LABEL = `Select ${TOKEN_THEME.name} theme`;

/** A working picker: one tile pressed at a time, as the appearance settings render them. */
function ThemePicker() {
  const [selected, setSelected] = useReducer((_: string, next: string) => next, TOKEN_THEME.id);
  return (
    <fieldset className="max-w-2xl">
      <legend className="sr-only">Theme</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        {THEMES.map((theme) => (
          <ThemeOption
            key={theme.id}
            label={`Select ${theme.name} theme`}
            selected={selected === theme.id}
            onSelect={() => setSelected(theme.id)}
          >
            <ThemePreview theme={theme} />
          </ThemeOption>
        ))}
      </div>
    </fieldset>
  );
}

const meta = {
  title: 'Patterns/ThemeOption',
  component: ThemeOption,
  args: {
    label: DEFAULT_LABEL,
    selected: true,
    onSelect,
    children: <ThemePreview theme={TOKEN_THEME} />,
  },
  beforeEach: () => {
    onSelect.mockClear();
  },
  render: (args) => (
    <div className="w-72">
      <ThemeOption {...args} />
    </div>
  ),
} satisfies Meta<typeof ThemeOption>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One selected tile: the Inner Seal (tint, inset hairline, 22px check) and `aria-pressed` say so. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const tile = within(canvasElement).getByRole('button', { name: DEFAULT_LABEL });
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    await expect(tile.querySelector('[data-selected-check]')).not.toBeNull();
    await expect(tile).toHaveClass('theme-option-selected');
    await userEvent.click(tile);
    await expect(onSelect).toHaveBeenCalledOnce();
  },
};

/** A tile whose preview shows `name`, labelled the way the picker labels it. */
function Tile({
  name,
  ...props
}: { name: string } & Omit<ComponentProps<typeof ThemeOption>, 'label' | 'children'>) {
  return (
    <ThemeOption {...props} label={`Select ${name} theme`}>
      <ThemePreview theme={{ ...TOKEN_THEME, id: name, name }} />
    </ThemeOption>
  );
}

/**
 * Selected, unselected, disabled, and a custom theme with its actions under the tile. `label`
 * replaces the tile's accessible name, so it must contain the visible theme name (axe
 * `label-content-name-mismatch`).
 */
export const States: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Tile name="Selected" selected onSelect={onSelect} />
      <Tile name="Not selected" selected={false} onSelect={onSelect} />
      <Tile name="Disabled" selected={false} disabled onSelect={onSelect} />
      <Tile
        name="Custom"
        selected={false}
        onSelect={onSelect}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm">
              Edit
            </Button>
            <Button variant="ghost" size="sm">
              Delete
            </Button>
          </div>
        }
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('button', { name: 'Select Selected theme' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(canvas.getByRole('button', { name: 'Select Not selected theme' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(canvas.getByRole('button', { name: 'Select Disabled theme' })).toBeDisabled();
  },
};

/**
 * A two-tile picker: Tab moves between tiles, Enter or Space presses one, and the other releases.
 * Each tile is its own toggle button rather than a radio, so arrow keys do not move between them. Selection draws the Inner Seal without changing the tile box.
 */
export const KeyboardSelect: Story = {
  render: () => <ThemePicker />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [first, second] = THEMES.map((theme) =>
      canvas.getByRole('button', { name: `Select ${theme.name} theme` }),
    );
    await userEvent.tab();
    await expect(first).toHaveFocus();
    await userEvent.tab();
    await expect(second).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    await expect(first).toHaveAttribute('aria-pressed', 'false');
    await userEvent.tab({ shift: true });
    await userEvent.keyboard(' ');
    await expect(first).toHaveAttribute('aria-pressed', 'true');
  },
};

/** The tiles under the dark token set. */
export const Dark: Story = { ...States, globals: { theme: 'dark' } };

/** The low-end glass profile: tiles are opaque, so nothing changes. */
export const CheapGlass: Story = { ...States, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...States, globals: { theme: 'dark', glass: 'solid' } };

/** In a 390px column the picker drops to one tile per row. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <div className="max-w-sm">
      <ThemePicker />
    </div>
  ),
};
