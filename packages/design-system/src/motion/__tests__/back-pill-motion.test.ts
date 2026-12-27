// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { gsap } from 'gsap';
import {
  createReaderBackPillMotion,
  READER_BACK_PILL_TIMING,
  type ReaderBackPillMotion,
} from '../reader-safe/back-pill.js';

function createFixture(initialWidth: number) {
  const button = document.createElement('button');
  document.body.append(button);
  let width = initialWidth;
  Object.defineProperty(button, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      width,
      height: 44,
      top: 0,
      left: 0,
      right: width,
      bottom: 44,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  });

  const mountContent = (title: string, meta: string) => {
    button.querySelector('[data-back-pill-content]')?.remove();
    const content = document.createElement('span');
    content.setAttribute('data-back-pill-content', '');
    const first = document.createElement('span');
    first.textContent = title;
    const second = document.createElement('span');
    second.setAttribute('data-testid', 'reader-page-number');
    second.textContent = meta;
    content.append(first, second);
    button.append(content);
    return content;
  };

  const unmountContent = () => {
    button.querySelector('[data-back-pill-content]')?.remove();
  };

  return {
    button,
    setWidth: (next: number) => {
      width = next;
    },
    mountContent,
    unmountContent,
    parts: {
      button,
      content: () => button.querySelector<HTMLElement>('[data-back-pill-content]'),
    },
  };
}

