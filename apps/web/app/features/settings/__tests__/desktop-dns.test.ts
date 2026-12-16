import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@/i18n/runtime';
import { err, ok, type AppResult } from '@app/shared';
import type { PlatformDns, PlatformDnsState } from '@app/platform';

interface FakeDns {
  readonly setResolver: ReturnType<typeof vi.fn<PlatformDns['setResolver']>>;
  readonly getState: ReturnType<typeof vi.fn<PlatformDns['getState']>>;
  readonly tryCloudflare: ReturnType<typeof vi.fn<PlatformDns['tryCloudflare']>>;
  readonly unsubscribe: ReturnType<typeof vi.fn<() => void>>;
  readonly onState: PlatformDns['onState'];
  emit(state: PlatformDnsState): void;
}

const mocks = vi.hoisted(() => ({
  dns: undefined as FakeDns | undefined,
  fetchAppSettings: vi.fn<(...args: never[]) => Promise<unknown>>(),
  notifyFailure: vi.fn<(input: { key: string; message: string }) => void>(),
}));

vi.mock('@app/platform', () => ({
  createAppPlatformAdapter: () => ({ dns: mocks.dns }),
}));

vi.mock('@app/design-system', () => ({
  notify: { failure: mocks.notifyFailure },
}));

vi.mock('../fetch-app-settings.js', () => ({
  fetchAppSettings: mocks.fetchAppSettings,
}));

import {
  applyDesktopDns,
  DNS_FALLBACK_MESSAGE,
  DNS_PRIVACY_NOTICE,
  DNS_STATE_KEY,
  loadDesktopDns,
  watchDesktopDns,
} from '../desktop-dns.js';

