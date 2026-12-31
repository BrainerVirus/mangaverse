/**
 * @vitest-environment jsdom
 */
import { afterEach, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LocaleScope } from '@/i18n/LocaleScope';
import { CoverSpaceField } from './CoverSpaceField.js';

const MB = 1024 * 1024;
const onChange = vi.fn<(bytes: number) => void>();
const field = (megabytes: number) => (
  <LocaleScope>
    <CoverSpaceField
      bytes={megabytes * MB}
      usedBytes={undefined}
      onChange={onChange}
      onInteractionEnd={undefined}
      onRetry={undefined}
    />
  </LocaleScope>
);

afterEach(cleanup);

it('When a size is chosen, Then it shows from then on, and a size that comes back later still wins', () => {
  const { rerender } = render(field(500));
  const slider = screen.getByRole('slider', { name: 'Space for covers and pages' });
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  fireEvent.keyUp(slider, { key: 'ArrowRight' });
  expect(onChange).toHaveBeenCalledExactlyOnceWith(1024 * MB);
  // The saved size has not arrived yet: the old one must not flash.
  expect(slider).toHaveAttribute('aria-valuetext', '1 GB');
  rerender(field(1024));
  expect(slider).toHaveAttribute('aria-valuetext', '1 GB');
  // The save failed and the old size is read again.
  rerender(field(500));
  expect(slider).toHaveAttribute('aria-valuetext', '500 MB');
});
