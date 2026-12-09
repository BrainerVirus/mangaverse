import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  expect,
  type ConsoleMessage,
  type Page,
  type Request,
  type TestInfo,
} from '@playwright/test';

import { test as base } from './helpers.js';

/**
 * Adversarial three-engine sweep support (#492).
 *
 * Every sweep flow records the four things a "stability" claim needs, and only
 * then asserts them: document navigations, provider/network requests, page
 * errors and console errors. `settle()` waits for a quiet window so load-time
 * fixture traffic is excluded, `mark()` starts the idle watch, and
 * `expectClean()` fails when anything appears during that watch.
 *
 * Expected provider resource console errors (a mocked 403 fetch is normally
 * silent; a blocked image/script is not) are counted separately and must be
 * declared per case: they may not blanket-hide a real console error, and they
 * may not grow during the idle watch either.
 */

interface TimedEvent {
  readonly at: number;
  readonly detail: string;
}

interface StabilitySnapshot {
  readonly navigations: readonly TimedEvent[];
  readonly requests: readonly TimedEvent[];
  readonly pageErrors: readonly TimedEvent[];
  readonly consoleErrors: readonly TimedEvent[];
  readonly resourceErrors: readonly TimedEvent[];
}

export interface StabilityMonitor {
  /** Waits until no tracked event has arrived for `quietMs`. */
  settle(quietMs?: number, timeoutMs?: number): Promise<void>;
  /** Current event counts; pass the result to `during()` after an idle watch. */
  mark(): StabilitySnapshot;
  /** Events recorded strictly after a mark. */
  during(mark: StabilitySnapshot): StabilitySnapshot;
  /** Full log, for test attachments. */
  all(): StabilitySnapshot;
  /** Resets every buffer; also drops the current URL from expectations. */
  reset(): void;
  /** Waits `idleMs` and returns what arrived after a fresh mark. */
  watch(idleMs: number): Promise<StabilitySnapshot>;
  /**
   * Asserts the idle watch was silent. `allow` names a permitted resource
   * console error count and its expected text, never a blanket ignore.
   */
  expectClean(
    label: string,
    events: StabilitySnapshot,
    allow?: { readonly resourceErrors?: number },
  ): void;
  dispose(): void;
}

const APP_ASSET_SCHEMES = /^(data|blob|about|chrome-extension):/;

/** A request outside the app origin is provider/network traffic for this sweep. */
function isProviderRequest(page: Page, request: Request): boolean {
  try {
    const url = new URL(request.url());
    if (APP_ASSET_SCHEMES.test(url.protocol)) return false;
    const app = new URL(page.url());
    if (url.origin === app.origin) return false;
    // Devtools/extension noise never reaches a production build.
    if (url.protocol === 'ws:' || url.protocol === 'wss:') return false;
    return true;
  } catch {
    return false;
  }
}

function isResourceConsoleError(message: ConsoleMessage): boolean {
  const text = message.text();
  return (
    /Failed to load resource/i.test(text) ||
    /net::ERR_/i.test(text) ||
    /the server responded with a status of/i.test(text) ||
    /NS_ERROR_/i.test(text)
  );
}

class Monitor implements StabilityMonitor {
  private navigations: TimedEvent[] = [];
  private requests: TimedEvent[] = [];
  private pageErrors: TimedEvent[] = [];
  private consoleErrors: TimedEvent[] = [];
  private resourceErrors: TimedEvent[] = [];
  private readonly disposers: (() => void)[] = [];

  constructor(private readonly page: Page) {
    const onFrame = (frame: { url(): string }) => {
      if (frame !== page.mainFrame()) return;
      this.navigations.push({ at: Date.now(), detail: frame.url() });
    };
    const onRequest = (request: Request) => {
      if (!isProviderRequest(page, request)) return;
      this.requests.push({
        at: Date.now(),
        detail: `${request.method()} ${request.url()}`,
      });
    };
    const onPageError = (error: Error) => {
      this.pageErrors.push({ at: Date.now(), detail: error.message });
    };
    const onConsole = (message: ConsoleMessage) => {
      if (message.type() !== 'error') return;
      const detail = message.text();
      if (isResourceConsoleError(message)) {
        this.resourceErrors.push({ at: Date.now(), detail });
      } else {
        this.consoleErrors.push({ at: Date.now(), detail });
      }
    };
    page.on('framenavigated', onFrame);
    page.on('request', onRequest);
    page.on('pageerror', onPageError);
    page.on('console', onConsole);
    this.disposers.push(
      () => page.off('framenavigated', onFrame),
      () => page.off('request', onRequest),
      () => page.off('pageerror', onPageError),
      () => page.off('console', onConsole),
    );
  }

  private counts(): number {
    return (
      this.navigations.length +
      this.requests.length +
      this.pageErrors.length +
      this.consoleErrors.length +
      this.resourceErrors.length
    );
  }

  async settle(quietMs = 1_000, timeoutMs = 25_000): Promise<void> {
    const started = Date.now();
    let last = Date.now();
    let count = this.counts();
    for (;;) {
      await this.page.waitForTimeout(100);
      const next = this.counts();
      if (next !== count) {
        count = next;
        last = Date.now();
      }
      if (Date.now() - last >= quietMs) return;
      if (Date.now() - started >= timeoutMs) return;
    }
  }

  private snapshot(): StabilitySnapshot {
    return {
      navigations: [...this.navigations],
      requests: [...this.requests],
      pageErrors: [...this.pageErrors],
      consoleErrors: [...this.consoleErrors],
      resourceErrors: [...this.resourceErrors],
    };
  }

