/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ok } from '@app/shared';
import type { DesktopPlatformBridge } from '@app/platform';

import { applyThemeToRoot, clearAppliedTheme } from './apply-theme.js';

afterEach(() => {
  delete (window as { mangaversePlatform?: unknown }).mangaversePlatform;
});

describe('applyThemeToRoot motion', () => {
  it('Given a theme applies, Then the root suppresses CSS transitions while it repaints (m19)', () => {
    let guardedWhilePainting = false;
    const root = document.documentElement;
    const setProperty = root.style.setProperty.bind(root.style);
    const spy = vi.spyOn(root.style, 'setProperty').mockImplementation((...args) => {
      guardedWhilePainting ||= root.dataset.themeSwitching === '';
      setProperty(...args);
    });

    applyThemeToRoot(root, { themeId: 'cyberpunk', dark: true });
    spy.mockRestore();

    expect(guardedWhilePainting).toBe(true);
  });
});

describe('applyThemeToRoot on desktop', () => {
  it('Given a theme applies, Then main gets its chrome fill and ink as #rrggbb for the title bar overlay', () => {
    const windowSetTitleBarColors = vi.fn<(color: string, symbolColor: string) => Promise<unknown>>(
      async () => ok(undefined),
    );
    (window as unknown as { mangaversePlatform: unknown }).mangaversePlatform = {
      windowSetTitleBarColors,
    } as unknown as DesktopPlatformBridge;

    applyThemeToRoot(document.documentElement, { themeId: 'cyberpunk', dark: true });

    const style = document.documentElement.style;
    expect(windowSetTitleBarColors).toHaveBeenCalledTimes(1);
    const [color, symbolColor] = windowSetTitleBarColors.mock.calls[0]!;
    // The strip paints --sidebar / --sidebar-foreground (the title-bar utility), not the canvas.
    expect(color).toBe(style.getPropertyValue('--sidebar'));
    expect(symbolColor).toBe(style.getPropertyValue('--sidebar-foreground'));
    expect(color).not.toBe(style.getPropertyValue('--background'));
    expect(color).toMatch(/^#[0-9a-f]{6}$/);
    expect(symbolColor).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('Given the default palette, Then the shell wash is enabled', () => {
    applyThemeToRoot(document.documentElement, { themeId: 'default', dark: false });

    expect(document.documentElement.dataset.wash).toBe('on');
  });

  it.each(['system', 'sakura', 'minimal-light', 'cyberpunk'])(
    'Given the %s theme, Then the shell wash stays off so its own contrast holds',
    (themeId) => {
      applyThemeToRoot(document.documentElement, { themeId, dark: false });

      expect(document.documentElement.dataset.wash).toBe('off');
    },
  );

  it('Given clearing the applied theme, Then the wash flag goes too', () => {
    applyThemeToRoot(document.documentElement, { themeId: 'default', dark: false });
    clearAppliedTheme(document.documentElement);

    expect(document.documentElement.dataset.wash).toBeUndefined();
  });
});
