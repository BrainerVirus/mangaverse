import type { Meta, StoryObj } from '@storybook/react-vite';
import * as React from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { SaveStatus, type SaveState } from '../src/components/save-status.js';
import { Button } from '../src/components/ui/button.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { present } from './present.js';

const STATES: readonly SaveState[] = ['idle', 'saving', 'saved', 'error'];

/** Drives one SaveStatus through its states, the way a row's save would. */
function Driver() {
  const [state, setState] = React.useReducer((_: SaveState, next: SaveState) => next, 'idle');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {STATES.map((next) => (
          <Button key={next} variant="outline" size="sm" onClick={() => setState(next)}>
            Set {next}
          </Button>
        ))}
      </div>
      <div data-testid="status">
        <SaveStatus state={state} onRetry={() => setState('saving')} />
      </div>
    </div>
  );
}

const meta = {
  title: 'Feedback/SaveStatus',
  component: SaveStatus,
  args: { state: 'saved' },
  argTypes: { state: { control: 'select', options: STATES } },
} satisfies Meta<typeof SaveStatus>;

export default meta;
type Story = StoryObj<typeof meta>;

/** "Saved": success text behind a check, fading out after 2s. */
export const Default: Story = {};

/** Every state side by side: saving (muted, spinner), saved (success, check), error (Retry). */
export const Variants: Story = {
  render: () => (
    <div className="flex flex-col gap-3">
      <SaveStatus state="saving" />
      <SaveStatus state="saved" />
      <SaveStatus state="error" onRetry={() => {}} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const regions = within(canvasElement).getAllByRole('status');
    await expect(regions.map((region) => region.textContent)).toEqual([
      'Saving…',
      'Saved',
      "Couldn't save",
    ]);
    for (const region of regions) {
      await expect(region).toHaveAttribute('aria-live', 'polite');
    }
  },
};

/**
 * The live region: one `<output aria-live="polite">` stays mounted from idle through every state,
 * so each change is announced once, and Retry sits outside it.
 */
export const LiveRegion: Story = {
  render: () => <Driver />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvas.getByTestId('status');
    const region = within(status).getByRole('status');
    await expect(region.tagName).toBe('OUTPUT');
    await expect(region).toHaveAttribute('aria-live', 'polite');
    await expect(region).toHaveAttribute('aria-atomic', 'true');
    await expect(region).toHaveTextContent('');

    await userEvent.click(canvas.getByRole('button', { name: 'Set saving' }));
    await expect(within(status).getByRole('status')).toBe(region);
    await expect(region).toHaveTextContent('Saving…');

    await userEvent.click(canvas.getByRole('button', { name: 'Set error' }));
    await expect(within(status).getByRole('status')).toBe(region);
    await expect(region).toHaveTextContent("Couldn't save");
    const retry = within(status).getByRole('button', { name: 'Retry' });
    await expect(region).not.toContainElement(retry);

    await userEvent.click(retry);
    await expect(region).toHaveTextContent('Saving…');
    await userEvent.click(canvas.getByRole('button', { name: 'Set saved' }));
    await expect(within(status).getByRole('status')).toBe(region);
    await expect(region).toHaveTextContent('Saved');
  },
};

/** "Saved" fades out after 2s; the text stays in the live region, which has already spoken. */
export const SavedFades: Story = {
  play: async ({ canvasElement }) => {
    const saved = within(canvasElement).getByText('Saved');
    await expect(Number(getComputedStyle(saved).opacity)).toBeGreaterThan(0.9);
    await expect(getComputedStyle(saved).animationDelay).toBe('2s');
    await waitFor(() => expect(Number(getComputedStyle(saved).opacity)).toBe(0), {
      timeout: 4000,
    });
  },
};

/** Reduced motion: no fade and a still spinner; "Saved" simply goes after 2s. */
export const ReducedMotion: Story = {
  render: () => (
    <div className="flex flex-col gap-3">
      <SaveStatus state="saving" />
      <SaveStatus state="saved" />
    </div>
  ),
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const spinner = present(canvas.getByText('Saving…').querySelector('svg'));
    await expect(getComputedStyle(spinner).animationName).toBe('none');
    const saved = canvas.getByText('Saved');
    await expect(getComputedStyle(saved).animationDuration).toBe('0s');
  },
};

/** The states under the dark token set. */
export const Dark: Story = { ...Variants, globals: { theme: 'dark' } };

/** Localised copy that runs long in a 390px column wraps beside Retry. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <div className="max-w-60">
      <SaveStatus
        state="error"
        onRetry={() => {}}
        labels={{ error: 'No se pudieron guardar los cambios', retry: 'Reintentar' }}
      />
    </div>
  ),
};
