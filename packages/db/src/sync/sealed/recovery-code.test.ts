import { describe, expect, it } from 'vitest';
import { createRecoveryCode, formatRecoveryCode, readRecoveryCode } from './recovery-code.js';

const SECRET = Uint8Array.from({ length: 16 }, (_, index) => index * 17);
const SHAPE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;

describe('recovery code', () => {
  it('is seven groups of four, without letters that look like others', () => {
    const { code, secret } = createRecoveryCode();
    expect(code).toMatch(SHAPE);
    expect(secret).toHaveLength(16);
    expect(readRecoveryCode(code)).toEqual({ ok: true, secret });
    expect(createRecoveryCode().code).not.toBe(code);
  });

  it('writes the first and last secrets there are, and reads them back', () => {
    for (const secret of [new Uint8Array(16), new Uint8Array(16).fill(255), SECRET]) {
      const code = formatRecoveryCode(secret);
      expect(code).toMatch(SHAPE);
      expect(readRecoveryCode(code)).toEqual({ ok: true, secret });
    }
  });

  // Worked out by a separate program. If it changes, codes already written down stop working.
  it('writes one secret as one fixed code', () => {
    const code = '008J-4CT4-ANK7-F24S-NAXW-SQFE-ZXEC';
    expect(formatRecoveryCode(SECRET)).toBe(code);
    expect(readRecoveryCode(code)).toEqual({ ok: true, secret: SECRET });
  });

  it('reads a code however it was typed', () => {
    // Its text has both 0 and 1, the two that people write as O, I or L.
    const code = formatRecoveryCode(new Uint8Array(16).fill(1));
    expect(code).toContain('0');
    expect(code).toContain('1');
    const typed = [
      code.toLowerCase(),
      code.replaceAll('-', ''),
      ` ${code.replaceAll('-', ' ')}\n`,
      code.replaceAll('-', '–'),
      code.replaceAll('-', '\u2212'),
      `\uFEFF${code.replaceAll('-', '\u200B-\u2060')}`,
      code.replaceAll('0', 'O').replaceAll('1', 'l'),
      code.replaceAll('0', 'o').replaceAll('1', 'I'),
    ];
    const read = typed.map((text) => readRecoveryCode(text));
    expect(read).toEqual(typed.map(() => ({ ok: true, secret: new Uint8Array(16).fill(1) })));
  });

  it('says what is wrong with a code that cannot be right', () => {
    const code = formatRecoveryCode(SECRET);
    expect(readRecoveryCode('')).toEqual({ ok: false, reason: 'length' });
    expect(readRecoveryCode(code.slice(0, -1))).toEqual({ ok: false, reason: 'length' });
    expect(readRecoveryCode(`${code}0`)).toEqual({ ok: false, reason: 'length' });
    expect(readRecoveryCode(`U${code.slice(1)}`)).toEqual({
      ok: false,
      reason: 'character',
    });
  });

  it('catches every single wrong character and every swapped pair in a code', () => {
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const code = formatRecoveryCode(SECRET).replaceAll('-', '');
    const wrong = new Set<string>();
    for (let at = 0; at < code.length; at += 1) {
      for (const letter of alphabet) wrong.add(code.slice(0, at) + letter + code.slice(at + 1));
      wrong.add(code.slice(0, at) + (code[at + 1] ?? '') + (code[at] ?? '') + code.slice(at + 2));
    }
    wrong.delete(code);
    const read = [...wrong].map((text) => readRecoveryCode(text));
    expect(read.filter((result) => result.ok)).toEqual([]);
    expect(read.length).toBeGreaterThan(800);
  });

  it('refuses to write a secret of another length', () => {
    expect(() => formatRecoveryCode(SECRET.slice(1))).toThrow(RangeError);
  });
});
