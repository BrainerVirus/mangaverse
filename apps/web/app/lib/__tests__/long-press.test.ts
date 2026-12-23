/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MouseEvent, PointerEvent } from 'react';
import { createLongPress, LONG_PRESS_MS } from '../long-press.js';

const target = document.createElement('button');

function pointer(x = 0, y = 0, pointerType = 'touch') {
  return {
    pointerType,
    isPrimary: true,
    clientX: x,
    clientY: y,
    currentTarget: target,
  } as unknown as PointerEvent<HTMLElement>;
}

function mouse(detail = 1) {
  return { detail, preventDefault: vi.fn<() => void>() } as unknown as MouseEvent<HTMLElement>;
}

describe('createLongPress', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.append(target);
  });
  afterEach(() => vi.useRealTimers());

  it('runs once a finger has rested for the hold time, and swallows only the click that ends it', () => {
    const press = createLongPress();
    const onHold = vi.fn<() => void>();
    press.onPointerDown(pointer(), onHold);
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(onHold).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onHold).toHaveBeenCalledTimes(1);
    press.onPointerEnd();
    expect(press.swallowsClick(mouse())).toBe(true);
    expect(press.swallowsClick(mouse())).toBe(false);
  });

  it.each([
    [
      'a 11px drag',
      (press: ReturnType<typeof createLongPress>) => press.onPointerMove(pointer(0, 11)),
    ],
    ['any scroll', () => window.dispatchEvent(new Event('scroll'))],
    ['lifting early', (press: ReturnType<typeof createLongPress>) => press.onPointerEnd()],
  ])('is cancelled by %s', (_name, interrupt) => {
    const press = createLongPress();
    const onHold = vi.fn<() => void>();
    press.onPointerDown(pointer(), onHold);
    vi.advanceTimersByTime(200);
    interrupt(press);
    vi.advanceTimersByTime(1_000);
    expect(onHold).not.toHaveBeenCalled();
    expect(press.swallowsClick(mouse())).toBe(false);
  });

  it('tolerates a resting finger’s small tremor', () => {
    const press = createLongPress();
    const onHold = vi.fn<() => void>();
    press.onPointerDown(pointer(), onHold);
    press.onPointerMove(pointer(6, 6));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('opens once when Android also sends contextmenu, and on a mouse right-click', () => {
    const press = createLongPress();
    const onHold = vi.fn<() => void>();
    press.onPointerDown(pointer(), onHold);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    press.onContextMenu(mouse(0), onHold);
    expect(onHold).toHaveBeenCalledTimes(1);

    press.onPointerDown(pointer(0, 0, 'mouse'), onHold);
    vi.advanceTimersByTime(1_000);
    expect(onHold).toHaveBeenCalledTimes(1);
    press.onContextMenu(mouse(0), onHold);
    expect(onHold).toHaveBeenCalledTimes(2);
    expect(press.swallowsClick(mouse())).toBe(false);
  });
});
