import * as React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Rail, RailControls, RailItem, type RailSize } from '../components/rail.js';
import {
  createRailController,
  useRailController,
  type RailController,
} from '../components/rail-controller.js';
import { describeMotionModes } from './motion-modes.js';

const TITLES = ['Blue Period', 'Dandadan', 'Frieren', 'Kaiju No. 8', 'Sakamoto Days'];

/** A screen with its own controller, or one handed in so a test can read it from outside. */
function Harness({ size, controller }: { size?: RailSize; controller?: RailController }) {
  const own = useRailController();
  const rail = controller ?? own;
  return (
    <>
      <RailControls controller={rail} previousLabel="Previous titles" nextLabel="Next titles" />
      <Rail label="Continue reading" controller={rail} {...(size ? { size } : {})}>
        {TITLES.map((title) => (
          <RailItem key={title}>
            <a href={`#${title}`}>{title}</a>
          </RailItem>
        ))}
      </Rail>
    </>
  );
}

/** jsdom has no layout: give the viewport the box a browser would measure, then re-measure. */
function overflowViewport(scrollLeft = 0) {
  const list = screen.getByRole('list', { name: 'Continue reading' });
  const viewport = list.parentElement;
  if (viewport === null) throw new Error('the rail renders no viewport');
  Object.defineProperty(viewport, 'scrollWidth', { configurable: true, value: 1000 });
  Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 400 });
  viewport.scrollLeft = scrollLeft;
  const scrollBy = vi.fn<(options?: ScrollToOptions) => void>();
  viewport.scrollBy = scrollBy as unknown as typeof viewport.scrollBy;
  act(() => {
    viewport.dispatchEvent(new Event('scroll'));
  });
  return { viewport, scrollBy };
}

/** UI SDK's scroll area measures through ResizeObserver, which jsdom lacks. */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('is a named list of items, not a carousel: no region, no slide roles', () => {
  render(<Harness />);
  const list = screen.getByRole('list', { name: 'Continue reading' });
  expect(screen.getAllByRole('listitem')).toHaveLength(TITLES.length);
  expect(list.tagName).toBe('UL');
  expect(document.querySelector('[aria-roledescription]')).toBeNull();
  expect(screen.queryByRole('region')).toBeNull();
  expect(screen.queryByRole('group')).toBeNull();
});

it.each<[RailSize, string]>([
  ['cover-sm', 'rail-cover-sm'],
  ['cover-md', 'rail-cover-md'],
  ['card', 'rail-card'],
])('gives every item the %s width and a start snap', (size, width) => {
  render(<Harness size={size} />);
  for (const item of screen.getAllByRole('listitem')) {
    expect(item).toHaveClass(width, 'snap-start', 'shrink-0');
  }
});

it('lets Tab walk every item in order, including those scrolled out of view', async () => {
  const user = userEvent.setup();
  render(<Harness />);
  for (const title of TITLES) {
    await user.tab();
    expect(screen.getByRole('link', { name: title })).toHaveFocus();
  }
});

it('shows the previous/next pair only while the rail overflows', () => {
  render(<Harness />);
  expect(screen.queryByRole('button', { name: 'Next titles' })).toBeNull();
  overflowViewport();
  const previous = screen.getByRole('button', { name: 'Previous titles' });
  const next = screen.getByRole('button', { name: 'Next titles' });
  // At the start Previous stays focusable but says it does nothing.
  expect(previous).toHaveAttribute('aria-disabled', 'true');
  expect(next).not.toHaveAttribute('aria-disabled');
  expect(previous.parentElement).toHaveClass('hidden', 'pointer-fine:flex');
  expect(next).toHaveClass('size-11', 'rounded-badge');
});

it('keeps Next focused and inert at the end', async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const { scrollBy } = overflowViewport(600);
  const next = screen.getByRole('button', { name: 'Next titles' });
  expect(next).toHaveAttribute('aria-disabled', 'true');
  await user.click(next);
  expect(next).toHaveFocus();
  expect(scrollBy).not.toHaveBeenCalled();
});

describeMotionModes('Rail paging', (mode) => {
  it('pages by the visible width, smooth only when motion is allowed', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const { scrollBy } = overflowViewport(200);
    await user.click(screen.getByRole('button', { name: 'Next titles' }));
    expect(scrollBy).toHaveBeenLastCalledWith({
      left: 400,
      behavior: mode.reduced ? 'instant' : 'smooth',
    });
    await user.click(screen.getByRole('button', { name: 'Previous titles' }));
    expect(scrollBy).toHaveBeenLastCalledWith({
      left: -400,
      behavior: mode.reduced ? 'instant' : 'smooth',
    });
  });
});

it('detaches from a controller created outside React on unmount', () => {
  const controller = createRailController();
  const { unmount } = render(<Harness controller={controller} />);
  overflowViewport();
  expect(controller.getSnapshot().overflow).toBe(true);
  unmount();
  expect(controller.getSnapshot().overflow).toBe(false);
  expect(controller.next()).toBe(false);
});

it('renders the controls nowhere when no rail is attached', () => {
  function Lonely() {
    const controller = useRailController();
    return <RailControls controller={controller} />;
  }
  const { container } = render(<Lonely />);
  expect(container).toBeEmptyDOMElement();
  expect(React.isValidElement(<Lonely />)).toBe(true);
});
