/**
 * @vitest-environment jsdom
 */
import { gsap } from 'gsap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDrum,
  drumDragPosition,
  drumRailStyle,
  drumReleaseTarget,
  drumSettleMs,
} from '../shell/drum.js';
import {
  drumGeometry,
  drumRingsOpacity,
  drumSpinnerTransform,
  drumWheelTransform,
} from '../shell/drum-solid.js';

const WIDTH = 300;

function setup({ count = 3, reduced = false, rtl = false, start = 0 } = {}) {
  const container = document.createElement('div');
  Object.defineProperty(container, 'clientWidth', { value: WIDTH });
  const faces = Array.from({ length: count }, (_, index) => {
    const face = document.createElement('div');
    face.dataset['drumFace'] = String(index);
    face.toggleAttribute('inert', index !== start);
    const tread = document.createElement('div');
    tread.dataset['drumTread'] = '';
    const row = document.createElement('div');
    row.dataset['drumRow'] = '';
    const content = document.createElement('span');
    content.textContent = `Row of face ${index}`;
    content.style.transform = 'rotateX(20deg)';
    row.append(content);
    const button = document.createElement('button');
    tread.append(row, button);
    face.append(tread);
    container.append(face);
    return { face, button };
  });
  const rail = document.createElement('div');
  const pill = document.createElement('span');
  pill.dataset['drumPill'] = '';
  const ink = document.createElement('span');
  ink.dataset['drumPillInk'] = '';
  pill.append(ink);
  rail.append(pill);
  document.body.append(container, rail);
  const onTurn = vi.fn<(index: number) => void>();
  const drum = createDrum(container, {
    reducedMotion: () => reduced,
    rtl: () => rtl,
    count: () => count,
    onTurn,
    rail: () => rail,
  });
  drum.show(start);
  return { container, faces, onTurn, drum, pill, ink };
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

/** A drag from (150, 100) by (`dx`, `dy`) that ends without a flick, unless `ms` is short. */
function drag(target: Element, dx: number, dy = 0, { ms = 1000, pointerType = 'touch' } = {}) {
  send(target, 'pointerdown', 150, 100, 0, pointerType);
  for (let step = 1; step <= 10; step += 1) {
    const x = 150 + (dx * step) / 10;
    send(target, 'pointermove', x, 100 + (dy * step) / 10, (ms * step) / 10, pointerType);
  }
  send(target, 'pointerup', 150 + dx, 100 + dy, ms, pointerType);
}

const scene = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-drum-scene]');
const spinner = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-drum-spinner]')?.style.transform;

afterEach(() => {
  gsap.globalTimeline.clear();
  document.body.replaceChildren();
});

describe('the solid', () => {
  it('shows the rings of a side only once it opens up, so they never break into dashes', () => {
    expect([0, 0.1, -0.1].map(drumRingsOpacity)).toEqual([0, 0, 0]);
    expect([0.25, 0.5, -1].map(drumRingsOpacity)).toEqual([1, 1, 1]);
  });

  const geometry = drumGeometry(350, 264);

  it('keeps neighbouring wheels far enough apart that their discs never cross', () => {
    expect(geometry.radius).toBe(132);
    expect(geometry.hub).toBeGreaterThan(350 / 2 + 132);
  });

  it('lays the front tread on the screen plane at rest and draws back midway', () => {
    const back = geometry.hub + geometry.radius;
    expect(drumSpinnerTransform(1, geometry, false)).toBe(`translateZ(${-back}px) rotateY(-90deg)`);
    expect(drumSpinnerTransform(0.5, geometry, false)).toBe(
      `translateZ(${-(back + geometry.dip)}px) rotateY(-45deg)`,
    );
  });

  it('sets the wheels a face angle apart, mirrored right to left', () => {
    expect(drumWheelTransform(1, geometry, false)).toBe(
      `rotateY(90deg) translateZ(${geometry.hub}px)`,
    );
    expect(drumWheelTransform(1, geometry, true)).toContain('rotateY(-90deg)');
    expect(drumSpinnerTransform(0.5, geometry, true)).toContain('rotateY(45deg)');
  });
});

describe('drumRailStyle', () => {
  it('moves the pill one column per face and its ink back by as much', () => {
    expect(drumRailStyle(0.5, 4, false)).toEqual({
      pill: { width: '25%', transform: 'translateX(50%)' },
      ink: { width: '400%', transform: 'translateX(-12.5%)' },
    });
    expect(drumRailStyle(2, 4, true)).toEqual({
      pill: { width: '25%', transform: 'translateX(-200%)' },
      ink: { width: '400%', transform: 'translateX(50%)' },
    });
  });
});

