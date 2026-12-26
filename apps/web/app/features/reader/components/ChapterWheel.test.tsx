// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { toChapterId, toMangaId, type Chapter, type ChapterId } from '@app/shared';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activateLocale } from '@/i18n/runtime';
import { ChapterWheel } from './ChapterWheel.js';
import { WHEEL_OVERSCAN, WHEEL_SLOT_HEIGHT } from './chapter-wheel-math.js';

const MANGA_ID = toMangaId('manga-wheel-test');

function makeChapters(count: number, languageAt?: (index: number) => string): Chapter[] {
  return Array.from({ length: count }, (_, index) => ({
    id: toChapterId(`ch-${index + 1}`),
    mangaId: MANGA_ID,
    title: `Chapter ${index + 1}`,
    index: index + 1,
    language: languageAt ? languageAt(index) : 'en',
    pages: [],
  }));
}

function renderWheel(props: {
  readonly chapters: readonly Chapter[];
  readonly current: ChapterId;
  readonly readIds?: ReadonlySet<ChapterId>;
  readonly onOpenChapter?: (id: ChapterId) => void;
}) {
  const onOpenChapter = props.onOpenChapter ?? vi.fn<(id: ChapterId) => void>();
  const result = render(
    <LocaleScope>
      <ChapterWheel
        chapters={props.chapters}
        current={props.current}
        readIds={props.readIds ?? new Set()}
        onOpenChapter={onOpenChapter}
      />
    </LocaleScope>,
  );
  return { ...result, onOpenChapter };
}

beforeEach(async () => {
  await activateLocale('en');
  setInAppReducedMotionPreference(false);
});

afterEach(() => {
  cleanup();
  setInAppReducedMotionPreference(false);
});

