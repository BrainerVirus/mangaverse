/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PlatformCapabilities } from '@app/platform';
import { DiagnosticsPage } from './DiagnosticsPage.js';
import type { DiagnosticsReport } from '../types.js';

const CAPABILITIES = {
  runtime: 'web',
  webWorkers: true,
  opfs: false,
  indexedDb: true,
} as unknown as PlatformCapabilities;

function makeReport(overrides: Partial<DiagnosticsReport> = {}): DiagnosticsReport {
  return {
    generatedAt: '2026-05-23T00:00:00.000Z',
    appName: 'MangaVerse',
    appVersion: '0.0.1',
    runtime: 'web',
    capabilities: CAPABILITIES,
    platformSnapshot: {
      platform: 'test-agent',
      arch: 'arm64',
      userDataConfigured: true,
    } as DiagnosticsReport['platformSnapshot'],
    storageEstimate: { quota: 2048, usage: 512, persisted: true },
    localService: null,
    localData: {
      libraryEntryCount: 2,
      mangaIdentityCount: 3,
      installedExtensionCount: 4,
      enabledExtensionCount: 3,
      brokenExtensionCount: 1,
      categoryCount: 5,
      providerSettingsCount: 6,
      extensionLogCount: 7,
      extensionErrorLogCount: 8,
    },
    localDatabaseReady: true,
    ...overrides,
  };
}

function renderPage(props: Partial<Parameters<typeof DiagnosticsPage>[0]> = {}) {
  const onRefresh = vi.fn<() => void>();
  const onCopyReport = vi.fn<(text: string) => Promise<void>>(async () => undefined);
  render(
    <DiagnosticsPage
      isLoading={false}
      isError={false}
      report={makeReport()}
      capabilities={CAPABILITIES}
      onRefresh={onRefresh}
      onCopyReport={onCopyReport}
      {...props}
    />,
  );
  return { onRefresh, onCopyReport };
}

afterEach(() => {
  cleanup();
});

describe('DiagnosticsPage states', () => {
  it('error state replaces the whole page', () => {
    renderPage({ isError: true, report: null });

    expect(screen.getByText('Could not load diagnostics')).toBeVisible();
    expect(screen.getByText(/Local database or platform information is unavailable/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Refresh diagnostics' })).toBeNull();
  });

  it('loading state shows disabled actions and no report sections', () => {
    renderPage({ isLoading: true, report: null });

    expect(screen.getByRole('button', { name: 'Refresh diagnostics' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Copy report' })).toBeDisabled();
    expect(screen.queryByText('Library entries')).toBeNull();
  });

  it('a missing report without loading also reads as loading', () => {
    renderPage({ isLoading: false, report: null });

    expect(screen.getByRole('button', { name: 'Refresh diagnostics' })).toBeDisabled();
    expect(screen.queryByText('Library entries')).toBeNull();
  });
});

describe('DiagnosticsPage sections', () => {
  it('renders about, platform, capabilities, storage and database counts', () => {
    renderPage();

    // About
    expect(screen.getByText('MangaVerse')).toBeVisible();
    expect(screen.getByText('0.0.1')).toBeVisible();
    expect(screen.getByText('2026-05-23T00:00:00.000Z')).toBeVisible();
    // Platform (only defined rows)
    expect(screen.getByText('test-agent')).toBeVisible();
    expect(screen.getByText('arm64')).toBeVisible();
    expect(screen.getByText('configured')).toBeVisible();
    expect(screen.queryByText('Electron')).toBeNull();
    // Capabilities sorted with yes/no badges
    expect(screen.getByText('indexedDb')).toBeVisible();
    expect(screen.getByText('opfs')).toBeVisible();
    expect(screen.getByText('webWorkers')).toBeVisible();
    // Storage formatted
    expect(screen.getByText('2.0 KB')).toBeVisible();
    expect(screen.getByText('512 B')).toBeVisible();
    // Database counts
    expect(screen.getByText('Library entries')).toBeVisible();
    expect(screen.getByText('Broken extensions')).toBeVisible();
    expect(screen.getByText('Extension errors logged')).toBeVisible();
    // No local service on this runtime
    expect(screen.queryByText('Local service')).toBeNull();
  });

  it('platform rows render each defined field and the user-data negative', () => {
    renderPage({
      report: makeReport({
        platformSnapshot: {
          platform: 'agent',
          arch: 'x64',
          electronVersion: '31.0.0',
          chromeVersion: '126.0',
          nodeVersion: '20.0.0',
          userDataConfigured: false,
        } as DiagnosticsReport['platformSnapshot'],
      }),
    });

    expect(screen.getByText('31.0.0')).toBeVisible();
    expect(screen.getByText('126.0')).toBeVisible();
    expect(screen.getByText('20.0.0')).toBeVisible();
    expect(screen.getByText('not configured')).toBeVisible();
  });

  it('unavailable storage and database states explain themselves', () => {
    renderPage({
      report: makeReport({ storageEstimate: null, localDatabaseReady: false, localData: null }),
    });

    expect(screen.getByText('Storage estimates are not available on this runtime.')).toBeVisible();
    expect(screen.getByText('Database unavailable')).toBeVisible();
    expect(screen.getByText(/Local SQLite is not ready/)).toBeVisible();
    expect(screen.queryByText('Library entries')).toBeNull();
  });

  it('a ready flag without local data still reads as unavailable', () => {
    renderPage({ report: makeReport({ localData: null }) });

    expect(screen.getByText('Database unavailable')).toBeVisible();
  });

  it('a running local service shows host and port; a stopped one falls back to n/a', () => {
    const { unmount } = render(
      <DiagnosticsPage
        isLoading={false}
        isError={false}
        report={makeReport({
          localService: { running: true, host: '127.0.0.1', port: 8787 } as never,
        })}
        capabilities={CAPABILITIES}
        onRefresh={() => {}}
        onCopyReport={() => {}}
      />,
    );
    expect(screen.getByText('127.0.0.1')).toBeVisible();
    expect(screen.getByText('8787')).toBeVisible();
    unmount();

    renderPage({
      report: makeReport({ localService: { running: false, host: null, port: null } as never }),
    });
    expect(screen.getAllByText('n/a')).toHaveLength(2);
  });
});

describe('DiagnosticsPage actions', () => {
  it('refresh fires the callback and shows the refreshing label while busy', () => {
    const { onRefresh } = renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh diagnostics' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('refreshing disables the button with the busy label', () => {
    renderPage({ isRefreshing: true });

    expect(screen.getByRole('button', { name: 'Refreshing…' })).toBeDisabled();
  });

  it('copying hands over the formatted report and confirms', async () => {
    const { onCopyReport } = renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Copy report' }));

    await waitFor(() => expect(onCopyReport).toHaveBeenCalledTimes(1));
    const text = onCopyReport.mock.calls[0]?.[0] ?? '';
    expect(text).toContain('MangaVerse diagnostics');
    expect(text).toContain('generatedAt: 2026-05-23T00:00:00.000Z');
    expect(text).toContain('libraryEntries: 2');
    expect(await screen.findByText('Copied to clipboard')).toBeVisible();
  });

  it('a failed copy reports the failure instead of confirming', async () => {
    const { onCopyReport } = renderPage();
    onCopyReport.mockRejectedValue(new Error('clipboard denied'));

    fireEvent.click(screen.getByRole('button', { name: 'Copy report' }));

    expect(await screen.findByText('Could not copy report')).toBeVisible();
    expect(screen.queryByText('Copied to clipboard')).toBeNull();
  });
});
