import { describe, expect, it } from 'vitest';
import { toChapterId } from '@app/shared';

import { createRecipeIdentityMapping } from './recipe-identity.js';

function identity(providerId: string) {
  return createRecipeIdentityMapping(providerId, 'https://example.com');
}

describe('recipe chapter identity', () => {
  it('Given one release id under two providers, When mapped, Then the app ids cannot collide', () => {
    const first = identity('alpha').toChapter('manga-1', {
      id: 'raw-1',
      releaseId: 'release-1',
      title: 'One',
      index: 1,
    });
    const second = identity('beta').toChapter('manga-1', {
      id: 'raw-1',
      releaseId: 'release-1',
      title: 'One',
      index: 1,
    });
    expect(first.id).not.toBe(second.id);
    expect(String(first.id)).toBe('rcp-alpha-ch-release-1');
    expect(String(second.id)).toBe('rcp-beta-ch-release-1');
  });

  it('Given a changed raw request id, When the same release is mapped, Then the app id is unchanged', () => {
    const mapping = identity('alpha');
    const before = mapping.toChapter('manga-1', {
      id: 'raw-a',
      releaseId: 'release-1',
      title: 'One',
      index: 1,
    });
    const after = mapping.toChapter('manga-1', {
      id: 'raw-b',
      releaseId: 'release-1',
      title: 'One renamed',
      index: 1,
    });
    expect(after.id).toBe(before.id);
    expect(after.providerChapterId).toBe('raw-b');
    expect(after.releaseId).toBe('release-1');
    expect(mapping.parseAppChapterId(after.id)).toBe('release-1');
    expect(mapping.parseAppChapterId(toChapterId('other'))).toBeNull();
  });

  it('Given no language, When mapped, Then the chapter carries the unknown sentinel', () => {
    const chapter = identity('alpha').toChapter('manga-1', {
      id: 'raw-1',
      title: 'One',
      index: 1,
    });
    expect(chapter.language).toBe('und');
    expect(chapter.releaseId).toBe('raw-1');
  });

  it('Given a provider language spelling, When mapped, Then it is canonical', () => {
    const chapter = identity('alpha').toChapter('manga-1', {
      id: 'raw-1',
      language: 'pt-br',
      title: 'Um',
      index: 1,
    });
    expect(chapter.language).toBe('pt-BR');
  });

  it('Given a single-language recipe mapping, When a chapter omits language or carries und, Then it inherits the declared language (#912)', () => {
    const english = createRecipeIdentityMapping('asura', 'https://asurascans.com', {
      languages: ['en'],
    });
    const missing = english.toChapter('manga-1', { id: 'c1', title: 'Ch 1', index: 1 });
    const unknown = english.toChapter('manga-1', {
      id: 'c2',
      language: 'und',
      title: 'Ch 2',
      index: 2,
    });
    const explicit = english.toChapter('manga-1', {
      id: 'c3',
      language: 'es',
      title: 'Cap 3',
      index: 3,
    });
    expect(missing.language).toBe('en');
    expect(unknown.language).toBe('en');
    expect(explicit.language).toBe('es');

    const multi = createRecipeIdentityMapping('multi', 'https://multi.example.com', {
      languages: ['en', 'es'],
    });
    expect(multi.toChapter('manga-1', { id: 'c4', title: 'Ch 4', index: 4 }).language).toBe('und');
  });

  it('Given a release, When page ids are minted, Then they key on the release, not the raw id', () => {
    const mapping = identity('alpha');
    const pages = [{ index: 0, imageUrl: 'https://cdn.example.com/1.png' }];
    const fromRelease = mapping.toChapterPages('release-1', pages);
    expect(fromRelease[0]?.id).toBe('rcp-alpha-page-release-1-0');
    expect(String(fromRelease[0]?.id)).not.toContain('raw');
  });

  it('Given a hostile release id, When parsed by another provider, Then the namespace wins', () => {
    const alpha = identity('alpha');
    const chapter = alpha.toChapter('manga-1', {
      id: 'raw-1',
      releaseId: 'beta-ch-forged',
      title: 'One',
      index: 1,
    });
    expect(identity('beta').parseAppChapterId(chapter.id)).toBeNull();
    expect(alpha.parseAppChapterId(chapter.id)).toBe('beta-ch-forged');
  });
});
