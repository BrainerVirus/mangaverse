import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { UNKNOWN_LANGUAGE_TAG } from '@app/shared';

import { formatters } from '@/i18n/formatters.js';
import { languageDisplayName } from '@/lib/language-options.js';

import type { StoreSource } from '../../model/store-source.js';
import { KIND_LABELS } from '../store-labels.js';
import { languageCodes, selectShopLook, type ShopPlaque, type ShopSign } from './shop-look.js';

/** Languages spoken by name; a longer list is read as a count. */
const MAX_NAMED_LANGUAGES = 3;

interface ShopCopy {
  readonly sign: string | null;
  /** The line under the sign: since when, or the owner's reason. */
  readonly detail: string | null;
  readonly plaque: string | null;
  /** Calm platform badge for healthy dual-platform shops, e.g. "Web & Desktop". */
  readonly platform: string | null;
  readonly kind: string | null;
  readonly languages: string | null;
  /** The languages as codes, or a count of many: "ES · EN". */
  readonly codes: string | null;
  /** Installed, not installed, or the update that waits. */
  readonly install: string;
  /** The shop's whole accessible name; the drawing itself is hidden. */
  readonly label: string;
}

/** Everything a shop says, painted on its signs and read out by a screen reader. */
export function useShopCopy(source: StoreSource): ShopCopy {
  const { t, i18n } = useLingui();
  const look = selectShopLook(source);
  const { state } = source;

  const signText = (sign: ShopSign): string => {
    switch (sign) {
      case 'not-responding':
        return t({ id: 'store.shop.sign.notResponding', message: 'Not responding' });
      case 'paused':
        return t({ id: 'store.shop.sign.paused', message: 'Paused' });
      case 'desktop-only':
        return t({ id: 'store.shop.sign.desktopOnly', message: 'Desktop only' });
      case 'needs-refresh':
        return t({ id: 'store.shop.sign.needsRefresh', message: 'Needs a refresh' });
      case 'needs-app-update':
        return t({ id: 'store.shop.sign.needsAppUpdate', message: 'Needs a newer app' });
      case 'revoked':
        return t({ id: 'store.shop.sign.revoked', message: 'Blocked' });
      case 'held':
        return t({ id: 'store.shop.sign.held', message: 'On hold' });
      case 'disabled':
        return t({ id: 'store.shop.sign.disabled', message: 'Turned off' });
    }
  };
  const plaqueText = (plaque: ShopPlaque): string => {
    switch (plaque) {
      case 'bundled':
        return t({ id: 'store.shop.plaque.bundled', message: 'Comes with the app' });
      case 'draft':
        return t({ id: 'store.shop.plaque.draft', message: 'Draft' });
      case 'local':
        return t({ id: 'store.shop.plaque.local', message: 'Yours · unsigned' });
      case 'external':
        return t({ id: 'store.shop.plaque.external', message: 'Not from MangaVerse' });
    }
  };
  const languagesText = (): string | null => {
    const known = source.languages.filter((tag) => tag !== UNKNOWN_LANGUAGE_TAG);
    if (known.length === 0) return null;
    if (known.length <= MAX_NAMED_LANGUAGES) {
      return known.map((tag) => languageDisplayName(tag, i18n.locale, 'inline')).join(', ');
    }
    const count = known.length;
    return t({
      id: 'store.shop.languages',
      message: plural(count, { one: '# language', other: '# languages' }),
    });
  };
  const detailText = (): string | null => {
    if (state.kind === 'paused') return state.reason;
    if (look.sign !== 'not-responding' || source.notRespondingSince === null) return null;
    const date = formatters(i18n.locale).date.format(new Date(source.notRespondingSince));
    return t({
      id: 'store.shop.since',
      comment: 'Under "Not responding". {date} is a date such as "Feb 14, 2027".',
      message: `Since ${date}`,
    });
  };
  const installText = (): string => {
    if (state.kind === 'update') {
      const version = state.version;
      return state.needsReview
        ? t({ id: 'store.shop.updateToReview', message: `Update ${version} to review` })
        : t({ id: 'store.shop.updateReady', message: `Update ${version} ready` });
    }
    return look.open || source.installedVersion !== null
      ? t({ id: 'store.shop.installed', message: 'Installed' })
      : t({ id: 'store.shop.notInstalled', message: 'Not installed' });
  };

  const sign = look.sign === null ? null : signText(look.sign);
  const detail = detailText();
  const plaque = look.plaque === null ? null : plaqueText(look.plaque);
  const platform =
    look.platform === 'web-and-desktop'
      ? t({ id: 'store.shop.platform.webAndDesktop', message: 'Web & Desktop' })
      : null;
  const adult = look.curtain ? t({ id: 'store.shop.adult', message: 'Adults only' }) : null;
  const kind = source.kind === null ? null : i18n._(KIND_LABELS[source.kind]);
  const languages = languagesText();
  const known = languageCodes(source.languages);
  const codes =
    known.length === 0 ? null : known.length <= MAX_NAMED_LANGUAGES ? known.join(' · ') : languages;
  const install = installText();
  const label = [source.name, kind, languages, adult, plaque, install, platform, sign, detail]
    .filter((part) => part !== null)
    .join(', ');
  return { sign, detail, plaque, platform, kind, languages, codes, install, label };
}