describe('drumDragPosition', () => {
  const at = (dx: number, base: number, rtl = false) =>
    drumDragPosition({ start: base, base, dx, width: WIDTH, count: 3, rtl });

  it('follows the finger 1:1 between faces', () => {
    expect(at(-150, 0)).toBe(0.5);
    expect(at(75, 2)).toBe(1.75);
    expect(at(150, 0, true)).toBe(0.5);
  });

  it('gives only a little past either end and past one face', () => {
    expect(at(150, 0)).toBeCloseTo(-0.11);
    expect(at(-150, 2)).toBeCloseTo(2.11);
    expect(at(-450, 0)).toBeCloseTo(1.11);
  });
});

describe('drumReleaseTarget', () => {
  const target = (position: number, velocity: number, base = 1, rtl = false) =>
    drumReleaseTarget({ position, velocity, base, count: 3, rtl });

  it('settles on the nearest face when the finger was still', () => {
    expect(target(1.4, 0)).toBe(1);
    expect(target(1.6, 0)).toBe(2);
    expect(target(0.4, 0)).toBe(0);
  });

  it('turns a face on a flick, towards where the finger went', () => {
    expect(target(1.1, -1)).toBe(2);
    expect(target(0.9, 1)).toBe(0);
    expect(target(1.1, 1, 1, true)).toBe(2);
    // Flicking back before letting go returns to the face it started on.
    expect(target(1.6, 1)).toBe(1);
  });

  it('never leaves the ends', () => {
    expect(target(2.1, -2, 2)).toBe(2);
    expect(target(-0.1, 2, 0)).toBe(0);
  });
});

describe('drumSettleMs', () => {
  it('is quicker after a faster throw, within the duration tokens', () => {
    expect(drumSettleMs(150, 10)).toBe(140);
    expect(drumSettleMs(150, 2)).toBe(225);
    expect(drumSettleMs(300, 0.1)).toBe(360);
  });
});

