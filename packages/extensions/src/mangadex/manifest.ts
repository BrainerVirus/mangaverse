import type { ProviderManifest } from '@app/shared';
import { toProviderId } from '@app/shared';

/**
 * First-party MangaDex manifest. Capabilities are declared only for methods
 * this package actually implements; the SDK contract test enforces that.
 */
export const MANGADEX_MANIFEST: ProviderManifest = {
  id: toProviderId('mangadex'),
  name: 'MangaDex',
  version: '0.1.3',
  description: 'Official MangaDex API provider (search, details, chapters, pages).',
  source: {
    url: 'https://mangadex.org',
    homepageUrl: 'https://mangadex.org',
    publisher: 'MangaDex',
  },
  compatibility: {
    platforms: ['web', 'desktop', 'mobile'],
  },
  network: {
    domains: ['api.mangadex.org', 'uploads.mangadex.org', '*.mangadex.network', 'mangadex.org'],
  },
  // Observed MangaDex edge challenge signals. Detection only: desktop may solve
  // this once in the next slice; web reports a typed unavailable.
  clearance: {
    kind: 'browser-session',
    challenge: {
      statuses: [403],
      bodyIncludesAny: [
        'Bot challenge not passed',
        'Browser verification',
        'Powered by POWBlock',
        '/edge/challenge',
      ],
    },
  },
  approvedForWeb: true,
  capabilities: {
    'discovery.search': true,
    'discovery.latest': true,
    'discovery.popular': true,
    'discovery.browse': true,
    'metadata.details': true,
    'metadata.chapters': true,
    'metadata.pages': true,
    'metadata.languages': true,
    'content.nsfw': true,
    'content.ratingFilter': true,
    'content.tagFilter': true,
    'ops.officialApi': true,
  },
  capabilityDetails: [
    { key: 'ops.officialApi', supported: true, rateLimitRpm: 120 },
    {
      key: 'metadata.chapters',
      supported: true,
      knownRestrictions: [
        'Translated chapters follow the effective content-language selection; inherit uses the app choice.',
      ],
    },
  ],
  settingsSupport: {
    defaultSorts: ['latest', 'popular'],
  },
  permissions: ['network.http'],
  // MangaDex's translated-language codes the feed and manga filters accept
  // (canonicalized through the shared tag codec). A selection with no overlap is
  // a typed no-match instead of an English fallback.
  languages: [
    'en',
    'ja',
    'ko',
    'zh',
    'zh-HK',
    'zh-TW',
    'es',
    'es-419',
    'pt',
    'pt-BR',
    'fr',
    'de',
    'it',
    'ru',
    'uk',
    'pl',
    'tr',
    'id',
    'th',
    'vi',
    'ar',
    'hi',
    'cs',
    'el',
    'hu',
    'nl',
    'ro',
    'sv',
    'ca',
    'bg',
    'fa',
    'he',
    'lt',
    'ms',
    'sk',
    'sr',
    'tl',
    'ta',
    'te',
  ],
  contentFlags: {
    nsfw: true,
    suggestive: true,
    violence: true,
  },
};
