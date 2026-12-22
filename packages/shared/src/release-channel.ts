export type ReleaseChannel = 'nightly' | 'stable';

/** The channel a published app version belongs to: nightlies are `X.Y.Z-nightly.<date>.<run>`. */
export function releaseChannelOf(version: string): ReleaseChannel {
  return version.includes('-nightly.') ? 'nightly' : 'stable';
}
