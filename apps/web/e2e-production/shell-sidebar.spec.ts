import { expect, type Page } from '@playwright/test';

import { seedLibrary, test } from './helpers.js';

// #840: the desktop sidebar and the tablet rail are as tall as the window and stay in place.
test.describe.configure({ timeout: 180_000 });

const SHOTS = process.env.SHELL_SIDEBAR_SHOTS_DIR;

const VIEWPORTS = [
  { width: 834, height: 1194 },
  { width: 1440, height: 900 },
  { width: 834, height: 420 },
  { width: 1440, height: 420 },
] as const;

/** Scrolls the page to its end, then reads where the navigation and its last control are. */
async function geometryAtPageEnd(page: Page) {
  await page.locator('main#main-content').evaluate((main) => {
    main.scrollTop = main.scrollHeight;
    window.scrollTo(0, 10_000);
  });
  return page.evaluate(() => {
    const main = document.querySelector('main#main-content')!;
    const shell = document.querySelector('[data-app-shell]')!;
    const aside = Array.from(document.querySelectorAll('aside[data-ink-spine]')).find(
      (element) => element.getBoundingClientRect().width > 0,
    )!;
    const box = aside.getBoundingClientRect();
    const last = Array.from(aside.querySelectorAll('button')).at(-1)!.getBoundingClientRect();
    return {
      top: box.top,
      bottom: box.bottom,
      lastControlInside: last.top >= 0 && last.bottom <= window.innerHeight,
      pageScrolled: main.scrollTop > 0,
      windowScroll: window.scrollY,
      documentHeight: document.documentElement.scrollHeight,
      shellOverflow: shell.scrollHeight - shell.clientHeight,
    };
  });
}

for (const viewport of VIEWPORTS) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`Given long pages at ${size}, When they scroll to the end, Then the sidebar fills the window and its last control stays on screen`, async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize(viewport);
    await seedLibrary(page, 60);
    for (const path of ['/discover', '/library']) {
      await page.goto(path);
      await expect(
        page.locator('main :is([data-manga-card], [data-library-card])').first(),
      ).toBeVisible({
        timeout: 30_000,
      });
      const geometry = await geometryAtPageEnd(page);
      if (SHOTS !== undefined) {
        await page.screenshot({ path: `${SHOTS}/${path.slice(1)}-${size}.png` });
      }
      expect.soft(geometry, `${path} at ${size}`).toEqual({
        top: 0,
        bottom: viewport.height,
        lastControlInside: true,
        pageScrolled: true,
        windowScroll: 0,
        documentHeight: viewport.height,
        shellOverflow: 0,
      });
    }
  });
}

for (const collapsed of [false, true]) {
  test(`Given a short desktop window and the ${collapsed ? 'collapsed' : 'expanded'} sidebar, When its last destination takes focus, Then only the destinations scroll`, async ({
    page,
    quickOnboarding,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 360 });
    await page.goto('/library');
    const sidebar = page.locator('[data-ink-spine="sidebar"]');
    if (collapsed) await sidebar.getByRole('button', { name: 'Collapse sidebar' }).click();
    const toggle = sidebar.getByRole('button', {
      name: collapsed ? 'Expand sidebar' : 'Collapse sidebar',
    });
    const jump = sidebar.getByRole('button', {
      name: collapsed ? 'Open command palette' : /^Jump to/,
    });
    const theme = sidebar.getByRole('button', { name: /^Theme:/ });
    for (const control of [jump, theme, toggle]) {
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    const before = await toggle.boundingBox();

    const settings = sidebar.getByRole('link', { name: 'Settings', exact: true });
    await settings.focus();
    await expect(settings).toBeInViewport({ ratio: 1 });
    expect(
      await sidebar.locator('[data-sidebar-destinations]').evaluate((list) => list.scrollTop),
    ).toBeGreaterThan(0);
    expect(await toggle.boundingBox()).toEqual(before);
    for (const control of [jump, theme]) await expect(control).toBeInViewport({ ratio: 1 });
    if (SHOTS !== undefined) {
      await page.screenshot({ path: `${SHOTS}/short-${collapsed ? 'collapsed' : 'expanded'}.png` });
    }
  });
}
