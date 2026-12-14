import { expect, type Locator, type Page } from '@playwright/test';

import {
  clickContinue,
  currentPing,
  openOnboarding,
  reloadDurable,
  signInOnLanding,
  test,
  waitForNewPing,
} from './helpers.js';

/** The chips a token field shows, in order. */
function chipsOf(field: Locator): Locator {
  return field.locator('[data-slot="token-input-token"]');
}

/**
 * Onboarding replay from Settings on a phone. A replay starts at step 1 for an
 * already-onboarded profile; it must never demote that profile, so leaving the
 * replay (back, or a later launch) shows the app and never the first-run
 * welcome surface or a redirect into setup.
 *
 * The frame sampler records, on every animation frame, the path and whether
 * the welcome surface (the gate's first-run fallback) is painted outside
 * /onboarding. One such frame is the flash these tests guard against.
 */
test.describe.configure({ timeout: 90_000 });
// The Chromium project is desktop by default. Keep both engines on a phone
// without overriding the WebKit project's iPhone user agent or pixel ratio.
test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });

interface Frame {
  readonly path: string;
  readonly welcomeOutsideSetup: boolean;
}

declare global {
  interface Window {
    mvFrames?: Frame[];
  }
}

async function installFrameSampler(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const frames: Frame[] = [];
    window.mvFrames = frames;
    const sample = () => {
      const path = location.pathname;
      // The gate's first-run fallback, not the onboarding route itself: that
      // one legitimately stays painted while the next lazy route loads.
      const welcome = document.querySelector('[data-onboarding-fallback]') !== null;
      frames.push({ path, welcomeOutsideSetup: welcome });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

async function framesSince(page: Page, start: number): Promise<Frame[]> {
  return page.evaluate((from) => (window.mvFrames ?? []).slice(from), start);
}

async function frameCount(page: Page): Promise<number> {
  return page.evaluate(() => window.mvFrames?.length ?? 0);
}

/** Presses Continue `times` times, one step after another. */
async function continueSteps(page: Page, times: number): Promise<void> {
  if (times === 0) return;
  await clickContinue(page);
  await continueSteps(page, times - 1);
}

const ROUTING_COOKIE = 'mangaverse_onboarding';

async function onboardingCookie(page: Page): Promise<string | undefined> {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === ROUTING_COOKIE)?.value;
}

async function openReplayFromSettings(page: Page): Promise<void> {
  await page.goto('/settings', { waitUntil: 'domcontentloaded' });
  const row = page.getByRole('button', { name: /Onboarding/ });
  // The SSR row can be visible before React handles its click. Retry setup
  // only while still in Settings, like the command-palette hydration helper.
  await expect(async () => {
    if (/^\/settings\/?$/.test(new URL(page.url()).pathname)) {
      await row.click({ timeout: 2_000 });
    }
    await expect(page).toHaveURL(/\/onboarding$/, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await expect(
    page.getByRole('navigation', { name: 'Onboarding steps' }).locator('[aria-current="step"]'),
  ).toHaveText('Welcome', { timeout: 15_000 });
}

test('Given an onboarded phone, When a replay is opened and left with Back, Then Settings returns without a welcome frame and the hint stays done', async ({
  page,
  durableOnboarding,
}) => {
  await installFrameSampler(page);
  await openReplayFromSettings(page);
  const start = await frameCount(page);

  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('button', { name: /Onboarding/ })).toBeVisible();
  // Let the gate's refetches and cookie write settle before reading frames.
  await page.waitForTimeout(800);

  const frames = await framesSince(page, start);
  expect(frames.filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);
  expect(await onboardingCookie(page)).toBe('done');
});

test('Given an onboarded phone, When a replay advances a step and the app relaunches, Then it opens the library, not setup', async ({
  page,
  durableOnboarding,
}) => {
  await installFrameSampler(page);
  await openReplayFromSettings(page);
  await clickContinue(page);
  await expect(
    page.getByRole('navigation', { name: 'Onboarding steps' }).locator('[aria-current="step"]'),
  ).not.toHaveText('Welcome');

  // Leaving the replay mid-way in this session keeps the app on screen.
  const start = await frameCount(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('button', { name: /Onboarding/ })).toBeVisible();
  await page.waitForTimeout(800);
  expect((await framesSince(page, start)).filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);

  // A later launch: the profile is still onboarded.
  await page.goto('/library', { waitUntil: 'domcontentloaded' });
  await reloadDurable(page);
  await expect(page.locator('main#main-content')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/\/library/);
  const relaunch = await framesSince(page, 0);
  expect(relaunch.filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);
  expect(relaunch.some((frame) => frame.path.startsWith('/onboarding'))).toBe(false);
});

async function openPreferencesStep(page: Page): Promise<void> {
  // The account gate (owner decision 6d1280f9) turns a signed-out /onboarding
  // into the landing. Signing in serves the same signed-in setup; the field and
  // save semantics below are unchanged.
  await signInOnLanding(page);
  await openOnboarding(page);
  await continueSteps(page, 3);
  await expect(page.getByRole('heading', { name: 'Language and content' })).toBeVisible();
}

test('Given the phone preferences step, When content languages are typed, Then the field keeps focus and every character', async ({
  page,
}) => {
  await openPreferencesStep(page);
  // The default scope is `all` (no narrowing), so the token field only renders
  // once the scope is switched to Selected languages (which seeds `en`).
  await page.getByRole('combobox', { name: 'Content language scope' }).click();
  await page.getByRole('option', { name: 'Selected languages' }).click();
  const field = page.getByLabel('Preferred content languages');
  await field.click();
  await field.selectText();
  await page.keyboard.press('Backspace');
  await expect(chipsOf(field)).toHaveCount(0);
  await field.pressSequentially('en, ja, es', { delay: 60 });
  await expect(field).toBeFocused();
  // Each separator made a chip; the last code is still the draft, and nothing
  // saved mid-typing (a save would disable the field and drop the keyboard).
  await expect(chipsOf(field)).toHaveText(['en', 'ja']);
  await expect(field).toContainText('es');
  await expect(field).not.toHaveAttribute('aria-disabled', 'true');

  // Tapping Continue straight from the field commits the list (blur) and the
  // same tap still advances; the list survives the next step and back.
  await page.getByRole('button', { name: 'Continue', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Language and content' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(chipsOf(page.getByLabel('Preferred content languages'))).toHaveText([
    'en',
    'ja',
    'es',
  ]);
});

test('Given the phone preferences step, When the explicit-content switch is toggled, Then it keeps focus while the setting saves', async ({
  page,
}) => {
  await openPreferencesStep(page);
  const toggle = page.getByRole('switch', { name: 'Allow explicit content' });
  await expect(toggle).toBeEnabled();
  const before = await toggle.getAttribute('aria-checked');
  const firstPing = await currentPing(page);
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).not.toHaveAttribute('aria-checked', before ?? '');
  await waitForNewPing(page, firstPing);
  await expect(toggle).toBeFocused();
  await expect(toggle).toBeEnabled();

  // The focused control can be toggled again once the first save settles.
  const secondPing = await currentPing(page);
  await page.keyboard.press('Space');
  await waitForNewPing(page, secondPing);
  await expect(toggle).toHaveAttribute('aria-checked', before ?? '');
  await expect(toggle).toBeFocused();
});

test('Given a fresh phone, When setup is finished, Then the library paints with no welcome frame or bounce back into setup', async ({
  page,
}) => {
  await installFrameSampler(page);
  // A signed-out deep link to /library is handed to the landing; signing in
  // returns the preserved /library destination to the gate, which sees an
  // unfinished profile and sends it into setup instead (the same fresh-profile
  // redirect the pre-gate test loaded directly).
  await signInOnLanding(page, '/library');
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });
  await continueSteps(page, 4);
  const start = await frameCount(page);

  await page.getByRole('button', { name: 'Finish without provider' }).click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await expect(page.locator('main#main-content')).toBeVisible();
  await page.waitForTimeout(1500);

  const frames = await framesSince(page, start);
  const afterLeave = frames.slice(frames.findIndex((frame) => frame.path === '/library'));
  expect(afterLeave.filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);
  expect(afterLeave.some((frame) => frame.path.startsWith('/onboarding'))).toBe(false);
  expect(await onboardingCookie(page)).toBe('done');
});

