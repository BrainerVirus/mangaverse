import { describe, expect, it } from 'vitest';
import { toProviderId } from '@app/shared';
import type { ProviderManifest, ProviderSettingsValues } from '@app/shared';

import { applyExplicitContentGate } from '../provider-settings.js';
import {
  draftFromSettings,
  emptyProviderSettingsDraft,
  hasEditableProviderSettings,
  providerSettingsSelectionPreview,
  providerSettingsSupport,
  settingsFromDraft,
} from '../settings-draft.js';

const manifest = (overrides: Partial<ProviderManifest> = {}): ProviderManifest => ({
  id: toProviderId('p'),
  name: 'P',
  version: '1',
  source: { url: 'https://p.example' },
  compatibility: { platforms: ['web'] },
  capabilities: {
    'metadata.languages': true,
    'content.nsfw': true,
    'content.ratingFilter': true,
    'content.tagFilter': true,
  },
  capabilityDetails: [{ key: 'ops.officialApi', supported: true, rateLimitRpm: 40 }],
  settingsSupport: {
    regionLocales: ['en-US', 'ja-JP'],
    defaultSorts: ['latest', 'popular'],
    providerOptionKeys: ['quality'],
  },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: true, suggestive: true, violence: false },
  ...overrides,
});

describe('providerSettingsSupport', () => {
  it('reads capability and manifest declarations', () => {
    const support = providerSettingsSupport(manifest());
    expect(support).toEqual({
      languages: true,
      nsfw: true,
      ratings: true,
      tags: true,
      auth: false,
      rateLimit: true,
      regionLocales: ['en-US', 'ja-JP'],
      defaultSorts: ['latest', 'popular'],
      providerOptionKeys: ['quality'],
    });
    expect(hasEditableProviderSettings(support)).toBe(true);
  });

  it('hides every setting a provider does not declare', () => {
    const support = providerSettingsSupport(
      manifest({
        capabilities: { 'discovery.search': true },
        capabilityDetails: [],
        settingsSupport: {},
      }),
    );
    expect(hasEditableProviderSettings(support)).toBe(false);
  });

  it('detects auth capabilities', () => {
    expect(providerSettingsSupport(manifest({ capabilities: { 'auth.login': true } })).auth).toBe(
      true,
    );
  });

  it('keeps auth-only settings editable so the auth placeholder is not hidden', () => {
    const support = providerSettingsSupport(
      manifest({
        capabilities: { 'auth.login': true },
        capabilityDetails: [],
        settingsSupport: {},
      }),
    );
    expect(support.auth).toBe(true);
    expect(hasEditableProviderSettings(support)).toBe(true);
  });
});

describe('providerSettingsSelectionPreview', () => {
  it('resolves the draft override over the app choice before saving', () => {
    const base = { ...emptyProviderSettingsDraft(), contentSelection: 'inherit' as const };
    expect(
      providerSettingsSelectionPreview(base, { kind: 'only', tags: ['ja'] }, ['en', 'ja']),
    ).toMatchObject({ source: 'app', languages: ['ja'], noMatch: false });

    const override = { ...base, contentSelection: 'only' as const, contentLanguages: 'fr' };
    expect(
      providerSettingsSelectionPreview(override, { kind: 'only', tags: ['ja'] }, ['en', 'ja']),
    ).toMatchObject({
      source: 'provider',
      languages: [],
      noMatch: true,
      available: ['en', 'ja'],
    });
  });

  it('treats an incomplete only list as pending validation rather than a no-match preview', () => {
    const draft = { ...emptyProviderSettingsDraft(), contentSelection: 'only' as const };
    expect(providerSettingsSelectionPreview(draft, { kind: 'all' }, ['en', 'ja'])).toMatchObject({
      noMatch: false,
      available: ['en', 'ja'],
    });
  });
});

