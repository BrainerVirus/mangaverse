// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { withLabelDefaults } from './label-defaults.js';

interface SampleLabels {
  readonly title: string;
  readonly retry: string;
  readonly pageOf: (value: number) => string;
}

const DEFAULTS: SampleLabels = {
  title: 'Title',
  retry: 'Retry',
  pageOf: (value) => `Page ${value}`,
};

const OTHER_DEFAULTS: SampleLabels = {
  ...DEFAULTS,
  title: 'Other title',
};

describe('withLabelDefaults', () => {
  it('returns the defaults singleton when no labels are supplied', () => {
    expect(withLabelDefaults(DEFAULTS, undefined)).toBe(DEFAULTS);
  });

  it('returns the same merged object for the same labels object identity', () => {
    const labels = { title: 'Título' };
    const first = withLabelDefaults(DEFAULTS, labels);
    const second = withLabelDefaults(DEFAULTS, labels);
    expect(first).toBe(second);
    expect(first).toEqual({ ...DEFAULTS, title: 'Título' });
    // A separate cache slot per defaults keeps call sites independent.
    expect(withLabelDefaults(OTHER_DEFAULTS, labels)).not.toBe(first);
    expect(withLabelDefaults(OTHER_DEFAULTS, labels).title).toBe('Título');
  });

  it('returns a new merged object when the labels object identity changes', () => {
    const first = withLabelDefaults(DEFAULTS, { title: 'Título' });
    const second = withLabelDefaults(DEFAULTS, { title: 'Título' });
    expect(first).not.toBe(second);
    expect(first).toEqual(second);
  });

  it('does not let an explicit undefined field clobber a default', () => {
    const merged = withLabelDefaults(DEFAULTS, { title: 'Título', retry: undefined });
    expect(merged.title).toBe('Título');
    expect(merged.retry).toBe('Retry');
    expect(merged.pageOf(3)).toBe('Page 3');
    expect(DEFAULTS.title).toBe('Title');
  });
});
