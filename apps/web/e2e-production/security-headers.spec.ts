import { expect } from '@playwright/test';

import {
  clickContinue,
  MANGADEX_APP_MANGA_ID,
  showReaderControls,
  signInOnLanding,
  test,
} from './helpers.js';

test.describe.configure({ timeout: 120_000 });

test.describe('SEC-WEB-1 web security headers', () => {
  test('Given the production server, When a page, the service worker and a static asset are fetched, Then every response carries the headers and http omits HSTS', async ({
    request,
  }) => {
    for (const path of ['/library', '/sw.js', '/theme-boot.js', '/favicon.svg']) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);

      const csp = response.headers()['content-security-policy'];
      expect(csp, path).toBeDefined();
      expect(csp, path).toContain("default-src 'self'");
      expect(csp, path).toContain("frame-ancestors 'none'");
      // The E2E harness starts the server with these exact runtime origins.
      expect(csp, path).toContain('http://supabase.e2e.test');
      expect(csp, path).toContain('http://gateway.e2e.test');

      expect(response.headers()['x-frame-options'], path).toBe('DENY');
      expect(response.headers()['x-content-type-options'], path).toBe('nosniff');
      expect(response.headers()['referrer-policy'], path).toBe('no-referrer');
      expect(response.headers()['permissions-policy'], path).toBe(
        'camera=(), microphone=(), geolocation=(), payment=()',
      );
      // Plain http (the loopback E2E server): never pin localhost.
      expect(response.headers()['strict-transport-security'], path).toBeUndefined();
    }
  });

  test('Given a TLS-terminating proxy, When the forwarded proto is https, Then HSTS is sent', async ({
    request,
  }) => {
    const response = await request.get('/library', {
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  test('Given the production policy, When onboarding, library, discover and the reader run, Then no CSP violation fires', async ({
    page,
    mockMangaDex,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      const violations: string[] = [];
      (window as unknown as { __cspViolations: string[] }).__cspViolations = violations;
      document.addEventListener('securitypolicyviolation', (event) => {
        if (
          event.disposition === 'report' &&
          event.violatedDirective === 'require-trusted-types-for'
        )
          return;
        violations.push(
          `${event.violatedDirective} blocked ${event.blockedURI || '(inline)'} on ${event.documentURI}`,
        );
      });
    });

    // Walk onboarding with the listener already installed so the first page load,
    // the theme-boot script and hydration are measured too. The account gate means
    // the first page load is the landing and its invited sign-in.
    await signInOnLanding(page);
    await expect(page.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeVisible({
      timeout: 30_000,
    });
    for (let step = 0; step < 5; step += 1) {
      await clickContinue(page);
    }
    await page.getByRole('button', { name: 'Open Library' }).click();
    await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Library' }).first()).toBeVisible({
      timeout: 30_000,
    });

    // Positive control: the listener reports a violation the policy really blocks,
    // so an empty list below is not a listener that never fired.
    const blocked = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const timer = setTimeout(() => resolve('none'), 3_000);
          document.addEventListener(
            'securitypolicyviolation',
            (event) => {
              // Assigning `image.src` can surface the trusted-types directive
              // first; the control is specifically the img-src block below.
              if (event.violatedDirective !== 'img-src') return;
              clearTimeout(timer);
              resolve(event.violatedDirective);
            },
            { once: false },
          );
          const image = new Image();
          image.src = 'http://csp-control.invalid/pixel.png';
          document.body.append(image);
        }),
    );
    expect(blocked).toContain('img-src');
    await page.evaluate(() => {
      (window as unknown as { __cspViolations: string[] }).__cspViolations.length = 0;
    });

    await page.goto('/discover');
    await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible({ timeout: 30_000 });

    await page.goto(`/manga/${MANGADEX_APP_MANGA_ID}`);
    const chapter = page.getByRole('button', { name: /Chapter 1 · The Summoner/ });
    await expect(chapter).toBeVisible({ timeout: 30_000 });
    await chapter.click({ force: true });
    await expect(page.getByTestId('reader-surface')).toBeVisible({ timeout: 30_000 });
    await showReaderControls(page);
    await expect(page.getByText('1 / 37')).toBeVisible({ timeout: 30_000 });

    const violations = await page.evaluate(
      () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
    );
    expect(violations).toEqual([]);
  });
});
