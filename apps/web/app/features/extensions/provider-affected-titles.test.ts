// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toLibraryEntryId, toMangaId, toProviderId, toProviderMappingId } from '@app/shared';
import type { LibraryUpdateReport } from '@/features/library';
import type { ProviderAffectedTitle } from '@/data/library-repository';
import { affectedTitlesForProvider } from './provider-affected-titles.js';

const titles: ProviderAffectedTitle[] = [
  {
    entryId: toLibraryEntryId('entry-1'),
    mangaId: toMangaId('manga-1'),
    title: 'Title One',
    providerMappingId: toProviderMappingId('map-1'),
    providerMangaId: 'remote-1',
    unreadCount: 2,
  },
  {
    entryId: toLibraryEntryId('entry-2'),
    mangaId: toMangaId('manga-2'),
    title: 'Title Two',
    providerMappingId: toProviderMappingId('map-2'),
    providerMangaId: 'remote-2',
    unreadCount: 0,
  },
];

function report(items: LibraryUpdateReport['items']): LibraryUpdateReport {
  return {
    status: 'done',
    startedAt: '2026-12-17T14:00:00.000Z',
    finishedAt: '2026-12-17T14:00:05.000Z',
    items,
  };
}

describe('affectedTitlesForProvider', () => {
  it('annotates failed and skipped titles from the report for this provider only', () => {
    const summary = affectedTitlesForProvider(
      titles,
      report([
        {
          entryId: toLibraryEntryId('entry-1'),
          mangaId: toMangaId('manga-1'),
          title: 'Title One',
          providerId: toProviderId('prov-a'),
          status: 'failed',
          newChapterCount: 0,
          updatedChapterCount: 0,
          unreadCount: 2,
          reason: 'Feed unavailable',
        },
        {
          entryId: toLibraryEntryId('entry-2'),
          mangaId: toMangaId('manga-2'),
          title: 'Title Two',
          providerId: toProviderId('prov-b'),
          status: 'skipped',
          newChapterCount: 0,
          updatedChapterCount: 0,
          unreadCount: 0,
          reason: 'Provider disabled',
        },
      ]),
      'prov-a',
    );

    expect(summary.hasRecentFailures).toBe(true);
    expect(summary.titles).toEqual([
      { ...titles[0], status: 'failed', reason: 'Feed unavailable' },
      titles[1],
    ]);
  });

  it('keeps a provider recently failing even when the failed title is no longer listed', () => {
    const summary = affectedTitlesForProvider(
      [titles[0]!],
      report([
        {
          entryId: toLibraryEntryId('entry-gone'),
          mangaId: toMangaId('manga-gone'),
          title: 'Gone',
          providerId: toProviderId('prov-a'),
          status: 'skipped',
          newChapterCount: 0,
          updatedChapterCount: 0,
          unreadCount: 0,
          reason: 'No provider mapping for this title.',
        },
      ]),
      'prov-a',
    );

    expect(summary.hasRecentFailures).toBe(true);
    expect(summary.titles).toEqual([titles[0]]);
  });

  it('answers no recent failures when the report is missing or has no failure for the provider', () => {
    expect(affectedTitlesForProvider(titles, undefined, 'prov-a')).toEqual({
      titles,
      hasRecentFailures: false,
    });
    expect(
      affectedTitlesForProvider(
        titles,
        report([
          {
            entryId: toLibraryEntryId('entry-1'),
            mangaId: toMangaId('manga-1'),
            title: 'Title One',
            providerId: toProviderId('prov-a'),
            status: 'done',
            newChapterCount: 2,
            updatedChapterCount: 0,
            unreadCount: 2,
          },
        ]),
        'prov-a',
      ),
    ).toEqual({ titles, hasRecentFailures: false });
  });
});