describe('createReaderBackPillMotion', () => {
  let motion: ReaderBackPillMotion | null = null;
  let button: HTMLElement | null = null;

  afterEach(() => {
    motion?.dispose();
    motion = null;
    button?.remove();
    button = null;
  });

  it('Given initial mount, Then no entrance tween is created', () => {
    const fixture = createFixture(180);
    button = fixture.button;
    const content = fixture.mountContent('Horimiya', 'Ch. 126');
    motion = createReaderBackPillMotion(fixture.parts);

    motion.to({ expanded: true, contentKey: 'Horimiya|Ch. 126' }, { reducedMotion: false });

    expect(gsap.getTweensOf([fixture.button, content])).toHaveLength(0);
  });

  it('Given round -> pill transition, Then width grows from 44px and content fades in', () => {
    const fixture = createFixture(44);
    button = fixture.button;
    motion = createReaderBackPillMotion(fixture.parts);
    motion.to({ expanded: false, contentKey: '' }, { reducedMotion: false });

    fixture.setWidth(188);
    const content = fixture.mountContent('Horimiya', 'Ch. 126');
    motion.to({ expanded: true, contentKey: 'Horimiya|Ch. 126' }, { reducedMotion: false });

    const tweens = gsap.getTweensOf([fixture.button, content]);
    expect(tweens.length).toBeGreaterThanOrEqual(2);
    expect(fixture.button.style.width).toBe('44px');
    expect(tweens.some((tween) => tween.duration() === READER_BACK_PILL_TIMING.expand)).toBe(true);
  });

  it('Given pill -> round transition, Then width collapses to 44px and a stripped aria-hidden ghost fades out', () => {
    const fixture = createFixture(188);
    button = fixture.button;
    fixture.mountContent('Horimiya', 'Ch. 126');
    motion = createReaderBackPillMotion(fixture.parts);
    motion.to({ expanded: true, contentKey: 'Horimiya|Ch. 126' }, { reducedMotion: false });

    fixture.unmountContent();
    fixture.setWidth(44);
    motion.to({ expanded: false, contentKey: '' }, { reducedMotion: false });

    const ghost = fixture.button.querySelector('[data-back-pill-ghost]');
    expect(ghost).not.toBeNull();
    expect(ghost?.getAttribute('aria-hidden')).toBe('true');
    // Test ids are stripped from decorative ghosts so live queries never match duplicates.
    expect(ghost?.querySelector('[data-testid]')).toBeNull();
    expect(fixture.button.style.width).toBe('188px');
    expect(gsap.getTweensOf([fixture.button, ghost]).length).toBeGreaterThanOrEqual(2);
  });

  it('Given reduced motion, Then expand and collapse snap immediately with zero lingering tweens or ghosts', () => {
    const fixture = createFixture(44);
    button = fixture.button;
    motion = createReaderBackPillMotion(fixture.parts);
    motion.to({ expanded: false, contentKey: '' }, { reducedMotion: true });

    fixture.setWidth(188);
    const content = fixture.mountContent('Horimiya', 'Ch. 126');
    motion.to({ expanded: true, contentKey: 'Horimiya|Ch. 126' }, { reducedMotion: true });
    expect(gsap.getTweensOf([fixture.button, content])).toHaveLength(0);
    expect(fixture.button.style.width).toBe('');

    fixture.unmountContent();
    fixture.setWidth(44);
    motion.to({ expanded: false, contentKey: '' }, { reducedMotion: true });
    expect(gsap.getTweensOf(fixture.button)).toHaveLength(0);
    expect(fixture.button.querySelector('[data-back-pill-ghost]')).toBeNull();
  });

  it('Given rapid interruption, Then prior ghosts are cleared and dispose leaves no tweens', () => {
    const fixture = createFixture(188);
    button = fixture.button;
    fixture.mountContent('Horimiya', 'Ch. 126');
    motion = createReaderBackPillMotion(fixture.parts);
    motion.to({ expanded: true, contentKey: 'Horimiya|Ch. 126' }, { reducedMotion: false });

    fixture.unmountContent();
    fixture.setWidth(44);
    motion.to({ expanded: false, contentKey: '' }, { reducedMotion: false });
    expect(fixture.button.querySelectorAll('[data-back-pill-ghost]')).toHaveLength(1);

    // Mid-collapse interrupt: expand again immediately.
    fixture.setWidth(200);
    fixture.mountContent('Horimiya', 'Ch. 126 · 1 / 28');
    motion.to(
      { expanded: true, contentKey: 'Horimiya|Ch. 126 · 1 / 28' },
      { reducedMotion: false },
    );
    expect(fixture.button.querySelectorAll('[data-back-pill-ghost]')).toHaveLength(0);

    motion.dispose();
    expect(gsap.getTweensOf(fixture.button)).toHaveLength(0);
    expect(fixture.button.style.width).toBe('');
  });

  it('Given a truncated title collapsing, Then the ghost captures content width with logical insetInlineStart and respects RTL direction', () => {
    const fixture = createFixture(220);
    button = fixture.button;
    const content = fixture.mountContent('Very long manga series title that truncates', 'Ch. 126');
    Object.defineProperty(content, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        width: 152,
        height: 36,
        top: 4,
        left: 40,
        right: 192,
        bottom: 40,
        x: 40,
        y: 4,
        toJSON: () => ({}),
      }),
    });
    fixture.button.style.direction = 'rtl';

    motion = createReaderBackPillMotion(fixture.parts);
    motion.to({ expanded: true, contentKey: 'long|Ch. 126' }, { reducedMotion: false });

    fixture.unmountContent();
    fixture.setWidth(44);
    motion.to({ expanded: false, contentKey: '' }, { reducedMotion: false });

    const ghost = fixture.button.querySelector<HTMLElement>('[data-back-pill-ghost]');
    expect(ghost).not.toBeNull();
    expect(ghost?.style.width).toBe('152px');
    expect(ghost?.style.insetInlineStart).toBe('40px');
    expect(ghost?.style.overflow).toBe('hidden');
    // RTL slide moves toward inline-start (+6px instead of -6px).
    const ghostTween = gsap.getTweensOf(ghost)[0];
    expect(ghostTween?.vars['x']).toBe(6);
  });

  it('Given a narrowed parent container before collapse, Then collapse clamps fromWidth to the container width', () => {
    const container = document.createElement('div');
    document.body.append(container);
    Object.defineProperty(container, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        width: 140,
        height: 44,
        top: 0,
        left: 0,
        right: 140,
        bottom: 44,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    });
    const fixture = createFixture(260);
    container.append(fixture.button);
    button = container;
    fixture.mountContent('Horimiya', 'Ch. 126');

    motion = createReaderBackPillMotion(fixture.parts);
    motion.to({ expanded: true, contentKey: 'Horimiya|Ch. 126' }, { reducedMotion: false });

    fixture.unmountContent();
    fixture.setWidth(44);
    motion.to({ expanded: false, contentKey: '' }, { reducedMotion: false });

    // Clamped to the 140px container width so viewport narrowing never jumps wider to 260px.
    expect(fixture.button.style.width).toBe('140px');
  });

  it('Given bare toggling on desktop top plate, Then backdrop fades out on open and surface layers fade in on close', () => {
    const fixture = createFixture(44);
    button = fixture.button;
    const backdrop = document.createElement('span');
    backdrop.setAttribute('data-back-pill-backdrop', '');
    fixture.button.append(backdrop);
    const plate = document.createElement('span');
    plate.setAttribute('data-glass-plate', '');
    const refraction = document.createElement('div');
    refraction.setAttribute('data-refraction', 'sheen');

    motion = createReaderBackPillMotion({
      ...fixture.parts,
      backdrop: () => backdrop,
      surfaceLayers: () => [plate, refraction],
    });
    motion.to({ expanded: false, contentKey: '', bare: false }, { reducedMotion: false });

    // Entering desktop top plate (`bare: false -> true`): backdrop starts opaque and fades out.
    fixture.setWidth(200);
    fixture.mountContent('Horimiya', 'Ch. 126 · 1 / 12');
    motion.to(
      { expanded: true, contentKey: 'Horimiya|Ch. 126 · 1 / 12', bare: true },
      { reducedMotion: false },
    );
    const backdropTweens = gsap.getTweensOf(backdrop);
    expect(backdropTweens.length).toBeGreaterThanOrEqual(1);
    expect(backdropTweens[0]?.duration()).toBe(READER_BACK_PILL_TIMING.surfaceFadeOut);

    // Leaving desktop top plate (`bare: true -> false`): glass layers fade in over 90ms.
    fixture.unmountContent();
    fixture.setWidth(44);
    motion.to({ expanded: false, contentKey: '', bare: false }, { reducedMotion: false });
    const layerTweens = gsap.getTweensOf([plate, refraction]);
    expect(layerTweens).toHaveLength(1);
    expect(layerTweens[0]?.targets()).toEqual([plate, refraction]);
    expect(layerTweens[0]?.duration()).toBe(READER_BACK_PILL_TIMING.surfaceFadeIn);
  });
});
