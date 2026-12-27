/** Invented sources for the shop's tests and stories, one for each state in spec 7.3. */
import type { StoreSource } from '../../model/store-source.js';

const BROKEN_SINCE = '2027-02-14T12:00:00.000Z';

export function shopSource(overrides: Partial<StoreSource> = {}): StoreSource {
  const origin = overrides.origin ?? 'catalog';
  const state = overrides.state ?? { kind: 'available' };
  const verified =
    overrides.verified ??
    (origin === 'catalog' &&
      !(state.kind === 'stopped' && (state.reason === 'revoked' || state.reason === 'held')));
  const platforms =
    overrides.platforms !== undefined
      ? overrides.platforms
      : state.kind === 'desktop-only'
        ? (['desktop'] as const)
        : origin === 'local' || origin === 'external'
          ? null
          : (['desktop', 'web'] as const);
  return {
    id: 'tinta',
    name: 'Librería Tinta',
    origin,
    verified,
    kind: 'manga',
    languages: ['es', 'en'],
    adult: false,
    draft: false,
    isNew: false,
    version: '1.1.0',
    installedVersion: null,
    state,
    notRespondingSince: null,
    pitch: null,
    description: null,
    releaseNotes: null,
    palette: { sky: '#c8261b', glow: '#ffb648', light: '#fff3d6', mid: '#7c1414', ink: '#1c0605' },
    platforms,
    ...overrides,
  };
}

const kumo: Partial<StoreSource> = {
  id: 'kumo',
  name: 'Kumo Scans',
  kind: 'manhwa',
  languages: ['es'],
  installedVersion: '1.2.0',
  palette: { sky: '#0b1030', glow: '#39508f', light: '#f4f1d0', mid: '#1c2a5c', ink: '#050818' },
};
const hoshi: Partial<StoreSource> = {
  id: 'hoshi',
  name: 'Hoshi Reader',
  languages: ['en'],
  installedVersion: '1.3.0',
  palette: { sky: '#2b2f77', glow: '#ff7aa8', light: '#fff0f4', mid: '#4b2a7a', ink: '#130b2b' },
};
const faro: Partial<StoreSource> = {
  id: 'faro',
  name: 'Faro Comics',
  kind: 'comic',
  languages: ['en'],
  installedVersion: '1.0.2',
  palette: { sky: '#bcd9e8', glow: '#f6f3ea', light: '#ff7b54', mid: '#6b93ab', ink: '#1c2f3d' },
};

export const SHOP_STATES = {
  available: shopSource(),
  installed: shopSource({ ...kumo, state: { kind: 'installed' } }),
  update: shopSource({
    ...hoshi,
    state: { kind: 'update', version: '1.4.0', needsReview: false },
  }),
  updateToReview: shopSource({
    ...hoshi,
    state: { kind: 'update', version: '1.4.0', needsReview: true },
  }),
  notResponding: shopSource({
    ...faro,
    state: { kind: 'not-responding' },
    notRespondingSince: BROKEN_SINCE,
  }),
  updateWhileBroken: shopSource({
    ...faro,
    state: { kind: 'update', version: '1.1.0', needsReview: false },
    notRespondingSince: BROKEN_SINCE,
  }),
  paused: shopSource({
    ...faro,
    state: {
      kind: 'paused',
      reason: 'The site is moving to a new address. We will open again when its pages load well.',
    },
  }),
  desktopOnly: shopSource({
    id: 'volga',
    name: 'Volga Read',
    languages: ['ru'],
    state: { kind: 'desktop-only' },
    palette: { sky: '#181c22', glow: '#7d95a8', light: '#e9f3fa', mid: '#38444f', ink: '#0a0d11' },
  }),
  needsRefresh: shopSource({ ...kumo, state: { kind: 'needs-refresh' } }),
  needsAppUpdate: shopSource({
    id: 'nubetoons',
    name: 'Nube Toons',
    kind: 'webtoon',
    languages: ['es'],
    state: { kind: 'needs-app-update', minVersion: '1.4.0' },
    palette: { sky: '#06283d', glow: '#47b5c4', light: '#f7f3d7', mid: '#0f5c78', ink: '#03141f' },
  }),
  adult: shopSource({
    id: 'medianoche',
    name: 'Medianoche',
    kind: 'manhwa',
    adult: true,
    palette: { sky: '#1c0a18', glow: '#8a1f45', light: '#ffd0d8', mid: '#4a1230', ink: '#0d0409' },
  }),
  adultPaused: shopSource({
    id: 'medianoche',
    name: 'Medianoche',
    kind: 'manhwa',
    adult: true,
    installedVersion: '1.0.0',
    state: { kind: 'paused', reason: 'Under repair.' },
  }),
  draft: shopSource({ id: 'papelvivo', name: 'Papel Vivo', draft: true, palette: null }),
  local: shopSource({
    id: 'my-recipe',
    name: 'My recipe',
    origin: 'local',
    kind: null,
    installedVersion: '0.1.0',
    state: { kind: 'installed' },
    palette: null,
  }),
  localHeld: shopSource({
    id: 'my-recipe',
    name: 'My recipe',
    origin: 'local',
    kind: null,
    installedVersion: '0.1.0',
    state: { kind: 'stopped', reason: 'held' },
    palette: null,
  }),
  external: shopSource({
    id: 'somewhere',
    name: 'Somewhere Else',
    origin: 'external',
    kind: null,
    installedVersion: '2.0.0',
    state: { kind: 'installed' },
    palette: null,
  }),
  revoked: shopSource({ ...kumo, state: { kind: 'stopped', reason: 'revoked' } }),
  disabled: shopSource({ ...kumo, state: { kind: 'stopped', reason: 'disabled' } }),
  bundled: shopSource({
    id: 'mangadex',
    name: 'MangaDex',
    origin: 'bundled',
    adult: true,
    languages: ['en', 'ja', 'ko', 'zh', 'zh-HK', 'es', 'es-419'],
    installedVersion: '1.0.0',
    state: { kind: 'installed' },
    palette: null,
  }),
} satisfies Record<string, StoreSource>;
