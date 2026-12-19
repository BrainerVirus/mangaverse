// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('@app/cache', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@app/cache')),
  useCoverCacheContext: () => null,
  usePageObjectUrl: () => ({
    src: undefined,
    failed: true,
    failure: undefined,
    retry: () => {},
    reportLoaded: () => {},
    reportFailed: () => {},
  }),
}));

import { CachedPageImage } from './CachedPageImage.js';

afterEach(cleanup);

describe('CachedPageImage failure (stage panel)', () => {
  it('Given a failed page, Then Retry is the white filled stage button and Skip and Back are stage-toned 44px targets', () => {
    render(
      <CachedPageImage
        providerId="p"
        mangaId="m"
        chapterId="c"
        pageIndex={0}
        remoteUrl="https://example.test/1.png"
        onSkip={() => {}}
        onBack={() => {}}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert.innerHTML).not.toMatch(/bg-background|bg-primary|text-foreground"/);
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveClass('bg-stage-selected', 'h-11');
    expect(screen.getByRole('button', { name: 'Skip page' })).toHaveClass('border', 'h-11');
    expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('h-11');
    expect(alert.querySelector('svg')).not.toBeNull();
  });
});