describe('createDrum', () => {
  it('Given a sideways drag, Then the solid turns and the pill follows the finger, and the next face is chosen on release', () => {
    const { container, faces, onTurn, pill, ink } = setup();
    expect(scene(container)).toBeNull();
    send(faces[0]!.button, 'pointerdown', 250, 100, 0);
    send(faces[0]!.button, 'pointermove', 175, 102, 200);
    expect(spinner(container)).toContain('rotateY(-22.5deg)');
    expect(pill.style.transform).toBe('translateX(25%)');
    send(faces[0]!.button, 'pointermove', 100, 104, 400);
    expect(spinner(container)).toContain('rotateY(-45deg)');
    expect(pill.style.transform).toBe('translateX(50%)');
    expect(Number.parseFloat(ink.style.transform.slice(11))).toBeCloseTo(-50 / 3);
    send(faces[0]!.button, 'pointermove', 40, 104, 900);
    send(faces[0]!.button, 'pointerup', 40, 104, 1000);
    expect(onTurn.mock.calls).toEqual([[1]]);
    // The click a swipe may still send does not reach the row under the finger.
    const pressed = vi.fn<() => void>();
    faces[0]!.button.addEventListener('click', pressed);
    send(faces[0]!.button, 'click', 40, 104, 1001);
    expect(pressed).not.toHaveBeenCalled();
  });

  it('Given a turn, Then each wheel is a closed tread with two plain discs, hidden from assistive technology', () => {
    const { container, drum } = setup();
    drum.show(1);
    const built = scene(container)!;
    expect(built.getAttribute('aria-hidden')).toBe('true');
    expect(built.hasAttribute('inert')).toBe(true);
    const wheels = built.querySelectorAll('[data-drum-wheel]');
    expect(wheels).toHaveLength(3);
    for (const wheel of wheels) {
      const caps = wheel.querySelectorAll<HTMLElement>('[data-drum-cap]');
      expect([...caps].map((cap) => /rotateY\(-?90deg\)/.exec(cap.style.transform)?.[0])).toEqual([
        'rotateY(90deg)',
        'rotateY(-90deg)',
      ]);
      expect([...caps].map((cap) => cap.textContent)).toEqual(['', '']);
      expect(wheel.querySelectorAll('[data-drum-strip]').length).toBeGreaterThanOrEqual(12);
    }
    // The rows go on the tread as copies, curved by the solid and not by the live wheel.
    const label = wheels[1]!.querySelector<HTMLElement>('[data-drum-label] > span')!;
    expect(label.textContent).toBe('Row of face 1');
    expect(label.style.transform).toBe('');
    // Only strips and discs stand in 3D: rows are painted on a strip, never a plane of their own.
    // The discs have a scene of their own, or the browser slices them along the strips' planes.
    const scenes = [...wheels[1]!.querySelectorAll('[data-drum-spinner]')];
    expect(
      scenes.map((spinner) =>
        [...spinner.firstElementChild!.children].map((node) =>
          node.matches('[data-drum-strip]') ? 'strip' : node.matches('[data-drum-cap]') && 'cap',
        ),
      ),
    ).toEqual([expect.arrayContaining(['strip']), ['cap', 'cap']]);
    expect(scenes[0]!.querySelector('[data-drum-cap]')).toBeNull();
    expect(container.hasAttribute('data-drum-turning')).toBe(true);
  });

  it('Given a second turn before the first ends, Then the wheel it goes to joins and the one it left stays', () => {
    const { container, drum } = setup();
    const wheels = () =>
      [...scene(container)!.querySelectorAll<HTMLElement>('[data-drum-wheel]')].map(
        (wheel) => wheel.dataset['drumWheel'],
      );
    // The caller only mounts the faces beside the chosen one.
    const [first, , last] = container.querySelectorAll('[data-drum-face]');
    last!.remove();
    drum.show(1);
    expect(wheels()).toEqual(['0', '1']);
    first!.remove();
    container.append(last!);
    drum.show(2);
    expect(wheels()).toEqual(['0', '1', '2']);
  });

  it('Given the finger holds a whole face, Then only the wheel in front is painted', () => {
    const { container, faces } = setup({ start: 1 });
    send(faces[1]!.button, 'pointerdown', 350, 100);
    send(faces[1]!.button, 'pointermove', 50, 100, 400);
    expect(
      [...scene(container)!.querySelectorAll<HTMLElement>('[data-drum-wheel]')].map(
        (wheel) => wheel.style.visibility,
      ),
    ).toEqual(['hidden', 'hidden', '']);
  });

  it('Given a mostly vertical drag, Then nothing turns, even if it drifts sideways later', () => {
    const { container, faces, onTurn, pill } = setup({ start: 1 });
    send(faces[1]!.button, 'pointerdown', 200, 100);
    send(faces[1]!.button, 'pointermove', 190, 130, 20);
    send(faces[1]!.button, 'pointermove', 20, 140, 40);
    send(faces[1]!.button, 'pointerup', 20, 140, 60);
    expect(onTurn).not.toHaveBeenCalled();
    expect(scene(container)).toBeNull();
    expect(pill.style.transform).toBe('translateX(100%)');
  });

  it('Given a locked sideways drag, Then touch scrolling is refused; before the lock it is not', () => {
    const { faces } = setup();
    const move = () => {
      const event = new Event('touchmove', { bubbles: true, cancelable: true });
      faces[0]!.button.dispatchEvent(event);
      return event.defaultPrevented;
    };
    send(faces[0]!.button, 'pointerdown', 250, 100);
    expect(move()).toBe(false);
    send(faces[0]!.button, 'pointermove', 200, 100, 20);
    expect(move()).toBe(true);
  });

  it('Given a short slow drag or a mouse, Then the face stays', () => {
    const { faces, onTurn } = setup();
    drag(faces[0]!.button, -100);
    drag(faces[0]!.button, -250, 0, { pointerType: 'mouse' });
    expect(onTurn).not.toHaveBeenCalled();
  });

  it('Given one face, Then a swipe does nothing', () => {
    const { container, faces, onTurn } = setup({ count: 1 });
    drag(faces[0]!.button, -250);
    expect(onTurn).not.toHaveBeenCalled();
    expect(scene(container)).toBeNull();
  });

  it('Given reduced motion, Then the face and the pill change with no solid and no travel', () => {
    const { container, faces, onTurn, drum, pill } = setup({ reduced: true });
    send(faces[0]!.button, 'pointerdown', 250, 100, 0);
    send(faces[0]!.button, 'pointermove', 100, 100, 400);
    expect(scene(container)).toBeNull();
    expect(pill.style.transform).toBe('translateX(0%)');
    send(faces[0]!.button, 'pointerup', 0, 100, 500);
    expect(onTurn.mock.calls).toEqual([[1]]);
    drum.show(1);
    expect(scene(container)).toBeNull();
    expect(pill.style.transform).toBe('translateX(100%)');
  });

  it('Given another face is shown, Then the drum turns to it and leaves only the live faces', () => {
    const { container, drum, pill } = setup();
    drum.show(1);
    expect(scene(container)).not.toBeNull();
    gsap.globalTimeline.getChildren().forEach((tween) => tween.progress(1));
    expect(scene(container)).toBeNull();
    expect(container.hasAttribute('data-drum-turning')).toBe(false);
    expect(pill.style.transform).toBe('translateX(100%)');
  });

  it('Given it is killed mid-turn, Then it leaves no solid and hears no more', () => {
    const { container, faces, onTurn, drum } = setup();
    drum.show(1);
    drum.kill();
    expect(scene(container)).toBeNull();
    drag(faces[0]!.button, -250);
    expect(onTurn).not.toHaveBeenCalled();
  });
});
