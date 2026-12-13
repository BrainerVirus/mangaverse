// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { detectWebCapabilities } from '@app/platform';
import { createWebPlatformAdapter } from '@app/platform';

import {
  DiagnosticsPage,
  createAppPlatformAdapter,
  fetchDiagnosticsReport,
  formatDiagnosticsReport,
  formatStorageBytes,
} from './index.js';

describe('diagnostics exports', () => {
  it('exports the diagnostics feature surface', () => {
    expect(typeof DiagnosticsPage).toBe('function');
    expect(typeof fetchDiagnosticsReport).toBe('function');
    expect(typeof formatDiagnosticsReport).toBe('function');
    expect(typeof createAppPlatformAdapter).toBe('function');
  });
});

describe('formatStorageBytes', () => {
  it('formats byte values', () => {
    expect(formatStorageBytes(512)).toBe('512 B');
    expect(formatStorageBytes(2048)).toBe('2.0 KB');
    expect(formatStorageBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  it('reports unknown for undefined and NaN instead of NaN units', () => {
    expect(formatStorageBytes(undefined)).toBe('unknown');
    expect(formatStorageBytes(Number.NaN)).toBe('unknown');
  });

  it('formats the boundaries of each unit', () => {
    expect(formatStorageBytes(0)).toBe('0 B');
    expect(formatStorageBytes(1023)).toBe('1023 B');
    expect(formatStorageBytes(1024)).toBe('1.0 KB');
    expect(formatStorageBytes(1536)).toBe('1.5 KB');
    expect(formatStorageBytes(10 * 1024)).toBe('10 KB');
    expect(formatStorageBytes(1024 * 1024 * 1024)).toBe('1.0 GB');
    expect(formatStorageBytes(2 * 1024 ** 4)).toBe('2.0 TB');
    // Beyond TB the unit stays TB (the index is capped) with a plain number.
    expect(formatStorageBytes(1024 ** 5)).toBe('1024 TB');
  });
});

describe('formatDiagnosticsReport', () => {
  it('includes core sections', () => {
    const report = {
      generatedAt: '2026-05-23T00:00:00.000Z',
      appName: 'MangaVerse',
      appVersion: '0.0.1',
      runtime: 'web' as const,
      capabilities: detectWebCapabilities(),
      platformSnapshot: { platform: 'test-agent' },
      storageEstimate: { quota: 1024, usage: 256, persisted: false },
      localService: null,
      localData: {
        libraryEntryCount: 2,
        mangaIdentityCount: 2,
        installedExtensionCount: 1,
        enabledExtensionCount: 1,
        brokenExtensionCount: 0,
        categoryCount: 0,
        providerSettingsCount: 1,
        extensionLogCount: 3,
        extensionErrorLogCount: 1,
      },
      localDatabaseReady: true,
    };

    const text = formatDiagnosticsReport(report);
    expect(text).toContain('MangaVerse diagnostics');
    expect(text).toContain('libraryEntries: 2');
    expect(text).toContain('runtime: web');
    expect(text).toContain('extensionLogs: 3');
    expect(text).toContain('extensionErrorLogs: 1');
  });

  it('with no snapshot fields, unavailable storage and no local data or service', () => {
    const text = formatDiagnosticsReport({
      generatedAt: '2026-05-23T00:00:00.000Z',
      appName: 'MangaVerse',
      appVersion: '0.0.1',
      runtime: 'web' as const,
      capabilities: detectWebCapabilities(),
      platformSnapshot: { platform: undefined, other: null } as never,
      storageEstimate: null,
      localService: null,
      localData: null,
      localDatabaseReady: false,
    });

    expect(text).toContain('  (no platform snapshot fields)');
    expect(text).toContain('Storage\n  unavailable');
    expect(text).toContain('ready: no');
    expect(text).not.toContain('libraryEntries');
    expect(text).not.toContain('Local service');
  });

  it('renders object snapshot values as JSON and a running local service with fallbacks', () => {
    const text = formatDiagnosticsReport({
      generatedAt: '2026-05-23T00:00:00.000Z',
      appName: 'MangaVerse',
      appVersion: '0.0.1',
      runtime: 'web' as const,
      capabilities: detectWebCapabilities(),
      platformSnapshot: { platform: 'agent', screen: { width: 800, height: 600 } } as never,
      storageEstimate: { quota: undefined, usage: 2048, persisted: true },
      localService: { running: true, host: '127.0.0.1', port: 8787 } as never,
      localData: null,
      localDatabaseReady: true,
    });

    expect(text).toContain('screen: {"width":800,"height":600}');
    expect(text).toContain('quota: unknown');
    expect(text).toContain('usage: 2.0 KB');
    expect(text).toContain('persisted: yes');
    expect(text).toContain('Local service\n  running: yes\n  host: 127.0.0.1\n  port: 8787');
  });

  it('a stopped local service without host or port reads n/a', () => {
    const text = formatDiagnosticsReport({
      generatedAt: '2026-05-23T00:00:00.000Z',
      appName: 'MangaVerse',
      appVersion: '0.0.1',
      runtime: 'web' as const,
      capabilities: detectWebCapabilities(),
      platformSnapshot: {},
      storageEstimate: null,
      localService: { running: false, host: null, port: null } as never,
      localData: null,
      localDatabaseReady: false,
    });

    expect(text).toContain('running: no');
    expect(text).toContain('host: n/a');
    expect(text).toContain('port: n/a');
  });

  it('capability flags render sorted with yes/no, without the runtime field', () => {
    const text = formatDiagnosticsReport({
      generatedAt: '2026-05-23T00:00:00.000Z',
      appName: 'MangaVerse',
      appVersion: '0.0.1',
      runtime: 'electron' as const,
      capabilities: {
        runtime: 'electron',
        webWorkers: true,
        opfs: false,
        indexedDb: true,
      } as never,
      platformSnapshot: {},
      storageEstimate: null,
      localService: null,
      localData: null,
      localDatabaseReady: false,
    });

    const capabilitiesSection = text.split('Capabilities\n')[1]?.split('\n\n')[0];
    expect(capabilitiesSection).toContain('indexedDb: yes');
    expect(capabilitiesSection).toContain('opfs: no');
    expect(capabilitiesSection).not.toContain('runtime:');
  });
});

describe('fetchDiagnosticsReport', () => {
  it('collects platform data without a database connection', async () => {
    const adapter = createWebPlatformAdapter();
    const capabilities = detectWebCapabilities();

    const report = await fetchDiagnosticsReport({
      adapter,
      capabilities,
      db: null,
    });

    expect(report.localDatabaseReady).toBe(false);
    expect(report.localData).toBeNull();
    expect(report.appName).toBe('MangaVerse');
    expect(report.capabilities).toEqual(capabilities);
  });
});

describe('createAppPlatformAdapter', () => {
  it('returns a web adapter when desktop bridge is absent', () => {
    const adapter = createAppPlatformAdapter();
    expect(typeof adapter.diagnostics.getSnapshot).toBe('function');
  });
});