test('Given an onboarded phone whose routing cookie is gone, When /library loads, Then the shell replaces the welcome once and never returns to it or setup', async ({
  page,
  durableOnboarding,
}) => {
  // Remove only the server's setup hint, not the signed-in broker session.
  await page.context().clearCookies({ name: ROUTING_COOKIE });
  expect(await onboardingCookie(page)).toBeUndefined();
  await installFrameSampler(page);
  await page.goto('/library', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('main#main-content')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-onboarding-fallback]')).toHaveCount(0, { timeout: 30_000 });
  await page.waitForTimeout(1500);

  const frames = await framesSince(page, 0);
  // The welcome may paint once, from the server, as one unbroken run of frames.
  const welcomeRuns = frames.filter(
    (frame, index) => frame.welcomeOutsideSetup && !frames[index - 1]?.welcomeOutsideSetup,
  ).length;
  expect(welcomeRuns).toBeLessThanOrEqual(1);
  expect(frames.at(-1)?.welcomeOutsideSetup).toBe(false);
  expect(frames.some((frame) => frame.path.startsWith('/onboarding'))).toBe(false);
  await expect(page).toHaveURL(/\/library$/);
  expect(await onboardingCookie(page)).toBe('done');
});

test('Given an onboarded phone mid-replay, When Skip is pressed, Then the library paints once with no welcome frame or bounce back', async ({
  page,
  durableOnboarding,
}) => {
  await installFrameSampler(page);
  await openReplayFromSettings(page);
  const start = await frameCount(page);

  await page.getByRole('button', { name: /Skip/ }).first().click();
  await expect(page).toHaveURL(/\/library/, { timeout: 20_000 });
  await page.waitForTimeout(1500);

  const frames = await framesSince(page, start);
  const afterLeave = frames.slice(frames.findIndex((frame) => frame.path === '/library'));
  expect(afterLeave.filter((frame) => frame.welcomeOutsideSetup)).toEqual([]);
  expect(afterLeave.some((frame) => frame.path.startsWith('/onboarding'))).toBe(false);
  expect(await onboardingCookie(page)).toBe('done');
});

