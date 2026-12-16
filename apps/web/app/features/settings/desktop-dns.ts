import { msg } from '@lingui/core/macro';
import { notify } from '@app/design-system';
import { createAppPlatformAdapter, type PlatformDnsState } from '@app/platform';
import type { DnsSettings } from '@app/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { i18n } from '@/i18n/runtime';
import { fetchAppSettings } from './fetch-app-settings.js';

export const DNS_STATE_KEY = ['desktop-dns'] as const;
export const APP_SETTINGS_MUTATION_SCOPE = { id: 'app-settings-write' } as const;
export const DNS_FALLBACK_MESSAGE = msg({
  id: 'dns.fallback',
  message: `The selected DNS resolver could not be reached. The app is using system DNS for this session.`,
});
export const DNS_PRIVACY_NOTICE = msg({
  id: 'dns.privacy',
  message: `Choosing a different resolver sends this app’s DNS lookups to the company or operator you select. This can bypass DNS-level filtering, including parental controls and corporate DNS. It does not help with IP-level or SNI blocks.`,
});

export function desktopDns() {
  return createAppPlatformAdapter().dns;
}

export async function applyDesktopDns({ dnsResolver, dnsCustomUrl }: DnsSettings): Promise<void> {
  const result = await desktopDns()?.setResolver({ dnsResolver, dnsCustomUrl });
  if (result?.ok === false) {
    notify.failure({
      key: 'desktop-dns.apply',
      message: i18n._(
        msg({ id: 'dns.applyFailed', message: `Could not apply the saved DNS setting.` }),
      ),
    });
  }
}

export async function loadDesktopDns(db: LocalDataHandle): Promise<void> {
  if (desktopDns() === undefined) return;
  await fetchAppSettings(db).then(
    ({ settings }) => applyDesktopDns(settings),
    () =>
      notify.failure({
        key: 'desktop-dns.load',
        message: i18n._(
          msg({ id: 'dns.loadFailed', message: `Could not read the saved DNS setting.` }),
        ),
      }),
  );
}

export function watchDesktopDns(queryClient: QueryClient): (() => void) | undefined {
  const dns = desktopDns();
  if (dns === undefined) return undefined;
  let current = true;
  let receivedEvent = false;
  const publish = (state: PlatformDnsState) => {
    if (!current) return;
    const previous = queryClient.getQueryData<PlatformDnsState>(DNS_STATE_KEY);
    queryClient.setQueryData(DNS_STATE_KEY, state);
    if (
      state.usingSystemFallback &&
      (!previous?.usingSystemFallback || previous.resolver !== state.resolver)
    ) {
      notify.failure({ key: 'desktop-dns.fallback', message: i18n._(DNS_FALLBACK_MESSAGE) });
    }
  };
  const unsubscribe = dns.onState((state) => {
    receivedEvent = true;
    publish(state);
  });
  void dns.getState().then((result) => {
    if (current && !receivedEvent && result.ok) publish(result.value);
  });
  return () => {
    current = false;
    unsubscribe();
  };
}
