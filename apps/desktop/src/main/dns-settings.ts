import { isIP } from 'node:net';
import { isBlockedIpAddress, type PlatformDnsState } from '@app/platform';
import type { DnsSettings } from '@app/shared';
import { createHostAddressResolver, type ResolveHost } from './dns-resolver.js';
import { settleByDeadline } from './main-process-fetch.js';

const DOH_SERVERS = {
  cloudflare: 'https://cloudflare-dns.com/dns-query',
  google: 'https://dns.google/dns-query',
  quad9: 'https://dns.quad9.net/dns-query',
} as const;
const SYSTEM_DNS: DnsSettings = { dnsResolver: 'system', dnsCustomUrl: '' };
const CLOUDFLARE_DNS: DnsSettings = { dnsResolver: 'cloudflare', dnsCustomUrl: '' };
const HEALTH_HOST = 'example.com';
const DNS_PROBE_TIMEOUT_MS = 4_000;

export interface DnsOptions {
  secureDnsMode: 'off' | 'secure';
  secureDnsServers: string[];
  enableBuiltInResolver: false;
}

function resolverOptions(settings: DnsSettings): DnsOptions {
  const choice = settings.dnsResolver;
  if (choice === 'system') {
    return { secureDnsMode: 'off', secureDnsServers: [], enableBuiltInResolver: false };
  }
  const endpoint = choice === 'custom' ? settings.dnsCustomUrl : DOH_SERVERS[choice];
  return { secureDnsMode: 'secure', secureDnsServers: [endpoint], enableBuiltInResolver: false };
}

interface DnsControllerDeps {
  configure: (options: DnsOptions) => void;
  resolveHost: ResolveHost;
  onState: (state: PlatformDnsState) => void;
}

export function createDnsController({ configure, resolveHost, onState }: DnsControllerDeps) {
  const resolve = createHostAddressResolver(resolveHost);
  let preference = SYSTEM_DNS;
  let state: PlatformDnsState = { resolver: 'system', usingSystemFallback: false };
  let queue = Promise.resolve();
  let generation = 0;

  function setResolver(settings: DnsSettings) {
    configure(resolverOptions(settings));
    generation += 1;
  }

  setResolver(SYSTEM_DNS);

  // Keep state changes, health probes and trials from racing to reconfigure Electron.
  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function probe(hostname: string): Promise<boolean> {
    const addresses = await settleByDeadline(
      resolve(hostname, { cacheUsage: 'disallowed' }),
      Date.now() + DNS_PROBE_TIMEOUT_MS,
    );
    return (
      addresses !== undefined &&
      addresses.length > 0 &&
      addresses.every((address) => isIP(address) !== 0 && !isBlockedIpAddress(address))
    );
  }

  function publish(usingSystemFallback: boolean) {
    state = { resolver: preference.dnsResolver, usingSystemFallback };
    onState(state);
    return state;
  }

  return {
    getState: () => state,
    apply: (settings: DnsSettings) =>
      serialize(async () => {
        if (
          settings.dnsResolver === preference.dnsResolver &&
          (settings.dnsResolver !== 'custom' || settings.dnsCustomUrl === preference.dnsCustomUrl)
        ) {
          return state;
        }
        preference = settings;
        const usable = await Promise.resolve()
          .then(() => {
            setResolver(settings);
            return settings.dnsResolver === 'system' || probe(HEALTH_HOST);
          })
          .catch(() => false);
        if (!usable) setResolver(SYSTEM_DNS);
        return publish(!usable);
      }),
    tryCloudflare: (hostname: string) =>
      serialize(() =>
        Promise.resolve()
          .then(() => {
            setResolver(CLOUDFLARE_DNS);
            return probe(hostname);
          })
          .catch(() => false)
          .finally(() => setResolver(state.usingSystemFallback ? SYSTEM_DNS : preference)),
      ),
    lookup: async (hostname: string): Promise<readonly string[]> => {
      const { startedIn, strict, work } = await serialize(() =>
        Promise.resolve({
          startedIn: generation,
          strict: state.resolver !== 'system' && !state.usingSystemFallback,
          work: resolve(hostname),
        }),
      );
      if (!strict) return work;
      const answer = await settleByDeadline(
        work.then(
          (addresses) => ({ addresses }),
          (error: unknown) => ({ error }),
        ),
        Date.now() + DNS_PROBE_TIMEOUT_MS,
      );
      if (answer !== undefined && 'addresses' in answer && answer.addresses.length > 0) {
        return answer.addresses;
      }

      const retry = await serialize(async () => {
        if (startedIn !== generation) return { work: resolve(hostname) };
        // NXDOMAIN for one provider is not proof that the selected service is down.
        if (await probe(HEALTH_HOST)) return undefined;
        setResolver(SYSTEM_DNS);
        publish(true);
        return { work: resolve(hostname) };
      });
      if (retry !== undefined) return retry.work;
      if (answer !== undefined && 'error' in answer) throw answer.error;
      return [];
    },
  };
}
