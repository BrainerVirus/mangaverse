import { gsap } from 'gsap';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sliderFollow } from '../shell/slider-follow.js';

/** A 220px track with a 20px thumb and five steps, so a step is 50px. */
function slider(value: number) {
  document.body.innerHTML = `
    <div data-slot="slider-control"><div data-slot="slider-track">
      <div data-slot="slider-indicator"></div>
      <div data-slot="slider-thumb"><input type="range" min="0" max="4" value="${value}"></div>
    </div></div>`;
  const find = <T extends HTMLElement>(name: string) =>
    document.querySelector<T>(`[data-slot="slider-${name}"]`)!;
  vi.spyOn(find('track'), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 220, 6));
  Object.defineProperty(find('thumb'), 'offsetWidth', { value: 20 });
  return { control: find('control'), thumb: find('thumb'), fill: find('indicator') };
}

const move = (type: string, clientX: number, more: object = {}) =>
  window.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, clientX, ...more }));
const settle = (progress: number) =>
  gsap.globalTimeline.getChildren().forEach((tween) => tween.progress(progress));
const pushed = (thumb: HTMLElement) =>
  Number(/translateX\((-?[\d.]+)px\)/.exec(thumb.style.transform)?.[1] ?? 0);

describe('sliderFollow', () => {
  beforeEach(() => gsap.ticker.sleep());
  afterEach(() => {
    gsap.globalTimeline.clear();
    document.body.innerHTML = '';
  });

  it('paints the thumb under the finger between two steps, and lets it settle on its step', () => {
    const { control, thumb, fill } = slider(2);
    sliderFollow(control, { pointerId: 1, clientX: 110 });
    move('pointermove', 128);
    gsap.ticker.tick();
    expect(pushed(thumb)).toBeCloseTo(18);
    expect(fill.style.transform).toMatch(/^scaleX\(1\.1/);
    move('pointerup', 128);
    settle(1);
    expect(thumb.style.transform).toBe('');
    expect(fill.style.transform).toBe('');
  });

  it('keeps the thumb inside the track, and leaves a press and less motion alone', () => {
    const { control, thumb } = slider(4);
    sliderFollow(control, { pointerId: 1, clientX: 200 });
    move('pointermove', 500);
    gsap.ticker.tick();
    expect(pushed(thumb)).toBeCloseTo(0);
    move('pointercancel', 500);
    settle(1);

    sliderFollow(control, { pointerId: 1, clientX: 170 });
    gsap.ticker.tick();
    expect(thumb.style.transform).toBe('');
    move('pointerup', 170);

    sliderFollow(control, { pointerId: 1, clientX: 200 }, { reducedMotion: true });
    move('pointermove', 120);
    gsap.ticker.tick();
    expect(thumb.style.transform).toBe('');
  });
  it('When the saved value goes back for a moment after the release, Then the thumb stays put', () => {
    const { control, thumb } = slider(2);
    const input = thumb.querySelector('input')!;
    const centre = () => 10 + Number(input.value) * 50 + pushed(thumb);
    sliderFollow(control, { pointerId: 1, clientX: 110 });
    move('pointermove', 150);
    input.value = '3';
    gsap.ticker.tick();
    expect(centre()).toBeCloseTo(150);
    input.value = '2';
    move('pointerup', 150);
    settle(0.0001);
    expect(centre()).toBeCloseTo(150, 0);
    input.value = '3';
    settle(0.0002);
    expect(centre()).toBeCloseTo(150, 0);
    settle(0.5);
    // On its way from the finger to the step, never past it.
    expect(centre()).toBeGreaterThan(150);
    expect(centre()).toBeLessThanOrEqual(160);
  });

  it('Given a right-to-left page, Then the push and the fill are mirrored', () => {
    const { control, thumb, fill } = slider(1);
    control.querySelector<HTMLElement>('[data-slot="slider-track"]')!.style.direction = 'rtl';
    // Step 1 stands 60px from the right edge, at 160; the finger goes 20px further left.
    sliderFollow(control, { pointerId: 1, clientX: 160 });
    move('pointermove', 140);
    gsap.ticker.tick();
    expect(pushed(thumb)).toBeCloseTo(-20);
    expect(fill.style.transformOrigin).toMatch(/^right/);
    expect(fill.style.transform).toMatch(/^scaleX\(1\.\d/);
  });

  it('Given the first step, Then the fill still grows to the finger', () => {
    const { control, fill } = slider(0);
    sliderFollow(control, { pointerId: 1, clientX: 10 });
    move('pointermove', 30);
    gsap.ticker.tick();
    expect(fill.style.minWidth).toBe('1px');
    expect(fill.style.transform).toBe('scaleX(21)');
    move('pointerup', 30);
    settle(1);
    expect(fill.style.minWidth).toBe('');
  });

  it('When a mouse comes back with its button up, Then the drag is over', () => {
    const { control, thumb } = slider(2);
    sliderFollow(control, { pointerId: 1, clientX: 110 });
    move('pointermove', 128, { pointerType: 'mouse', buttons: 1 });
    move('pointermove', 20, { pointerType: 'mouse', buttons: 0 });
    settle(1);
    gsap.ticker.tick();
    expect(thumb.style.transform).toBe('');
  });

  it('Given a finger on it, Then a second one does not move the thumb', () => {
    const { control, thumb } = slider(2);
    sliderFollow(control, { pointerId: 1, clientX: 110 });
    sliderFollow(control, { pointerId: 2, clientX: 40 });
    move('pointermove', 128);
    move('pointermove', 10, { pointerId: 2 });
    gsap.ticker.tick();
    expect(pushed(thumb)).toBeCloseTo(18);
  });

  it('Given a sheet that keeps the release to itself, Then the thumb still settles and follows again', () => {
    const { control, thumb } = slider(2);
    for (const type of ['pointermove', 'pointerup'])
      document.body.addEventListener(type, (event) => event.stopPropagation(), { once: true });
    const inside = (type: string, clientX: number) =>
      control.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), { pointerId: 1, clientX }),
      );
    sliderFollow(control, { pointerId: 1, clientX: 110 });
    inside('pointermove', 128);
    inside('pointerup', 128);
    settle(1);
    expect(thumb.style.transform).toBe('');
    sliderFollow(control, { pointerId: 2, clientX: 110 });
    move('pointermove', 125, { pointerId: 2 });
    gsap.ticker.tick();
    expect(pushed(thumb)).toBeCloseTo(15);
  });

  it('Given a release that never came, When a first finger presses again, Then the slider is its own', () => {
    const { control, thumb } = slider(2);
    sliderFollow(control, { pointerId: 1, clientX: 110, isPrimary: true });
    move('pointermove', 128);
    gsap.ticker.tick();
    sliderFollow(control, { pointerId: 2, clientX: 110, isPrimary: true });
    expect(thumb.style.transform).toBe('');
    move('pointermove', 90, { pointerId: 2 });
    gsap.ticker.tick();
    expect(pushed(thumb)).toBeCloseTo(-20);
  });

  it('Given a finger on it, When a mouse is pressed too, Then the thumb stays with the finger', () => {
    const { control, thumb } = slider(2);
    const touch = { pointerId: 1, clientX: 110, isPrimary: true, pointerType: 'touch' };
    sliderFollow(control, touch);
    move('pointermove', 128);
    sliderFollow(control, { pointerId: 9, clientX: 40, isPrimary: true, pointerType: 'mouse' });
    move('pointermove', 60, { pointerId: 9, pointerType: 'mouse', buttons: 1 });
    gsap.ticker.tick();
    expect(pushed(thumb)).toBeCloseTo(18);
    sliderFollow(control, { ...touch, pointerId: 2 });
    move('pointermove', 90, { pointerId: 2 });
    gsap.ticker.tick();
    expect(pushed(thumb)).toBeCloseTo(-20);
  });
});
