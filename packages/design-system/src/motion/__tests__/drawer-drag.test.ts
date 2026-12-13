import { gsap } from 'gsap';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDrawerDrag, DRAWER_DISMISS, drawerReleaseOutcome } from '../shell/drawer-drag.js';

interface DragVars {
  type: string;
  trigger: Element;
  inertia: boolean;
  onPress(): void;
  onRelease(): void;
}

const plugins = vi.hoisted(() => ({
  vars: [] as DragVars[],
  kill: vi.fn<() => void>(),
  velocity: 0,
  track: vi.fn<(target: Element, props: string) => void>(),
  untrack: vi.fn<(target: Element, props: string) => void>(),
}));

vi.mock('../plugins.js', () => ({
  loadGesturePlugins: () =>
    Promise.resolve({
      Draggable: {
        create: (_target: Element, vars: DragVars) => {
          plugins.vars.push(vars);
          return [{ kill: plugins.kill }];
        },
      },
      InertiaPlugin: {
        track: plugins.track,
        untrack: plugins.untrack,
        getVelocity: () => plugins.velocity,
      },
    }),
}));

function panelOf(height: number): { panel: HTMLElement; handle: HTMLElement } {
  const panel = document.createElement('div');
  Object.defineProperty(panel, 'offsetHeight', { value: height });
  const handle = document.createElement('div');
  panel.append(handle);
  document.body.append(panel);
  return { panel, handle };
}

/** Puts the panel where a finger left it, then lets go. */
function release(panel: HTMLElement, travel: number, velocityPxPerSecond: number): void {
  const vars = plugins.vars.at(-1)!;
  vars.onPress();
  gsap.set(panel, { y: travel });
  plugins.velocity = velocityPxPerSecond;
  vars.onRelease();
}

beforeEach(() => {
  plugins.vars.length = 0;
  plugins.velocity = 0;
  plugins.kill.mockClear();
  plugins.track.mockClear();
  plugins.untrack.mockClear();
});

describe('drawerReleaseOutcome (proposal m5 thresholds)', () => {
  it.each([
    { travel: 141, height: 400, velocity: 0, outcome: 'dismiss', why: 'more than 35% travel' },
    { travel: 140, height: 400, velocity: 0, outcome: 'settle', why: 'exactly 35% travel' },
    { travel: 20, height: 400, velocity: 0.51, outcome: 'dismiss', why: 'a downward flick' },
    { travel: 20, height: 400, velocity: 0.5, outcome: 'settle', why: 'exactly 0.5px/ms' },
    {
      travel: 200,
      height: 400,
      velocity: -1,
      outcome: 'dismiss',
      why: 'travel past 35% even moving up',
    },
    { travel: 0, height: 400, velocity: 2, outcome: 'settle', why: 'no travel at all' },
  ] as const)('$why → $outcome', ({ travel, height, velocity, outcome }) => {
    expect(drawerReleaseOutcome({ travel, height, velocity })).toBe(outcome);
  });

  it('keeps the proposal values', () => {
    expect(DRAWER_DISMISS).toEqual({ velocity: 0.5, travel: 0.35 });
  });
});

describe('createDrawerDrag', () => {
  it('Given a drawer, When the drag is created, Then the panel follows the handle on y with no throw of its own', async () => {
    const { panel, handle } = panelOf(400);
    await createDrawerDrag(panel, handle, {
      reducedMotion: () => false,
      onDismiss: vi.fn<() => void>(),
    });

    const vars = plugins.vars.at(-1)!;
    expect(vars.type).toBe('y');
    expect(vars.trigger).toBe(handle);
    expect(vars.inertia).toBe(false);
  });

  it('Given a fast downward release, When it lets go, Then the drawer is dismissed from where it is', async () => {
    const { panel, handle } = panelOf(400);
    const onDismiss = vi.fn<() => void>();
    await createDrawerDrag(panel, handle, { reducedMotion: () => false, onDismiss });

    release(panel, 40, 800);

    expect(onDismiss).toHaveBeenCalledOnce();
    expect(plugins.track).toHaveBeenCalledWith(panel, 'y');
    expect(plugins.untrack).toHaveBeenCalledWith(panel, 'y');
    expect(gsap.getProperty(panel, 'y')).toBe(40);
  });

  it('Given a slow short release, When it lets go, Then it settles back open on springSoft', async () => {
    const { panel, handle } = panelOf(400);
    const onDismiss = vi.fn<() => void>();
    await createDrawerDrag(panel, handle, { reducedMotion: () => false, onDismiss });

    release(panel, 60, 100);

    expect(onDismiss).not.toHaveBeenCalled();
    const [settle] = gsap.getTweensOf(panel);
    expect(settle?.vars.y).toBe(0);
    expect(settle?.vars.ease).toBe('mv.springSoft');
    expect(settle?.duration()).toBeCloseTo(0.36);
    settle?.progress(1);
    expect(gsap.getProperty(panel, 'y')).toBe(0);
  });

  it('Given reduced motion, When a short release lets go, Then no velocity is tracked and it snaps open', async () => {
    const { panel, handle } = panelOf(400);
    const onDismiss = vi.fn<() => void>();
    await createDrawerDrag(panel, handle, { reducedMotion: () => true, onDismiss });

    // A flick that would close with motion on: reduced motion judges travel alone.
    release(panel, 60, 2000);

    expect(plugins.track).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(gsap.getTweensOf(panel)).toHaveLength(0);
    expect(gsap.getProperty(panel, 'y')).toBe(0);
  });

  it('Given reduced motion, When a long release lets go, Then it still dismisses', async () => {
    const { panel, handle } = panelOf(400);
    const onDismiss = vi.fn<() => void>();
    await createDrawerDrag(panel, handle, { reducedMotion: () => true, onDismiss });

    release(panel, 200, 0);

    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('Given a drag, When it is killed, Then the Draggable and the panel tweens go', async () => {
    const { panel, handle } = panelOf(400);
    const drag = await createDrawerDrag(panel, handle, {
      reducedMotion: () => false,
      onDismiss: vi.fn<() => void>(),
    });
    release(panel, 60, 0);

    drag.kill();

    expect(plugins.kill).toHaveBeenCalledOnce();
    expect(gsap.getTweensOf(panel)).toHaveLength(0);
  });
});
