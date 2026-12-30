import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

const SHOTS = process.env.WIDE_LAYOUT_SHOTS_DIR;

/** The window as it is, one picture per screenful up to three. Only when a folder is given. */
export async function wideShot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  const size = page.viewportSize()!;
  const folder = join(SHOTS, String(size.width));
  mkdirSync(folder, { recursive: true });
  await page.waitForTimeout(500);
  for (let screen = 1; screen <= 3; screen += 1) {
    const more = await page.evaluate((at) => {
      const scroller = document.querySelector('main') ?? document.documentElement;
      const top = (at - 1) * (scroller.clientHeight - 80);
      scroller.scrollTop = top;
      return at === 1 || top - scroller.scrollTop < scroller.clientHeight / 2;
    }, screen);
    if (!more) break;
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(folder, `${name}-${screen}.png`) });
  }
  await page.evaluate(() => {
    (document.querySelector('main') ?? document.documentElement).scrollTop = 0;
  });
}

export interface WidthUse {
  /** Room between the content and the window's right edge that no content reaches. */
  readonly blankRight: number;
  /** The widest line of running text, in characters of its own size. */
  readonly longestLine: number;
  /** What the page scrolls sideways. */
  readonly spill: number;
  /** How far the page's content is from each side of the room beside the sidebar. */
  readonly frames: readonly { readonly left: number; readonly right: number }[];
  /** The widest list row, card or message on the page. */
  readonly widestRow: number;
  /** The content width of a settings or status page, when this is one. */
  readonly column: number | undefined;
  /** The room beside the sidebar. */
  readonly room: number;
}

/**
 * How a page uses its width. Text, pictures, controls and boxes with a fill or an edge count as
 * content; the header does not, because its actions always sit at the far right.
 */
export function widthUse(page: Page): Promise<WidthUse> {
  return page.evaluate(() => {
    const main = document.querySelector('main') ?? document.body;
    const frame = main.getBoundingClientRect();
    const right = frame.left + main.clientWidth;
    let reach = frame.left;
    let longestLine = 0;
    for (const element of main.querySelectorAll<HTMLElement>('*')) {
      if (element.closest('[data-page-header], [aria-hidden="true"], svg svg')) continue;
      const box = element.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      const style = getComputedStyle(element);
      if (style.visibility === 'hidden') continue;
      const text = Array.from(element.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== '',
      );
      const painted =
        // A settings group has no box of its own, but it takes its column.
        element.matches('img, svg, button, input, a, textarea, [data-settings-section]') ||
        style.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
        parseFloat(style.borderTopWidth) > 0 ||
        style.boxShadow !== 'none';
      if (painted) reach = Math.max(reach, Math.min(box.right, right));
      if (!text) continue;
      const range = document.createRange();
      range.selectNodeContents(element);
      for (const line of range.getClientRects()) {
        reach = Math.max(reach, Math.min(line.right, right));
        if (element.matches('p, li, dd') && box.height > parseFloat(style.fontSize) * 2.4) {
          longestLine = Math.max(longestLine, line.width / (parseFloat(style.fontSize) * 0.5));
        }
      }
    }
    const rows = [
      ...main.querySelectorAll<HTMLElement>(
        'li, dl > div, [data-onboarding-step-content] > *, [role="alert"], .rounded-box.border, p.rounded-box',
      ),
    ].map((element) => element.getBoundingClientRect().width);
    const inner = [...main.querySelectorAll<HTMLElement>('[data-page-container="read"]')].find(
      (element) => element.offsetWidth > 0,
    );
    const innerStyle = inner === undefined ? undefined : getComputedStyle(inner);
    const frames = [
      ...main.querySelectorAll<HTMLElement>(
        '.page-frame, .landing-frame, [data-slot="status-page"][data-size="page"]',
      ),
    ]
      // A settings page sits in the settings frame, beside its list: the outer frame is the page's.
      .filter(
        (element) =>
          element.offsetWidth > 0 && element.parentElement!.closest('.page-frame') === null,
      )
      .map((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          left: Math.round(box.left + parseFloat(style.paddingLeft) - frame.left),
          right: Math.round(right - box.right + parseFloat(style.paddingRight)),
        };
      });
    return {
      frames,
      widestRow: Math.round(Math.max(0, ...rows)),
      column:
        innerStyle === undefined
          ? undefined
          : Math.round(
              inner!.clientWidth -
                parseFloat(innerStyle.paddingLeft) -
                parseFloat(innerStyle.paddingRight),
            ),
      room: main.clientWidth,
      blankRight: Math.round(right - reach),
      longestLine: Math.round(longestLine),
      spill: Math.max(
        main.scrollWidth - main.clientWidth,
        document.documentElement.scrollWidth - innerWidth,
      ),
    };
  });
}
