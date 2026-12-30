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

const move = (type: string, clientX: number) =>
  window.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, clientX }));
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
    gsap.globalTimeline.getChildren().forEach((tween) => tween.progress(1));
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
    gsap.globalTimeline.getChildren().forEach((tween) => tween.progress(1));

    sliderFollow(control, { pointerId: 1, clientX: 170 });
    gsap.ticker.tick();
    expect(thumb.style.transform).toBe('');
    move('pointerup', 170);

    sliderFollow(control, { pointerId: 1, clientX: 200 }, { reducedMotion: true });
    move('pointermove', 120);
    gsap.ticker.tick();
    expect(thumb.style.transform).toBe('');
  });
});
