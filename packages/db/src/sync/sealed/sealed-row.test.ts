import { createCipheriv, createHmac, hkdfSync } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { deriveAccountKeys, type AccountKeys } from './account-key.js';
import {
  openRow,
  rowTag,
  sealRow,
  type RowContent,
  type SealedRow,
  type StoredRow,
} from './sealed-row.js';

const AK = Uint8Array.from({ length: 32 }, (_, index) => index);
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const STAMP = {
  hlc: '0001700000000000-000000',
  deviceId: '55555555-5555-4555-8555-555555555555',
};
const ENTRY: RowContent = {
  collection: 'library_entries',
  recordKey: '66666666-6666-4666-8666-666666666666',
  field: '',
  deleted: false,
  value: { mangaId: '66666666-6666-4666-8666-666666666666', status: 'reading', notes: 'él ✨' },
};
const REMOVED: RowContent = {
  collection: ENTRY.collection,
  recordKey: ENTRY.recordKey,
  field: '',
  deleted: true,
};

let account: { accountId: string; keyNo: number; keys: AccountKeys };

beforeAll(async () => {
  account = { accountId: ACCOUNT, keyNo: 1, keys: await deriveAccountKeys(AK) };
});

async function sealed(content: RowContent = ENTRY): Promise<StoredRow> {
  const result = await sealRow(account, STAMP, content);
  if (!result.ok) throw new Error(result.reason);
  const { tag, hlc, deviceId, keyNo, deleted, body } = result.row;
  return { tag, hlc, deviceId, keyNo, deleted, body };
}

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

describe('sealed row', () => {
  it('opens to what was sealed', async () => {
    expect(await openRow(account, await sealed())).toEqual({ ok: true, content: ENTRY });
    expect(await openRow(account, await sealed(REMOVED))).toEqual({ ok: true, content: REMOVED });
  });

  it.each([null, false, 0, '', [], { nested: [null, { a: 1 }] }])(
    'keeps the setting value %j, which is not a deletion',
    async (value) => {
      const content: RowContent = {
        collection: 'app_settings',
        recordKey: 'global',
        field: 'contentLanguages',
        deleted: false,
        value,
      };
      expect(await openRow(account, await sealed(content))).toEqual({ ok: true, content });
    },
  );

  it('shows nothing readable outside: only the clock, the device and that it was deleted', async () => {
    const row = await sealed();
    const { body, tag, ...visible } = row;
    expect(visible).toEqual({ ...STAMP, keyNo: 1, deleted: false });
    for (const word of ['library_entries', ENTRY.recordKey, 'reading', 'mangaId']) {
      expect(text(body)).not.toContain(word);
      expect(text(tag)).not.toContain(word);
    }
  });

  it('is the only kind of row that code which sends rows can take', async () => {
    const send = (row: SealedRow) => row.body.length;
    const result = await sealRow(account, STAMP, ENTRY);
    expect(result.ok && send(result.row)).toBe(256);
    // @ts-expect-error -- a row put together by hand may hold readable data
    expect(send({ ...STAMP, keyNo: 1, deleted: false, tag: AK, body: AK })).toBe(32);
    if (!result.ok) return;
    // oxlint-disable-next-line typescript/no-misused-spread -- a copy must not pass for a sealed row
    const copy = { ...result.row };
    // @ts-expect-error -- another body in a sealed row's place was not sealed
    expect(send({ ...copy, body: AK })).toBe(32);
    expect(() => Object.assign(result.row, { body: AK })).toThrow(TypeError);
  });

  it('takes no missing value, which would come back as null', () => {
    // @ts-expect-error -- JSON has no undefined
    const content: RowContent = { ...ENTRY, deleted: false, value: undefined };
    expect(content.deleted).toBe(false);
  });

  it('never seals the same content to the same bytes', async () => {
    const [first, second] = [await sealed(), await sealed()];
    expect(first.body).not.toEqual(second.body);
    expect(first.tag).toEqual(second.tag);
  });
});

describe('row length', () => {
  it('is one of a few sizes, so it does not tell how much is inside', async () => {
    const bodyOf = async (size: number) =>
      (await sealed({ ...ENTRY, deleted: false, value: 'x'.repeat(size) })).body.length;
    expect(await Promise.all([0, 10, 100].map(bodyOf))).toEqual([256, 256, 256]);
    expect(await Promise.all([200, 700, 5000].map(bodyOf))).toEqual([512, 1024, 8192]);
  });

  it('reaches 1 MiB and refuses more, instead of sending what the server would reject', async () => {
    const largest = 2 ** 20;
    const empty = JSON.stringify([ENTRY.collection, ENTRY.recordKey, ENTRY.field, '']).length;
    const room = largest - 1 - 12 - 16 - 4 - empty;
    const full = await sealed({ ...ENTRY, deleted: false, value: 'x'.repeat(room) });
    expect(full.body).toHaveLength(largest);
    expect((await openRow(account, full)).ok).toBe(true);
    const content: RowContent = { ...ENTRY, deleted: false, value: 'x'.repeat(room + 1) };
    expect(await sealRow(account, STAMP, content)).toEqual({ ok: false, reason: 'too-large' });
  });
});

