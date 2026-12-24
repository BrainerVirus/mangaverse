/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  toChapterId,
  toMangaId,
  toProviderMappingId,
  type Chapter,
  type ContentSelection,
} from '@app/shared';
import type { ChapterLanguageChoice } from '../types.js';
import { MangaChapterList } from './MangaChapterList.js';

const MAPPING = toProviderMappingId('map-1');

function chapter(id: string, index: number, language: string): Chapter {
  return {
    id: toChapterId(id),
    mangaId: toMangaId('manga-1'),
    providerMappingId: MAPPING,
    title: `Chapter ${index}`,
    index,
    language,
    pages: [],
  };
}

const LOCAL = [chapter('es-1', 1, 'es'), chapter('es-2', 2, 'es'), chapter('en-1', 1, 'en')];

function setup(overrides: Partial<ChapterLanguageChoice> = {}, loadError?: string) {
  const onChoose = vi.fn<(selection: ContentSelection | undefined) => void>();
  const onOpenChapter = vi.fn<(id: string) => void>();
  const onRetryLoad = vi.fn<() => void>();
  render(
    <MangaChapterList
      chapters={LOCAL.filter((item) => item.language === 'es')}
      localChapters={LOCAL}
      mappingId={MAPPING}
      onOpenChapter={onOpenChapter}
      onRetryLoad={onRetryLoad}
      {...(loadError === undefined ? {} : { loadError })}
      language={{
        selection: { kind: 'only', tags: ['es'] },
        title: { kind: 'only', tags: ['es'] },
        settings: { kind: 'only', tags: ['en', 'es'] },
        options: [{ tag: 'es', count: 2 }, { tag: 'en', count: 1 }, { tag: 'fr' }],
        offline: false,
        loading: false,
        onChoose,
        ...overrides,
      }}
    />,
  );
  return { onChoose, onOpenChapter, onRetryLoad, user: userEvent.setup() };
}

