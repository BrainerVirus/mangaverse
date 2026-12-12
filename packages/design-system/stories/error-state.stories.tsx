import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { ErrorState } from '../src/index.js';

const onRetry = fn();
const onBack = fn();
const onCopy = fn();

const meta = {
  title: 'Feedback/ErrorState',
  component: ErrorState,
  args: {
    title: 'Could not load chapters',
    message: 'The source did not respond. Check your connection and try again.',
    providerName: 'Community Scans',
    onRetry,
    onBack,
  },
  beforeEach: () => {
    onRetry.mockClear();
    onBack.mockClear();
    onCopy.mockClear();
  },
} satisfies Meta<typeof ErrorState>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A provider failure with back and retry, the shape the details and reader routes use. */
export const Default: Story = {};

/** No actions, retry only, and all three actions with the details copy. */
export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-2">
      <ErrorState title="Not available offline" message="Connect to load this page." />
      <ErrorState title="Retry only" message={args.message} onRetry={onRetry} />
      <ErrorState
        {...args}
        title="Every action"
        detailsAction={{ label: 'Copy details', onClick: onCopy }}
      />
    </div>
  ),
};

/** The details action after a copy, and after a failed copy with the text to select by hand. */
export const States: Story = {
  render: (args) => (
    <div className="flex flex-col gap-2">
      <ErrorState
        {...args}
        title="Copied"
        detailsAction={{ label: 'Copy details', onClick: onCopy, status: 'copied' }}
      />
      <ErrorState
        {...args}
        title="Copy failed"
        detailsAction={{
          label: 'Copy details',
          onClick: onCopy,
          status: 'failed',
          fallbackText: 'source=community-scans status=504 route=/series/123/chapters',
        }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // `output` is a status region, so the copy result is announced beside the buttons.
    const outputs = canvas.getAllByRole('status');
    await expect(outputs.map((output) => output.textContent)).toEqual(['Copied', 'Couldn’t copy']);
    await expect(canvas.getByText(/status=504/)).toBeVisible();
  },
};

/** Tab order is back, details, retry; Enter and Space run the focused action. */
export const KeyboardActions: Story = {
  args: { detailsAction: { label: 'Copy details', onClick: onCopy } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Go Back' })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Copy details' })).toHaveFocus();
    await userEvent.keyboard(' ');
    await expect(onCopy).toHaveBeenCalledOnce();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Retry' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(onRetry).toHaveBeenCalledOnce();
    await expect(onBack).not.toHaveBeenCalled();
  },
};

/** The destructive panel under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** The low-end glass profile: the alert is a tinted solid, so nothing changes. */
export const CheapGlass: Story = { ...Variants, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Variants, globals: { theme: 'dark', glass: 'solid' } };

/**
 * A long message and fallback text in a 390px column wrap; the actions wrap onto lines. Copy made
 * of words wraps; an unbroken URL in `message` would not (see the Alert Overflow story).
 */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  args: {
    title: 'The source returned an unexpected response for every chapter of this series',
    message:
      'The chapter list request timed out after thirty seconds on the twelfth page of results, twice in a row.',
    detailsAction: {
      label: 'Copy details',
      onClick: onCopy,
      status: 'failed',
      fallbackText: 'source=community-scans status=504 route=/series/lighthouse page=12',
    },
  },
  render: (args) => (
    <div className="max-w-sm">
      <ErrorState {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const alert = canvasElement.querySelector<HTMLElement>('[data-alert]');
    await expect(alert?.scrollWidth).toBeLessThanOrEqual(alert?.clientWidth ?? 0);
  },
};
