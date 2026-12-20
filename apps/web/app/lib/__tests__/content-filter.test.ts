import { afterEach, expect, it, vi } from 'vitest';
import { probeContentFilter } from '../content-filter.js';

afterEach(() => {
  vi.useRealTimers();
  document.querySelector('#filter-rule')?.remove();
});

it.each([
  ['', false],
  ['.ad-slot { display: none !important }', true],
  ['.ad-unit { visibility: hidden }', true],
  ['body > div { display: none }', false],
] as const)('given CSS %s, reports selective hiding: %s', (css, expected) => {
  vi.useFakeTimers();
  const report = vi.fn<(filtered: boolean) => void>();
  probeContentFilter(report);
  const style = document.createElement('style');
  style.id = 'filter-rule';
  style.textContent = css;
  document.head.append(style);
  vi.runAllTimers();
  expect(report).toHaveBeenCalledWith(expected);
  expect(document.querySelector('.ad-slot')).toBeNull();
});

it('cancels the pending check and removes both probes when leaving the shell', () => {
  vi.useFakeTimers();
  const report = vi.fn<(filtered: boolean) => void>();
  const before = document.body.childElementCount;
  const cancel = probeContentFilter(report);
  cancel();
  vi.runAllTimers();
  expect(report).not.toHaveBeenCalled();
  expect(document.body.childElementCount).toBe(before);
});
