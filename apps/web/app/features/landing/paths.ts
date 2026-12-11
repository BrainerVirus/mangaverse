/**
 * Where a signed-out visitor was headed before the gate sent them to the landing
 * page. The landing keeps it in the `redirect` search param and hands it back after
 * a successful sign-in.
 *
 * Only a same-origin pathname survives: an absolute URL, a protocol-relative `//host`,
 * a backslash (which some browsers/tools normalise into a slash) or a control
 * character is dropped rather than trusted. `/` is dropped too because it is the
 * landing itself and would only bounce the visitor back to where they started.
 */
export function safeInternalPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > 2048) return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f || character === '\\') return null;
  }
  if (value === '/') return null;
  return value;
}
