import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps, ReactNode } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { Button, Card, CardContent, DividedList, DividedRow, Input, Label } from '../src/index.js';
import { keysOf } from './keys-of.js';
import { present } from './present.js';

type Layout = NonNullable<ComponentProps<typeof DividedRow>['layout']>;
const LAYOUTS: Record<Layout, true> = {
  inline: true,
  stacked: true,
  pair: true,
  form: true,
};
const layouts = keysOf(LAYOUTS);

/** The one surface a divided list sits on: a card whose own padding the rows sit flush with. */
function Surface({ children }: { children: ReactNode }) {
  return (
    <Card>
      <CardContent className="p-6">{children}</CardContent>
    </Card>
  );
}

const meta = {
  title: 'Patterns/DividedList',
  component: DividedList,
  render: (args) => (
    <div className="max-w-xl">
      <Surface>
        <DividedList {...args}>
          <DividedRow>
            <span>Cache size</span>
            <span className="text-muted-foreground">412 MB</span>
          </DividedRow>
          <DividedRow>
            <span>Downloaded chapters</span>
            <span className="text-muted-foreground">86</span>
          </DividedRow>
          <DividedRow>
            <span>Clear image cache</span>
            <Button variant="outline" size="sm">
              Clear
            </Button>
          </DividedRow>
        </DividedList>
      </Surface>
    </div>
  ),
} satisfies Meta<typeof DividedList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Storage rows on one surface, separated by hairlines, with no fill of their own. */
export const Default: Story = {};

/** Each `DividedRow` layout: inline, stacked and form. */
export const Variants: Story = {
  render: () => (
    <div className="max-w-xl">
      <Surface>
        <DividedList>
          {layouts.map((layout) => (
            <DividedRow key={layout} layout={layout}>
              <span className="type-label">layout: {layout}</span>
              <span className="text-muted-foreground">Second child of the {layout} row</span>
            </DividedRow>
          ))}
        </DividedList>
      </Surface>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const items = within(canvasElement).getAllByRole('listitem');
    await expect(items).toHaveLength(layouts.length);
    // The first row sits flush with the surface's own padding; the last does too at the bottom.
    await expect(getComputedStyle(present(items[0])).paddingTop).toBe('0px');
    await expect(getComputedStyle(present(items.at(-1))).paddingBottom).toBe('0px');
  },
};

/** `as="ol"` for ordered rows, `as="dl"` with `div` rows for label/value pairs, and a form row. */
export const States: Story = {
  render: () => (
    <div className="flex max-w-xl flex-col gap-6">
      <Surface>
        <DividedList as="ol">
          <DividedRow>1. Pick a source</DividedRow>
          <DividedRow>2. Search for a title</DividedRow>
          <DividedRow>3. Add it to the library</DividedRow>
        </DividedList>
      </Surface>
      <Surface>
        <DividedList as="dl">
          <DividedRow as="div">
            <dt>Version</dt>
            <dd className="text-muted-foreground">2.4.0</dd>
          </DividedRow>
          <DividedRow as="div">
            <dt>Languages</dt>
            <dd className="text-muted-foreground">EN, ES, JA</dd>
          </DividedRow>
        </DividedList>
      </Surface>
      <Surface>
        <DividedList>
          <DividedRow layout="form">
            <Label htmlFor="divided-registry">Registry URL</Label>
            <Input id="divided-registry" defaultValue="https://registry.example.invalid" />
            <span className="text-muted-foreground">Providers are listed from this index.</span>
          </DividedRow>
        </DividedList>
      </Surface>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole('term')).toHaveLength(2);
    await expect(canvas.getByRole('textbox', { name: 'Registry URL' })).toBeVisible();
  },
};

/** Tab reaches the row action. */
export const KeyboardFocus: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    await expect(within(canvasElement).getByRole('button', { name: 'Clear' })).toHaveFocus();
  },
};

/** The hairlines under the dark token set. */
export const Dark: Story = { ...States, globals: { theme: 'dark' } };

/** The low-end glass profile: no glass involved, nothing changes. */
export const CheapGlass: Story = { ...States, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...States, globals: { theme: 'dark', glass: 'solid' } };

/** Long labels in a 390px column: inline rows wrap their value under the label. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <div className="max-w-sm">
      <Surface>
        <DividedList>
          <DividedRow>
            <span className="min-w-0 break-words">
              Images cached for every series in the library, including removed ones
            </span>
            <span className="text-muted-foreground">1,412 MB</span>
          </DividedRow>
          <DividedRow>
            <span className="min-w-0 break-all">
              https://registry.example.invalid/a/very/long/path
            </span>
            <Button variant="outline" size="sm">
              Copy
            </Button>
          </DividedRow>
        </DividedList>
      </Surface>
    </div>
  ),
};

/** Terms and values side by side, every value in line. */
export const Pairs: Story = {
  render: () => (
    <div className="max-w-sm">
      <Surface>
        <DividedList as="dl">
          <DividedRow as="div" layout="pair">
            <dt className="text-muted-foreground">Publisher</dt>
            <dd>family</dd>
          </DividedRow>
          <DividedRow as="div" layout="pair">
            <dt className="text-muted-foreground">Sites it connects to</dt>
            <dd className="break-words">kumo.example.org</dd>
          </DividedRow>
        </DividedList>
      </Surface>
    </div>
  ),
};
