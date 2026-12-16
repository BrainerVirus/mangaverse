// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import linguiConfig from '../../../lingui.config.js';
import { SUPPORTED_LOCALES, type SupportedLocale } from '../locale.js';

type Catalog = ReadonlyMap<string, string>;

function readCatalog(locale: string): Catalog {
  const text = readFileSync(
    new URL(`../../../locales/${locale}/messages.po`, import.meta.url),
    'utf8',
  );
  const entries = new Map<string, string>();
  for (const block of text.split(/\n{2,}/)) {
    const id = /^msgid "(.*)"$/m.exec(block)?.[1];
    const str = /^msgstr "(.*)"$/m.exec(block)?.[1];
    if (id && str !== undefined) entries.set(id, JSON.parse(`"${str}"`) as string);
  }
  return entries;
}

/** Top-level ICU argument names (`{name}`, `{n, plural, …}`); plural branch bodies are skipped. */
function argumentNames(message: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  for (let index = 0; index < message.length; index++) {
    const char = message[index];
    if (char === '{') {
      const argument = /^\{\s*([\w.]+)\s*[,}]/.exec(message.slice(index));
      // A branch body opens after a standalone category word (`one {`, `other {`); the
      // word boundary keeps placeholders after words like "Selecione" or "revisione".
      const branch = /(?:^|[^\w])(=\d+|zero|one|two|few|many|other)\s*$/.test(
        message.slice(0, index),
      );
      if (argument?.[1] !== undefined && !branch) names.add(argument[1]);
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth < 0) throw new Error(`Unbalanced braces in ${message}`);
    }
  }
  if (depth !== 0) throw new Error(`Unbalanced braces in ${message}`);
  return [...names].sort();
}

// Vitest needs literal dynamic imports so Vite can transform every catalog through the
// Lingui loader; this map mirrors the lazy production loader in runtime.ts.
const CATALOG_LOADERS: Record<
  SupportedLocale,
  () => Promise<{ messages: Record<string, string> }>
> = {
  en: () => import('../../../locales/en/messages.po'),
  es: () => import('../../../locales/es/messages.po'),
  'pt-BR': () => import('../../../locales/pt-BR/messages.po'),
  fr: () => import('../../../locales/fr/messages.po'),
  de: () => import('../../../locales/de/messages.po'),
  it: () => import('../../../locales/it/messages.po'),
};

const en = readCatalog('en');
const pseudo = readCatalog('en-XA');

describe('catalog parity', () => {
  it('wires every real locale into Lingui config and keeps en-XA as the pseudo-locale', () => {
    expect(linguiConfig.locales.filter((locale) => locale !== 'en-XA')).toEqual([
      ...SUPPORTED_LOCALES,
    ]);
    expect(linguiConfig.locales).toContain('en-XA');
    expect(linguiConfig.pseudoLocale).toMatchObject({ locale: 'en-XA' });
    expect(en.size).toBeGreaterThan(0);
  });

  it('keeps one id set across the source, every real locale and the pseudo-locale', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect([...readCatalog(locale).keys()].sort()).toEqual([...en.keys()].sort());
    }
    expect([...pseudo.keys()].sort()).toEqual([...en.keys()].sort());
  });

  for (const locale of SUPPORTED_LOCALES) {
    it(`translates every ${locale} message with the source placeholders and plural categories`, () => {
      const catalog = readCatalog(locale);
      const untranslated = [...catalog].filter(([, message]) => message === '').map(([id]) => id);
      expect(untranslated).toEqual([]);
      const placeholderMismatches = [...en]
        .filter(
          ([id, source]) =>
            argumentNames(catalog.get(id) ?? '').join() !== argumentNames(source).join(),
        )
        .map(([id]) => id);
      expect(placeholderMismatches).toEqual([]);
      // Every plural keeps `other`; languages with a `one` CLDR category keep the source's
      // `one` branch beside it (the source only uses one/other, and one message is other-only).
      const needsOne = new Intl.PluralRules(locale)
        .resolvedOptions()
        .pluralCategories.includes('one');
      const pluralGaps = [...en]
        .filter(([, source]) => /,\s*plural\s*,/.test(source))
        .filter(([id, source]) => {
          const translated = catalog.get(id) ?? '';
          if (!/,\s*plural\s*,/.test(translated) || !/\bother\s*\{/.test(translated)) return true;
          return needsOne && /\bone\s*\{/.test(source) && !/\bone\s*\{/.test(translated);
        })
        .map(([id]) => id);
      expect(pluralGaps).toEqual([]);
    });

    it(`compiles the ${locale} catalog through the Lingui loader`, async () => {
      const { messages } = await CATALOG_LOADERS[locale]();
      expect(Object.keys(messages)).toHaveLength(en.size);
    });
  }
});
