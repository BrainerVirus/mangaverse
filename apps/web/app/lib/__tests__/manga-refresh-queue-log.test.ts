// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  log: vi.fn<(...args: never[]) => void>(),
}));

vi.mock('../app-feedback.js', () => ({
  feedback: { log: mocks.log },
}));

import { logMangaRefreshFailure } from '../manga-refresh-queue.js';

beforeEach(() => {
  mocks.log.mockReset();
});

describe('logMangaRefreshFailure', () => {
  it('forwards the failure to the app feedback log under the queue source', async () => {
    const error = new Error('provider offline');

    logMangaRefreshFailure(error);
    await vi.waitFor(() => expect(mocks.log).toHaveBeenCalledTimes(1));
    expect(mocks.log).toHaveBeenCalledWith(error, 'manga refresh queue');
  });

  it('a logging failure is swallowed instead of surfacing from the queue', async () => {
    mocks.log.mockImplementation(() => {
      throw new Error('log store closed');
    });

    expect(() => logMangaRefreshFailure(new Error('boom'))).not.toThrow();
    // Let the dynamic import settle; a rejected chain would fail the run as unhandled.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(mocks.log).toHaveBeenCalledTimes(1);
  });
});