describe('settingsFromDraft', () => {
  it('trims, splits, dedupes and drops empty values', () => {
    const support = providerSettingsSupport(manifest());
    const result = settingsFromDraft(
      {
        ...emptyProviderSettingsDraft(),
        contentSelection: 'only',
        contentLanguages: ' en, ja , en, ',
        includedTags: 'tag-a, tag-b',
        excludedTags: ' ',
        regionLocale: ' ',
        defaultSort: '',
        rateLimitOverrideRpm: '',
        providerOptions: { quality: ' high ' },
      },
      support,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected settings');
    expect(result.value).toEqual({
      contentSelection: { kind: 'only', tags: ['en', 'ja'] },
      nsfwAllowed: false,
      includedTags: ['tag-a', 'tag-b'],
      providerOptions: { quality: 'high' },
    });
  });

  it('leaves the provider inheriting unless the user picks a scope', () => {
    const support = providerSettingsSupport(manifest());
    const result = settingsFromDraft(emptyProviderSettingsDraft(), support);
    if (!result.ok) throw new Error('expected settings');
    expect(result.value).not.toHaveProperty('contentSelection');
  });

  it('sends all languages or an explicit list, and refuses an empty list', () => {
    const support = providerSettingsSupport(manifest());
    const all = settingsFromDraft(
      { ...emptyProviderSettingsDraft(), contentSelection: 'all' },
      support,
    );
    if (!all.ok) throw new Error('expected settings');
    expect(all.value.contentSelection).toEqual({ kind: 'all' });

    const empty = settingsFromDraft(
      { ...emptyProviderSettingsDraft(), contentSelection: 'only', contentLanguages: ' , ' },
      support,
    );
    expect(empty.ok).toBe(false);
    if (empty.ok) throw new Error('expected failure');
    expect(empty.error.code).toBe('extensions.core.settings.bad_languages');
    expect(empty.error.message).toBe(
      'Enter at least one language for a language list, or choose another language option.',
    );
  });

  it('keeps an explicit nsfw off value and rating list', () => {
    const support = providerSettingsSupport(manifest());
    const result = settingsFromDraft(
      {
        ...emptyProviderSettingsDraft(),
        nsfwAllowed: false,
        contentRatingFilters: ['safe', 'explicit'],
      },
      support,
    );
    if (!result.ok) throw new Error('expected settings');
    expect(result.value.nsfwAllowed).toBe(false);
    expect(result.value.contentRatingFilters).toEqual(['safe', 'explicit']);
  });

  it('rejects a non-numeric rate limit instead of saving it', () => {
    const support = providerSettingsSupport(manifest());
    const result = settingsFromDraft(
      { ...emptyProviderSettingsDraft(), rateLimitOverrideRpm: 'fast' },
      support,
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error.code).toBe('extensions.core.settings.bad_rate_limit');
    expect(result.error.message).toBe('Rate limit must be a non-negative number.');
  });

  it('sends only fields the manifest declares', () => {
    const support = providerSettingsSupport(
      manifest({
        capabilities: { 'metadata.languages': true },
        capabilityDetails: [],
        settingsSupport: {},
      }),
    );
    const result = settingsFromDraft(
      {
        ...emptyProviderSettingsDraft(),
        contentSelection: 'only',
        contentLanguages: 'ja',
        nsfwAllowed: true,
        includedTags: 'tag-a',
        regionLocale: 'en-US',
        defaultSort: 'popular',
        rateLimitOverrideRpm: '10',
      },
      support,
    );
    if (!result.ok) throw new Error('expected settings');
    expect(result.value).toEqual({ contentSelection: { kind: 'only', tags: ['ja'] } });
  });

  it('round-trips saved settings into a draft', () => {
    const saved: ProviderSettingsValues = {
      contentSelection: { kind: 'only', tags: ['en', 'ja'] },
      nsfwAllowed: true,
      contentRatingFilters: ['safe'],
      includedTags: ['a'],
      excludedTags: ['b'],
      regionLocale: 'en-US',
      rateLimitOverrideRpm: 30,
      defaultSort: 'popular',
      providerOptions: { quality: 'high' },
    };
    expect(draftFromSettings(saved)).toMatchObject({
      contentSelection: 'only',
      contentLanguages: 'en, ja',
      contentRatingFilters: ['safe'],
      rateLimitOverrideRpm: '30',
      providerOptions: { quality: 'high' },
    });
    const support = providerSettingsSupport(manifest());
    const result = settingsFromDraft(draftFromSettings(saved), support);
    if (!result.ok) throw new Error('expected settings');
    expect(result.value).toEqual(saved);
  });

  it('preserves the auth placeholder on save for auth-capable providers', () => {
    const authManifest = manifest({
      capabilities: { 'auth.login': true },
      capabilityDetails: [],
      settingsSupport: {},
    });
    const support = providerSettingsSupport(authManifest);
    expect(draftFromSettings({ authStatePlaceholder: 'session' }).authStatePlaceholder).toBe(
      'session',
    );
    const result = settingsFromDraft(
      draftFromSettings({ authStatePlaceholder: 'session' }),
      support,
    );
    if (!result.ok) throw new Error('expected settings');
    expect(result.value).toEqual({ authStatePlaceholder: 'session' });
  });

  it('drops the auth placeholder when the provider declares no auth capability', () => {
    const result = settingsFromDraft(
      { ...emptyProviderSettingsDraft(), authStatePlaceholder: 'session' },
      providerSettingsSupport(manifest({ capabilities: { 'metadata.languages': true } })),
    );
    if (!result.ok) throw new Error('expected settings');
    expect(result.value.authStatePlaceholder).toBeUndefined();
  });
});

describe('applyExplicitContentGate', () => {
  it('forces NSFW off and strips mature ratings when app explicit content is disabled', () => {
    const gated = applyExplicitContentGate(
      { nsfwAllowed: true, contentRatingFilters: ['safe', 'mature', 'explicit'] },
      false,
    );
    expect(gated.nsfwAllowed).toBe(false);
    expect(gated.contentRatingFilters).toEqual(['safe']);
  });

  it('leaves settings untouched when app explicit content is enabled', () => {
    const settings: ProviderSettingsValues = {
      nsfwAllowed: true,
      contentRatingFilters: ['safe', 'explicit'],
    };
    expect(applyExplicitContentGate(settings, true)).toBe(settings);
  });
});
