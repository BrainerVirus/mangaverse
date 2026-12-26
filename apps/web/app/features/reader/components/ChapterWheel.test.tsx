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

    // Trailing click from the drag must not open a chapter.
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(onOpenChapter).not.toHaveBeenCalled();

    // A direct click without dragging opens the tapped chapter.
    fireEvent.click(screen.getByRole('option', { name: /Chapter 6,/ }));
    expect(onOpenChapter).toHaveBeenCalledWith(toChapterId('ch-6'));
  });
});
