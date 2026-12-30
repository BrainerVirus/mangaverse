// @vitest-environment jsdom
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMangaIdentityWithInitialMapping,
  createSqlJsHarness,
  setMangaChapterSelection,
  upsertChapterWithPages,
  upsertInstalledExtension,
  upsertMangaIdentity,
} from '@/data/testing';
import { getMangaIdentity } from '@/data/reader-repository';
import { upsertAppSettings } from '@/data/settings-repository';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activateLocale } from '@/i18n/runtime';
import type { hydrateProviderChaptersForMapping } from '@/queries/provider-query-options.js';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import type { ReaderPageData } from '@app/reader/core';
import {
  getDefaultAppSettings,
  toChapterId,
  toExtensionInstallId,
  toProviderId,
  type ChapterId,
  type ContentSelection,
} from '@app/shared';
import { ReaderChapterPicker } from './ReaderChapterPicker.js';

// jsdom makes `@app/db`'s module URL non-file, so point the harness at the migrations on disk.
process.env.MANGAVERSE_MIGRATIONS_FOLDER ??= join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../../packages/db/migrations',
);

const provider = vi.hoisted(() => ({
  hydrate: vi.fn<typeof hydrateProviderChaptersForMapping>(),
}));

vi.mock('@/queries/provider-query-options.js', async (original) => ({
  ...(await original<object>()),
  hydrateProviderChaptersForMapping: provider.hydrate,
}));

