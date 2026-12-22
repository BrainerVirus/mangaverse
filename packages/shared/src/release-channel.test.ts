import { describe, expect, it } from 'vitest';
import { releaseChannelOf } from './release-channel.js';

describe('releaseChannelOf', () => {
  it.each([
    ['0.2.2-nightly.20261222.41', 'nightly'],
    ['0.2.2', 'stable'],
    ['1.0.0-rc.1', 'stable'],
    ['0.2.2-nightly', 'stable'],
    ['', 'stable'],
  ])('reads %j as %s', (version, channel) => {
    expect(releaseChannelOf(version)).toBe(channel);
  });
});
