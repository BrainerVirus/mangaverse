import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  EmptyState as BaseEmptyState,
  ErrorState as BaseErrorState,
  type EmptyStateProps,
  type EmptyStateType,
  type ErrorStateProps,
} from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

/**
 * The app's ErrorState and EmptyState. The design system keeps English
 * defaults for its stories and for packages without a catalog; every web
 * surface renders these instead, so no built-in default reaches the page.
 * `localized-states.test.ts` fails a web file that imports the bare ones.
 */
export function ErrorState(props: ErrorStateProps) {
  return (
    <LocaleScope>
      <LocalizedErrorState {...props} />
    </LocaleScope>
  );
}

function LocalizedErrorState({ labels, ...props }: ErrorStateProps) {
  const { t } = useLingui();
  return (
    <BaseErrorState
      {...props}
      labels={{
        back: t({ id: 'state.error.back', message: 'Go Back' }),
        retry: t({ id: 'state.error.retry', message: 'Retry' }),
        copied: t({ id: 'state.error.copied', message: 'Copied' }),
        copyFailed: t({ id: 'state.error.copyFailed', message: 'Couldn’t copy' }),
        ...labels,
      }}
    />
  );
}

const EMPTY_COPY: Readonly<
  Record<
    EmptyStateType,
    { readonly title: MessageDescriptor; readonly description: MessageDescriptor }
  >
> = {
  'no-library': {
    title: msg({ id: 'state.empty.noLibrary.title', message: 'Your library is empty' }),
    description: msg({
      id: 'state.empty.noLibrary.description',
      message: 'Start by adding manga to your library from a provider.',
    }),
  },
  'no-provider': {
    title: msg({ id: 'state.empty.noProvider.title', message: 'No provider installed' }),
    description: msg({
      id: 'state.empty.noProvider.description',
      message: 'Install a provider to start discovering and reading manga.',
    }),
  },
  'no-results': {
    title: msg({ id: 'state.empty.noResults.title', message: 'No results found' }),
    description: msg({
      id: 'state.empty.noResults.description',
      message: 'Try adjusting your search or browse for different content.',
    }),
  },
  'search-prompt': {
    title: msg({ id: 'state.empty.searchPrompt.title', message: 'Search your manga' }),
    description: msg({
      id: 'state.empty.searchPrompt.description',
      message: 'Type a title to search your library and your enabled sources.',
    }),
  },
  'manga-not-found': {
    title: msg({ id: 'state.empty.mangaNotFound.title', message: 'Manga not found' }),
    description: msg({
      id: 'state.empty.mangaNotFound.description',
      message:
        'This title is not saved on this device. It may have been removed, or the link is wrong.',
    }),
  },
  'chapter-not-found': {
    title: msg({ id: 'state.empty.chapterNotFound.title', message: 'Chapter not found' }),
    description: msg({
      id: 'state.empty.chapterNotFound.description',
      message:
        'This chapter is not saved on this device. It may have been removed, or the link is wrong.',
    }),
  },
  'provider-not-found': {
    title: msg({ id: 'state.empty.providerNotFound.title', message: 'Provider not found' }),
    description: msg({
      id: 'state.empty.providerNotFound.description',
      message:
        'This provider is not installed on this device. It may have been removed, or the link is wrong.',
    }),
  },
  'no-chapters': {
    title: msg({ id: 'state.empty.noChapters.title', message: 'No chapters available' }),
    description: msg({
      id: 'state.empty.noChapters.description',
      message: "This manga doesn't have any chapters from this provider yet.",
    }),
  },
  'no-backups': {
    title: msg({ id: 'state.empty.noBackups.title', message: 'No backups found' }),
    description: msg({
      id: 'state.empty.noBackups.description',
      message: 'Create a backup to restore your library and settings later.',
    }),
  },
};

export function EmptyState(props: EmptyStateProps) {
  return (
    <LocaleScope>
      <LocalizedEmptyState {...props} />
    </LocaleScope>
  );
}

function LocalizedEmptyState({ title, description, ...props }: EmptyStateProps) {
  const { i18n } = useLingui();
  const copy = EMPTY_COPY[props.type];
  return (
    <BaseEmptyState
      {...props}
      title={title ?? i18n._(copy.title)}
      description={description ?? i18n._(copy.description)}
    />
  );
}
