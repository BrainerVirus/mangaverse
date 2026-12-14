import { mkdirSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { seedLibrary, test } from './helpers.js';

/**
 * Regression proof for the popup bounding contract: a popper list must be bounded by
 * the space left in the viewport and scroll inside that bound, instead of being
 * clipped to the trigger height by `select-anchor-size` + `overflow-hidden`.
 *
 * W3.3 moved the library sort from a Select inside the Filters sheet to a radio Menu
 * in the toolbar, so the long list this spec drives is the Menu (ten options, enough
 * for a 180px viewport to overflow). The contract it proves is the same: the last
 * option ("Provider · A–Z") must still be reachable, selectable, and stay inside the
 * popup's inline edges. A menu is content-sized (`min-w-40`) rather than anchor-sized,
 * so the width check asserts the popup and its options fit the viewport, not that the
 * popup copies the trigger's width. (The Locale select this spec used to borrow has
 * three supported catalogs since the Lingui foundation, too few to overflow.)
 */
const auditDir = process.env.SCROLLBAR_AUDIT_DIR;

async function capture(page: Page, name: string) {
  if (auditDir === undefined) return;
  mkdirSync(auditDir, { recursive: true });
  await page.screenshot({ path: `${auditDir}/${name}.png`, animations: 'disabled' });
}

test.describe('select popup', () => {
  test('Given a short viewport, Then the long option list scrolls inside the popup and the last option stays selectable', async ({
    page,
    quickOnboarding,
    mockMangaDex,
  }, testInfo) => {
    // The sort menu only renders with a non-empty library.
    await seedLibrary(page, 1);
    await page.setViewportSize({ width: 900, height: 180 });
    await page.goto('/library');
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible({
      timeout: 20_000,
    });

    const trigger = page.getByRole('button', { name: 'Sort library' });
    // Centre the trigger so the popup has far less than its content height
    // left below it even if the page is scrolled to its end; Playwright's
    // default minimal scroll can leave enough room for all options and
    // hide the regression.
    await trigger.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const triggerBox = await trigger.boundingBox();
    expect(triggerBox).not.toBeNull();

    await trigger.click();
    const list = page.getByRole('menu');
    await expect(list).toBeVisible();
    // The open zoom-in scales the popup to 95%; measurements taken mid-animation
    // would report a shrunken list.
    await list.evaluate(async (element) => {
      // Only finite time-based animations finish: the list's scroll-linked edge fades never
      // do, and the menu's presence animation can report an unbounded effect, so the wait is
      // bounded (a finished animation resolves well inside 500ms; anything longer is not the
      // entry this measurement waits for).
      const animations = (element.parentElement?.getAnimations({ subtree: true }) ?? []).filter(
        (animation) =>
          animation.timeline instanceof DocumentTimeline &&
          animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY,
      );
      await Promise.race([
        Promise.all(animations.map((animation) => animation.finished.catch(() => undefined))),
        new Promise((resolve) => setTimeout(resolve, 500)),
      ]);
    });

    const metrics = await list.evaluate((element) => {
      // The UI SDK menu renders one popup node that carries the class list (role and
      // `select-popup-max` live on it), unlike the Select whose listbox sits inside the
      // styled content; the bounding variables sit on a positioned ancestor.
      const anchored = (node: Element | null) => {
        for (let current = node; current !== null; current = current.parentElement) {
          const style = getComputedStyle(current);
          if (style.getPropertyValue('--available-height') !== '') return style;
        }
        return getComputedStyle(element);
      };
      const popupStyle = getComputedStyle(element);
      const positionerStyle = anchored(element.parentElement);
      const listRect = element.getBoundingClientRect();
      const options = element.querySelectorAll<HTMLElement>('[role="menuitemradio"]');
      const last = options[options.length - 1];
      const lastRect = last.getBoundingClientRect();

      return {
        optionCount: options.length,
        lastText: last.textContent,
        popupMaxHeight: popupStyle.maxHeight,
        popupOverflow: popupStyle.overflow,
        popupRect: { top: listRect.top, bottom: listRect.bottom, height: listRect.height },
        positionerTop: positionerStyle.top,
        positionerTransform: positionerStyle.transform,
        availableHeight: positionerStyle.getPropertyValue('--available-height'),
        availableWidth: positionerStyle.getPropertyValue('--available-width'),
        listClassName: element.className,
        listOverflowY: popupStyle.overflowY,
        listMinWidth: popupStyle.minWidth,
        listWidth: popupStyle.width,
        listRect: {
          top: listRect.top,
          bottom: listRect.bottom,
          left: listRect.left,
          right: listRect.right,
          width: listRect.width,
        },
        listClientHeight: element.clientHeight,
        listScrollHeight: element.scrollHeight,
        lastRect: {
          top: lastRect.top,
          bottom: lastRect.bottom,
          left: lastRect.left,
          right: lastRect.right,
        },
        viewport: { width: innerWidth, height: innerHeight },
      };
    });

    await testInfo.attach('select-popup.json', {
      body: JSON.stringify({ metrics }, null, 2),
      contentType: 'application/json',
    });

    // The popup is capped by the viewport, not by a fixed 24rem and not by the
    // trigger height. The list scrolls when the content exceeds that cap.
    expect(metrics.optionCount).toBeGreaterThanOrEqual(5);
    expect(metrics.popupMaxHeight).not.toBe('none');
    expect(Number.parseFloat(metrics.popupMaxHeight)).toBeLessThanOrEqual(metrics.viewport.height);
    expect(metrics.popupRect.bottom).toBeLessThanOrEqual(metrics.viewport.height + 1);
    expect(metrics.listOverflowY).toBe('auto');
    expect(metrics.listScrollHeight).toBeGreaterThan(metrics.listClientHeight);

    // The popup is content-sized (`min-w-40`) and not clipped sideways: it stays inside
    // the viewport, and the selected item must not be clipped by the popup either.
    expect(Number.parseFloat(metrics.listMinWidth)).toBeCloseTo(160, 0);
    expect(metrics.listRect.width).toBeGreaterThanOrEqual(160 - 1);
    expect(metrics.listRect.width).toBeLessThanOrEqual(metrics.viewport.width + 1);
    // Only the inline axis: the last option is below the fold until the list scrolls
    // (the scroll step below proves it is reachable).
    expect(metrics.lastRect.left).toBeGreaterThanOrEqual(metrics.listRect.left);
    expect(metrics.lastRect.right).toBeLessThanOrEqual(metrics.listRect.right);

    await capture(page, 'select-180-open');

    // Scrolling to the end brings the last option inside the list's visible box.
    await list.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const scrollState = await list.evaluate((element) => {
      const options = element.querySelectorAll<HTMLElement>('[role="menuitemradio"]');
      const last = options[options.length - 1];
      const listRect = element.getBoundingClientRect();
      const lastRect = last.getBoundingClientRect();
      return {
        scrollTop: element.scrollTop,
        maxScroll: element.scrollHeight - element.clientHeight,
        lastFullyVisible:
          lastRect.top >= listRect.top - 0.5 && lastRect.bottom <= listRect.bottom + 0.5,
      };
    });
    expect(scrollState.scrollTop).toBeGreaterThan(0);
    expect(scrollState.scrollTop).toBe(scrollState.maxScroll);
    expect(scrollState.lastFullyVisible).toBe(true);

    await capture(page, 'select-180-scrolled');

    // Keyboard navigation still reaches and selects the last option; a radio menu keeps
    // the choice marked instead of printing it on the trigger (the toolbar button keeps
    // its "Sort library" name).
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(list).toHaveCount(0);
    await trigger.click();
    await expect(page.getByRole('menuitemradio', { name: 'Provider · A–Z' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    await testInfo.attach('select-popup-scroll.json', {
      body: JSON.stringify({ metrics, scrollState }),
      contentType: 'application/json',
    });
  });
});
