// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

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
      const branch = /(=\d+|zero|one|two|few|many|other)\s*$/.test(message.slice(0, index));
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

const en = readCatalog('en');
const es = readCatalog('es');
const pseudo = readCatalog('en-XA');

it('keeps one id set across the source, Spanish and pseudo-locale catalogs', () => {
  expect([...es.keys()].sort()).toEqual([...en.keys()].sort());
  expect([...pseudo.keys()].sort()).toEqual([...en.keys()].sort());
});

it('translates every Spanish message with the source placeholders and plural categories', () => {
  const untranslated = [...es].filter(([, message]) => message === '').map(([id]) => id);
  expect(untranslated).toEqual([]);
  const placeholderMismatches = [...en]
    .filter(
      ([id, source]) => argumentNames(es.get(id) ?? '').join() !== argumentNames(source).join(),
    )
    .map(([id]) => id);
  expect(placeholderMismatches).toEqual([]);
  // Spanish needs at least `one` and `other`; `#` keeps the count in both.
  const pluralGaps = [...en]
    .filter(([, source]) => /,\s*plural\s*,/.test(source))
    .filter(([id]) => !/,\s*plural\s*,[^]*\bone\s*\{[^]*\bother\s*\{/.test(es.get(id) ?? ''))
    .map(([id]) => id);
  expect(pluralGaps).toEqual([]);
});

it('compiles the Spanish catalog through the Lingui loader', async () => {
  const { messages } = await import('../../../locales/es/messages.po');
  expect(Object.keys(messages)).toHaveLength(en.size);
});
