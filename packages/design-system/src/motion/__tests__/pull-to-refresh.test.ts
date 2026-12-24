/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPullToRefresh,
  HOLD_EVENT,
  PULL_HOLD_PX,
  pullOffset,
} from '../shell/pull-to-refresh.js';

function touch(type: string, x: number, y: number, fingers = 1): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', {
    value:
      type === 'touchend' || type === 'touchcancel'
        ? []
        : Array.from({ length: fingers }, () => ({ clientX: x, clientY: y })),
  });
  return event;
}

function setup(enabled = true) {
  const scroller = document.createElement('main');
  const content = document.createElement('div');
  const indicator = document.createElement('div');
  scroller.append(content);
  content.append(indicator);
  document.body.append(scroller);
  const onRefresh = vi.fn<() => void>();
  const pull = createPullToRefresh({
    scroller,
    content,
    indicator,
    enabled: () => enabled,
    reducedMotion: () => true,
    onRefresh,
  });
  const send = (type: string, x = 0, y = 0, fingers = 1) => {
    const event = touch(type, x, y, fingers);
    content.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { scroller, content, indicator, onRefresh, pull, send };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('createPullToRefresh', () => {
  it('follows the finger with growing resistance, never past its limit', () => {
    expect(pullOffset(0)).toBe(0);
    expect(pullOffset(50)).toBeGreaterThan(25);
    expect(pullOffset(5000)).toBeLessThanOrEqual(110);
  });

  it('refreshes once when a long pull is let go, and takes the touch from the browser', () => {
    const { send, indicator, content, onRefresh, pull } = setup();
    send('touchstart', 100, 100);
    expect(send('touchmove', 102, 140)).toBe(true);
    expect(indicator.dataset['armed']).toBeUndefined();
    send('touchmove', 102, 320);
    expect(indicator.dataset['armed']).toBe('');
    expect(onRefresh).not.toHaveBeenCalled();
    send('touchend');
    expect(onRefresh).toHaveBeenCalledTimes(1);

    pull.hold(true, true);
    vi.advanceTimersByTime(1000);
    expect(content.style.transform).toContain(String(PULL_HOLD_PX));
    pull.hold(false, true);
    expect(content.style.transform).toBe('');
  });

  it('goes back when the refresh never starts, the pull is short or the system takes the touch', () => {
    const { send, content, onRefresh } = setup();
    send('touchstart', 0, 0);
    send('touchmove', 0, 300);
    send('touchend');
    vi.advanceTimersByTime(500);
    expect(content.style.transform).toBe('');
    expect(onRefresh).toHaveBeenCalledTimes(1);

    send('touchstart', 0, 0);
    send('touchmove', 0, 40);
    send('touchend');
    send('touchstart', 0, 0);
    send('touchmove', 0, 300);
    send('touchcancel');
    expect(content.style.transform).toBe('');
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('puts the page back when a second finger lands, and the rest of that touch does nothing', () => {
    const { send, content, indicator, onRefresh, pull } = setup();
    send('touchstart', 0, 0);
    send('touchmove', 0, 300);
    expect(indicator.dataset['armed']).toBe('');
    send('touchstart', 0, 300, 2);
    expect(content.style.transform).toBe('');
    expect(indicator.style.opacity).toBe('0');
    expect(indicator.dataset['armed']).toBeUndefined();
    expect(send('touchmove', 0, 350, 2)).toBe(false);
    send('touchmove', 0, 400);
    send('touchend');
    expect(content.style.transform).toBe('');
    expect(onRefresh).not.toHaveBeenCalled();

    // While a check runs the page rests below the indicator, not at the top.
    send('touchstart', 0, 0);
    send('touchmove', 0, 300);
    pull.hold(true, true);
    send('touchmove', 0, 310);
    send('touchstart', 0, 310, 2);
    expect(content.style.transform).toContain(String(PULL_HOLD_PX));
  });

  it('gives the touch up once a hold fires or something opens over the page', () => {
    const { send, content, indicator, onRefresh } = setup();
    send('touchstart', 0, 0);
    content.dispatchEvent(new CustomEvent(HOLD_EVENT, { bubbles: true }));
    expect(send('touchmove', 0, 300)).toBe(false);
    send('touchend');
    expect(content.style.transform).toBe('');

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    send('touchstart', 0, 0);
    send('touchmove', 0, 300);
    document.body.append(dialog);
    expect(send('touchmove', 0, 320)).toBe(false);
    expect(content.style.transform).toBe('');
    expect(indicator.dataset['armed']).toBeUndefined();
    send('touchend');

    // A closed overlay that stays mounted is not in the way.
    dialog.hidden = true;
    send('touchstart', 0, 0);
    expect(send('touchmove', 0, 300)).toBe(true);
    dialog.hidden = false;
    send('touchend');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('leaves scrolling, sideways swipes, a scrolled page and a busy page alone', () => {
    const { send, scroller, onRefresh } = setup();
    send('touchstart', 0, 100);
    expect(send('touchmove', 0, 60)).toBe(false);
    expect(send('touchmove', 0, 400)).toBe(false);
    send('touchstart', 0, 0);
    expect(send('touchmove', 40, 10)).toBe(false);
    scroller.scrollTop = 20;
    send('touchstart', 0, 0);
    expect(send('touchmove', 0, 300)).toBe(false);
    send('touchend');
    expect(onRefresh).not.toHaveBeenCalled();

    const busy = setup(false);
    busy.send('touchstart', 0, 0);
    expect(busy.send('touchmove', 0, 300)).toBe(false);
  });

  it('lets go of everything when killed', () => {
    const { send, content, onRefresh, pull } = setup();
    pull.hold(true, false);
    pull.kill();
    expect(content.style.transform).toBe('');
    send('touchstart', 0, 0);
    send('touchmove', 0, 300);
    send('touchend');
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
