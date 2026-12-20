import { describe, expect, it, vi } from 'vitest';
import { createInstallProtocolStore, ingestArgvForInstallUrls } from './protocol-handoff.js';

describe('install protocol handoff', () => {
  it('retains a validated outer fingerprint for both argv and running-window notifications', () => {
    const signal = vi.fn<() => void>();
    const store = createInstallProtocolStore(signal);
    const link = `mangaverse://install-extension?url=https%3A%2F%2Fexample.com%2Fa.json&fp=${'A'.repeat(43)}`;
    ingestArgvForInstallUrls(['app', link], store);
    expect(store.take()).toBe(link);
    store.ingestFromRawUrl(link);
    expect(store.take()).toBe(link);
    expect(store.take()).toBeNull();
    expect(signal).toHaveBeenCalledTimes(2);
  });
  it('accepts valid install-extension URLs', () => {
    const store = createInstallProtocolStore();
    const r = store.ingestFromRawUrl(
      'mangaverse://install-extension?url=' + encodeURIComponent('https://example.com/a.json'),
    );
    expect(r.ok).toBe(true);
    expect(store.peek()).toBe('https://example.com/a.json');
  });

  it('rejects non-http provider URLs', () => {
    const store = createInstallProtocolStore();
    const r = store.ingestFromRawUrl(
      'mangaverse://install-extension?url=' + encodeURIComponent('file:///etc/passwd'),
    );
    expect(r.ok).toBe(false);
  });

  it('rejects unrelated custom protocol URLs', () => {
    const store = createInstallProtocolStore();
    const r = store.ingestFromRawUrl('mangaverse://other?x=1');
    expect(r.ok).toBe(false);
  });

  it('returns pending URL once without installing anything', () => {
    const store = createInstallProtocolStore();
    store.ingestFromRawUrl(
      'mangaverse://install-extension?url=' + encodeURIComponent('https://x.example/y'),
    );
    expect(store.take()).toBe('https://x.example/y');
    expect(store.take()).toBe(null);
  });

  it('parses argv for mangaverse URLs', () => {
    const store = createInstallProtocolStore();
    ingestArgvForInstallUrls(
      ['app', 'mangaverse://install-extension?url=' + encodeURIComponent('https://z')],
      store,
    );
    expect(store.take()).toBe('https://z');
  });
});
