import { setupI18n, type Messages } from '@lingui/core';
import { messages } from '../../locales/en/messages.po';
import {
  direction,
  LOCALE_COOKIE,
  resolveLocale,
  type Locale,
  type SupportedLocale,
} from './locale.js';

// Only browser activation mutates this instance. Server renders always have the
// inline fallback; no request writes a visitor's settings into shared state.
export const i18n = setupI18n({ locale: 'en', messages: { en: messages } });

export function activeLocale() {
  return i18n.locale;
}

const localeListeners = new Set<() => void>();

/** Subscribe to active-locale changes (including system-driven activations). */
export function subscribeLocale(callback: () => void): () => void {
  localeListeners.add(callback);
  return () => {
    localeListeners.delete(callback);
  };
}

// One lazy dynamic import per real locale keeps every non-English catalog in its own
// chunk; the source catalog is already inlined as the fallback.
const CATALOG_LOADERS: Record<SupportedLocale, () => Promise<{ messages: Messages }>> = {
  en: async () => ({ messages }),
  es: () => import('../../locales/es/messages.po'),
  'pt-BR': () => import('../../locales/pt-BR/messages.po'),
  fr: () => import('../../locales/fr/messages.po'),
  de: () => import('../../locales/de/messages.po'),
  it: () => import('../../locales/it/messages.po'),
  id: () => import('../../locales/id/messages.po'),
  ja: () => import('../../locales/ja/messages.po'),
  'zh-Hans': () => import('../../locales/zh-Hans/messages.po'),
  ko: () => import('../../locales/ko/messages.po'),
};

async function catalog(locale: Locale) {
  if (locale === 'en-XA') {
    if (import.meta.env.DEV) return import('../../locales/en-XA/messages.po');
    return { messages };
  }
  return CATALOG_LOADERS[locale]();
}

let revision = 0;

export async function activateLocale(locale: Locale) {
  const request = ++revision;
  // A cold offline web start may not have cached this chunk yet.
  const loaded = await catalog(locale).catch(() => null);
  if (request !== revision) return;
  const resolved = loaded ? locale : 'en';
  document.documentElement.lang = resolved;
  document.documentElement.dir = direction(resolved);
  if (location.protocol !== 'app:' && resolved !== 'en-XA') {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${resolved}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  }
  if (resolved !== i18n.locale) {
    i18n.loadAndActivate({ locale: resolved, messages: loaded?.messages ?? messages });
    for (const listener of localeListeners) listener();
  }
}

export function followLocale(selection: string) {
  const update = () => void activateLocale(resolveLocale(selection, navigator.languages));
  update();
  if (selection === 'system') window.addEventListener('languagechange', update);
  return () => {
    revision++;
    window.removeEventListener('languagechange', update);
  };
}