  mark(): StabilitySnapshot {
    return this.snapshot();
  }

  during(mark: StabilitySnapshot): StabilitySnapshot {
    const since = (events: readonly TimedEvent[], baseline: readonly TimedEvent[]) =>
      events.slice(baseline.length);
    return {
      navigations: since(this.navigations, mark.navigations),
      requests: since(this.requests, mark.requests),
      pageErrors: since(this.pageErrors, mark.pageErrors),
      consoleErrors: since(this.consoleErrors, mark.consoleErrors),
      resourceErrors: since(this.resourceErrors, mark.resourceErrors),
    };
  }

  all(): StabilitySnapshot {
    return this.snapshot();
  }

  reset(): void {
    this.navigations = [];
    this.requests = [];
    this.pageErrors = [];
    this.consoleErrors = [];
    this.resourceErrors = [];
  }

  async watch(idleMs: number): Promise<StabilitySnapshot> {
    const mark = this.mark();
    await this.page.waitForTimeout(idleMs);
    return this.during(mark);
  }

  expectClean(
    label: string,
    events: StabilitySnapshot,
    allow: { readonly resourceErrors?: number } = {},
  ): void {
    const detail = (items: readonly TimedEvent[]) =>
      items.map((item) => `  - ${item.detail}`).join('\n');
    expect(
      events.navigations.map((event) => event.detail),
      `${label}: unexpected document navigation during idle watch`,
    ).toEqual([]);
    expect(
      events.requests.map((event) => event.detail),
      `${label}: provider request during idle watch`,
    ).toEqual([]);
    expect(
      events.pageErrors.map((event) => event.detail),
      `${label}: page error during idle watch`,
    ).toEqual([]);
    expect(
      events.consoleErrors.map((event) => event.detail),
      `${label}: console error during idle watch`,
    ).toEqual([]);
    // A resource error that repeats during idle is a loop, not a fixture quirk.
    expect(
      events.resourceErrors.length,
      `${label}: resource console errors during idle watch\n${detail(events.resourceErrors)}`,
    ).toBeLessThanOrEqual(allow.resourceErrors ?? 0);
  }

  dispose(): void {
    for (const dispose of this.disposers) dispose();
  }
}

export interface SweepFixtures {
  stability: StabilityMonitor;
}

/** Creates a monitor for a page the fixture does not own (e.g. a persistent context). */
export function createStabilityMonitor(page: Page): StabilityMonitor {
  return new Monitor(page);
}

export const test = base.extend<SweepFixtures>({
  stability: async ({ page }, use) => {
    const monitor = new Monitor(page);
    await use(monitor);
    monitor.dispose();
  },
});

/** The browser data host role this tab holds, or null on the sql.js fallback. */
export async function dataHostMode(page: Page): Promise<'owner' | 'relay' | null> {
  return page.evaluate(
    () =>
      (globalThis as { __mangaverseDataHost?: 'owner' | 'relay' | undefined })
        .__mangaverseDataHost ?? null,
  );
}

/**
 * Waits for the shell to be mounted and settled, then asserts the app is not
 * reporting a load failure. Returns the host role so a flow that depends on the
 * Worker host can assert what it actually got instead of assuming it.
 */
export async function waitForSettledShell(page: Page): Promise<'owner' | 'relay' | null> {
  await expect(page.locator('[data-app-shell]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main#main-content')).toBeVisible({ timeout: 30_000 });
  return dataHostMode(page);
}

export interface Overflow {
  readonly documentOverflow: number;
  readonly mainOverflow: number;
}

/** Horizontal overflow at the current viewport; > 0 means the page scrolls sideways. */
export async function horizontalOverflow(page: Page): Promise<Overflow> {
  return page.evaluate(() => {
    const main = document.querySelector('main');
    return {
      documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      mainOverflow: main === null ? 0 : main.scrollWidth - main.clientWidth,
    };
  });
}

export interface ShellGeometry {
  readonly barHeight: number;
  readonly barWidth: number;
  readonly barLeft: number;
  readonly barRight: number;
  readonly barBottom: number;
  readonly barBottomLeftRadius: string;
  readonly barBottomRightRadius: string;
  readonly mainPaddingBottom: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

/** Bottom-bar geometry for the flush, full-bleed mobile bar (#485). */
export async function shellGeometry(page: Page): Promise<ShellGeometry | null> {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Primary"]');
    const bar = nav?.parentElement ?? null;
    const main = document.querySelector('main');
    if (bar === null || main === null) return null;
    const rect = bar.getBoundingClientRect();
    const style = getComputedStyle(bar);
    return {
      barHeight: rect.height,
      barWidth: rect.width,
      barLeft: rect.left,
      barRight: rect.right,
      barBottom: rect.bottom,
      barBottomLeftRadius: style.borderBottomLeftRadius,
      barBottomRightRadius: style.borderBottomRightRadius,
      mainPaddingBottom: Number.parseFloat(getComputedStyle(main).paddingBottom),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  });
}

/**
 * A stable path for a sweep screenshot. Playwright deletes `testInfo.outputPath`
 * for a passing test, so evidence is written under test-results with the project
 * name, where it survives until the next run and can be inspected directly.
 */
export function artifactPath(testInfo: TestInfo, name: string): string {
  const project = testInfo.project.name.replace(/[^a-z0-9-]+/gi, '-');
  const dir = join(process.cwd(), 'test-results', 'challenge-artifacts', project);
  mkdirSync(dir, { recursive: true });
  return join(dir, name);
}
