import { describe, expect, it } from 'vitest';
import { appVersionArgument, readAppVersionArgument } from './app-version-argument.js';

describe('app version argument', () => {
  it('round-trips a version among other renderer arguments', () => {
    const argv = ['electron', '--type=renderer', appVersionArgument('0.2.2-nightly.20261222.41')];
    expect(readAppVersionArgument(argv)).toBe('0.2.2-nightly.20261222.41');
  });

  it('reports a missing or empty version as unknown', () => {
    expect(readAppVersionArgument(['electron'])).toBeUndefined();
    expect(readAppVersionArgument([appVersionArgument('')])).toBeUndefined();
  });
});
