/** What a shop front shows for each state of its source (provider store spec 7.3). */
import type { StoreSource } from '../../model/store-source.js';

export type ShopSign =
  | 'not-responding'
  | 'paused'
  | 'desktop-only'
  | 'needs-refresh'
  | 'needs-app-update'
  | 'revoked'
  | 'held'
  | 'disabled';

export type ShopPlaque = 'bundled' | 'draft' | 'local' | 'external';
type ShopPlatform = 'web-and-desktop';

interface ShopLook {
  /** Lights on and the theme pet at the door: the source works on this device. */
  readonly open: boolean;
  readonly shuttered: boolean;
  /** On the shutter when it is down, else at the door. */
  readonly sign: ShopSign | null;
  /** Calm platform badge for healthy dual-platform shops; never crowds warning signs. */
  readonly platform: ShopPlatform | null;
  readonly parcel: { readonly version: string; readonly needsReview: boolean } | null;
  readonly plaque: ShopPlaque | null;
  readonly curtain: boolean;
}

function selectSign({ state, notRespondingSince }: StoreSource): ShopSign | null {
  if (state.kind === 'stopped') return state.reason;
  if (state.kind === 'paused' || state.kind === 'desktop-only') return state.kind;
  if (state.kind === 'needs-app-update' || state.kind === 'needs-refresh') return state.kind;
  // An update can hide that the source is broken, so the parcel then waits at the shutter.
  return state.kind === 'not-responding' || notRespondingSince !== null ? 'not-responding' : null;
}

function selectPlatform(source: StoreSource, sign: ShopSign | null): ShopPlatform | null {
  if (sign !== null || source.platforms === null) return null;
  return source.platforms.includes('web') && source.platforms.includes('desktop')
    ? 'web-and-desktop'
    : null;
}

function selectPlaque({ origin, draft }: StoreSource): ShopPlaque | null {
  if (origin === 'catalog') return draft ? 'draft' : null;
  return origin;
}

export function selectShopLook(source: StoreSource): ShopLook {
  const { state, origin } = source;
  const sign = selectSign(source);
  return {
    open: sign === null && state.kind !== 'available',
    shuttered: sign === 'paused' || sign === 'not-responding',
    sign,
    platform: selectPlatform(source, sign),
    parcel:
      state.kind === 'update' ? { version: state.version, needsReview: state.needsReview } : null,
    plaque: selectPlaque(source),
    // MangaDex carries the adult flag but filters its own titles, so it wears no curtain.
    curtain: source.adult && origin !== 'bundled',
  };
}

/** Language codes as the signs show them. Regional variants share one. */
export function languageCodes(languages: readonly string[]): string[] {
  return [...new Set(languages.map((tag) => tag.split('-')[0] ?? tag))]
    .filter((code) => code !== 'und')
    .map((code) => code.toUpperCase());
}
