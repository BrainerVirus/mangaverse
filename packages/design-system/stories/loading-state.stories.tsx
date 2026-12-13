import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { expect } from 'storybook/test';
import {
  BROWSE_GRID_CLASSES,
  BROWSE_ROW_GRID_CLASSES,
  LoadingState,
  Skeleton,
  coverGridRowCellClass,
  getBrowseGridColumnCount,
} from '../src/index.js';
import { keysOf } from './keys-of.js';

type LoadingType = ComponentProps<typeof LoadingState>['type'];
type Columns = NonNullable<ComponentProps<typeof LoadingState>['columns']>;
const TYPES: Record<LoadingType, true> = { grid: true, list: true, detail: true, sections: true };
const COLUMNS: Record<Columns, true> = { browse: true, related: true, row: true };
const types = keysOf(TYPES);
const columns = keysOf(COLUMNS);
const CELL_INDEXES = [0, 1, 2, 3, 4, 5, 6, 7];

const meta = {
  title: 'Feedback/LoadingState',
  component: LoadingState,
  args: { type: 'grid', caption: true },
  argTypes: {
    type: { control: 'inline-radio', options: types },
    columns: { control: 'inline-radio', options: columns },
  },
  render: (args) => (
    // The placeholder is shape only; the route that renders it owns the announced status.
    <output aria-label="Loading" className="block">
      <LoadingState {...args} />
    </output>
  ),
} satisfies Meta<typeof LoadingState>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The library grid placeholder: two complete rows at whatever column count the content width
 * gives, each cover with its caption line.
 */
export const Default: Story = {};

/** Every `type`. */
export const Variants: Story = {
  render: () => (
    <output aria-label="Loading" className="flex flex-col gap-10">
      {types.map((type) => (
        <section key={type} aria-label={`type: ${type}`} className="flex flex-col gap-2">
          <p className="type-label">type: {type}</p>
          <LoadingState type={type} count={type === 'grid' ? 6 : 2} />
        </section>
      ))}
    </output>
  ),
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll('[data-state-frame]')).toHaveLength(types.length);
  },
};

/** The grid `columns` modes with an explicit count, and `sections` with custom rows. */
export const States: Story = {
  render: () => (
    <output aria-label="Loading" className="flex flex-col gap-10">
      {columns.map((mode) => (
        <section key={mode} aria-label={`columns: ${mode}`} className="flex flex-col gap-2">
          <p className="type-label">columns: {mode}</p>
          <LoadingState type="grid" count={6} columns={mode} />
        </section>
      ))}
      <section aria-label="sections with four rows" className="flex flex-col gap-2">
        <p className="type-label">sections · rows 4</p>
        <LoadingState type="sections" count={1} rows={4} />
      </section>
    </output>
  ),
};

/**
 * Named browse grid roles and their row-cell hook are the shared contract: a loaded row built
 * from them lands in the same columns as its placeholder, and never wraps.
 */
export const GridContract: Story = {
  render: () => (
    <output aria-label="Loading" className="block @container">
      <div className={`${BROWSE_GRID_CLASSES} ${BROWSE_ROW_GRID_CLASSES}`}>
        {CELL_INDEXES.map((index) => (
          <div key={index} className={coverGridRowCellClass()}>
            <Skeleton className="aspect-3/4 w-full rounded-box" />
          </div>
        ))}
      </div>
    </output>
  ),
  play: async ({ canvasElement }) => {
    // Browse role only (related is covered by the LoadingState variants): cells
    // past the role's column count at this container width are hidden, so the
    // visible row cannot wrap. Expected count comes from the shared role math
    // measured against the actual container, not a fixed number.
    await expect(coverGridRowCellClass()).toBe('cover-grid-row-cell');
    const container = canvasElement.querySelector<HTMLElement>('output');
    const expected = Math.min(
      CELL_INDEXES.length,
      getBrowseGridColumnCount(container?.clientWidth ?? 0, window.innerWidth >= 600),
    );
    const cells = Array.from(canvasElement.querySelectorAll<HTMLElement>('.aspect-3\\/4'));
    const visible = cells.filter((cell) => cell.getBoundingClientRect().width > 0);
    const tops = new Set(visible.map((cell) => Math.round(cell.getBoundingClientRect().top)));
    await expect(visible.length).toBe(expected);
    await expect(tops.size).toBe(1);
  },
};

/** Placeholders under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: placeholders are opaque, so nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/** In a 390px column the content grid drops to two columns and the detail stacks. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <output aria-label="Loading" className="flex max-w-sm flex-col gap-10">
      <LoadingState type="grid" caption />
      <LoadingState type="detail" />
    </output>
  ),
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('output');
    await expect(root?.scrollWidth).toBeLessThanOrEqual(root?.clientWidth ?? 0);
  },
};