interface WizardFrame {
  headings: string[];
  headingInView: boolean;
  footerBottom: number;
  footerTop: number;
  footerOffset: number;
  contentBottom: number;
  footerFullyInView: boolean;
  opaque: boolean;
  scrollTop: number;
  buttonsHit: boolean;
}

declare global {
  interface Window {
    wizardFrames?: { frames: WizardFrame[]; stop: () => void };
  }
}

function wizardSection(page: Page) {
  return page.getByRole('region', { name: 'Onboarding', exact: true });
}

/**
 * The shell's `main` is the page scroller, so the in-flow notices scroll away
 * and the column keeps its top fade. The step content and the footer are
 * siblings in that scroller: the footer must follow the content (never pin over
 * it) and stay solid and reachable where it is visible.
 */
async function startWizardFrames(page: Page) {
  await wizardSection(page).evaluate((wizard) => {
    const color = document.createElement('canvas').getContext('2d')!;
    const frames: WizardFrame[] = [];
    let sampling = true;

    const alpha = (element: Element) => {
      color.clearRect(0, 0, 1, 1);
      color.fillStyle = getComputedStyle(element).backgroundColor;
      color.fillRect(0, 0, 1, 1);
      return color.getImageData(0, 0, 1, 1).data[3];
    };
    const paintedOpacity = (element: Element) => {
      if (getComputedStyle(element).visibility !== 'visible' || !element.getClientRects().length) {
        return 0;
      }
      let opacity = 1;
      for (let parent: Element | null = element; parent; parent = parent.parentElement) {
        opacity *= Number(getComputedStyle(parent).opacity);
      }
      return opacity;
    };
    const read = () => {
      if (!sampling) return;
      const headings = [...wizard.querySelectorAll('h1')].filter(
        (heading) => paintedOpacity(heading) > 0.01,
      );
      const heading = wizard.querySelector('h1');
      const footer = wizard.querySelector('footer');
      const content = wizard.querySelector('[data-onboarding-step-content]');
      const buttons = [...(footer?.querySelectorAll('button') ?? [])];
      const footerBox = footer?.getBoundingClientRect();
      const contentBox = content?.getBoundingClientRect();
      const primaryNav = document
        .querySelector('[data-mobile-bottom-nav]')
        ?.getBoundingClientRect();
      let scrollport = heading?.parentElement;
      while (scrollport && !/auto|scroll/.test(getComputedStyle(scrollport).overflowY)) {
        scrollport = scrollport.parentElement;
      }
      const scrollBox = scrollport?.getBoundingClientRect();
      const headingBox = headings[0]?.getBoundingClientRect();
      const footerFullyInView =
        footerBox !== undefined && footerBox.top >= 0 && footerBox.bottom <= innerHeight;
      frames.push({
        headings: headings.map((node) => node.textContent.trim()),
        headingInView:
          headingBox !== undefined &&
          scrollBox !== undefined &&
          headingBox.top >= scrollBox.top - 1 &&
          headingBox.bottom <= scrollBox.bottom + 1,
        footerBottom: footerBox?.bottom ?? -1,
        footerTop: footerBox?.top ?? -1,
        footerOffset: (primaryNav?.top ?? innerHeight) - (footerBox?.bottom ?? -1),
        contentBottom: contentBox?.bottom ?? -1,
        footerFullyInView,
        opaque: footer !== null && paintedOpacity(footer) === 1 && alpha(footer) === 255,
        scrollTop: scrollport?.scrollTop ?? -1,
        buttonsHit:
          footerFullyInView &&
          buttons.length > 0 &&
          buttons.every((button) => {
            const { x, y, width, height } = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          }),
      });
      requestAnimationFrame(read);
    };
    read();
    window.wizardFrames = {
      frames,
      stop: () => {
        sampling = false;
      },
    };
  });
}

