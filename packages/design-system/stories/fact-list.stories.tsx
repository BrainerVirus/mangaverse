import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { expect, within } from 'storybook/test';
import { Fact, FactList } from '../src/components/fact-list.js';
import { Card, CardContent, CardHeader, CardTitle } from '../src/components/ui/card.js';
import { keysOf } from './keys-of.js';
import { present } from './present.js';

type Layout = NonNullable<ComponentProps<typeof FactList>['layout']>;
// FactList keeps its layout map private; the exhaustive record fails the typecheck on a new key.
const LAYOUTS: Record<Layout, true> = { row: true, grid: true };
const layouts = keysOf(LAYOUTS);

const meta = {
  title: 'Patterns/FactList',
  component: FactList,
  args: { layout: 'row' },
  argTypes: { layout: { control: 'select', options: layouts } },
  render: (args) => (
    <div className="max-w-md">
      <FactList {...args}>
        <Fact term="Unread">12</Fact>
        <Fact term="Last read">Ch. 41 · 2 days ago</Fact>
        <Fact term="Updated">Mar 3, 2026</Fact>
        <Fact term="Status">Ongoing</Fact>
      </FactList>
    </div>
  ),
} satisfies Meta<typeof FactList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Detail facts as plain lines: term over value, side by side, no surface. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole('term').map((term) => term.textContent)).toEqual([
      'Unread',
      'Last read',
      'Updated',
      'Status',
    ]);
    const list = present(canvasElement.querySelector('dl'));
    await expect(getComputedStyle(list).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    await expect(getComputedStyle(list).borderTopWidth).toBe('0px');
    const value = canvas.getAllByRole('definition')[0];
    await expect(getComputedStyle(present(value)).fontVariantNumeric).toContain('tabular-nums');
  },
};

/** Both layouts: `row` wraps facts inline; `grid` lays two even columns (backup counts). */
export const Variants: Story = {
  render: () => (
    <div className="flex max-w-md flex-col gap-6">
      {layouts.map((layout) => (
        <Card key={layout}>
          <CardHeader>
            <CardTitle>layout: {layout}</CardTitle>
          </CardHeader>
          <CardContent>
            <FactList layout={layout} data-testid={layout}>
              <Fact term="Titles">218</Fact>
              <Fact term="Chapters read">4,912</Fact>
              <Fact term="Categories">7</Fact>
              <Fact term="Extensions">6</Fact>
            </FactList>
          </CardContent>
        </Card>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(getComputedStyle(canvas.getByTestId('row')).display).toBe('flex');
    const grid = canvas.getByTestId('grid');
    await expect(getComputedStyle(grid).display).toBe('grid');
    // Two columns: the first and third facts start at the same inline position.
    const [first, , third] = Array.from(grid.children).map((fact) => fact.getBoundingClientRect());
    await expect(present(third).left).toBe(present(first).left);
    await expect(present(third).top).toBeGreaterThan(present(first).top);
  },
};

/** The facts under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** Long values in a 390px column wrap instead of overflowing. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <div className="max-w-xs">
      <FactList layout="grid">
        <Fact term="Source">https://registry.example.invalid/providers/with/a/long/path</Fact>
        <Fact term="Languages">English, Español, Português, 日本語</Fact>
      </FactList>
    </div>
  ),
};