function installFakeDns(): FakeDns {
  let listener: ((state: PlatformDnsState) => void) | undefined;
  const unsubscribe = vi.fn<() => unknown>(() => {
    listener = undefined;
  });
  const fake: FakeDns & { onState: PlatformDns['onState'] } = {
    setResolver: vi.fn<PlatformDns['setResolver']>(async () =>
      ok({ resolver: 'system', usingSystemFallback: false }),
    ),
    getState: vi.fn<PlatformDns['getState']>(async () =>
      ok({ resolver: 'system', usingSystemFallback: false }),
    ),
    tryCloudflare: vi.fn<PlatformDns['tryCloudflare']>(async () => ok(true)),
    unsubscribe,
    emit: (state) => listener?.(state),
    onState: (next) => {
      listener = next;
      return unsubscribe;
    },
  };
  mocks.dns = fake;
  return fake;
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const db = {} as never;
const CLOUDFLARE = { dnsResolver: 'cloudflare', dnsCustomUrl: '' } as const;

beforeEach(() => {
  mocks.dns = undefined;
  mocks.fetchAppSettings.mockReset();
  mocks.notifyFailure.mockReset();
});

describe('applyDesktopDns', () => {
  it('Given no desktop DNS adapter (web), When applying, Then it resolves silently', async () => {
    await expect(applyDesktopDns(CLOUDFLARE)).resolves.toBeUndefined();
    expect(mocks.notifyFailure).not.toHaveBeenCalled();
  });

  it('Given the adapter accepts the resolver, When applying, Then the saved settings are passed through', async () => {
    const dns = installFakeDns();

    await applyDesktopDns(CLOUDFLARE);

    expect(dns.setResolver).toHaveBeenCalledWith({
      dnsResolver: 'cloudflare',
      dnsCustomUrl: '',
    });
    expect(mocks.notifyFailure).not.toHaveBeenCalled();
  });

  it('Given the adapter rejects the resolver, When applying, Then a failure notice is shown', async () => {
    const dns = installFakeDns();
    dns.setResolver.mockResolvedValue(err({ code: 'dns.failed', message: 'boom' }));

    await applyDesktopDns(CLOUDFLARE);

    expect(mocks.notifyFailure).toHaveBeenCalledWith({
      key: 'desktop-dns.apply',
      message: 'Could not apply the saved DNS setting.',
    });
  });
});

describe('loadDesktopDns', () => {
  it('Given no desktop adapter, When loading, Then settings are not even read', async () => {
    await loadDesktopDns(db);

    expect(mocks.fetchAppSettings).not.toHaveBeenCalled();
  });

  it('Given saved settings, When loading, Then they are applied to the adapter', async () => {
    const dns = installFakeDns();
    mocks.fetchAppSettings.mockResolvedValue({ settings: CLOUDFLARE });

    await loadDesktopDns(db);

    expect(mocks.fetchAppSettings).toHaveBeenCalledWith(db);
    expect(dns.setResolver).toHaveBeenCalledWith(CLOUDFLARE);
    expect(mocks.notifyFailure).not.toHaveBeenCalled();
  });

  it('Given the settings read fails, When loading, Then a failure notice replaces the apply', async () => {
    const dns = installFakeDns();
    mocks.fetchAppSettings.mockRejectedValue(new Error('db closed'));

    await loadDesktopDns(db);

    expect(dns.setResolver).not.toHaveBeenCalled();
    expect(mocks.notifyFailure).toHaveBeenCalledWith({
      key: 'desktop-dns.load',
      message: 'Could not read the saved DNS setting.',
    });
  });
});

describe('watchDesktopDns', () => {
  it('Given no desktop adapter, When watching, Then there is nothing to dispose', () => {
    expect(watchDesktopDns(new QueryClient())).toBeUndefined();
  });

  it('Given no live event, When the initial state arrives, Then it is published to the cache', async () => {
    const dns = installFakeDns();
    const state: PlatformDnsState = { resolver: 'google', usingSystemFallback: false };
    dns.getState.mockResolvedValue(ok(state));
    const client = new QueryClient();

    const dispose = watchDesktopDns(client);
    await flush();

    expect(client.getQueryData(DNS_STATE_KEY)).toEqual(state);
    expect(mocks.notifyFailure).not.toHaveBeenCalled();
    dispose?.();
  });

  it('Given the initial state read fails, When watching, Then the cache stays empty', async () => {
    const dns = installFakeDns();
    dns.getState.mockResolvedValue(err({ code: 'dns.state', message: 'boom' }));
    const client = new QueryClient();

    watchDesktopDns(client);
    await flush();

    expect(client.getQueryData(DNS_STATE_KEY)).toBeUndefined();
    expect(mocks.notifyFailure).not.toHaveBeenCalled();
  });

  it('Given a fallback state, When it is first published, Then the fallback notice shows once per resolver', async () => {
    const dns = installFakeDns();
    dns.getState.mockResolvedValue(ok({ resolver: 'cloudflare', usingSystemFallback: true }));
    const client = new QueryClient();
    watchDesktopDns(client);
    await flush();

    expect(mocks.notifyFailure).toHaveBeenCalledTimes(1);
    expect(mocks.notifyFailure).toHaveBeenCalledWith({
      key: 'desktop-dns.fallback',
      message: i18n._(DNS_FALLBACK_MESSAGE),
    });

    // Same fallback again: still fallen back, no repeated alarm.
    dns.emit({ resolver: 'cloudflare', usingSystemFallback: true });
    expect(mocks.notifyFailure).toHaveBeenCalledTimes(1);

    // A different resolver falling back is a new fact worth one more notice.
    dns.emit({ resolver: 'quad9', usingSystemFallback: true });
    expect(mocks.notifyFailure).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(DNS_STATE_KEY)).toEqual({
      resolver: 'quad9',
      usingSystemFallback: true,
    });
  });

  it('Given a healthy state after a fallback, When fallback resumes on the same resolver, Then it notifies again', async () => {
    const dns = installFakeDns();
    const client = new QueryClient();
    watchDesktopDns(client);
    await flush();

    dns.emit({ resolver: 'cloudflare', usingSystemFallback: true });
    dns.emit({ resolver: 'cloudflare', usingSystemFallback: false });
    expect(mocks.notifyFailure).toHaveBeenCalledTimes(1);

    dns.emit({ resolver: 'cloudflare', usingSystemFallback: true });
    expect(mocks.notifyFailure).toHaveBeenCalledTimes(2);
  });

  it('Given a live event lands first, When the slower initial read resolves, Then the event state wins', async () => {
    const dns = installFakeDns();
    let resolveState: ((result: AppResult<PlatformDnsState>) => void) | undefined;
    dns.getState.mockReturnValue(
      new Promise<AppResult<PlatformDnsState>>((resolve) => {
        resolveState = resolve;
      }),
    );
    const client = new QueryClient();
    watchDesktopDns(client);

    dns.emit({ resolver: 'system', usingSystemFallback: true });
    resolveState?.(ok({ resolver: 'google', usingSystemFallback: false }));
    await flush();

    expect(client.getQueryData(DNS_STATE_KEY)).toEqual({
      resolver: 'system',
      usingSystemFallback: true,
    });
  });

  it('Given disposal, When a late initial state or event arrives, Then the cache no longer changes', async () => {
    const dns = installFakeDns();
    let resolveState: ((result: AppResult<PlatformDnsState>) => void) | undefined;
    dns.getState.mockReturnValue(
      new Promise<AppResult<PlatformDnsState>>((resolve) => {
        resolveState = resolve;
      }),
    );
    const client = new QueryClient();
    const dispose = watchDesktopDns(client);

    dispose?.();
    expect(dns.unsubscribe).toHaveBeenCalledTimes(1);

    dns.emit({ resolver: 'google', usingSystemFallback: false });
    resolveState?.(ok({ resolver: 'google', usingSystemFallback: false }));
    await flush();

    expect(client.getQueryData(DNS_STATE_KEY)).toBeUndefined();
  });
});

describe('desktop dns copy', () => {
  it('fallback and privacy notices name the consequence in plain terms', () => {
    expect(i18n._(DNS_FALLBACK_MESSAGE)).toBe(
      'The selected DNS resolver could not be reached. The app is using system DNS for this session.',
    );
    expect(i18n._(DNS_PRIVACY_NOTICE)).toContain('bypass DNS-level filtering');
    expect(i18n._(DNS_PRIVACY_NOTICE)).toContain('does not help with IP-level or SNI blocks');
    expect([...DNS_STATE_KEY]).toEqual(['desktop-dns']);
  });
});
