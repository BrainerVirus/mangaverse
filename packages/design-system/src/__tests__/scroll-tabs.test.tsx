import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  type ScrollTabsOverflowState,
} from '../components/ui/tabs.js';

const PROVIDERS = ['MangaDex', 'Comick', 'Weebcentral', 'Bato', 'Mangapill', 'Asura'];

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function Harness(props: {
  onOverflowOpen?: () => void;
  renderOverflow?: (state: ScrollTabsOverflowState) => React.ReactNode;
  onValueChange?: (value: string) => void;
}) {
  return (
    <Tabs
      defaultValue="MangaDex"
      {...(props.onValueChange ? { onValueChange: props.onValueChange } : {})}
    >
      <TabsList
        aria-label="Providers"
        overflow="scroll"
        {...(props.onOverflowOpen ? { onOverflowOpen: props.onOverflowOpen } : {})}
        {...(props.renderOverflow ? { renderOverflow: props.renderOverflow } : {})}
      >
        {PROVIDERS.map((provider) => (
          <TabsTrigger key={provider} value={provider}>
            {provider}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/**
 * jsdom has no layout: lay the tabs out 100px apart in a list 250px wide (by default), so the
 * first two and a half show, then let the list re-measure as a scroll would.
 */
function layOut(scrollLeft = 0, clientWidth = 250) {
  const scroller = scrollerOf(screen.getByRole('tablist', { name: 'Providers' }));
  Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 600 });
  Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: clientWidth });
  scroller.scrollLeft = scrollLeft;
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, clientWidth, 40);
  screen.getAllByRole('tab').forEach((tab, index) => {
    tab.getBoundingClientRect = () => new DOMRect(index * 100 - scrollLeft, 0, 100, 40);
  });
  act(() => {
    scroller.dispatchEvent(new Event('scroll'));
  });
  return scroller;
}

/** The tablist sits in a scroller, inside the frame that carries the edge cues. */
const scrollerOf = (list: HTMLElement) => {
  const scroller = list.parentElement;
  if (scroller === null) throw new Error('no ScrollTabs scroller');
  return scroller;
};
const frameOf = (list: HTMLElement) => {
  const frame = scrollerOf(list).parentElement;
  if (frame === null) throw new Error('no ScrollTabs frame');
  return frame;
};

describe('TabsList overflow="scroll" (ScrollTabs)', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('keeps the tablist on one line in a scroller, inside a frame with the edge cues', () => {
    render(<Harness />);
    const list = screen.getByRole('tablist', { name: 'Providers' });
    expect(list).toHaveClass('w-max', 'min-w-full');
    expect(scrollerOf(list)).toHaveClass('overflow-x-auto', 'scrollbar-none', 'scroll-px-8');
    const frame = frameOf(list);
    expect(frame).toHaveAttribute('data-slot', 'scroll-tabs-frame');
    expect(frame.className).toContain('mask-r-from-');

    layOut();
    expect(frame).toHaveAttribute('data-at-x-start');
    expect(frame).not.toHaveAttribute('data-at-x-end');
    layOut(350);
    expect(frame).not.toHaveAttribute('data-at-x-start');
    expect(frame).toHaveAttribute('data-at-x-end');
  });

  it('gives every trigger a 44px floor on a coarse pointer', () => {
    render(<Harness />);
    for (const tab of screen.getAllByRole('tab'))
      expect(tab).toHaveClass('pointer-coarse:min-w-11');
  });

  it('offers "N more" for the tabs out of view and calls onOverflowOpen', async () => {
    const user = userEvent.setup();
    const onOverflowOpen = vi.fn<() => void>();
    render(<Harness onOverflowOpen={onOverflowOpen} />);
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();

    layOut();
    // Tabs 3 (half shown) to 6 are out of full view.
    const more = screen.getByRole('button', { name: '4 more' });
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    // The control sits outside the masked frame.
    expect(frameOf(screen.getByRole('tablist'))).not.toContainElement(more);
    await user.click(more);
    expect(onOverflowOpen).toHaveBeenCalledOnce();

    // A wider list shows a third tab whole.
    layOut(0, 350);
    expect(screen.getByRole('button', { name: '3 more' })).toBeInTheDocument();
  });

  it('hands renderOverflow the count and the ghost button props, for a screen-level Menu', () => {
    const renderOverflow = vi.fn<(state: ScrollTabsOverflowState) => React.ReactNode>((state) => (
      <button {...state.buttonProps} data-testid="menu-trigger" />
    ));
    render(<Harness renderOverflow={renderOverflow} />);
    layOut();
    expect(renderOverflow).toHaveBeenLastCalledWith(
      expect.objectContaining({ hiddenCount: 4, label: '4 more' }),
    );
    const trigger = screen.getByTestId('menu-trigger');
    expect(trigger).toHaveTextContent('4 more');
    expect(trigger).toHaveClass('h-9');
  });

  it('keeps one tab stop and arrow navigation', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();
    render(
      <>
        <Harness onValueChange={onValueChange} />
        <button type="button">After</button>
      </>,
    );
    await user.tab();
    expect(screen.getByRole('tab', { name: 'MangaDex' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Comick' })).toHaveFocus();
    expect(onValueChange).toHaveBeenLastCalledWith('Comick');
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Asura' })).toHaveAttribute('aria-selected', 'true');
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('scrolls the newly selected tab into view, clear of the fade, smooth unless reduced', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const scroller = layOut();
    const scrollTo = vi.fn<(options?: ScrollToOptions) => void>();
    scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;
    await user.click(screen.getByRole('tab', { name: 'MangaDex' }));
    await user.keyboard('{End}');
    // Asura spans 500–600 in a 250px box: its end lands at the box's end.
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 350, behavior: 'smooth' });
  });

  it('leaves the default list unchanged: no frame and no overflow control', () => {
    render(
      <Tabs defaultValue="a">
        <TabsList aria-label="Plain">
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const list = screen.getByRole('tablist', { name: 'Plain' });
    expect(list).toHaveClass('inline-flex');
    expect(list.parentElement).not.toHaveAttribute('data-slot', 'scroll-tabs-frame');
  });

  it('moves the indicator by transform only (m3)', () => {
    render(<Harness />);
    const indicator = document.querySelector('[data-slot="tabs-indicator"]');
    expect(indicator).toHaveClass('transition-[translate]', 'duration-standard', 'ease-ink-out');
    expect(indicator?.className).not.toMatch(/transition-\[[^\]]*width/);
  });
});
