import { randomBytes, type Bytes } from './primitives.js';

/**
 * One-time transfer code passed between two of the person's devices (#764): carries the
 * server slot UUID and a 128-bit random secret (never sent to the server), plus a 16-bit
 * check so typos or truncated pastes fail fast before hitting the network.
 *
 * Format: `mv1-<47 base64url chars>` encoding `[version(1), slotUuid(16), secret(16), crc16(2)]`.
 */

const FORMAT_VERSION = 1;
const UUID_BYTES = 16;
const SECRET_BYTES = 16;
const CRC_BYTES = 2;
const PAYLOAD_BYTES = 1 + UUID_BYTES + SECRET_BYTES + CRC_BYTES;
const BODY_PATTERN = /^[A-Za-z0-9_-]{47}$/;
const PREFIX_PATTERN = /^mv(\d+)-(.+)$/i;

export type TransferCodeResult =
  | { readonly ok: true; readonly slotId: string; readonly secret: Bytes }
  | { readonly ok: false; readonly reason: 'format' | 'check' | 'version' };

/** 128 random bits for a single-use device transfer slot. */
export function createTransferSecret(): Bytes {
  return randomBytes(SECRET_BYTES);
}

/** Formats a slot UUID and 128-bit secret as a copyable one-time transfer code. */
export function formatTransferCode(slotId: string, secret: Bytes): string {
  if (secret.length !== SECRET_BYTES) {
    throw new RangeError(`A transfer secret holds ${SECRET_BYTES} bytes.`);
  }
  const uuidBytes = uuidToBytes(slotId);
  const payload = new Uint8Array(PAYLOAD_BYTES);
  payload[0] = FORMAT_VERSION;
  payload.set(uuidBytes, 1);
  payload.set(secret, 1 + UUID_BYTES);
  const crc = crc16(payload.subarray(0, 1 + UUID_BYTES + SECRET_BYTES));
  payload[PAYLOAD_BYTES - 2] = (crc >> 8) & 0xff;
  payload[PAYLOAD_BYTES - 1] = crc & 0xff;
  return `mv${FORMAT_VERSION}-${toBase64Url(payload)}`;
}

/** Parses and validates a pasted one-time transfer code without throwing. */
export function readTransferCode(text: string): TransferCodeResult {
  const compact = text.replaceAll(/\s+/g, '');
  const matched = PREFIX_PATTERN.exec(compact);
  if (matched === null) return { ok: false, reason: 'format' };
  const version = Number(matched[1]);
  const body = matched[2] ?? '';
  if (!Number.isInteger(version) || version < 1) return { ok: false, reason: 'format' };
  if (version > FORMAT_VERSION) return { ok: false, reason: 'version' };
  if (!BODY_PATTERN.test(body)) return { ok: false, reason: 'format' };

  const bytes = fromBase64Url(body);
  if (bytes === undefined || bytes.length !== PAYLOAD_BYTES) {
    return { ok: false, reason: 'format' };
  }
  // Enforce canonical base64url so the 2 unused trailing bits in char 47 must be zero.
  if (toBase64Url(bytes) !== body) return { ok: false, reason: 'check' };
  if (bytes[0] !== FORMAT_VERSION) {
    return bytes[0]! > FORMAT_VERSION
      ? { ok: false, reason: 'version' }
      : { ok: false, reason: 'format' };
  }
  const expectedCrc = crc16(bytes.subarray(0, 1 + UUID_BYTES + SECRET_BYTES));
  const actualCrc = ((bytes[PAYLOAD_BYTES - 2] ?? 0) << 8) | (bytes[PAYLOAD_BYTES - 1] ?? 0);
  if (actualCrc !== expectedCrc) return { ok: false, reason: 'check' };

  const slotId = bytesToUuid(bytes.subarray(1, 1 + UUID_BYTES));
  const secret = bytes.slice(1 + UUID_BYTES, 1 + UUID_BYTES + SECRET_BYTES);
  return { ok: true, slotId, secret };
}

function uuidToBytes(uuid: string): Bytes {
  const hex = uuid.replaceAll('-', '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) {
    throw new RangeError('Transfer slot id must be a valid UUID.');
  }
  const out = new Uint8Array(UUID_BYTES);
  for (let at = 0; at < UUID_BYTES; at += 1) {
    out[at] = Number.parseInt(hex.slice(at * 2, at * 2 + 2), 16);
  }
  return out;
}

function bytesToUuid(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function toBase64Url(bytes: Bytes): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(text: string): Bytes | undefined {
  const standard = text.replaceAll('-', '+').replaceAll('_', '/');
  const pad = (4 - (standard.length % 4)) % 4;
  const padded = `${standard}${'='.repeat(pad)}`;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(padded)) return undefined;
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) out[at] = binary.charCodeAt(at);
  return out;
}

/** CRC-16/CCITT-FALSE (0x1021, init 0xFFFF). */
function crc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}
