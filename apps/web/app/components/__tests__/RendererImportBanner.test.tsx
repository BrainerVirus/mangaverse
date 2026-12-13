/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createAppError, err, ok } from '@app/shared';
import type * as RendererDataImportModule from '../../lib/renderer-data-import.js';

const mocks = vi.hoisted(() => ({
  retry: vi.fn<() => void>(),
  exportOldRendererData: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('../../providers/local-db-provider.js', () => ({
  useLocalDbRetry: () => mocks.retry,
}));

vi.mock('../../lib/renderer-data-import.js', async (importOriginal) => {
  const actual = await importOriginal<typeof RendererDataImportModule>();
  return { ...actual, exportOldRendererData: mocks.exportOldRendererData };
});

import { RendererImportBanner } from '../RendererImportBanner.js';
import { runRendererDataImport, resetRendererImportState } from '../../lib/renderer-data-import.js';
import { notify } from '@app/design-system';

function failingDeps() {
  return {
    markerState: async () =>
      err(createAppError({ code: 'marker.read', message: 'marker unreadable' })),
    recordComplete: async () => ok(undefined),
    blobs: {
      listKeys: async () => [],
      readBlob: async () => undefined,
      putBlob: async () => ok(''),
      verifyBlob: async () => ok(undefined),
      sha256: async () => 'x',
    },
    listStoredKeys: async () => ok([]),
    snapshot: null,
    openHost: async () => ok({ imported: null }),
    rewritePointers: async () => 0,
  } as never;
}

async function driveToFailed() {
  await runRendererDataImport(failingDeps());
}

beforeEach(() => {
  mocks.retry.mockReset();
  mocks.exportOldRendererData.mockReset();
});

afterEach(() => {
  cleanup();
  resetRendererImportState();
  vi.restoreAllMocks();
});

describe('RendererImportBanner', () => {
  it('renders nothing while no import has failed', () => {
    const { container } = render(<RendererImportBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the failure with its message once the import fails', async () => {
    await driveToFailed();
    render(<RendererImportBanner />);

    expect(screen.getByText('Could not import your existing data')).toBeVisible();
    expect(screen.getByText(/marker unreadable/)).toBeVisible();
    expect(screen.getByText(/Your old data is untouched/)).toBeVisible();
  });

  it('retry resets the banner state and asks the local db to retry', async () => {
    await driveToFailed();
    render(<RendererImportBanner />);

    fireEvent.click(screen.getByRole('button', { name: 'Retry import' }));

    expect(mocks.retry).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByText('Could not import your existing data')).toBeNull(),
    );
  });

  it('a successful export confirms and re-enables the button', async () => {
    await driveToFailed();
    mocks.exportOldRendererData.mockResolvedValue(ok('/tmp/old.json'));
    const success = vi.spyOn(notify, 'success').mockImplementation(() => undefined);
    render(<RendererImportBanner />);

    fireEvent.click(screen.getByRole('button', { name: 'Export old data' }));

    await waitFor(() => expect(success).toHaveBeenCalledWith('Exported the old local data.'));
    expect(screen.getByRole('button', { name: 'Export old data' })).toBeEnabled();
  });

  it('while exporting, the button shows the busy label and cannot re-fire', async () => {
    await driveToFailed();
    let release!: (value: unknown) => void;
    const gate = new Promise<unknown>((resolve) => (release = resolve));
    mocks.exportOldRendererData.mockImplementation(() => gate as never);
    vi.spyOn(notify, 'success').mockImplementation(() => undefined);
    render(<RendererImportBanner />);

    fireEvent.click(screen.getByRole('button', { name: 'Export old data' }));
    const busy = await screen.findByRole('button', { name: 'Exporting…' });
    expect(busy).toBeDisabled();
    fireEvent.click(busy);
    expect(mocks.exportOldRendererData).toHaveBeenCalledTimes(1);

    release(ok('/tmp/old.json'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Export old data' })).toBeEnabled(),
    );
  });

  it('an export that saves nothing stays silent (no success notice)', async () => {
    await driveToFailed();
    mocks.exportOldRendererData.mockResolvedValue(ok(undefined));
    const success = vi.spyOn(notify, 'success').mockImplementation(() => undefined);
    const failure = vi.spyOn(notify, 'failure').mockImplementation(() => undefined);
    render(<RendererImportBanner />);

    fireEvent.click(screen.getByRole('button', { name: 'Export old data' }));
    await waitFor(() => expect(mocks.exportOldRendererData).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(success).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
  });

  it('a failed export result surfaces its plain message through the failure notice', async () => {
    await driveToFailed();
    mocks.exportOldRendererData.mockResolvedValue(
      err(createAppError({ code: 'platform.save', message: 'disk gone' })),
    );
    const failure = vi.spyOn(notify, 'failure').mockImplementation(() => undefined);
    render(<RendererImportBanner />);

    fireEvent.click(screen.getByRole('button', { name: 'Export old data' }));

    await waitFor(() =>
      expect(failure).toHaveBeenCalledWith({
        key: 'renderer-import.export',
        message: 'disk gone',
      }),
    );
    expect(screen.getByRole('button', { name: 'Export old data' })).toBeEnabled();
  });

  it('a rejecting export falls back to the generic export failure copy', async () => {
    await driveToFailed();
    mocks.exportOldRendererData.mockRejectedValue(new Error('unexpected'));
    const failure = vi.spyOn(notify, 'failure').mockImplementation(() => undefined);
    render(<RendererImportBanner />);

    fireEvent.click(screen.getByRole('button', { name: 'Export old data' }));

    await waitFor(() =>
      expect(failure).toHaveBeenCalledWith({
        key: 'renderer-import.export',
        message: 'The old data could not be exported.',
      }),
    );
  });
});
