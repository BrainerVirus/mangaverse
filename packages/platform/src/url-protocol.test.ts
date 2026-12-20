import { describe, expect, it } from 'vitest';
import { parseMangaverseInstallLink } from './url-protocol.js';

describe('install-extension links', () => {
  const recipe = 'https://example.com/bundle.json?a=x%26y';
  const link = `mangaverse://install-extension?url=${encodeURIComponent(recipe)}`;
  it.each(['abcd 1234 efgh 5678 ABCD xg', 'A'.repeat(43)])(
    'keeps fingerprint %s separate from the HTTPS URL',
    (fp) => {
      expect(parseMangaverseInstallLink(`${link}&fp=${encodeURIComponent(fp)}`)).toEqual({
        ok: true,
        value: { recipe, fp },
      });
    },
  );
  it.each([
    `${link}&fp=`,
    `${link}&fp=bad`,
    `${link}&fp=${'A'.repeat(43)}&fp=${'B'.repeat(43)}`,
    `mangaverse://install-extension?url=http://example.com`,
  ])('refuses unsafe or ambiguous %s', (raw) => {
    expect(parseMangaverseInstallLink(raw).ok).toBe(false);
  });
});