async function stopWizardFrames(page: Page) {
  return page.evaluate(() => {
    const sampler = window.wizardFrames;
    if (sampler === undefined) throw new Error('Wizard sampling was not started');
    sampler.stop();
    return sampler.frames;
  });
}

async function scrollWizard(page: Page, target: 'top' | 'middle' | 'bottom') {
  return wizardSection(page)
    .getByRole('heading', { level: 1 })
    .evaluate((heading, edge) => {
      let scrollport = heading.parentElement;
      while (scrollport && !/auto|scroll/.test(getComputedStyle(scrollport).overflowY)) {
        scrollport = scrollport.parentElement;
      }
      if (!scrollport) throw new Error('Wizard scrollport is missing');
      const max = scrollport.scrollHeight - scrollport.clientHeight;
      scrollport.scrollTop = edge === 'top' ? 0 : edge === 'middle' ? max / 2 : max;
      return scrollport.scrollTop;
    }, target);
}

async function openWizard(page: Page) {
  // The account gate (owner decision 6d1280f9) turns a signed-out /onboarding
  // into the landing; the wizard invariants below run on the signed-in setup.
  await signInOnLanding(page);
  await openOnboarding(page);
  await expect(wizardSection(page).getByRole('button', { name: 'Continue' })).toBeEnabled({
    timeout: 20_000,
  });
}

