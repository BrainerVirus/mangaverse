/**
 * Security hunt probes (#501): PLAT-* rows in docs/security-audit.md. These pin the
 * address and URL policy the desktop main-process transport applies before and after DNS.
 */
import { describe, expect, it } from 'vitest';
import { isBlockedIpAddress, isBlockedNetworkHost, isSafeNetworkFetchUrl } from './network-url.js';
import { isSafeExternalUrl, parseMangaverseInstallExtensionProviderUrl } from './url-protocol.js';

describe('PLAT-IP resolved-address blocklist', () => {
  const blocked = [
    ['PLAT-IP-01', '0.0.0.0'],
    ['PLAT-IP-02', '10.255.255.255'],
    ['PLAT-IP-03', '127.0.0.53'],
    ['PLAT-IP-04', '100.64.0.1'],
    ['PLAT-IP-05', '100.127.255.255'],
    ['PLAT-IP-06', '169.254.169.254'],
    ['PLAT-IP-07', '172.16.0.1'],
    ['PLAT-IP-08', '172.31.255.255'],
    ['PLAT-IP-09', '192.168.0.1'],
    ['PLAT-IP-10', '192.0.0.170'],
    ['PLAT-IP-11', '198.18.0.1'],
    ['PLAT-IP-12', '224.0.0.251'],
    ['PLAT-IP-13', '255.255.255.255'],
    ['PLAT-IP-14', '::'],
    ['PLAT-IP-15', '::1'],
    ['PLAT-IP-16', '::ffff:127.0.0.1'],
    ['PLAT-IP-17', '::ffff:7f00:1'],
    ['PLAT-IP-18', '::ffff:169.254.169.254'],
    ['PLAT-IP-19', '64:ff9b::10.0.0.1'],
    ['PLAT-IP-20', '::10.0.0.1'],
    ['PLAT-IP-21', 'fc00::1'],
    ['PLAT-IP-22', 'fd12:3456::1'],
    ['PLAT-IP-23', 'fe80::1%en0'],
    ['PLAT-IP-24', 'ff02::1'],
    ['PLAT-IP-25', '[::1]'],
  ] as const;
  for (const [id, address] of blocked) {
    it(`${id} ${address} is blocked`, () => {
      expect(isBlockedIpAddress(address)).toBe(true);
    });
  }

  const publicOrUnhandled = [
    ['PLAT-IP-26', '8.8.8.8'],
    ['PLAT-IP-27', '172.32.0.1'],
    ['PLAT-IP-28', '100.128.0.1'],
    ['PLAT-IP-29', '2606:4700:4700::1111'],
    // SEC-PLAT-1 (info): not blocked. On the probe host (macOS) none of these reached a local
    // listener; they matter only on NAT64/6to4/SIIT networks.
    ['PLAT-IP-30', '::ffff:0:7f00:1'],
    ['PLAT-IP-31', '2002:7f00:1::'],
    ['PLAT-IP-32', '64:ff9b:1::a00:1'],
    ['PLAT-IP-33', 'fec0::1'],
    ['PLAT-IP-34', '192.0.2.1'],
    ['PLAT-IP-35', '198.51.100.1'],
    ['PLAT-IP-36', '203.0.113.1'],
  ] as const;
  for (const [id, address] of publicOrUnhandled) {
    it(`${id} ${address} is not on the blocklist`, () => {
      expect(isBlockedIpAddress(address)).toBe(false);
    });
  }
});

describe('PLAT-URL main-process fetch URL policy', () => {
  const cases = [
    ['PLAT-URL-01', 'https://example.com/a.png', true],
    ['PLAT-URL-02', 'http://example.com/a.png', true],
    ['PLAT-URL-03', 'file:///etc/passwd', false],
    ['PLAT-URL-04', 'ftp://example.com/', false],
    ['PLAT-URL-05', 'http://localhost:9229/json', false],
    ['PLAT-URL-06', 'http://LOCALHOST./', false],
    ['PLAT-URL-07', 'http://a.localhost/', false],
    ['PLAT-URL-08', 'http://0x7f000001/', false],
    ['PLAT-URL-09', 'http://2130706433/', false],
    ['PLAT-URL-10', 'http://0177.0.0.1/', false],
    ['PLAT-URL-11', 'http://[::ffff:127.0.0.1]/', false],
    ['PLAT-URL-12', 'http://metadata.google.internal/', false],
    ['PLAT-URL-13', 'http://169.254.169.254/latest/meta-data', false],
    ['PLAT-URL-14', 'javascript:alert(1)', false],
    ['PLAT-URL-15', 'not a url', false],
  ] as const;
  for (const [id, url, expected] of cases) {
    it(`${id} ${url} -> ${expected}`, () => {
      expect(isSafeNetworkFetchUrl(url)).toBe(expected);
    });
  }

  it('PLAT-URL-16 a DNS-rebinding hostname passes the literal check (resolution is checked later)', () => {
    expect(isBlockedNetworkHost('127.0.0.1.nip.io')).toBe(false);
  });
});

describe('PLAT-EXT external links and deep links', () => {
  const external = [
    ['PLAT-EXT-01', 'https://example.com', true],
    ['PLAT-EXT-02', 'http://example.com', true],
    ['PLAT-EXT-03', 'file:///Applications/Calculator.app', false],
    ['PLAT-EXT-04', 'smb://host/share', false],
    ['PLAT-EXT-05', 'ms-settings:', false],
    ['PLAT-EXT-06', 'javascript:alert(1)', false],
    ['PLAT-EXT-07', 'data:text/html,x', false],
    ['PLAT-EXT-08', 'mailto:a@b.test', false],
  ] as const;
  for (const [id, url, expected] of external) {
    it(`${id} openExternal(${url}) allowed=${expected}`, () => {
      expect(isSafeExternalUrl(url)).toBe(expected);
    });
  }

  it('PLAT-EXT-09 the install deep link decodes its url parameter twice (accepted: still scheme-checked)', () => {
    const result = parseMangaverseInstallExtensionProviderUrl(
      'mangaverse://install-extension?url=https%253A%252F%252Fexample.com%252Fm.json',
    );
    expect(result).toEqual({ ok: true, value: 'https://example.com/m.json' });
  });
});
