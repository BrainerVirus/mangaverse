import { describe, expect, it } from 'vitest';
import {
  appSettingKey,
  categoryMembershipKey,
  chapterReadStateKey,
  identityKey,
  installedExtensionKey,
  isSameRecordKey,
  keyParts,
  libraryEntryKey,
  mangaTitleKey,
  preferenceKey,
  providerMappingKey,
  providerSettingKey,
  trackingLinkKey,
} from './keys.js';

describe('stable keys', () => {
  it('uses the identity UUID for identities, library entries and preferences', () => {
    expect(identityKey('id-1')).toBe('id-1');
    expect(libraryEntryKey('id-1')).toBe('id-1');
    expect(preferenceKey('global')).toBe('global');
    expect(preferenceKey('title:id-1')).toBe('title:id-1');
  });

  it('combines provider id and provider manga id for a mapping', () => {
    const key = providerMappingKey('mangadex', 'abc');
    expect(keyParts(key)).toEqual(['mangadex', 'abc']);
    // Length prefixing keeps two components apart even when one holds the other's text.
    expect(providerMappingKey('a', 'b:c')).not.toBe(providerMappingKey('a:b', 'c'));
  });

  it('keys chapter read state by mapping key plus provider chapter id', () => {
    expect(keyParts(chapterReadStateKey('mangadex', 'abc', 'ch-9'))).toEqual([
      'mangadex',
      'abc',
      'ch-9',
    ]);
  });

  it('round-trips components containing separators, colons and empty strings', () => {
    expect(keyParts(providerMappingKey('', ''))).toEqual(['', '']);
    expect(keyParts(providerMappingKey('a:b', 'c:d:e'))).toEqual(['a:b', 'c:d:e']);
    expect(keyParts(chapterReadStateKey('p', 'm:1', 'ch:2'))).toEqual(['p', 'm:1', 'ch:2']);
    // A component equal to another pair's join never collides.
    expect(providerMappingKey('ab', 'c')).not.toBe(providerMappingKey('a', 'bc'));
    expect(mangaTitleKey('id', '', 'T')).toBeDefined();
    expect(keyParts(mangaTitleKey('id', '', 'T'))).toEqual(['id', '', 'T']);
  });

  it.each([
    ['', []],
    ['no-colon-here', []],
    ['x:abc', []],
    ['-1:abc', []],
    ['1.5:abc', []],
    ['2:ab3:xyz', ['ab', 'xyz']],
    ['0:', ['']],
    ['3:abc', ['abc']],
    ['5:ab', ['ab']],
  ] as const)('keyParts(%j) -> %j', (key, expected) => {
    expect(keyParts(key)).toEqual(expected);
  });

  it('isSameRecordKey is exact string equality, case included', () => {
    expect(isSameRecordKey('a:1:b', 'a:1:b')).toBe(true);
    expect(isSameRecordKey('', '')).toBe(true);
    expect(isSameRecordKey('a', 'A')).toBe(false);
    expect(isSameRecordKey('a:1:b', 'a:1:c')).toBe(false);
  });

  it('keys memberships, titles, tracking links and settings', () => {
    expect(keyParts(categoryMembershipKey('id-1', 'cat-2'))).toEqual(['id-1', 'cat-2']);
    expect(keyParts(mangaTitleKey('id-1', 'en', 'Title'))).toEqual(['id-1', 'en', 'Title']);
    expect(keyParts(trackingLinkKey('id-1', 'anilist'))).toEqual(['id-1', 'anilist']);
    expect(installedExtensionKey('mangadex')).toBe('mangadex');
    expect(appSettingKey('explicitContent')).toBe('explicitContent');
    expect(keyParts(providerSettingKey('mangadex', 'language'))).toEqual(['mangadex', 'language']);
  });
});