const chip = () => screen.getByRole('button', { name: /^Chapter language:/ });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ChapterLanguagePicker', () => {
  it.each([
    [{ kind: 'only', tags: ['es'] }, 'ES2', 'Chapter language: Spanish (ES), 2 chapters'],
    [{ kind: 'all' }, 'All2', 'Chapter language: All languages, 2 chapters'],
    [
      { kind: 'only', tags: ['pt-BR', 'en', 'fr', 'de'] },
      'PT-BR, EN +22',
      'Chapter language: Brazilian Portuguese, English, French, German (PT-BR, EN +2), 2 chapters',
    ],
    [{ kind: 'only', tags: ['und'] }, 'Unknown2', 'Chapter language: Unknown language, 2 chapters'],
  ] as const)('shows %j as a short code and names it in full', (selection, shown, name) => {
    setup({ selection });
    const visible = [...chip().querySelectorAll('span[aria-hidden]')].map((el) => el.textContent);
    expect(visible.join('')).toBe(shown);
    expect(chip()).toHaveAccessibleName(name);
  });

  it('Given no choice, Then plain text holds the place, and a late choice replaces it with the button', () => {
    const list = (language?: ChapterLanguageChoice) => (
      <MangaChapterList
        chapters={LOCAL.filter((item) => item.language === 'es')}
        mappingId={MAPPING}
        onOpenChapter={() => {}}
        language={language}
      />
    );
    const { container, rerender } = render(list());
    const text = container.querySelector('[data-chapter-language-text]');
    expect(text).toHaveTextContent('Chapter language: Spanish (ES), 2 chaptersES2');
    expect(screen.queryByRole('button', { name: /^Chapter language:/ })).toBeNull();
    const row = text!.parentElement;

    rerender(
      list({
        selection: { kind: 'only', tags: ['es'] },
        title: undefined,
        settings: { kind: 'only', tags: ['es'] },
        options: [{ tag: 'es', count: 2 }, { tag: 'en' }],
        offline: false,
        loading: false,
        onChoose: () => {},
      }),
    );
    expect(container.querySelector('[data-chapter-language-text]')).toBeNull();
    expect(chip().parentElement).toBe(row);
  });

  it('lists code, own name and count, the settings languages first, then all, then the way back', async () => {
    const { user } = setup();
    await user.click(chip());
    const dialog = await screen.findByRole('dialog', { name: 'Chapter language' });
    const rows = within(dialog).getAllByRole('listitem');
    expect(
      rows
        .map((row) => within(row).getByRole('button'))
        .map((row) => row.getAttribute('aria-pressed')),
    ).toEqual(['false', 'true', 'false', 'false', 'false']);
    expect(rows[0]).toHaveTextContent('ENEnglish11 chapter');
    expect(rows[1]).toHaveTextContent('ESEspañol22 chapters');
    // Never fetched: its count is unknown, so neither it nor the total is shown.
    expect(rows[2]).toHaveTextContent(/^FRFrançais$/);
    expect(rows[3]).toHaveTextContent(/^All languages$/);
    expect(rows[4]).toHaveTextContent('Same as my settings');
    expect(within(rows[1]!).getByText('Español')).toHaveAttribute('lang', 'es');
  });

  it('Given no choice of its own, Then the title has no way back to offer, and all counts rows as its chip would', async () => {
    const { user } = setup({
      title: undefined,
      options: [
        { tag: 'es', count: 2 },
        { tag: 'en', count: 1 },
      ],
    });
    await user.click(chip());
    const dialog = await screen.findByRole('dialog', { name: 'Chapter language' });
    expect(within(dialog).queryByRole('button', { name: /^Same as my settings/ })).toBeNull();
    expect(within(dialog).getByRole('button', { name: /^All languages/ })).toHaveTextContent('2');
  });

  it.each([
    [/^English/, { kind: 'only', tags: ['en'] }],
    [/^All languages/, { kind: 'all' }],
    [/^Same as my settings/, undefined],
  ] as const)('chooses %s, closes and returns focus to the chip', async (name, expected) => {
    const { user, onChoose } = setup();
    await user.click(chip());
    const dialog = await screen.findByRole('dialog', { name: 'Chapter language' });
    await user.click(within(dialog).getByRole('button', { name }));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(expected);
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await vi.waitFor(() => expect(chip()).toHaveFocus());
  });

  it('opens a titled, described sheet on a touch device', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('coarse'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { user } = setup();
    await user.click(chip());
    const sheet = await screen.findByRole('dialog', { name: 'Chapter language' });
    expect(sheet).toHaveAttribute('data-sheet-layout', 'fixed');
    expect(sheet).toHaveAccessibleDescription(/Only for this title/);
  });

  it('says why the list is short when offline, and marks the chip busy while loading', async () => {
    const { user } = setup({ offline: true, loading: true, options: [{ tag: 'es', count: 2 }] });
    expect(chip()).toHaveAttribute('aria-busy', 'true');
    await user.click(chip());
    const dialog = await screen.findByRole('dialog', { name: 'Chapter language' });
    expect(dialog).toHaveTextContent("You're offline, so only saved languages are listed.");
  });

  it('keeps saved chapters listed with a retry when loading more languages fails', async () => {
    const { user, onRetryLoad } = setup({}, 'The source did not answer.');
    expect(screen.getByRole('button', { name: 'Open Chapter 1' })).toBeInTheDocument();
    expect(screen.getByText('The source did not answer.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalledOnce();
  });

  it('reads one chapter in another language from its own menu, only where it exists', async () => {
    const { user, onOpenChapter, onChoose } = setup();
    await user.click(screen.getByRole('button', { name: 'More actions for chapter 1' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Read in English' }));
    expect(onOpenChapter).toHaveBeenCalledWith('en-1');
    expect(onChoose).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'More actions for chapter 2' })).toBeNull();
  });
});
