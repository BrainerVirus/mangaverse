/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  exportBackupDocumentV1: vi.fn<(...args: never[]) => Promise<unknown>>(),
}));

vi.mock('@/data/backup-repository', () => ({
  exportBackupDocumentV1: mocks.exportBackupDocumentV1,
}));

import {
  buildBackupFilename,
  createBackupExport,
  downloadBackupDocument,
  serializeBackupDocument,
} from './export-backup.js';
import type { BackupDocumentV1 } from '@app/shared';

const db = { id: 'fake-db' } as never;

function doc(createdAt = '2026-12-13T10:20:30.000Z'): BackupDocumentV1 {
  return { metadata: { createdAt } } as BackupDocumentV1;
}

beforeEach(() => {
  mocks.exportBackupDocumentV1.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('serializeBackupDocument', () => {
  it('serializes pretty-printed JSON', () => {
    const value = doc();
    expect(serializeBackupDocument(value)).toBe(`${JSON.stringify(value, null, 2)}`);
    expect(JSON.parse(serializeBackupDocument(value))).toEqual(value);
  });
});

describe('buildBackupFilename', () => {
  it('uses the ISO date portion of createdAt', () => {
    expect(buildBackupFilename(doc())).toBe('mangaverse-backup-2026-12-13.json');
    expect(buildBackupFilename(doc('2026-01-02'))).toBe('mangaverse-backup-2026-01-02.json');
  });
});

describe('createBackupExport', () => {
  it('exports with the current timestamp, the app version and no device name by default', async () => {
    vi.stubGlobal('mangaversePlatform', { appVersion: '0.2.1' });
    const exported = doc();
    mocks.exportBackupDocumentV1.mockResolvedValue(exported);
    const before = Date.now();

    await expect(createBackupExport(db)).resolves.toBe(exported);

    const [calledDb, opts] = mocks.exportBackupDocumentV1.mock.calls[0]! as unknown as [
      unknown,
      { createdAt: string; appVersion: string; deviceName?: string },
    ];
    expect(calledDb).toBe(db);
    expect(opts.appVersion).toBe('0.2.1');
    const created = Date.parse(opts.createdAt);
    expect(created).toBeGreaterThanOrEqual(before);
    expect(created).toBeLessThanOrEqual(Date.now());
    expect(opts).not.toHaveProperty('deviceName');
  });

  it('forwards a device name when one is given', async () => {
    vi.stubGlobal('mangaversePlatform', { appVersion: '0.2.1' });
    mocks.exportBackupDocumentV1.mockResolvedValue(doc());

    await createBackupExport(db, { deviceName: 'Desk PC' });

    expect(mocks.exportBackupDocumentV1.mock.calls[0]?.[1]).toMatchObject({
      deviceName: 'Desk PC',
      appVersion: '0.2.1',
    });
  });
});

describe('downloadBackupDocument', () => {
  it('attaches the anchor, triggers download under the dated filename, and defers URL revocation for iOS Safari', async () => {
    vi.useFakeTimers();
    try {
      const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:backup-url');
      const revokeObjectURL = vi.fn<(...args: never[]) => unknown>();
      vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL, revokeObjectURL }));
      let connectedDuringClick = false;
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        connectedDuringClick = this.isConnected;
      });
      const value = doc();

      downloadBackupDocument(value);

      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0]![0];
      expect(blob.type).toBe('application/json');
      await expect(blob.text()).resolves.toBe(serializeBackupDocument(value));
      expect(click).toHaveBeenCalledTimes(1);
      expect(connectedDuringClick).toBe(true);
      const anchor = click.mock.instances[0] as HTMLAnchorElement;
      expect(anchor.isConnected).toBe(false);
      expect(anchor.download).toBe('mangaverse-backup-2026-12-13.json');
      expect(anchor.href).toContain('blob:backup-url');
      // Must not revoke synchronously before iOS Safari starts the blob download.
      expect(revokeObjectURL).not.toHaveBeenCalled();

      vi.advanceTimersByTime(60_000);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:backup-url');
    } finally {
      vi.useRealTimers();
    }
  });

  it('without a document it returns silently', () => {
    vi.stubGlobal('document', undefined);
    expect(() => downloadBackupDocument(doc())).not.toThrow();
  });
});
