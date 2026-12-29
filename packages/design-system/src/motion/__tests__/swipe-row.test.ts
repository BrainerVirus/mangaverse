/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOLD_EVENT } from '../shell/pull-to-refresh.js';
import { createSwipeRows, swipeOutcome, type SwipeSide } from '../shell/swipe-row.js';

const WIDTH = 360;

function setup(onAction = vi.fn<(row: HTMLElement, side: SwipeSide) => void | Promise<void>>()) {
  const list = document.createElement('ul');
  const rows = ['a', 'b'].map((id) => {
    const row = document.createElement('li');
    row.id = id;
    row.dataset['swipeRow'] = '';
    Object.defineProperty(row, 'offsetWidth', { value: WIDTH });
    const face = document.createElement('div');
    face.dataset['swipeFace'] = '';
    const button = document.createElement('button');
    face.append(button);
    row.append(face);
    list.append(row);
    return { row, face, button };
  });
  document.body.append(list);
  const swipes = createSwipeRows(list, {
    reducedMotion: () => true,
    enabled: () => true,
    onAction,
  });
  return { list, rows, swipes, onAction, a: rows[0]!, b: rows[1]! };
}

function send(target: Element, type: string, x: number, y = 0, at = 0, pointerType = 'touch') {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    detail: type === 'click' ? 1 : 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: pointerType },
    isPrimary: { value: true },
    timeStamp: { value: at },
  });
  target.dispatchEvent(event);
  return event;
}

/** A slow drag from 300 by `dx`: 1s long, so it is never a flick. */
function drag(target: Element, dx: number, { ms = 1000, pointerType = 'touch' } = {}) {
  send(target, 'pointerdown', 300, 0, 0, pointerType);
  for (let step = 1; step <= 10; step += 1) {
    send(target, 'pointermove', 300 + (dx * step) / 10, 0, (ms * step) / 10, pointerType);
  }
  send(target, 'pointerup', 300 + dx, 0, ms, pointerType);
}

