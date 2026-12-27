import { I18nProvider } from '@lingui/react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { StoreSource } from '../../model/store-source.js';
import { SUPPORTED_LOCALES } from '@/i18n/locale.js';
import { activateLocale, i18n } from '@/i18n/runtime.js';

import { Shop } from './Shop.js';
import { SHOP_STATES, shopSource } from './shop-fixtures.js';

function renderShop(source: StoreSource) {
  const onClick = vi.fn<() => void>();
  render(
    <I18nProvider i18n={i18n}>
      <Shop source={source} onClick={onClick} />
    </I18nProvider>,
  );
  return { shop: screen.getByRole('button'), onClick };
}

/** Text painted on the shop's signs, lines joined. */
function painted(shop: HTMLElement): string[] {
  return [...shop.querySelectorAll('text')].map((text) =>
    [...text.querySelectorAll('tspan')].map((line) => line.textContent).join(' '),
  );
}

const pet = (shop: HTMLElement) => shop.querySelector('[data-slot="theme-pet"]');

beforeEach(() => activateLocale('es'));

describe('Shop', () => {
  it('says its whole state in its name and hides the drawing', () => {
    const { shop } = renderShop(SHOP_STATES.installed);
    expect(shop).toHaveAccessibleName('Kumo Scans, Manhwa, español, Instalada, Web y escritorio');
    expect(shop.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('paints Web & Desktop on dual-platform shops without replacing warning signs', () => {
    const available = renderShop(SHOP_STATES.available).shop;
    expect(painted(available)).toContain('Web y escritorio');
    cleanup();

    const desktopOnly = renderShop(SHOP_STATES.desktopOnly).shop;
    expect(painted(desktopOnly)).toContain('Solo en escritorio');
    expect(painted(desktopOnly)).not.toContain('Web y escritorio');
    cleanup();

    const paused = renderShop(SHOP_STATES.paused).shop;
    expect(painted(paused)).toContain('En pausa');
    expect(painted(paused)).not.toContain('Web y escritorio');
    cleanup();

    const notResponding = renderShop(SHOP_STATES.notResponding).shop;
    expect(painted(notResponding)).toContain('No responde');
    expect(painted(notResponding)).not.toContain('Web y escritorio');
  });

  it.each([
    ['installed', true],
    ['update', true],
    ['bundled', true],
    ['local', true],
    ['available', false],
    ['desktopOnly', false],
    ['needsAppUpdate', false],
    ['notResponding', false],
    ['paused', false],
    ['revoked', false],
    ['localHeld', false],
    ['disabled', false],
  ] as const)('puts the pet at the door only when the source works: %s', (state, open) => {
    expect(pet(renderShop(SHOP_STATES[state]).shop) !== null).toBe(open);
  });

  it('marks an uninstalled bundled source as closed and not installed', () => {
    const { shop } = renderShop({
      ...SHOP_STATES.bundled,
      installedVersion: null,
      state: { kind: 'available' },
    });
    expect(pet(shop)).toBeNull();
    expect(shop).toHaveAccessibleName(expect.stringContaining('Sin instalar'));
  });

  it('shows since when a source does not respond, also behind an update', () => {
    const { shop } = renderShop(SHOP_STATES.updateWhileBroken);
    const signs = painted(shop);
    expect(signs).toContain('No responde');
    expect(signs).toContain('v1.1.0');
    expect(signs.some((text) => /^Desde el .*2027$/.test(text))).toBe(true);
  });

  it('reads the full reason of a pause even when the sign cuts it', () => {
    const reason = 'Mudanza '.repeat(30).trim();
    const { shop } = renderShop(shopSource({ state: { kind: 'paused', reason } }));
    expect(painted(shop).some((text) => text.endsWith('…'))).toBe(true);
    expect(shop).toHaveAccessibleName(expect.stringContaining(reason));
  });

  it('marks adult sources, but not MangaDex, which filters its own titles', () => {
    const { shop } = renderShop(SHOP_STATES.adult);
    expect(shop).toHaveTextContent('+18');
    cleanup();
    expect(renderShop(SHOP_STATES.bundled).shop).not.toHaveTextContent('+18');
  });

  it('groups regional languages and counts the ones that do not fit', () => {
    const { shop } = renderShop(SHOP_STATES.bundled);
    expect(painted(shop)).toContain('EN JA KO +2');
    expect(shop).toHaveAccessibleName(expect.stringContaining('7 idiomas'));
  });

  it.each(SUPPORTED_LOCALES)('paints every sign whole in %s', async (locale) => {
    await activateLocale(locale);
    for (const source of Object.values(SHOP_STATES)) {
      if (source.state.kind === 'paused') continue;
      const { shop } = renderShop(source);
      const lines = [...shop.querySelectorAll('tspan')].map((line) => line.textContent);
      expect(lines.filter((line) => line.endsWith('…'))).toEqual([]);
      // A sign may wrap between words; a word split over two lines is no longer in its name.
      const label = shop.querySelector('.sr-only')?.textContent ?? '';
      for (const line of lines.filter((text) => !/^(?:v|\+|[A-Z]{2,3}$)/.test(text))) {
        expect(label).toContain(line);
        const next = label.slice(label.indexOf(line) + line.length);
        for (const word of [/\p{Script=Latin}/u, /\p{Script=Katakana}/u, /\p{Script=Hangul}/u]) {
          expect(word.test(line.slice(-1)) && word.test(next.slice(0, 1))).toBe(false);
        }
      }
      cleanup();
    }
  });

  it('is pressed by keyboard', async () => {
    const { onClick } = renderShop(SHOP_STATES.available);
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledOnce();
  });
});