describe('a row the server changed', () => {
  it.each<[string, (row: StoredRow, other: StoredRow) => StoredRow]>([
    ['moved to another record', (row, other) => ({ ...row, tag: other.tag })],
    ['given another body', (row, other) => ({ ...row, body: other.body })],
    ['replayed under a newer clock', (row) => ({ ...row, hlc: '0001800000000000-000000' })],
    ['said to come from another device', (row) => ({ ...row, deviceId: ACCOUNT })],
    ['said to be deleted', (row) => ({ ...row, deleted: true })],
    ['cut short', (row) => ({ ...row, body: row.body.slice(0, -1) })],
    ['emptied', (row) => ({ ...row, body: new Uint8Array(0) })],
    [
      'changed by one bit',
      (row) => ({ ...row, body: row.body.map((byte, at) => (at === 40 ? byte ^ 1 : byte)) }),
    ],
  ])('is refused when %s', async (_how, change) => {
    const other = await sealed({ ...ENTRY, recordKey: 'other' });
    const row = change(await sealed(), other);
    expect(await openRow(account, row)).toEqual({ ok: false, reason: 'not-authentic' });
  });

  it('cannot bring a deleted record back', async () => {
    const row = await sealed(REMOVED);
    expect(await openRow(account, { ...row, deleted: false })).toEqual({
      ok: false,
      reason: 'not-authentic',
    });
  });

  it('is refused in another account that has the same key', async () => {
    const other = { ...account, accountId: '22222222-2222-4222-8222-222222222222' };
    expect(await openRow(other, await sealed())).toEqual({ ok: false, reason: 'not-authentic' });
  });
});

describe('a row this device cannot open yet', () => {
  it('says so when it was sealed with another key number', async () => {
    const newer = { ...account, keyNo: 2 };
    expect(await openRow(newer, await sealed())).toEqual({ ok: false, reason: 'other-key' });
  });

  it('says so when a newer version of the app wrote it', async () => {
    const row = await sealed();
    const body = row.body.slice();
    body[0] = 2;
    expect(await openRow(account, { ...row, body })).toEqual({
      ok: false,
      reason: 'unknown-version',
    });
  });
});

describe('row tag', () => {
  it('is the same on all of a person’s devices and unrelated for anyone else', async () => {
    const sameKey = await deriveAccountKeys(AK.slice());
    const otherKey = await deriveAccountKeys(AK.map((byte) => byte ^ 1));
    const tag = await rowTag(account.keys, ENTRY);
    expect(tag).toHaveLength(32);
    expect(await rowTag(sameKey, ENTRY)).toEqual(tag);
    expect(await rowTag(otherKey, ENTRY)).not.toEqual(tag);
  });

  it('tells apart names that only join to the same text', async () => {
    const tags = await Promise.all(
      [
        ['ab', 'c', ''],
        ['a', 'bc', ''],
        ['a', 'b', 'c'],
        ['abc', '', ''],
      ].map(([collection = '', recordKey = '', field = '']) =>
        rowTag(account.keys, { collection, recordKey, field }),
      ),
    );
    expect(new Set(tags.map(text)).size).toBe(4);
  });
});

/** The format written a second time, with Node's own crypto: what every other client must match. */
describe('format', () => {
  const derive = (label: string) =>
    Buffer.from(hkdfSync('sha256', AK, new Uint8Array(0), `mangaverse/v1/${label}`, 32));
  const fields = (...values: string[]) =>
    Buffer.concat(
      values.flatMap((value) => {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(Buffer.byteLength(value));
        return [length, Buffer.from(value)];
      }),
    );

  const ENTRY_JSON = JSON.stringify([
    ENTRY.collection,
    ENTRY.recordKey,
    ENTRY.field,
    ENTRY.deleted ? undefined : ENTRY.value,
  ]);

  function sealWithNode(content = fields(ENTRY_JSON)): StoredRow {
    const tag = createHmac('sha256', derive('tags'))
      .update(fields(ENTRY.collection, ENTRY.recordKey, ENTRY.field))
      .digest();
    const nonce = Buffer.alloc(12, 7);
    const cipher = createCipheriv('aes-256-gcm', derive('records'), nonce);
    cipher.setAAD(
      fields(
        'mangaverse/v1/row',
        ACCOUNT,
        '1',
        tag.toString('hex'),
        STAMP.hlc,
        STAMP.deviceId,
        'live',
      ),
    );
    const plaintext = Buffer.alloc(content.length < 4 ? content.length : 256 - 1 - 12 - 16);
    content.copy(plaintext);
    const body = Buffer.concat([
      Buffer.from([1]),
      nonce,
      cipher.update(plaintext),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return {
      ...STAMP,
      keyNo: 1,
      deleted: false,
      tag: new Uint8Array(tag),
      body: new Uint8Array(body),
    };
  }

  it('opens a row that another implementation sealed', async () => {
    const row = sealWithNode();
    expect(await rowTag(account.keys, ENTRY)).toEqual(row.tag);
    expect(await openRow(account, row)).toEqual({ ok: true, content: ENTRY });
  });

  // Only a faulty app with the right key makes these. An error would stop the whole pull, and
  // one from JSON.parse quotes the text it could not read.
  it.each([
    ['text that is not JSON', fields('private title')],
    ['JSON of another shape', fields('{"private":"title"}')],
    ['no text at all', Buffer.alloc(0)],
  ])('refuses %s without an error that could quote it', async (_what, content) => {
    expect(await openRow(account, sealWithNode(content))).toEqual({
      ok: false,
      reason: 'not-authentic',
    });
  });
});
