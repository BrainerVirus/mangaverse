import type { Meta, StoryObj } from '@storybook/react-vite';
import { Plus } from '../src/icons/index.js';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Badge, Button, PageHeader } from '../src/index.js';

const onBack = fn();
const onAdd = fn();

const meta = {
  title: 'Layout/PageHeader',
  component: PageHeader,
  args: {
    title: 'Library',
    description: 'Everything you saved on this device.',
    count: 214,
    countLabel: 'series',
    actions: (
      <Button onClick={onAdd}>
        <Plus aria-hidden />
        Add series
      </Button>
    ),
  },
  beforeEach: () => {
    onBack.mockClear();
    onAdd.mockClear();
  },
} satisfies Meta<typeof PageHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The library header: title, count badge, description and one action. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    await expect(canvas.getByText('214 series')).toBeVisible();
  },
};

/**
 * Title only; a count with the default label (singular and plural); a detail page with back and
 * meta. Each header renders an h1, so a real page carries exactly one; this sheet shows several.
 */
export const Variants: Story = {
  render: () => (
    <div className="flex flex-col gap-10">
      <PageHeader title="Settings" />
      <PageHeader title="Downloads" count={1} />
      <PageHeader title="History" count={12} description="Chapters you opened, newest first." />
      <PageHeader
        title="The Lighthouse Keeper"
        back={{ label: 'Library', onClick: onBack }}
        meta={
          <>
            <Badge variant="outline">EN</Badge>
            <Badge variant="secondary">Ongoing</Badge>
          </>
        }
        actions={<Button>Continue reading</Button>}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('1 item')).toBeVisible();
    await expect(canvas.getByText('12 items')).toBeVisible();
  },
};

/** Back, then the actions: Tab order follows the visual order, and Enter runs each. */
export const KeyboardActions: Story = {
  args: { back: { label: 'Back to sources', onClick: onBack } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Back to sources' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(onBack).toHaveBeenCalledOnce();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Add series' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(onAdd).toHaveBeenCalledOnce();
  },
};

/** The header under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: no glass involved, nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/**
 * In a 390px column the actions stack under the title (the header is its own container), and a
 * long title breaks instead of overflowing.
 */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    title: 'The Lighthouse Keeper Who Reads Every Tide Before Dawn',
    back: { label: 'Library', onClick: onBack },
    actions: (
      <>
        <Button>Continue reading</Button>
        <Button variant="outline">Download all</Button>
      </>
    ),
  },
  render: (args) => (
    <div className="max-w-sm">
      <PageHeader {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const header = canvasElement.querySelector<HTMLElement>('[data-page-header]');
    await expect(header?.scrollWidth).toBeLessThanOrEqual(header?.clientWidth ?? 0);
    const canvas = within(canvasElement);
    const title = canvas.getByRole('heading', { level: 1 }).getBoundingClientRect();
    const action = canvas.getByRole('button', { name: 'Continue reading' }).getBoundingClientRect();
    await expect(action.top).toBeGreaterThan(title.bottom);
  },
};