function tap(target: Element, at: number) {
  send(target, 'pointerdown', 200, 0, at);
  send(target, 'pointerup', 200, 0, at + 50);
  return send(target, 'click', 200, 0, at + 50);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

afterEach(() => document.body.replaceChildren());

describe('swipeOutcome', () => {
  it.each([
    [{ offset: 77, velocity: 0 }, 'start'],
    [{ offset: 76, velocity: 5 }, 'close'],
    [{ offset: -46, velocity: 0 }, 'close'],
    [{ offset: -47, velocity: 0 }, 'reveal'],
    [{ offset: -162, velocity: 0 }, 'reveal'],
    [{ offset: -163, velocity: 0 }, 'end'],
    [{ offset: -30, velocity: -1 }, 'end'],
  ] as const)('reads %j as %s', (release, outcome) => {
    expect(swipeOutcome({ width: WIDTH, ...release })).toBe(outcome);
  });
});

describe('createSwipeRows', () => {
  it('Given a short swipe left, Then Delete stays revealed and the next tap only closes the row', async () => {
    const { a, onAction } = setup();
    drag(a.button, -80);
    await flush();
    expect(a.row.dataset).toHaveProperty('swipeEnd');
    expect(a.face.style.transform).toContain('-92px');
    expect(onAction).not.toHaveBeenCalled();

    const opened = vi.fn<() => void>();
    a.button.addEventListener('click', opened);
    // The lift's own click changes nothing; a tap right after it does.
    send(a.button, 'click', 220, 0, 1010);
    expect(a.row.dataset).toHaveProperty('swipeEnd');
    tap(a.button, 1100);
    await flush();
    expect(opened).not.toHaveBeenCalled();
    expect(a.row.dataset).not.toHaveProperty('swipeEnd');
    tap(a.button, 1300);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('Given a long swipe left, Then the end action runs, and a failed one brings the row back', async () => {
    const { a, onAction } = setup(
      vi.fn<() => Promise<void>>().mockRejectedValue(new Error('disk full')),
    );
    drag(a.button, -200);
    await flush();
    expect(onAction).toHaveBeenCalledExactlyOnceWith(a.row, 'end');
    expect(a.row.dataset).not.toHaveProperty('swipeEnd');
    expect(a.face.style.transform).toBe('');
  });

  it('Given a quick flick left, Then the end action runs without a long travel', async () => {
    const { a, onAction } = setup();
    drag(a.button, -60, { ms: 40 });
    await flush();
    expect(onAction).toHaveBeenCalledExactlyOnceWith(a.row, 'end');
  });

  it('Given a swipe right, Then the start action runs and the lift does not click the row', async () => {
    const { a, onAction } = setup();
    drag(a.button, 90);
    expect(send(a.button, 'click', 390, 0, 1010).defaultPrevented).toBe(true);
    await flush();
    expect(onAction).toHaveBeenCalledExactlyOnceWith(a.row, 'start');
  });

  it('Given a swipe right that flicks back past the start, Then nothing runs', async () => {
    const { a, onAction } = setup();
    send(a.button, 'pointerdown', 200, 0, 0);
    send(a.button, 'pointermove', 310, 0, 200);
    send(a.button, 'pointermove', 240, 0, 520);
    send(a.button, 'pointermove', 185, 0, 540);
    send(a.button, 'pointerup', 185, 0, 545);
    await flush();
    expect(onAction).not.toHaveBeenCalled();
    expect(a.face.style.transform).toBe('');
  });

  it('Given a hold opened the actions, Then the same finger cannot swipe and an open row closes', async () => {
    const { a, onAction } = setup();
    send(a.button, 'pointerdown', 300, 0, 0);
    a.button.dispatchEvent(new CustomEvent(HOLD_EVENT, { bubbles: true }));
    send(a.button, 'pointermove', 50, 0, 900);
    send(a.button, 'pointerup', 50, 0, 1000);
    await flush();
    expect(onAction).not.toHaveBeenCalled();

    drag(a.button, -80);
    await flush();
    expect(a.row.dataset).toHaveProperty('swipeEnd');
    a.button.dispatchEvent(new CustomEvent(HOLD_EVENT, { bubbles: true }));
    await flush();
    expect(a.row.dataset).not.toHaveProperty('swipeEnd');
  });

  it('Given a sheet inside an open row, Then its buttons work on the first tap and do not swipe', async () => {
    const { a, onAction } = setup();
    const sheet = document.createElement('div');
    sheet.setAttribute('role', 'dialog');
    const action = document.createElement('button');
    sheet.append(action);
    a.face.append(sheet);
    const pressed = vi.fn<() => void>();
    action.addEventListener('click', pressed);
    drag(a.button, -80);
    await flush();
    tap(action, 3000);
    expect(pressed).toHaveBeenCalledTimes(1);
    drag(action, -200);
    await flush();
    expect(onAction).not.toHaveBeenCalled();
  });

  it('Given a vertical move or a mouse, Then the row stays put', async () => {
    const { a, onAction } = setup();
    send(a.button, 'pointerdown', 300, 0);
    send(a.button, 'pointermove', 295, 30, 100);
    send(a.button, 'pointermove', 100, 40, 200);
    send(a.button, 'pointerup', 100, 40, 300);
    drag(a.button, -200, { pointerType: 'mouse' });
    await flush();
    expect(a.face.style.transform).toBe('');
    expect(onAction).not.toHaveBeenCalled();
  });

  it('Given one revealed row, When another is touched, Then the first closes', async () => {
    const { a, b } = setup();
    drag(a.button, -80);
    await flush();
    send(b.button, 'pointerdown', 300, 0, 3000);
    await flush();
    expect(a.row.dataset).not.toHaveProperty('swipeEnd');
  });
});
