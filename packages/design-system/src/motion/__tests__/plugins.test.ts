import { beforeEach, describe, expect, it, vi } from 'vitest';

const registerPlugin = vi.fn<(...plugins: unknown[]) => void>();
const createEase = vi.fn<(id: string, path: string) => void>();
const draggableLoads = vi.fn<() => void>();

vi.mock('gsap', () => ({ gsap: { registerPlugin } }));
vi.mock('gsap/Flip', () => ({ Flip: { name: 'Flip' } }));
vi.mock('gsap/CustomEase', () => ({ CustomEase: { name: 'CustomEase', create: createEase } }));
vi.mock('gsap/Draggable', () => {
  draggableLoads();
  return { Draggable: { name: 'Draggable' } };
});
vi.mock('gsap/InertiaPlugin', () => ({ InertiaPlugin: { name: 'InertiaPlugin' } }));

const pluginName = (plugin: unknown) =>
  typeof plugin === 'object' && plugin !== null && 'name' in plugin ? plugin.name : undefined;

async function freshPlugins() {
  vi.resetModules();
  return import('../plugins.js');
}

describe('registerGsapPlugins', () => {
  beforeEach(() => {
    registerPlugin.mockClear();
    createEase.mockClear();
    draggableLoads.mockClear();
  });

  it('registers CustomEase once, however often it is called', async () => {
    const { registerGsapPlugins } = await freshPlugins();
    registerGsapPlugins();
    registerGsapPlugins();
    expect(registerPlugin).toHaveBeenCalledTimes(1);
    const names = registerPlugin.mock.calls[0]!.map(pluginName);
    expect(names).toEqual(['CustomEase']);
  });

  it('registers Flip with the helpers that use it, once', async () => {
    vi.resetModules();
    const { registerFlip } = await import('../flip.js');
    registerFlip();
    registerFlip();
    expect(registerPlugin.mock.calls.map((call) => call.map(pluginName))).toEqual([
      ['CustomEase'],
      ['Flip'],
    ]);
  });

  it('builds the stamp and springSoft eases from their CSS twins', async () => {
    const { registerGsapPlugins } = await freshPlugins();
    registerGsapPlugins();
    expect(createEase).toHaveBeenCalledWith('mv.stamp', 'M0,0 C0.34,1.4 0.64,1 1,1');
    expect(createEase).toHaveBeenCalledWith('mv.springSoft', 'M0,0 C0.2,0.9 0.25,1 1,1');
  });

  it('does not load the gesture plugins eagerly', async () => {
    const { registerGsapPlugins } = await freshPlugins();
    registerGsapPlugins();
    expect(draggableLoads).not.toHaveBeenCalled();
  });
});

describe('loadGesturePlugins', () => {
  it('loads and registers Draggable and InertiaPlugin once, for every caller', async () => {
    const { loadGesturePlugins } = await freshPlugins();
    registerPlugin.mockClear();
    const [first, second] = await Promise.all([loadGesturePlugins(), loadGesturePlugins()]);
    expect(first).toBe(second);
    expect(first.Draggable).toEqual({ name: 'Draggable' });
    const gestureCalls = registerPlugin.mock.calls.filter((call) =>
      call.some((plugin) => pluginName(plugin) === 'Draggable'),
    );
    expect(gestureCalls).toHaveLength(1);
  });
});

describe('cubicBezierPath', () => {
  it('rejects a value that is not a cubic-bezier curve', async () => {
    const { cubicBezierPath } = await import('../tokens/css-easing.js');
    expect(() => cubicBezierPath('ease-out')).toThrow('Not a cubic-bezier curve');
  });
});