/** A title of one source with chapters saved per language, open on Spanish chapter 3. */
async function title(input: {
  readonly saved: Readonly<Record<string, readonly number[]>>;
  readonly offered?: readonly string[];
  readonly settings?: ContentSelection;
  readonly choice?: ContentSelection;
}) {
  const { db } = await createSqlJsHarness();
  const created = await createMangaIdentityWithInitialMapping(db, {
    canonicalTitle: 'Drum',
    status: 'ongoing',
    contentRating: 'safe',
    providerId: toProviderId('prov-a'),
    providerMangaId: 'drum',
  });
  if (!created.ok) throw new Error(created.error.message);
  const { mangaId, mappingId } = created.value;
  // What the source says the title can be read in.
  if (input.offered !== undefined) {
    const identity = (await getMangaIdentity(db, mangaId))!;
    await upsertMangaIdentity(db, {
      ...identity,
      providerMappings: identity.providerMappings.map((mapping) => ({
        ...mapping,
        availableLanguages: input.offered!,
      })),
    });
  }
  const save = async (language: string, index: number) => {
    const written = await upsertChapterWithPages(db, {
      chapterId: toChapterId(`${language}-${index}`),
      mangaId,
      providerMappingId: mappingId,
      providerId: 'prov-a',
      // Two languages of one number are two releases, told apart by their ids.
      releaseId: `${language}-${index}`,
      language,
      title: `${language.toUpperCase()} ${index}`,
      index,
      pages: [],
    });
    if (!written.ok) throw new Error(written.error.message);
  };
  for (const [language, numbers] of Object.entries(input.saved)) {
    for (const index of numbers) await save(language, index);
  }
  await upsertInstalledExtension(db, {
    id: toExtensionInstallId('prov-a'),
    manifest: {
      id: toProviderId('prov-a'),
      name: 'Source A',
      version: '1.0.0',
      source: { url: 'https://example.com' },
      compatibility: { platforms: ['desktop', 'web'] },
      network: { domains: ['example.com'] },
      capabilities: { 'metadata.chapters': true },
      permissions: ['network.http'],
      languages: ['es', 'en', 'fr'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      checksum: 'b'.repeat(64),
    },
    sourceUrl: 'https://example.com',
    installedVersion: '1.0.0',
    enabled: true,
    installedAt: '2026-12-29T00:00:00.000Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  });
  await upsertAppSettings(db, {
    ...getDefaultAppSettings(),
    contentLanguages: input.settings ?? { kind: 'only', tags: ['es', 'en'] },
  });
  if (input.choice !== undefined) await setMangaChapterSelection(db, mangaId, input.choice);
  const data = {
    mangaId,
    chapterId: toChapterId('es-3'),
    providerId: 'prov-a',
    chapterLanguage: 'es',
  } as ReaderPageData;
  const choice = async () => (await getMangaIdentity(db, mangaId))?.chapterSelection;
  return { db, data, mangaId, save, choice };
}

function open(setup: Awaited<ReturnType<typeof title>>, { online = true } = {}) {
  const onOpenChapter = vi.fn<(id: ChapterId) => void>();
  const onOpenChange = vi.fn<(open: boolean) => void>();
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <LocaleScope>
        <ReaderChapterPicker
          slot={{ open: true, onOpenChange, phoneLayout: true, restoreFocus: () => {} }}
          data={setup.data}
          db={setup.db}
          online={online}
          onOpenChapter={onOpenChapter}
        />
      </LocaleScope>
    </QueryClientProvider>,
  );
  return { onOpenChapter, onOpenChange };
}

const tab = (name: string) => screen.getByRole('tab', { name });
const wheel = () => within(frontFace()).getByRole('listbox', { name: 'Chapters' });
const centered = () => within(wheel()).getByRole('option', { selected: true });
/** jsdom loads no stylesheet, so the face in front is the one that is not inert. */
const frontFace = () => document.querySelector<HTMLElement>('[data-drum-face]:not([inert])')!;

beforeEach(async () => {
  await activateLocale('en');
  provider.hydrate.mockReset().mockResolvedValue(0);
});

afterEach(() => {
  cleanup();
  setInAppReducedMotionPreference(false);
});

describe('ReaderChapterPicker', () => {
  it('Given one language for the title, Then there is only the wheel', async () => {
    open(await title({ saved: { es: [1, 2, 3], fr: [1] } }));

    await waitFor(() => expect(centered().textContent).toBe('ES 3'));
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tabpanel')).toBeNull();
  });

  it('Given two languages, When English is turned to, Then it opens at the number being read and nothing is saved', async () => {
    const setup = await title({ saved: { es: [1, 2, 3, 4], en: [1, 2, 4, 5] } });
    const { onOpenChapter } = open(setup);

    await waitFor(() => expect(tab('Spanish').getAttribute('aria-selected')).toBe('true'));
    expect(screen.getByRole('button', { name: 'Done' })).toBeDefined();
    fireEvent.click(tab('English'));

    expect(tab('English').getAttribute('aria-selected')).toBe('true');
    expect(tab('English').getAttribute('aria-controls')).toBe(frontFace().id);
    expect(frontFace().getAttribute('role')).toBe('tabpanel');
    expect(frontFace().getAttribute('aria-labelledby')).toBe(tab('English').id);
    // No EN 3: of EN 2 and EN 4, as close as each other, the earlier.
    expect(centered().textContent).toBe('EN 2');
    expect(screen.getByRole('button', { name: 'Open EN 2' })).toBeDefined();
    expect(await setup.choice()).toBeUndefined();
    expect(onOpenChapter).not.toHaveBeenCalled();
  });

  it('Given focus on a tab or a wheel, When Left and Right are pressed, Then the drum turns and focus follows', async () => {
    open(await title({ saved: { es: [3], en: [3] } }));
    await waitFor(() => expect(tab('Spanish')).toBeDefined());

    tab('Spanish').focus();
    fireEvent.keyDown(tab('Spanish'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tab('English'));
    expect(centered().textContent).toBe('EN 3');

    wheel().focus();
    fireEvent.keyDown(wheel(), { key: 'ArrowLeft' });
    expect(tab('Spanish').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(wheel());
    expect(centered().textContent).toBe('ES 3');
  });

  it('Given reduced motion, When the language changes, Then no face is transformed', async () => {
    setInAppReducedMotionPreference(true);
    open(await title({ saved: { es: [3], en: [3] } }));
    await waitFor(() => expect(tab('English')).toBeDefined());

    fireEvent.click(tab('English'));

    const faces = [...document.querySelectorAll<HTMLElement>('[data-drum-face]')];
    expect(faces.map((face) => face.style.transform)).toEqual(['', '']);
    expect(faces.map((face) => face.hasAttribute('inert'))).toEqual([true, false]);
  });

  it('Given a title set to Spanish, When an English chapter is opened, Then the title is set to English first', async () => {
    const setup = await title({
      saved: { es: [3, 4], en: [3, 4] },
      choice: { kind: 'only', tags: ['es'] },
    });
    const { onOpenChapter, onOpenChange } = open(setup);
    await waitFor(() => expect(tab('English')).toBeDefined());

    fireEvent.click(tab('English'));
    fireEvent.click(screen.getByRole('button', { name: 'Open EN 3' }));

    await waitFor(() => expect(onOpenChapter).toHaveBeenCalledWith('en-3'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(await setup.choice()).toEqual({ kind: 'only', tags: ['en'] });
  });

  it('Given settings that already let English through, When an English chapter is opened, Then the title stays unchosen', async () => {
    const setup = await title({ saved: { es: [3], en: [3] } });
    const { onOpenChapter } = open(setup);
    await waitFor(() => expect(tab('English')).toBeDefined());

    fireEvent.click(tab('English'));
    fireEvent.click(screen.getByRole('button', { name: 'Open EN 3' }));

    expect(onOpenChapter).toHaveBeenCalledWith('en-3');
    expect(await setup.choice()).toBeUndefined();
  });

  it('Given the open chapter itself, When Done is pressed, Then the sheet closes and nothing changes', async () => {
    const setup = await title({ saved: { es: [3], en: [3] } });
    const { onOpenChapter, onOpenChange } = open(setup);

    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onOpenChapter).not.toHaveBeenCalled();
    expect(await setup.choice()).toBeUndefined();
  });

  it('Given a language only the source has, When it is turned to, Then it is asked for alone and its chapters arrive in place', async () => {
    const setup = await title({ saved: { es: [3] }, offered: ['es', 'en'] });
    let arrive = () => {};
    provider.hydrate.mockImplementation(async () => {
      await new Promise<void>((resolve) => (arrive = resolve));
      await setup.save('en', 3);
      return 1;
    });
    open(setup);
    await waitFor(() => expect(tab('English')).toBeDefined());
    // A neighbouring face asks for nothing.
    expect(provider.hydrate).not.toHaveBeenCalled();

    fireEvent.click(tab('English'));

    const status = () => within(frontFace()).getByRole('status').textContent;
    expect(status()).toBe('Loading the chapters in English…');
    expect(screen.queryByRole('button', { name: /^(Done|Open)/ })).toBeNull();
    await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
    expect(provider.hydrate.mock.calls[0]?.slice(3)).toEqual([
      undefined,
      { kind: 'only', tags: ['en'] },
    ]);

    arrive();
    expect(await screen.findByRole('button', { name: 'Open EN 3' })).toBeDefined();
    expect(await setup.choice()).toBeUndefined();
  });

  it('Given the source does not answer, Then the face says so and Retry asks again', async () => {
    const setup = await title({ saved: { es: [3] }, offered: ['es', 'en'] });
    provider.hydrate.mockRejectedValueOnce(new Error('down')).mockImplementationOnce(async () => {
      await setup.save('en', 3);
      return 1;
    });
    open(setup);
    fireEvent.click(await screen.findByRole('tab', { name: 'English' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not load the chapters in English.',
    );
    const retry = screen.getByRole('button', { name: 'Retry' });
    retry.focus();
    fireEvent.click(retry);
    // The button goes away as it loads; the keyboard keeps its place in the picker.
    expect(frontFace()).toHaveFocus();

    expect(await screen.findByRole('button', { name: 'Open EN 3' })).toBeDefined();
  });

  it('Given no connection, Then an unsaved language says so and the source is not asked', async () => {
    open(await title({ saved: { es: [3] }, offered: ['es', 'en'] }), { online: false });

    fireEvent.click(await screen.findByRole('tab', { name: 'English' }));

    expect(within(frontFace()).getByRole('status').textContent).toBe(
      "You're offline. Connect to load the chapters in English.",
    );
    expect(provider.hydrate).not.toHaveBeenCalled();
  });

  it('Given a source that answers with nothing in that language, Then the face says there are none', async () => {
    open(await title({ saved: { es: [3] }, offered: ['es', 'en'] }));

    fireEvent.click(await screen.findByRole('tab', { name: 'English' }));

    await waitFor(() =>
      expect(within(frontFace()).getByRole('status').textContent).toBe(
        'No chapters in English at this shop.',
      ),
    );
  });
});
