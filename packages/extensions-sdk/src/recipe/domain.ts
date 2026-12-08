import { providerDomainsAllowHost } from '@app/shared';
import { parse as parseHost } from 'tldts';

export type DomainValidation =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: string };

function isAsciiLabel(label: string): boolean {
  if (label.length === 0 || label.length > 63) return false;
  const first = label.charCodeAt(0);
  const last = label.charCodeAt(label.length - 1);
  const isAlnum = (code: number): boolean =>
    (code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39);
  if (!isAlnum(first) || !isAlnum(last)) return false;
  for (let index = 0; index < label.length; index += 1) {
    const code = label.charCodeAt(index);
    if (isAlnum(code) || code === 0x2d) continue;
    return false;
  }
  return true;
}

/**
 * A declared host must be a public DNS name: lowercase ASCII labels, at least
 * two labels, no trailing dot, not an IP, and not a bare public suffix such as
 * `co.uk` or a special-use name such as `localhost` (`tldts` supplies the
 * public-suffix data; the package is already in the workspace lockfile).
 */
export function isPublicHostname(raw: string): boolean {
  if (raw.length === 0 || raw.length > 253) return false;
  if (raw.endsWith('.')) return false;
  const labels = raw.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!isAsciiLabel(label)) return false;
  }
  const parsed = parseHost(raw, { allowPrivateDomains: true });
  if (parsed.isIp === true) return false;
  return parsed.domain !== null;
}

/**
 * Normalizes one `domains` entry. A leading `*.` is allowed at or below a
 * registrable domain (`*.example.com`, `*.cdn.example.com`) and refused above
 * one (`*.com`, `*.co.uk`).
 */
export function normalizeRecipeDomain(raw: string): DomainValidation {
  if (typeof raw !== 'string') return { ok: false, reason: 'must be a string' };
  if (raw.trim() !== raw) return { ok: false, reason: 'must not have surrounding whitespace' };
  const value = raw.toLowerCase();
  if (value.startsWith('*.')) {
    const base = value.slice(2);
    if (!isPublicHostname(base)) {
      return {
        ok: false,
        reason: 'wildcard must sit at or below a registrable public domain',
      };
    }
    return { ok: true, value };
  }
  if (value.includes('*')) {
    return { ok: false, reason: 'only a leading * wildcard is allowed' };
  }
  if (!isPublicHostname(value)) {
    return { ok: false, reason: 'must be a public hostname (not an IP or a public suffix)' };
  }
  return { ok: true, value };
}

/** Whether a request or image host is covered by the recipe's declared domains. */
export function isDeclaredRecipeHost(domains: readonly string[], host: string): boolean {
  return providerDomainsAllowHost(domains, host);
}
