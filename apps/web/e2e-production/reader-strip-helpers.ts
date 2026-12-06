import { expect, type Locator, type Page } from '@playwright/test';

/** The fixture chapter's page count (`Ch. 1 - The Summoner`). */
export const READER_PAGE_COUNT = 37;

/** The chrome's page badge, e.g. `11 / 37`. */
export function pageCounter(page: Page) {
  return page.getByText(new RegExp(`^\\d+ / ${READER_PAGE_COUNT}$`));
}

/**
 * Requires the badge to hold `expected` across a quiet window. A scroll can
 * land on a stale metric read and be corrected a frame later, so one visible
 * match is not proof of the settled page.
 */
export async function expectPageSettled(page: Page, expected: string, timeout = 5_000) {
  await expect(async () => {
    await expect(pageCounter(page)).toHaveText(expected, { timeout: 2_000 });
    await page.waitForTimeout(500);
    await expect(pageCounter(page)).toHaveText(expected, { timeout: 2_000 });
  }).toPass({ timeout });
}

/**
 * Scrolls the strip to `index` and waits until the chrome reports that page as
 * settled. The strip is virtualised: the target row may not exist yet, so the
 * jump reads the strip's own page offsets. Rows start at their 2:3 placeholder
 * until their image decodes, and every decode above the target moves its
 * offset, so the jump is re-applied from the live offsets until the strip maps
 * the scroll position to the page.
 */
export async function scrollStripToPage(page: Page, strip: Locator, index: number) {
  await expect(async () => {
    await strip.evaluate((element, target) => {
      const parsed: unknown = JSON.parse(element.dataset['pageOffsets'] ?? '[]');
      const offsets = Array.isArray(parsed)
        ? parsed.filter((value): value is number => typeof value === 'number')
        : [];
      element.scrollTop = offsets[target] ?? 0;
    }, index);
    await expect(pageCounter(page)).toHaveText(`${index + 1} / ${READER_PAGE_COUNT}`, {
      timeout: 1_500,
    });
  }).toPass({ timeout: 20_000 });
  await expectPageSettled(page, `${index + 1} / ${READER_PAGE_COUNT}`);
}
