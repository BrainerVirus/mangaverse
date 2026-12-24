import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as DesignSystem from '@app/design-system';

const mocks = vi.hoisted(() => ({
  success: vi.fn<(message: string) => void>(),
  failure: vi.fn<(input: { key: string; message: string }) => void>(),
}));

vi.mock('@app/design-system', async (importOriginal) => ({
  ...(await importOriginal<typeof DesignSystem>()),
  notify: { success: mocks.success, failure: mocks.failure },
}));

import { shareTitle } from '../share-title.js';

const INPUT = { title: 'Kuro', url: 'https://mangadex.org/title/r-1' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('shareTitle', () => {
  it('Given a share sheet, When it is closed, Then nothing is reported; when it fails, Then it is', async () => {
    const share = vi
      .fn<(data: ShareData) => Promise<void>>()
      .mockRejectedValueOnce(new DOMException('closed', 'AbortError'))
      .mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    vi.stubGlobal('navigator', { share });
    shareTitle(INPUT);
    await vi.waitFor(() => expect(share).toHaveBeenCalledWith(INPUT));
    await new Promise((resolve) => setTimeout(resolve));
    expect(mocks.failure).not.toHaveBeenCalled();
    shareTitle(INPUT);
    await vi.waitFor(() => expect(mocks.failure).toHaveBeenCalledOnce());
  });

  it('Given no share sheet, Then the link is copied and the reader is told', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    shareTitle(INPUT);
    await vi.waitFor(() => expect(mocks.success).toHaveBeenCalledWith('Link copied'));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(INPUT.url);
  });

  it('Given neither, Then it says it could not share', () => {
    vi.stubGlobal('navigator', {});
    shareTitle(INPUT);
    expect(mocks.failure).toHaveBeenCalledOnce();
  });
});