describe('ChapterWheel', () => {
  it('Given a current chapter, When opened, Then the wheel centers on it with complete ARIA option state', () => {
    const chapters = makeChapters(8);
    const readIds = new Set<ChapterId>([toChapterId('ch-1'), toChapterId('ch-2')]);
    renderWheel({ chapters, current: toChapterId('ch-4'), readIds });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    expect(listbox.scrollTop).toBe(3 * WHEEL_SLOT_HEIGHT);

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(8);

    const activeId = listbox.getAttribute('aria-activedescendant');
    expect(activeId).toBeTruthy();
    const activeOption = options.find((option) => option.id === activeId);
    expect(activeOption).toBeDefined();
    expect(activeOption?.getAttribute('aria-current')).toBe('true');
    expect(activeOption?.getAttribute('aria-selected')).toBe('true');
    expect(activeOption?.getAttribute('aria-posinset')).toBe('4');
    expect(activeOption?.getAttribute('aria-setsize')).toBe('8');
    expect(activeOption?.getAttribute('aria-label')).toBe('Chapter 4, Unread');

    expect(options[0]?.getAttribute('data-chapter-read')).toBe('true');
    expect(options[0]?.getAttribute('aria-label')).toBe('Chapter 1, Read');
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined();
  });

  it('Given 1,200 chapters, When opened and scrolled to chapter 600, Then only the virtualized window mounts', () => {
    const chapters = makeChapters(1200);
    const { onOpenChapter } = renderWheel({
      chapters,
      current: toChapterId('ch-25'),
    });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    expect(listbox.scrollTop).toBe(24 * WHEEL_SLOT_HEIGHT);
    expect(screen.getAllByRole('option')).toHaveLength(WHEEL_OVERSCAN * 2 + 1);

    listbox.scrollTop = 599 * WHEEL_SLOT_HEIGHT;
    fireEvent.scroll(listbox);

    const mounted = screen.getAllByRole('option');
    expect(mounted).toHaveLength(WHEEL_OVERSCAN * 2 + 1);

    const activeId = listbox.getAttribute('aria-activedescendant');
    const activeOption = mounted.find((option) => option.id === activeId);
    expect(activeOption?.getAttribute('aria-posinset')).toBe('600');
    expect(activeOption?.getAttribute('aria-setsize')).toBe('1200');
    expect(activeOption?.getAttribute('aria-label')).toBe('Chapter 600, Unread');

    const cta = screen.getByRole('button', { name: 'Open Chapter 600' });
    fireEvent.click(cta);
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('ch-600'));
  });

  it('Given keyboard input, When pressing Arrow, Page, Home, End and Enter, Then navigation and activation work cleanly', () => {
    const chapters = makeChapters(1200);
    const { onOpenChapter } = renderWheel({
      chapters,
      current: toChapterId('ch-1'),
    });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    listbox.focus();

    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: 'Open Chapter 2' })).toBeDefined();

    fireEvent.keyDown(listbox, { key: 'PageDown' });
    expect(screen.getByRole('button', { name: 'Open Chapter 12' })).toBeDefined();

    fireEvent.keyDown(listbox, { key: 'End' });
    const activeAfterEnd = listbox.getAttribute('aria-activedescendant');
    const mountedAfterEnd = screen.getAllByRole('option');
    expect(mountedAfterEnd.some((option) => option.id === activeAfterEnd)).toBe(true);
    expect(screen.getByRole('button', { name: 'Open Chapter 1200' })).toBeDefined();

    fireEvent.keyDown(listbox, { key: 'ArrowUp' });
    expect(screen.getByRole('button', { name: 'Open Chapter 1199' })).toBeDefined();

    fireEvent.keyDown(listbox, { key: 'Home' });
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined();

    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    fireEvent.keyDown(listbox, { key: 'Enter' });
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('ch-2'));
  });

  it('Given multiple languages, When rendering options, Then each option announces its language', () => {
    const chapters = makeChapters(4, (index) => (index % 2 === 0 ? 'en' : 'es'));
    renderWheel({ chapters, current: toChapterId('ch-1') });

    const options = screen.getAllByRole('option');
    expect(options[0]?.getAttribute('aria-label')).toContain('English');
    expect(options[1]?.getAttribute('aria-label')).toContain('Spanish');
  });

  it('Given reduced motion, When projecting rows and stepping with keyboard, Then rows stay flat and scroll jumps instantly', () => {
    setInAppReducedMotionPreference(true);
    const chapters = makeChapters(10);
    renderWheel({ chapters, current: toChapterId('ch-3') });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    const scrollCalls: ScrollToOptions[] = [];
    listbox.scrollTo = (options?: ScrollToOptions | number) => {
      if (typeof options === 'object') {
        scrollCalls.push(options);
        if (typeof options.top === 'number') listbox.scrollTop = options.top;
      }
    };

    const options = screen.getAllByRole('option');
    for (const option of options) {
      const inner = option.firstElementChild;
      expect(inner instanceof HTMLElement ? inner.style.transform : '').toBe('none');
    }

    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(scrollCalls).toEqual([{ top: 3 * WHEEL_SLOT_HEIGHT, behavior: 'instant' }]);
  });

  it('Given a mouse drag past the threshold, When released, Then the wheel scrolls and suppresses the trailing click', () => {
    const chapters = makeChapters(30);
    const { onOpenChapter } = renderWheel({ chapters, current: toChapterId('ch-5') });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    let capturedPointer: number | null = null;
    listbox.setPointerCapture = (pointerId: number) => {
      capturedPointer = pointerId;
    };
    listbox.hasPointerCapture = (pointerId: number) => capturedPointer === pointerId;
    const scrollCalls: ScrollToOptions[] = [];
    listbox.scrollTo = (options?: ScrollToOptions | number) => {
      if (typeof options === 'object') {
        scrollCalls.push(options);
        if (typeof options.top === 'number') listbox.scrollTop = options.top;
      }
    };

    fireEvent.pointerDown(listbox, { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 200 });
    fireEvent.pointerMove(listbox, {
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 1,
      clientY: 100,
    });
    expect(listbox.dataset.dragging).toBe('true');
    expect(listbox.scrollTop).toBe(4 * WHEEL_SLOT_HEIGHT + 100);

    fireEvent.pointerUp(listbox, { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 100 });
    expect(listbox.dataset.dragging).toBeUndefined();
    expect(scrollCalls.length).toBeGreaterThan(0);

    // Trailing click from the drag must not open even the centered chapter.
    const centeredAfterDrag = screen
      .getAllByRole('option')
      .find((option) => option.getAttribute('aria-selected') === 'true');
    expect(centeredAfterDrag).toBeDefined();
    fireEvent.click(centeredAfterDrag!);
    expect(onOpenChapter).not.toHaveBeenCalled();

    // Clicking a non-centered row scrolls it into the center band instead of opening immediately.
    const scrollCountBeforeTap = scrollCalls.length;
    fireEvent.click(screen.getByRole('option', { name: /Chapter 6,/ }));
    expect(onOpenChapter).not.toHaveBeenCalled();
    expect(scrollCalls).toHaveLength(scrollCountBeforeTap + 1);
    expect(scrollCalls[scrollCalls.length - 1]).toEqual({
      top: 5 * WHEEL_SLOT_HEIGHT,
      behavior: 'smooth',
    });
    expect(screen.getByRole('option', { name: /Chapter 6,/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    fireEvent.scroll(listbox);

    // Clicking the centered row opens it.
    fireEvent.click(screen.getByRole('option', { name: /Chapter 6,/ }));
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('ch-6'));
  });

  it('Given a non-centered row, When tapped once it centers and when tapped while centered it opens', () => {
    const chapters = makeChapters(10);
    const { onOpenChapter } = renderWheel({ chapters, current: toChapterId('ch-4') });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    const scrollCalls: ScrollToOptions[] = [];
    listbox.scrollTo = (options?: ScrollToOptions | number) => {
      if (typeof options === 'object') {
        scrollCalls.push(options);
        if (typeof options.top === 'number') listbox.scrollTop = options.top;
      }
    };

    const targetRow = screen.getByRole('option', { name: /Chapter 7,/ });
    expect(targetRow.getAttribute('aria-selected')).toBe('false');

    fireEvent.click(targetRow);
    expect(onOpenChapter).not.toHaveBeenCalled();
    expect(scrollCalls).toEqual([{ top: 6 * WHEEL_SLOT_HEIGHT, behavior: 'smooth' }]);
    expect(targetRow.getAttribute('aria-selected')).toBe('true');
    expect(listbox.getAttribute('aria-activedescendant')).toBe(targetRow.id);
    expect(screen.getByRole('button', { name: 'Open Chapter 7' })).toBeDefined();

    fireEvent.scroll(listbox);
    fireEvent.click(targetRow);
    expect(onOpenChapter).toHaveBeenCalledTimes(1);
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('ch-7'));

    // Tapping a different non-centered row centers it so the CTA can open it too.
    const earlierRow = screen.getByRole('option', { name: /Chapter 2,/ });
    fireEvent.click(earlierRow);
    expect(onOpenChapter).toHaveBeenCalledTimes(1);
    expect(earlierRow.getAttribute('aria-selected')).toBe('true');
    expect(listbox.getAttribute('aria-activedescendant')).toBe(earlierRow.id);
    fireEvent.click(screen.getByRole('button', { name: 'Open Chapter 2' }));
    expect(onOpenChapter).toHaveBeenCalledTimes(2);
    expect(onOpenChapter).toHaveBeenLastCalledWith(toChapterId('ch-2'));
  });

  it('Given reduced motion, When tapping a non-centered row or stepping with keys, Then scroll jumps instantly and never pins keyTarget', () => {
    setInAppReducedMotionPreference(true);
    const chapters = makeChapters(10);
    const { onOpenChapter } = renderWheel({ chapters, current: toChapterId('ch-3') });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    const scrollCalls: ScrollToOptions[] = [];
    listbox.scrollTo = (options?: ScrollToOptions | number) => {
      if (typeof options === 'object') {
        scrollCalls.push(options);
        if (typeof options.top === 'number') listbox.scrollTop = options.top;
      }
    };

    const rowEight = screen.getByRole('option', { name: /Chapter 8,/ });
    fireEvent.click(rowEight);
    expect(onOpenChapter).not.toHaveBeenCalled();
    expect(scrollCalls).toEqual([{ top: 7 * WHEEL_SLOT_HEIGHT, behavior: 'instant' }]);
    expect(listbox.getAttribute('aria-activedescendant')).toBe(rowEight.id);
    expect(screen.getByRole('button', { name: 'Open Chapter 8' })).toBeDefined();

    // External scroll immediately updates selection without any stale keyTarget.
    listbox.scrollTop = 1 * WHEEL_SLOT_HEIGHT;
    fireEvent.scroll(listbox);
    expect(screen.getByRole('button', { name: 'Open Chapter 2' })).toBeDefined();

    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined();
    listbox.scrollTop = 5 * WHEEL_SLOT_HEIGHT;
    fireEvent.scroll(listbox);
    expect(screen.getByRole('button', { name: 'Open Chapter 6' })).toBeDefined();
  });

  it('Given boundary keys at first or last chapter or an instant jump, When an external scroll follows, Then no stale keyTarget freezes selection', () => {
    const chapters = makeChapters(20);
    renderWheel({ chapters, current: toChapterId('ch-1') });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    const scrollCalls: ScrollToOptions[] = [];
    listbox.scrollTo = (options?: ScrollToOptions | number) => {
      if (typeof options === 'object') {
        scrollCalls.push(options);
        if (typeof options.top === 'number') listbox.scrollTop = options.top;
      }
    };

    const assertActiveInSync = (expectedChapter: number) => {
      const activeId = listbox.getAttribute('aria-activedescendant');
      const mounted = screen.getAllByRole('option');
      const activeOption = mounted.find((option) => option.id === activeId);
      expect(activeOption).toBeDefined();
      expect(activeOption?.getAttribute('aria-selected')).toBe('true');
      expect(activeOption?.getAttribute('aria-posinset')).toBe(String(expectedChapter));
    };

    // Boundary ArrowUp, PageUp, and Home at first chapter must be no-ops and not pin keyTarget.
    fireEvent.keyDown(listbox, { key: 'ArrowUp' });
    fireEvent.keyDown(listbox, { key: 'PageUp' });
    fireEvent.keyDown(listbox, { key: 'Home' });
    expect(scrollCalls).toHaveLength(0);
    assertActiveInSync(1);
    listbox.scrollTop = 5 * WHEEL_SLOT_HEIGHT;
    fireEvent.scroll(listbox);
    assertActiveInSync(6);
    expect(screen.getByRole('button', { name: 'Open Chapter 6' })).toBeDefined();

    // Boundary ArrowDown, PageDown, and End at last chapter must be no-ops and not pin keyTarget.
    listbox.scrollTop = 19 * WHEEL_SLOT_HEIGHT;
    fireEvent.scroll(listbox);
    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    fireEvent.keyDown(listbox, { key: 'PageDown' });
    fireEvent.keyDown(listbox, { key: 'End' });
    expect(scrollCalls).toHaveLength(0);
    assertActiveInSync(20);
    listbox.scrollTop = 14 * WHEEL_SLOT_HEIGHT;
    fireEvent.scroll(listbox);
    assertActiveInSync(15);
    expect(screen.getByRole('button', { name: 'Open Chapter 15' })).toBeDefined();

    // Instant jump (> WHEEL_OVERSCAN) must clear keyTarget immediately so subsequent scroll works.
    listbox.scrollTop = 0;
    fireEvent.scroll(listbox);
    fireEvent.keyDown(listbox, { key: 'End' });
    expect(scrollCalls[scrollCalls.length - 1]).toEqual({
      top: 19 * WHEEL_SLOT_HEIGHT,
      behavior: 'instant',
    });
    assertActiveInSync(20);
    expect(screen.getByRole('button', { name: 'Open Chapter 20' })).toBeDefined();
    listbox.scrollTop = 7 * WHEEL_SLOT_HEIGHT;
    fireEvent.scroll(listbox);
    assertActiveInSync(8);
    expect(screen.getByRole('button', { name: 'Open Chapter 8' })).toBeDefined();
  });

  it('Given an in-flight smooth keyboard scroll on a virtualized list, When scroll diverges or ends early, Then aria-activedescendant and CTA reconcile without dangling', () => {
    const chapters = makeChapters(1200);
    renderWheel({ chapters, current: toChapterId('ch-1') });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    listbox.scrollTo = () => {
      // Simulate a smooth scroll whose frames have not arrived yet.
    };

    // PageDown within overscan sets an in-flight smooth target at Chapter 11.
    fireEvent.keyDown(listbox, { key: 'PageDown' });
    expect(screen.getByRole('button', { name: 'Open Chapter 11' })).toBeDefined();
    const pendingId = listbox.getAttribute('aria-activedescendant');
    expect(screen.getAllByRole('option').some((option) => option.id === pendingId)).toBe(true);

    // An external jump far outside the overscan window must clear keyTarget so activedescendant never dangles.
    listbox.scrollTop = 599 * WHEEL_SLOT_HEIGHT;
    fireEvent.scroll(listbox);
    const activeAfterJump = listbox.getAttribute('aria-activedescendant');
    const mountedAfterJump = screen.getAllByRole('option');
    const activeOption = mountedAfterJump.find((option) => option.id === activeAfterJump);
    expect(activeOption).toBeDefined();
    expect(activeOption?.getAttribute('aria-posinset')).toBe('600');
    expect(screen.getByRole('button', { name: 'Open Chapter 600' })).toBeDefined();

    // An interrupted smooth scroll that stops early and emits scrollend reconciles to the landed row.
    fireEvent.keyDown(listbox, { key: 'PageDown' });
    expect(screen.getByRole('button', { name: 'Open Chapter 610' })).toBeDefined();
    listbox.scrollTop = 603 * WHEEL_SLOT_HEIGHT;
    fireEvent(listbox, new Event('scrollend'));
    expect(screen.getByRole('button', { name: 'Open Chapter 604' })).toBeDefined();
    const activeAfterSettle = listbox.getAttribute('aria-activedescendant');
    expect(
      screen
        .getAllByRole('option')
        .find((option) => option.id === activeAfterSettle)
        ?.getAttribute('aria-posinset'),
    ).toBe('604');
  });

  it('Given keyboard focus, When pressing Space, Then the centered chapter opens', () => {
    const chapters = makeChapters(5);
    const { onOpenChapter } = renderWheel({ chapters, current: toChapterId('ch-1') });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    listbox.focus();
    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    fireEvent.keyDown(listbox, { key: ' ' });
    expect(onOpenChapter).toHaveBeenCalledTimes(1);
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('ch-2'));
  });

  it('Given a single-chapter list, When using boundary keys or activating, Then the lone chapter stays centered and opens cleanly', () => {
    const chapters = makeChapters(1);
    const { onOpenChapter } = renderWheel({ chapters, current: toChapterId('ch-1') });

    const listbox = screen.getByRole('listbox', { name: 'Chapters' });
    const scrollCalls: ScrollToOptions[] = [];
    listbox.scrollTo = (options?: ScrollToOptions | number) => {
      if (typeof options === 'object') {
        scrollCalls.push(options);
        if (typeof options.top === 'number') listbox.scrollTop = options.top;
      }
    };

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]?.getAttribute('aria-current')).toBe('true');
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options[0]?.getAttribute('aria-posinset')).toBe('1');
    expect(options[0]?.getAttribute('aria-setsize')).toBe('1');
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined();

    for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']) {
      fireEvent.keyDown(listbox, { key });
    }
    expect(scrollCalls).toHaveLength(0);

    fireEvent.keyDown(listbox, { key: ' ' });
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('ch-1'));

    fireEvent.click(options[0]!);
    expect(onOpenChapter).toHaveBeenCalledTimes(2);
    expect(onOpenChapter).toHaveBeenLastCalledWith(toChapterId('ch-1'));
  });
});