for (const step of ['Welcome to MangaVerse', 'Choose your look']) {
  test(`Given ${step} on a short phone, When scrolling down and up, Then step content never goes under the solid footer and the footer clears the tab bar`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 393, height: 520 });
    await openWizard(page);
    if (step === 'Choose your look') await clickContinue(page);
    await expect(wizardSection(page).getByRole('heading', { name: step })).toBeVisible();
    expect(await scrollWizard(page, 'top')).toBe(0);
    await startWizardFrames(page);
    const scrollAndSample = async (edge: 'top' | 'middle' | 'bottom') => {
      const scrollTop = await scrollWizard(page, edge);
      if (edge !== 'top') expect(scrollTop).toBeGreaterThan(0);
      await expect
        .poll(() => page.evaluate(() => window.wizardFrames?.frames.at(-1)?.scrollTop))
        .toBe(scrollTop);
    };
    await scrollAndSample('middle');
    await scrollAndSample('bottom');
    await scrollAndSample('middle');
    await scrollAndSample('top');
    const frames = await stopWizardFrames(page);
    await testInfo.attach('wizard-scroll-frames.json', {
      body: JSON.stringify(frames),
      contentType: 'application/json',
    });

    const top = frames.filter((frame) => frame.scrollTop === 0).at(-1)!;
    const bottom = frames.reduce((a, b) => (b.scrollTop > a.scrollTop ? b : a));
    expect(top).toBeDefined();
    expect(new Set(frames.map((frame) => frame.scrollTop)).size).toBeGreaterThanOrEqual(3);
    // Guard the overlap assertion below: an unmeasured content box would let
    // every frame pass trivially.
    expect(
      frames.filter((frame) => frame.contentBottom <= 0),
      'frames where the step content could not be measured',
    ).toEqual([]);
    // The footer is the last sibling in the flow, so its top always follows the
    // step content's bottom. A pinned (sticky) footer leaves content painted
    // behind it and is exactly the overlap this suite guards against.
    expect(
      frames.filter((frame) => frame.contentBottom > frame.footerTop + 1),
      'frames with step content under the footer',
    ).toEqual([]);
    expect(
      frames.filter((frame) => !frame.opaque),
      'frames with a transparent footer',
    ).toEqual([]);
    expect(
      frames.filter((frame) => frame.footerFullyInView && !frame.buttonsHit),
      'frames with an obstructed footer button',
    ).toEqual([]);
    // A short step still ends at the bottom of the page: scroll to the end and
    // the footer is fully visible, above the primary tab bar.
    expect(bottom.footerFullyInView, 'footer reachable at the end of the scroll').toBe(true);
    expect(bottom.footerOffset, 'footer bottom vs tab bar top').toBeGreaterThanOrEqual(-1);
    // The footer travels with the content rather than staying pinned to the
    // viewport while the step scrolls beneath it.
    expect(bottom.footerTop, 'footer scrolls with the step content').toBeLessThan(top.footerTop);
  });
}

test('Given the phone wizard, When Continue or Back is pressed, Then exactly one heading paints, with no blank or previous-step frames', async ({
  page,
}, testInfo) => {
  await openWizard(page);
  const expectStepSwap = async (action: 'Continue' | 'Back', from: string, to: string) => {
    if (from === 'Choose your look') expect(await scrollWizard(page, 'bottom')).toBeGreaterThan(0);
    await startWizardFrames(page);
    // Drive the activation without Playwright scrolling the button back into
    // view: the footer's real hit target is checked separately above.
    await wizardSection(page)
      .getByRole('button', { name: action, exact: true })
      .evaluate((button: HTMLButtonElement) => button.click());
    await expect(wizardSection(page).getByRole('heading', { name: to })).toBeVisible();
    await expect(wizardSection(page).getByRole('button', { name: 'Continue' })).toBeEnabled();
    await page.waitForTimeout(300);
    const frames = await stopWizardFrames(page);
    await testInfo.attach(`wizard-${action}-${from}.json`, {
      body: JSON.stringify(frames),
      contentType: 'application/json',
    });
    const firstDestination = frames.findIndex((frame) => frame.headings.includes(to));
    expect(frames.length).toBeGreaterThan(5);
    expect(firstDestination, 'the destination takes over after an origin frame').toBeGreaterThan(0);
    expect(
      frames.slice(0, firstDestination).filter((frame) => frame.headings.join() !== from),
      'blank or double-exposed frames before the destination',
    ).toEqual([]);
    expect(
      frames
        .slice(firstDestination)
        .filter((frame) => frame.headings.join() !== to || !frame.headingInView),
      'blank, overlapping, or scrolled-past destination frames',
    ).toEqual([]);
  };
  await expectStepSwap('Continue', 'Welcome to MangaVerse', 'Choose your look');
  await expectStepSwap('Continue', 'Choose your look', 'Reading defaults');
  await expectStepSwap('Back', 'Reading defaults', 'Choose your look');
  await expectStepSwap('Back', 'Choose your look', 'Welcome to MangaVerse');
});
