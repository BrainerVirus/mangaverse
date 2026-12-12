import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Button, Toaster, notify } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';
import { present } from './present.js';

const onRetry = fn();
const onOpenSettings = fn();

/**
 * Buttons that call each `notify` method. The app mounts one `Toaster` in the shell; every
 * feature reports through `notify`, never through Sonner directly.
 */
function NotifyPanel() {
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => notify.success('Added to library')}>
        success
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          notify.failure({ key: 'chapters', message: 'Could not load chapters', onRetry })
        }
      >
        failure (retry)
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          notify.failure({
            key: 'storage',
            message: 'The download folder is full',
            action: { label: 'Open settings', onClick: onOpenSettings },
          })
        }
      >
        failure (action)
      </Button>
      <Button variant="outline" onClick={() => notify.saving()}>
        saving
      </Button>
      <Button variant="outline" onClick={() => notify.saved()}>
        saved
      </Button>
      <Button variant="outline" onClick={() => notify.dismissSaving()}>
        dismissSaving
      </Button>
    </div>
  );
}

/**
 * The live toasts carrying `text`. Sonner's toast store is module-global, so toasts raised by an
 * earlier story can still be on screen: every check filters by its own message.
 */
function toastsWith(text: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-sonner-toast]')).filter((toast) =>
    toast.textContent.includes(text),
  );
}

/** Waits for the toast with `text` to finish its entrance and be visible. */
async function shown(text: string): Promise<HTMLElement> {
  await waitFor(() => expect(toastsWith(text)).toHaveLength(1));
  const toast = present(toastsWith(text)[0]);
  await waitFor(() => expect(toast).toBeVisible());
  return toast;
}

const meta = {
  title: 'Feedback/Toast',
  component: Toaster,
  beforeEach: () => {
    onRetry.mockClear();
    onOpenSettings.mockClear();
  },
  render: () => (
    <>
      <NotifyPanel />
      <Toaster />
    </>
  ),
} satisfies Meta<typeof Toaster>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The toast host with a panel that calls every `notify` method. */
export const Default: Story = {};

/** `notify.success`, and a failure whose Retry action runs `onRetry`. */
export const Variants: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'success' }));
    await shown('Added to library');
    await userEvent.click(canvas.getByRole('button', { name: 'failure (retry)' }));
    const failure = await shown('Could not load chapters');
    await userEvent.click(within(failure).getByRole('button', { name: 'Retry' }));
    await expect(onRetry).toHaveBeenCalledOnce();
  },
};

/**
 * Deduplication and the saving lifecycle: a repeated failure keeps one toast, `saving` becomes
 * `saved` in place, and `dismissSaving` removes it.
 */
export const States: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const failure = canvas.getByRole('button', { name: 'failure (action)' });
    await userEvent.click(failure);
    await userEvent.click(failure);
    await userEvent.click(failure);
    const full = await shown('The download folder is full');
    await userEvent.click(within(full).getByRole('button', { name: 'Open settings' }));
    await expect(onOpenSettings).toHaveBeenCalledOnce();

    await userEvent.click(canvas.getByRole('button', { name: 'saving' }));
    await shown('Saving…');
    await userEvent.click(canvas.getByRole('button', { name: 'saved' }));
    await shown('Saved');
    await expect(toastsWith('Saving…')).toHaveLength(0);
    await userEvent.click(canvas.getByRole('button', { name: 'dismissSaving' }));
    await waitFor(() => expect(toastsWith('Saved')).toHaveLength(0));
  },
};

/** A toast's action is reachable from the keyboard and runs on Enter. */
export const KeyboardAction: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'failure (retry)' }));
    const retry = within(await shown('Could not load chapters')).getByRole('button', {
      name: 'Retry',
    });
    retry.focus();
    await expect(retry).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(onRetry).toHaveBeenCalledOnce();
  },
};

/** A success toast under the dark token set: the toast reads its colours from the popover tokens. */
export const Dark: Story = {
  globals: { theme: 'dark' },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'success' }));
    await shown('Added to library');
  },
};

/** The low-end glass profile: toasts are opaque popovers, so nothing changes. */
export const CheapGlass: Story = { ...Dark, globals: { glass: 'cheap' } };

/** Reduced transparency in the dark theme. */
export const SolidDark: Story = { ...Dark, globals: { theme: 'dark', glass: 'solid' } };

/**
 * Sonner's own stylesheet drops its motion under the system `prefers-reduced-motion` query; the
 * in-app preference does not reach it (a recorded follow-up). The toast still appears and works.
 */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'success' }));
    await shown('Added to library');
  },
};

/** At 390px a long failure wraps inside the toast and the toast stays inside the viewport. */
export const Overflow: Story = {
  globals: { viewport: { value: 'mobile390' } },
  render: () => (
    <>
      <Button
        variant="outline"
        onClick={() =>
          notify.failure({
            key: 'long',
            message:
              'Could not load chapters from Community Scans: the source returned an unexpected response for the twelfth page of results',
            onRetry,
          })
        }
      >
        Long failure
      </Button>
      <Toaster />
    </>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Long failure' }));
    const toast = await shown('the twelfth page of results');
    await expect(toast.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
  },
};
