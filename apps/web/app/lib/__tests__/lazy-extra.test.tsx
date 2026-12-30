import { act, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { lazyExtra } from '../lazy-extra.js';

const Prompt = () => <p>Prompt</p>;
type Load = () => Promise<{ default: typeof Prompt }>;

async function mount(load: Load) {
  const Extra = lazyExtra(load);
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <>
        <main>Page</main>
        <Suspense fallback={null}>
          <Extra />
        </Suspense>
      </>,
    ),
  );
  return { container, unmount: () => act(async () => root.unmount()) };
}

describe('lazyExtra', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('Given one lost request, Then the page stays and the part arrives on the next try', async () => {
    const load = vi
      .fn<Load>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockResolvedValue({ default: Prompt });
    const view = await mount(load);
    expect(view.container.textContent).toBe('Page');
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(view.container.textContent).toBe('PagePrompt');
    expect(load).toHaveBeenCalledTimes(2);
    await view.unmount();
  });

  it('Given a part that never loads, Then the page stays without it and the tries end', async () => {
    const load = vi.fn<Load>().mockRejectedValue(new TypeError('gone'));
    const view = await mount(load);
    await act(() => vi.advanceTimersByTimeAsync(60 * 60_000));
    expect(view.container.textContent).toBe('Page');
    expect(load).toHaveBeenCalledTimes(5);
    await view.unmount();
  });
});
