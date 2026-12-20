import type { ProviderCapabilityKey, ProviderPermission } from '@app/shared';

/** Package English defaults for capability enum keys; unknown keys stay verbatim. */
const DEFAULT_CAPABILITY_LABELS: Readonly<Record<ProviderCapabilityKey, string>> = {
  'discovery.search': 'Search',
  'discovery.advancedSearch': 'Advanced search',
  'discovery.latest': 'Latest updates',
  'discovery.popular': 'Popular titles',
  'discovery.browse': 'Browse catalogs',
  'metadata.details': 'Series details',
  'metadata.chapters': 'Chapter lists',
  'metadata.pages': 'Page images',
  'metadata.recommendations': 'Recommendations',
  'metadata.relatedTitles': 'Related titles',
  'metadata.tags': 'Tags',
  'metadata.languages': 'Languages',
  'auth.login': 'Login',
  'auth.logout': 'Logout',
  'auth.library': 'Remote library',
  'content.nsfw': 'Mature content',
  'content.ratingFilter': 'Content rating filters',
  'content.tagFilter': 'Tag filters',
  'download.chapters': 'Chapter downloads',
  'download.pages': 'Page downloads',
  'tracking.sync': 'Progress sync',
  'tracking.link': 'External tracking links',
  'ops.officialApi': 'Official API',
  'ops.scraping': 'Web scraping',
  'ops.antiBot': 'Anti-bot measures',
};

const DEFAULT_PERMISSION_LABELS: Readonly<
  Record<ProviderPermission, { readonly label: string; readonly description: string }>
> = {
  'network.http': {
    label: 'HTTP network',
    description: 'Access remote servers over HTTP or HTTPS.',
  },
  'network.websocket': {
    label: 'WebSocket network',
    description: 'Use WebSocket connections.',
  },
  'storage.local': {
    label: 'Local storage',
    description: 'Persist small amounts of data locally.',
  },
  'storage.read': {
    label: 'Read storage',
    description: 'Read stored provider data.',
  },
  'storage.write': {
    label: 'Write storage',
    description: 'Write stored provider data.',
  },
};

export function defaultCapabilityLabel(key: string): string {
  return DEFAULT_CAPABILITY_LABELS[key as ProviderCapabilityKey] ?? key;
}

export function defaultPermissionLabel(key: string): string {
  return DEFAULT_PERMISSION_LABELS[key as ProviderPermission]?.label ?? key;
}

export function defaultPermissionDescription(key: string): string {
  return DEFAULT_PERMISSION_LABELS[key as ProviderPermission]?.description ?? '';
}
