/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { LocaleScope } from '@/i18n/LocaleScope';
import { EmptyState } from '../LocalizedStates.js';
import { ThemedStatusPage } from '../StatusPage.js';

const root = document.documentElement;

afterEach(() => {
  cleanup();
  delete root.dataset.pet;
  delete root.dataset.statusStyle;
  delete root.dataset.statusAnimation;
});

function renderPage(scene: Parameters<typeof ThemedStatusPage>[0]['scene'], title: string) {
  return render(
    <LocaleScope>
      <ThemedStatusPage scene={scene} title={title} />
    </LocaleScope>,
  );
}

function art(): SVGSVGElement {
  const svg = document.querySelector('svg[data-slot="theme-pet"]');
  if (!(svg instanceof SVGSVGElement)) throw new Error('status art is missing');
  return svg;
}

describe('status pages follow the Appearance status style and animation', () => {
  it('Given no setting on the root, Then error pages keep the theme pet with Peek & Blink', () => {
    root.dataset.pet = 'kiko';
    renderPage('notfound', 'Page not found');

    expect(art()).toHaveAttribute('data-art', 'theme-pets');
    expect(art()).toHaveAttribute('data-pet', 'kiko');
    expect(art()).toHaveAttribute('data-anim', 'peek-blink');
    expect(document.querySelector('[data-slot="status-page"]')).toHaveAttribute(
      'data-art-style',
      'theme-pets',
    );
  });

  it('Given Broken Koma and Panel Slide on the root, Then a 404 page wears them with a localized name', () => {
    root.dataset.statusStyle = 'broken-koma';
    root.dataset.statusAnimation = 'panel-slide';
    renderPage('notfound', 'Page not found');

    expect(art()).toHaveAttribute('data-art', 'broken-koma');
    expect(art()).toHaveAttribute('data-anim', 'panel-slide');
    expect(art()).toHaveAccessibleName('A manga page with one panel missing, marked 404');
    expect(document.querySelector('[data-slot="status-page"]')).toHaveAttribute(
      'data-art-style',
      'broken-koma',
    );
  });

  it('Given Hanko-kun Seal, Then 500, crash and invite scenes are all seals', () => {
    root.dataset.statusStyle = 'hanko-kun';
    for (const [scene, name] of [
      ['error', 'Hanko-kun, a worried seal stamped 500'],
      ['crash', 'Hanko-kun, dizzy after a crash'],
      ['invite', 'Hanko-kun stamped expired'],
    ] as const) {
      const { unmount } = renderPage(scene, 'Something');
      expect(art()).toHaveAttribute('data-art', 'hanko-kun');
      expect(art()).toHaveAccessibleName(name);
      unmount();
    }
  });

  it('Given no theme pet on the root yet (a startup crash), Then the page wears the default Hanko Pop pet Pon', () => {
    renderPage('crash', 'Something went wrong');

    expect(art()).toHaveAttribute('data-pet', 'pon');
    expect(art()).toHaveAttribute('data-scene', 'crash');
  });

  it('Given an unknown value on the root, Then the default style and animation apply', () => {
    root.dataset.statusStyle = 'retro';
    root.dataset.statusAnimation = 'wobble';
    renderPage('error', 'Something went wrong');

    expect(art()).toHaveAttribute('data-art', 'theme-pets');
    expect(art()).toHaveAttribute('data-anim', 'peek-blink');
  });

  it('Given the setting changes while a page is open, Then the art updates without a reload', async () => {
    renderPage('notfound', 'Page not found');
    expect(art()).toHaveAttribute('data-art', 'theme-pets');

    await act(async () => {
      root.dataset.statusStyle = 'hanko-kun';
      await Promise.resolve();
    });

    expect(art()).toHaveAttribute('data-art', 'hanko-kun');
  });

  it('Given an alternate style, Then empty states keep the active theme pet and their layout', () => {
    root.dataset.pet = 'momo';
    root.dataset.statusStyle = 'broken-koma';
    root.dataset.statusAnimation = 'stamp-impact';
    render(<EmptyState type="no-library" />);

    expect(screen.getByRole('heading', { level: 2, name: 'Your shelf is empty' })).toBeVisible();
    expect(art()).toHaveAttribute('data-art', 'theme-pets');
    expect(art()).toHaveAttribute('data-pet', 'momo');
    expect(art()).toHaveAttribute('data-scene', 'empty');
    expect(document.querySelector('[data-slot="status-page"]')).toHaveAttribute(
      'data-art-style',
      'theme-pets',
    );
  });
});
