import { beforeEach, describe, expect, it } from 'vitest';
import type { MangaId, MangaIdentity } from '@app/shared';
import { useQuickLookStore } from '../useQuickLookStore';

const manga = (id: string): MangaIdentity =>
  ({
    id: id as MangaId,
    canonicalTitle: `Title ${id}`,
    alternativeTitles: [],
    authors: [],
    artists: [],
    tags: [],
    status: 'ongoing',
    contentRating: 'safe',
    providerMappings: [],
    defaultProviderMappingId: `map-${id}`,
    merged: false,
  }) as MangaIdentity;

describe('useQuickLookStore', () => {
  beforeEach(() => {
    useQuickLookStore.setState({ target: null });
  });

  it('starts closed and never persists the target', () => {
    expect(useQuickLookStore.getState().target).toBeNull();
    useQuickLookStore.getState().open({ mangaId: 'm1' as MangaId });
    expect(useQuickLookStore.getState().target).toEqual({ mangaId: 'm1' });
    expect(globalThis.localStorage?.length ?? 0).toBe(0);
  });

  it('opens and keeps the card snapshot plus optional entry id', () => {
    const target = {
      mangaId: manga('m1').id,
      entryId: 'e1' as never,
      manga: manga('m1'),
    };
    useQuickLookStore.getState().open(target);
    expect(useQuickLookStore.getState().target).toBe(target);
    const sameState = useQuickLookStore.getState();
    useQuickLookStore.getState().open({ ...target, manga: manga('m1') });
    expect(useQuickLookStore.getState().target).toBe(sameState.target);
  });

  it('toggles the same title closed and another title open', () => {
    useQuickLookStore.getState().toggle({ mangaId: 'm1' as MangaId });
    expect(useQuickLookStore.getState().target?.mangaId).toBe('m1');
    useQuickLookStore.getState().toggle({ mangaId: 'm1' as MangaId });
    expect(useQuickLookStore.getState().target).toBeNull();
    useQuickLookStore.getState().toggle({ mangaId: 'm1' as MangaId });
    useQuickLookStore.getState().toggle({ mangaId: 'm2' as MangaId });
    expect(useQuickLookStore.getState().target?.mangaId).toBe('m2');
  });

  it('closes idempotently', () => {
    const closed = useQuickLookStore.getState();
    useQuickLookStore.getState().close();
    expect(useQuickLookStore.getState()).toBe(closed);
    useQuickLookStore.getState().open({ mangaId: 'm1' as MangaId });
    useQuickLookStore.getState().close();
    expect(useQuickLookStore.getState().target).toBeNull();
  });

  it('follows focus only while open', () => {
    useQuickLookStore.getState().follow({ mangaId: 'm1' as MangaId });
    expect(useQuickLookStore.getState().target).toBeNull();
    useQuickLookStore.getState().open({ mangaId: 'm1' as MangaId });
    const open = useQuickLookStore.getState();
    useQuickLookStore.getState().follow({ mangaId: 'm1' as MangaId });
    expect(useQuickLookStore.getState().target).toBe(open.target);
    useQuickLookStore.getState().follow({ mangaId: 'm2' as MangaId, manga: manga('m2') });
    expect(useQuickLookStore.getState().target).toEqual({
      mangaId: 'm2',
      manga: manga('m2'),
    });
  });
});
