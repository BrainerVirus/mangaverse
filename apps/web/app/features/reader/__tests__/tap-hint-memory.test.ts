// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'mangaverse.reader.tap-hint';

/** A page load: the module starts over, storage stays. */
async function loadMemory() {
  vi.resetModules();
  return (await import('../tap-hint-memory.js')).readerTapHintMemory;
}

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('readerTapHintMemory', () => {
  it('Given a layout was explained, When the page loads again, Then only that layout is remembered', async () => {
    const memory = await loadMemory();
    expect(memory.isSeen('ltr:default:leftRight')).toBe(false);
    memory.markSeen('ltr:default:leftRight');
    memory.markSeen('vertical');
    await vi.waitFor(() => expect(window.localStorage.getItem(KEY)).toContain('vertical'));

    const reloaded = await loadMemory();
    expect(reloaded.isSeen('ltr:default:leftRight')).toBe(true);
    expect(reloaded.isSeen('vertical')).toBe(true);
    expect(reloaded.isSeen('rtl:default:leftRight')).toBe(false);
  });

  it('Given storage is full, When a layout is marked, Then it stays remembered until the page reloads', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const memory = await loadMemory();
    expect(() => memory.markSeen('vertical')).not.toThrow();
    expect(memory.isSeen('vertical')).toBe(true);
  });
});
