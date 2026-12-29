/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ThemeSettings } from '@app/shared';
import { THEME_PET_IDS } from '@app/shared';

import { resolveThemePet } from '../../resolve-theme.js';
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

describe('Settings → Theme appearance', () => {
  it('Given a light theme, When Dark is chosen, Then appearance and dark are saved together', async () => {
    const user = userEvent.setup();
    const onChange = renderPage({ themeId: 'hanko-pop', dark: false });

    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Dark' }));

    expect(onChange).toHaveBeenCalledWith({ themeId: 'hanko-pop', dark: true, appearance: 'dark' });
  });

  it('Given System, Then the flag is left alone and the choice is saved', async () => {
    const user = userEvent.setup();
    const onChange = renderPage({ themeId: 'hanko-pop', dark: true, appearance: 'dark' });

    await user.click(screen.getByRole('radio', { name: 'System' }));

    expect(onChange).toHaveBeenCalledWith({
      themeId: 'hanko-pop',
      dark: true,
      appearance: 'system',
    });
  });

  it('Given the Appearance section, Then the Color mode control is the single radio-row choice with swatches and no duplicate Dark mode switch', () => {
    renderPage({ themeId: 'hanko-pop', dark: false, appearance: 'light' });

    expect(screen.getByRole('radiogroup', { name: 'Color mode' })).toBeVisible();
    expect(screen.queryByRole('switch', { name: 'Dark mode' })).toBeNull();
    // One panel of three rows: visible names, one-line explanations and live swatches.
    for (const name of ['Light', 'Dark', 'System']) {
      const radio = screen.getByRole('radio', { name });
      expect(radio).toHaveTextContent(name);
      expect(radio.className).toContain('min-h-16');
      expect(radio.querySelector('[data-appearance-swatch]')).not.toBeNull();
      expect(radio.querySelector('[data-appearance-radio]')).not.toBeNull();
    }
    expect(screen.getByText('Bright pages, dark ink')).toBeInTheDocument();
    expect(screen.getByText('Low-glare surfaces for night reading')).toBeInTheDocument();
    expect(screen.getByText("Follows your device's light or dark setting")).toBeInTheDocument();
    // Theme tile title and preview share one inline-start edge (no title px-1 inset).
    const hankoTile = screen.getByRole('button', { name: 'Select Hanko Pop theme' });
    expect(
      hankoTile.querySelector('[data-theme-tile-name]')?.parentElement?.className,
    ).not.toContain('px-1');
  });

  it('Given a legacy fixed-appearance preset, Then the mode control is disabled', () => {
    renderPage({ themeId: 'minimal-dark', dark: true });

    expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('Given background theme persistence (isSaving), Then instant controls stay enabled without dimming/flickering while structural actions disable', () => {
    render(
      <ThemeCustomizationPage
        settings={{ themeId: 'hanko-pop', dark: false, appearance: 'light' }}
        isLoading={false}
        isError={false}
        isSaving
        onChange={vi.fn<(next: ThemeSettings) => void>()}
        onDuplicatePreset={vi.fn<(presetId: string) => void>()}
      />,
    );

    expect(screen.getByRole('radio', { name: 'Dark' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('radio', { name: /Kiko/ })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Select Hanko Pop theme' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Duplicate Hanko Pop theme' })).toBeDisabled();
  });
});

describe('Settings → Theme pet picker', () => {
  it('Given no override, Then Follow theme is chosen and names the theme pet', () => {
    renderPage({ themeId: 'neon-yatai', dark: false });

    const auto = screen.getByRole('radio', { name: /Follow theme/ });
    expect(auto).toBeChecked();
    expect(screen.getByText('Now Kon')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="theme-pet"][data-pet="kon"]')).toBeInTheDocument();
  });

  it('Then every pet has a card with a preview of that pet', () => {
    renderPage({ themeId: 'hanko-pop', dark: false });

    for (const pet of THEME_PET_IDS) {
      expect(document.querySelector(`[data-slot="theme-pet"][data-pet="${pet}"]`)).not.toBeNull();
    }
    expect(
      within(screen.getByRole('radiogroup', { name: 'Theme pet' })).getAllByRole('radio'),
    ).toHaveLength(THEME_PET_IDS.length + 1);
  });

  it('When a pet is picked, Then it is saved as the override and resolves ahead of the theme', async () => {
    const user = userEvent.setup();
    const onChange = renderPage({ themeId: 'hanko-pop', dark: false });

    await user.click(screen.getByRole('radio', { name: /Kiko/ }));

    const saved = onChange.mock.calls[0]?.[0];
    expect(saved).toEqual({ themeId: 'hanko-pop', dark: false, pet: 'kiko' });
    expect(saved === undefined ? undefined : resolveThemePet(saved)).toBe('kiko');
  });

  it('Given a pinned pet, When Follow theme is chosen, Then auto resolves to the theme pet again', async () => {
    const user = userEvent.setup();
    const onChange = renderPage({ themeId: 'gekiga', dark: false, pet: 'momo' });

    expect(screen.getByRole('radio', { name: /Momo/ })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: /Follow theme/ }));

    const saved = onChange.mock.calls[0]?.[0];
    expect(saved).toEqual({ themeId: 'gekiga', dark: false, pet: 'auto' });
    expect(saved === undefined ? undefined : resolveThemePet(saved)).toBe('onimaru');
  });
});
