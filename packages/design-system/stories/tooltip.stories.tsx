import type { Meta, StoryObj } from '@storybook/react-vite';
import { BookOpen, Library, PanelLeftClose, RefreshCw } from '../src/icons/index.js';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import { Button, Tooltip } from '../src/index.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

function openTooltip(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="tooltip"][data-open]');
}

const meta = {
  title: 'Primitives/Tooltip',
  component: Tooltip,
  args: {
    content: 'Collapse sidebar',
    children: (
      <Button variant="ghost" size="icon" aria-label="Toggle sidebar">
        <PanelLeftClose aria-hidden />
      </Button>
    ),
  },
  render: (args) => (
    <div className="flex">
      <Tooltip {...args} />
    </div>
  ),
} satisfies Meta<typeof Tooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The collapsed-rail icon button: the bubble opens on the right edge with no delay. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Toggle sidebar' });
    await expect(openTooltip()).toBeNull();
    await userEvent.hover(trigger);
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Collapse sidebar'));
    await expect(screen.getByRole('tooltip')).toHaveAttribute('data-side', 'right');
    await expect(trigger).toHaveAccessibleDescription('Collapse sidebar');
  },
};

/** The trigger shapes: a described button, a link it names, and a disabled button (no tooltip). */
export const Variants: Story = {
  render: () => (
    <div className="flex flex-col items-start gap-6">
      <Tooltip content="Start reading">
        <Button aria-label="Read">
          <BookOpen aria-hidden />
          Read
        </Button>
      </Tooltip>
      <Tooltip content="Library">
        <a
          href="#library"
          aria-label="Library"
          className="flex size-10 items-center justify-center rounded-btn text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Library aria-hidden className="size-4" />
        </a>
      </Tooltip>
      <Tooltip content="Chapters behind the latest release">12 unread</Tooltip>
      <Tooltip content="Sync is off">
        <Button variant="outline" disabled aria-label="Sync">
          <RefreshCw aria-hidden />
        </Button>
      </Tooltip>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole('link', { name: 'Library' });
    await expect(link).not.toHaveAttribute('type');
    await expect(link.querySelector('button, a')).toBeNull();
    await expect(link).not.toHaveAccessibleDescription('Library');

    // A natively disabled trigger takes no pointer or focus, so its tooltip never opens.
    const sync = canvas.getByRole('button', { name: 'Sync' });
    await expect(sync).toBeDisabled();
    await expect(openTooltip()).toBeNull();
  },
};

/** Keyboard: focus opens it, Escape closes it with focus kept, Tab away closes it. */
export const States: Story = {
  args: {
    children: (
      <Button variant="ghost" size="icon" aria-label="Toggle sidebar" onClick={fn()}>
        <PanelLeftClose aria-hidden />
      </Button>
    ),
  },
  render: (args) => (
    <div className="flex items-center gap-3">
      <Tooltip {...args} />
      <Button variant="outline">Next control</Button>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole('button', { name: 'Toggle sidebar' });

    await userEvent.tab();
    await expect(trigger).toHaveFocus();
    await waitFor(() => expect(openTooltip()).not.toBeNull());

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(openTooltip()).toBeNull());
    await expect(trigger).toHaveFocus();

    await userEvent.tab({ shift: true });
    await userEvent.tab();
    await waitFor(() => expect(openTooltip()).not.toBeNull());
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Next control' })).toHaveFocus();
    await waitFor(() => expect(openTooltip()).toBeNull());
  },
};

/**
 * The speech bubble (DESIGN.md §2.6): the theme's edge rings it, and a tail on the side it opened
 * on carries that edge on its two outer sides only. The trigger stays the same button.
 */
export const Bubble: Story = {
  beforeEach: () => {
    const root = document.documentElement;
    root.style.setProperty('--edge-width', '2px');
    return () => root.style.removeProperty('--edge-width');
  },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Toggle sidebar' });
    await userEvent.hover(trigger);
    await waitFor(() => expect(openTooltip()).not.toBeNull());
    const bubble = openTooltip();
    if (bubble === null) throw new Error('The tooltip did not open.');
    await expect(getComputedStyle(bubble).borderTopWidth).toBe('2px');
    const tail = bubble.querySelector<HTMLElement>('[data-slot="tooltip-arrow"]');
    if (tail === null) throw new Error('The bubble renders no tail.');
    await expect(tail).toHaveAttribute('data-side', 'right');
    await expect(tail).toHaveAttribute('aria-hidden', 'true');
    const style = getComputedStyle(tail);
    await expect([style.borderLeftWidth, style.borderBottomWidth]).toEqual(['2px', '2px']);
    await expect([style.borderTopWidth, style.borderRightWidth]).toEqual(['0px', '0px']);
    await expect(trigger).toHaveAccessibleDescription('Collapse sidebar');
  },
};

/**
 * Caller placement and the reader tone: the bubble opens above its trigger in stage glass.
 * The padded frame leaves clear room above (bubble ~36px + 8px offset), so the requested
 * `top` side fits without a collision flip.
 */
export const Placement: Story = {
  args: { side: 'top', tone: 'reader', content: 'Next page' },
  render: (args) => (
    <div className="flex pt-24">
      <Tooltip {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Toggle sidebar' });
    await userEvent.hover(trigger);
    await waitFor(() => expect(openTooltip()).not.toBeNull());
    const bubble = openTooltip();
    if (bubble === null) throw new Error('The tooltip did not open.');
    await expect(bubble).toHaveAttribute('data-side', 'top');
    await expect(bubble).toHaveClass('glass-stage');
    await expect(bubble).not.toHaveClass('bg-popover');
  },
};

/** The open bubble under the dark token set. */
export const Dark: Story = {
  ...Default,
  globals: { theme: 'dark' },
};

/** The low-end glass profile: the bubble is a solid popover fill either way. */
export const CheapGlass: Story = {
  ...Default,
  globals: { glass: 'cheap' },
};

/** Reduced transparency (`data-transparency="solid"`) in the dark theme. */
export const SolidDark: Story = {
  ...Default,
  globals: { theme: 'dark', glass: 'solid' },
};

/** With reduced motion on, the bubble appears without its fade. */
export const ReducedMotion: Story = {
  ...Default,
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Toggle sidebar' });
    await userEvent.hover(trigger);
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible());
    await expect(screen.getByRole('tooltip')).toHaveClass('motion-reduce:transition-none');
  },
};

/** A long label at 390px: the bubble keeps one line beside the rail. */
export const Overflow: Story = {
  args: { content: 'Mark every chapter before this one as read' },
  globals: { viewport: { value: 'mobile390' } },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Toggle sidebar' });
    await userEvent.hover(trigger);
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveClass('whitespace-nowrap'));
  },
};
