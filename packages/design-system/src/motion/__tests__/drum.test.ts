/**
 * @vitest-environment jsdom
 */
import { gsap } from 'gsap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDrum,
  drumDragPosition,
  drumFaceStyle,
  drumReleaseTarget,
  drumSettleMs,
} from '../shell/drum.js';

const WIDTH = 300;

function setup({ count = 3, reduced = false, rtl = false, start = 0 } = {}) {
  const container = document.createElement('div');
  Object.defineProperty(container, 'clientWidth', { value: WIDTH });
  const faces = Array.from({ length: count }, (_, index) => {
    const face = document.createElement('div');
    face.dataset['drumFace'] = String(index);
    const button = document.createElement('button');
    face.append(button);
    container.append(face);
    return { face, button };
  });
  document.body.append(container);
  const onTurn = vi.fn<(index: number) => void>();
  const drum = createDrum(container, {
    reducedMotion: () => reduced,
    rtl: () => rtl,
    count: () => count,
    onTurn,
  });
  drum.show(start);
  return { container, faces, onTurn, drum };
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

const styles = (faces: { face: HTMLElement }[]) => faces.map(({ face }) => face.style.transform);

afterEach(() => {
  gsap.globalTimeline.clear();
  document.body.replaceChildren();
});

describe('drumFaceStyle', () => {
  it('keeps the front face where it is and the neighbour a quarter turn away, out of sight', () => {
    expect(drumFaceStyle(0, 0, WIDTH, false)).toEqual({
      transform: 'perspective(680px) translateZ(-150px) rotateY(0deg) translateZ(150px)',
      opacity: 1,
      visible: true,
    });
    const next = drumFaceStyle(1, 0, WIDTH, false);
    expect(next.visible).toBe(false);
    expect(next.transform).toContain('rotateY(90deg)');
    expect(next.opacity).toBeCloseTo(0.24);
  });

  it('turns both faces and draws the drum back midway, so nothing grows past its box', () => {
    const leaving = drumFaceStyle(-0.5, 0.5, WIDTH, false);
    const coming = drumFaceStyle(0.5, 0.5, WIDTH, false);
    expect(leaving.transform).toContain('rotateY(-45deg)');
    expect(coming.transform).toContain('rotateY(45deg)');
    expect(leaving.visible && coming.visible).toBe(true);
    const back = Number(/translateZ\(-([\d.]+)px\)/.exec(coming.transform)?.[1]);
    expect(back).toBeCloseTo(150 * Math.SQRT2);
  });

  it('mirrors the turn right to left', () => {
    expect(drumFaceStyle(0.5, 0.5, WIDTH, true).transform).toContain('rotateY(-45deg)');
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
  it('Given a sideways drag, Then the faces turn under the finger and the next one is chosen on release', () => {
    const { faces, onTurn } = setup();
    send(faces[0]!.button, 'pointerdown', 250, 100, 0);
    send(faces[0]!.button, 'pointermove', 100, 104, 400);
    expect(faces[0]!.face.style.transform).toContain('rotateY(-45deg)');
    expect(faces[1]!.face.style.transform).toContain('rotateY(45deg)');
    expect(faces[1]!.face.style.visibility).toBe('visible');
    expect(faces[2]!.face.style.visibility).toBe('hidden');
    send(faces[0]!.button, 'pointermove', 40, 104, 900);
    send(faces[0]!.button, 'pointerup', 40, 104, 1000);
    expect(onTurn.mock.calls).toEqual([[1]]);
    // The click a swipe may still send does not reach the row under the finger.
    const pressed = vi.fn<() => void>();
    faces[0]!.button.addEventListener('click', pressed);
    send(faces[0]!.button, 'click', 40, 104, 1001);
    expect(pressed).not.toHaveBeenCalled();
  });

  it('Given a mostly vertical drag, Then nothing turns, even if it drifts sideways later', () => {
    const { faces, onTurn } = setup({ start: 1 });
    send(faces[1]!.button, 'pointerdown', 200, 100);
    send(faces[1]!.button, 'pointermove', 190, 130, 20);
    send(faces[1]!.button, 'pointermove', 20, 140, 40);
    send(faces[1]!.button, 'pointerup', 20, 140, 60);
    expect(onTurn).not.toHaveBeenCalled();
    expect(styles(faces)).toEqual(['', '', '']);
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
    const { faces, onTurn } = setup({ count: 1 });
    drag(faces[0]!.button, -250);
    expect(onTurn).not.toHaveBeenCalled();
    expect(styles(faces)).toEqual(['']);
  });

  it('Given reduced motion, Then a swipe and a shown face change without any transform', () => {
    const { faces, onTurn, drum } = setup({ reduced: true });
    drag(faces[0]!.button, -250);
    expect(onTurn.mock.calls).toEqual([[1]]);
    expect(styles(faces)).toEqual(['', '', '']);
    drum.show(2);
    expect(styles(faces)).toEqual(['', '', '']);
  });

  it('Given another face is shown, Then the drum turns to it and leaves no style once there', () => {
    const { faces, drum } = setup();
    drum.show(1);
    expect(faces[0]!.face.style.visibility).toBe('visible');
    expect(faces[0]!.face.style.transform).toContain('rotateY(');
    gsap.globalTimeline.getChildren().forEach((tween) => tween.progress(1));
    expect(styles(faces)).toEqual(['', '', '']);
    expect(faces.map(({ face }) => face.style.visibility)).toEqual(['', '', '']);
  });

  it('Given it is killed mid-turn, Then it leaves no style and hears no more', () => {
    const { faces, onTurn, drum } = setup();
    drum.show(1);
    drum.kill();
    expect(styles(faces)).toEqual(['', '', '']);
    drag(faces[0]!.button, -250);
    expect(onTurn).not.toHaveBeenCalled();
  });
});
