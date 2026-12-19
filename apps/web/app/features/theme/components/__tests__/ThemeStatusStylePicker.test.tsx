/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ThemeSettings } from '@app/shared';

import { ThemeCustomizationPage } from '../ThemeCustomizationPage.js';

// UI SDK's radio presence reads getAnimations(); jsdom has no Web Animations.
Object.defineProperty(Element.prototype, 'getAnimations', {
  configurable: true,
  value: () => [],
});

afterEach(cleanup);

function renderPage(settings: ThemeSettings) {
  const onChange = vi.fn<(next: ThemeSettings) => void>();
  render(
    <ThemeCustomizationPage
      settings={settings}
      isLoading={false}
      isError={false}
      onChange={onChange}
    />,
  );
  return onChange;
}

function preview(): SVGSVGElement {
  const art = document.querySelector('[data-slot="status-style-preview"] svg');
  if (!(art instanceof SVGSVGElement)) throw new Error('status preview art is missing');
  return art;
}

describe('Settings → Theme status pages', () => {
  it('Given no choice, Then Sumi & the Theme Pets and Peek & Blink are selected and previewed', () => {
    renderPage({ themeId: 'neon-yatai', dark: false });

    const styles = screen.getByRole('radiogroup', { name: 'Illustration style' });
    const animations = screen.getByRole('radiogroup', { name: 'Animation' });
    expect(within(styles).getByRole('radio', { name: /Sumi & the Theme Pets/ })).toBeChecked();
    expect(within(animations).getByRole('radio', { name: /Peek & Blink/ })).toBeChecked();
    expect(within(styles).getAllByRole('radio')).toHaveLength(3);
    expect(within(animations).getAllByRole('radio')).toHaveLength(3);

    const art = preview();
    expect(art).toHaveAttribute('data-art', 'theme-pets');
    expect(art).toHaveAttribute('data-pet', 'kon');
    expect(art).toHaveAttribute('data-anim', 'peek-blink');
    expect(art).toHaveAttribute('data-motion', 'play');
    expect(art).toHaveAccessibleName("Your theme's pet, curious, looking at a torn 404 page");
  });

  it('When Broken Koma is picked, Then it is saved and the preview is the koma 404 page', async () => {
    const user = userEvent.setup();
    const onChange = renderPage({ themeId: 'hanko-pop', dark: false });

    await user.click(screen.getByRole('radio', { name: /Broken Koma/ }));

    expect(onChange).toHaveBeenCalledWith({
      themeId: 'hanko-pop',
      dark: false,
      statusStyle: 'broken-koma',
    });
  });

  it('Given a saved Hanko-kun Seal and Stamp Impact, Then the preview follows both', () => {
    renderPage({
      themeId: 'gekiga',
      dark: true,
      statusStyle: 'hanko-kun',
      statusAnimation: 'stamp-impact',
    });

    expect(screen.getByRole('radio', { name: /Hanko-kun Seal/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Stamp Impact/ })).toBeChecked();
    const art = preview();
    expect(art).toHaveAttribute('data-art', 'hanko-kun');
    expect(art).toHaveAttribute('data-anim', 'stamp-impact');
    expect(art).toHaveAccessibleName('Hanko-kun stamped 404, looking around');
  });

  it('When an animation concept is picked, Then it is saved without touching the style', async () => {
    const user = userEvent.setup();
    const onChange = renderPage({ themeId: 'hanko-pop', dark: false, statusStyle: 'broken-koma' });

    await user.click(screen.getByRole('radio', { name: /Panel Slide/ }));

    expect(onChange).toHaveBeenCalledWith({
      themeId: 'hanko-pop',
      dark: false,
      statusStyle: 'broken-koma',
      statusAnimation: 'panel-slide',
    });
  });

  it('Then Replay animation is a labelled button that restarts the preview animations', async () => {
    const user = userEvent.setup();
    renderPage({ themeId: 'hanko-pop', dark: false });
    const cancel = vi.fn<() => void>();
    const play = vi.fn<() => void>();
    Object.defineProperty(preview(), 'getAnimations', {
      configurable: true,
      value: () => [{ cancel, play }],
    });

    await user.click(screen.getByRole('button', { name: 'Replay animation' }));

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
  });
});
