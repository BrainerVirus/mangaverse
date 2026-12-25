import { randomBytes, type Bytes } from './primitives.js';

/**
 * The recovery code: 128 random bits and a 12-bit check, as seven groups of four. It is shown
 * once and never stored or emailed; its bytes are the secret of the recovery key slot.
 */

const SECRET_BYTES = 16;
const CODE_LENGTH = 28;
/** Digits and capitals without I, L, O and U. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LOOK_ALIKES: Readonly<Record<string, string>> = { I: '1', L: '1', O: '0' };

export type RecoveryCodeResult =
  | { readonly ok: true; readonly secret: Bytes }
  /** `check`: right shape, but at least one character is not the one that was written down. */
  | { readonly ok: false; readonly reason: 'length' | 'character' | 'check' };

export function createRecoveryCode(): { readonly code: string; readonly secret: Bytes } {
  const secret = randomBytes(SECRET_BYTES);
  return { code: formatRecoveryCode(secret), secret };
}

export function formatRecoveryCode(secret: Bytes): string {
  if (secret.length !== SECRET_BYTES) {
    throw new RangeError(`A recovery code holds ${SECRET_BYTES} bytes.`);
  }
  let bits = 0n;
  for (const byte of secret) bits = (bits << 8n) | BigInt(byte);
  bits = (bits << 12n) | BigInt(checkBits(secret));
  let code = '';
  for (let at = CODE_LENGTH - 1; at >= 0; at -= 1) {
    code += ALPHABET.charAt(Number((bits >> BigInt(at * 5)) & 31n));
    if (at > 0 && at % 4 === 0) code += '-';
  }
  return code;
}

/**
 * Reads a typed or pasted code: case, spaces, any dash or minus sign, invisible characters
 * and O, I or L for 0 and 1 are fine.
 */
export function readRecoveryCode(text: string): RecoveryCodeResult {
  const characters = text.toUpperCase().replaceAll(/[\s\p{Pd}\p{Cf}\u2212]/gu, '');
  if (characters.length !== CODE_LENGTH) return { ok: false, reason: 'length' };
  let bits = 0n;
  for (let at = 0; at < CODE_LENGTH; at += 1) {
    const character = characters.charAt(at);
    const value = ALPHABET.indexOf(LOOK_ALIKES[character] ?? character);
    if (value < 0) return { ok: false, reason: 'character' };
    bits = (bits << 5n) | BigInt(value);
  }
  const check = Number(bits & 0xfffn);
  const secret = new Uint8Array(SECRET_BYTES);
  for (let at = 0; at < SECRET_BYTES; at += 1) {
    secret[at] = Number((bits >> BigInt(12 + 8 * (SECRET_BYTES - 1 - at))) & 0xffn);
  }
  return checkBits(secret) === check ? { ok: true, secret } : { ok: false, reason: 'check' };
}

/**
 * CRC-12 (polynomial 0x80F). It finds any error within 12 bits in a row, so one wrong
 * character or two swapped neighbours are always caught, not just almost always.
 */
function checkBits(secret: Bytes): number {
  let crc = 0xfff;
  for (const byte of secret) {
    for (let bit = 7; bit >= 0; bit -= 1) {
      const carry = ((crc >> 11) ^ (byte >> bit)) & 1;
      crc = ((crc << 1) & 0xfff) ^ (carry === 1 ? 0x80f : 0);
    }
  }
  return crc;
}
