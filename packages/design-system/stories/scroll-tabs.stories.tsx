import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../src/components/ui/tabs.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

const PROVIDERS = [
  'MangaDex',
  'Comick',
  'Weebcentral',
  'Bato',
  'Mangapill',
  'Asura Scans',
  'Flame Comics',
  'Mangakakalot',
];

interface ProviderTabsProps {
  readonly onOverflowOpen?: () => void;
  readonly defaultValue?: string;
}

/**
 * Discover's provider switcher in a narrow column. The Menu that "N more" opens is composed by
 * the screen (W1.2's Menu); here the seam is the `onOverflowOpen` callback.
 */
function ProviderTabs({ onOverflowOpen, defaultValue = 'MangaDex' }: ProviderTabsProps) {
  return (
    <div className="max-w-sm">
      <Tabs defaultValue={defaultValue}>
        <TabsList
          aria-label="Providers"
          overflow="scroll"
          {...(onOverflowOpen ? { onOverflowOpen } : {})}
        >
          {PROVIDERS.map((provider) => (
            <TabsTrigger key={provider} value={provider}>
              {provider}
            </TabsTrigger>
          ))}
        </TabsList>
        {PROVIDERS.map((provider) => (
          <TabsContent key={provider} value={provider}>
            {provider}: trending, latest and popular rails
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

const meta = {
  title: 'Primitives/ScrollTabs',
  component: TabsList,
  args: { onOverflowOpen: fn() },
  render: (args) => (
    <ProviderTabs {...(args.onOverflowOpen ? { onOverflowOpen: args.onOverflowOpen } : {})} />
  ),
} satisfies Meta<typeof TabsList>;

export default meta;
type Story = StoryObj<typeof meta>;

const frameOf = (canvasElement: HTMLElement) => {
  const frame = canvasElement.querySelector<HTMLElement>('[data-slot="scroll-tabs-frame"]');
  if (frame === null) throw new Error('no ScrollTabs frame');
  return frame;
};
const scrollerOf = (canvasElement: HTMLElement) => {
  const scroller = canvasElement.querySelector<HTMLElement>('[data-slot="scroll-tabs-scroller"]');
  if (scroller === null) throw new Error('no ScrollTabs scroller');
  return scroller;
};
const tab = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).getByRole('tab', { name });

/** Overflowing: the end fades and "N more" offers the hidden tabs. */
export const Overflow: Story = {
  play: async ({ args, canvasElement }) => {
    const frame = frameOf(canvasElement);
    await waitFor(() => expect(frame).toHaveAttribute('data-at-x-start'));
    await expect(frame).not.toHaveAttribute('data-at-x-end');
    await expect(getComputedStyle(frame).maskImage).toContain('linear-gradient');
    const more = await within(canvasElement).findByRole('button', { name: /^\d+ more$/ });
    await expect(more).toHaveAttribute('aria-haspopup', 'menu');
    await userEvent.click(more);
    await expect(args.onOverflowOpen).toHaveBeenCalledOnce();
  },
};

/**
 * Arrow keys still rove and select; End selects the last tab, which scrolls into view, and the
 * fades follow (the start fades, the end does not).
 */
export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    await expect(tab(canvasElement, 'MangaDex')).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(tab(canvasElement, 'Comick')).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{End}');
    const last = tab(canvasElement, 'Mangakakalot');
    await expect(last).toHaveAttribute('aria-selected', 'true');
    const frame = frameOf(canvasElement);
    await waitFor(() => expect(frame).toHaveAttribute('data-at-x-end'));
    await expect(frame).not.toHaveAttribute('data-at-x-start');
    const list = within(canvasElement).getByRole('tablist');
    const scroller = scrollerOf(canvasElement);
    await waitFor(() =>
      expect(last.getBoundingClientRect().right).toBeLessThanOrEqual(
        scroller.getBoundingClientRect().right + 1,
      ),
    );
    // The indicator followed the selection to the far end.
    const indicator = canvasElement.querySelector<HTMLElement>('[data-slot="tabs-indicator"]');
    await waitFor(() =>
      expect(
        Number.parseFloat(indicator?.style.getPropertyValue('--active-tab-left') ?? '0'),
      ).toBeCloseTo(last.offsetLeft, 0),
    );
    // One tab stop: Tab leaves the list (to "N more" while tabs are hidden, else the panel).
    await userEvent.tab();
    await expect(list).not.toContainElement(document.activeElement as HTMLElement | null);
  },
};

/** Opening on a tab out of view: it is scrolled into view from the start. */
export const ActiveOutOfView: Story = {
  render: () => <ProviderTabs defaultValue="Flame Comics" onOverflowOpen={fn()} />,
  play: async ({ canvasElement }) => {
    const scroller = scrollerOf(canvasElement);
    const active = tab(canvasElement, 'Flame Comics');
    await waitFor(() =>
      expect(active.getBoundingClientRect().right).toBeLessThanOrEqual(
        scroller.getBoundingClientRect().right + 1,
      ),
    );
  },
};

/** Watches the reveals the strip asks for, passing them through. */
function spyOnReveals(scroller: HTMLElement) {
  const requests: (ScrollToOptions | undefined)[] = [];
  const original = scroller.scrollTo.bind(scroller);
  scroller.scrollTo = ((options?: ScrollToOptions) => {
    requests.push(options);
    original(options);
  }) as typeof scroller.scrollTo;
  return requests;
}

/**
 * Reduced motion: a selection made by press (Bato, out of view) is revealed with
 * an instant jump, and the indicator does not glide.
 */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const scroller = scrollerOf(canvasElement);
    const reveals = spyOnReveals(scroller);
    const target = tab(canvasElement, 'Bato');
    target.click();
    await waitFor(() => expect(reveals.at(-1)?.behavior).toBe('instant'));
    // No waiting on motion: the tab already sits inside the strip.
    await expect(target.getBoundingClientRect().right).toBeLessThanOrEqual(
      scroller.getBoundingClientRect().right + 1,
    );
    const indicator = canvasElement.querySelector<HTMLElement>('[data-slot="tabs-indicator"]');
    await expect(getComputedStyle(indicator as HTMLElement).transitionDuration).toBe('0s');
  },
};

/**
 * Full motion: a selection made by press is revealed with a smooth scroll, and the indicator
 * glides on `translate` only (standard 220ms). Keyboard focus moves stay instant, as focus never
 * waits for motion.
 */
export const FullMotion: Story = {
  play: async ({ canvasElement }) => {
    const scroller = scrollerOf(canvasElement);
    const reveals = spyOnReveals(scroller);
    const target = tab(canvasElement, 'Bato');
    target.click();
    await waitFor(() => expect(reveals.at(-1)?.behavior).toBe('smooth'));
    await waitFor(() =>
      expect(target.getBoundingClientRect().right).toBeLessThanOrEqual(
        scroller.getBoundingClientRect().right + 1,
      ),
    );
    const indicator = canvasElement.querySelector<HTMLElement>('[data-slot="tabs-indicator"]');
    if (indicator === null) throw new Error('no tabs indicator');
    await waitFor(() => expect(indicator).toHaveAttribute('data-activation-direction', 'right'));
    await expect(getComputedStyle(indicator).transitionProperty).toBe('translate');
    await expect(getComputedStyle(indicator).transitionDuration).toBe('0.22s');
  },
};

/** A phone column, where the list overflows the most. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile390' } },
};

export const Dark: Story = {
  globals: { theme: 'dark' },
};
