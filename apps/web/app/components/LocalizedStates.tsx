import type { ReactNode } from 'react';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  Button,
  EmptyState as BaseEmptyState,
  type EmptyStateProps,
  type EmptyStateType,
  type ErrorStateProps,
} from '@app/design-system';
import { ArrowLeft, Copy, RefreshCw } from '@app/design-system/icons';
import { LocaleScope } from '@/i18n/LocaleScope';
import { ThemedStatusPage } from './StatusPage.js';

export interface AppErrorStateProps extends ErrorStateProps {
  /** Disables the Retry action while a retry is already in flight without shifting layout. */
  readonly retryDisabled?: boolean;
  /** Companion recovery action (e.g. Check connection) placed beside Retry inside the status scene. */
  readonly extraActions?: ReactNode;
}

/**
 * The app's ErrorState and EmptyState. The design system keeps English
 * defaults for its stories and for packages without a catalog; every web
 * surface renders these instead, so no built-in default reaches the page.
 * `localized-states.test.ts` fails a web file that imports the bare ones.
 */
export function ErrorState(props: AppErrorStateProps) {
  return (
    <LocaleScope>
      <LocalizedErrorState {...props} />
    </LocaleScope>
  );
}

function ErrorDetailsControl({
  detailsAction,
  copied,
  copyFailed,
}: {
  readonly detailsAction: NonNullable<ErrorStateProps['detailsAction']>;
  readonly copied: string;
  readonly copyFailed: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="ghost" onClick={detailsAction.onClick}>
          <Copy aria-hidden />
          {detailsAction.label}
        </Button>
        {detailsAction.status === 'copied' ? (
          <output className="type-meta text-muted-foreground">{copied}</output>
        ) : null}
        {detailsAction.status === 'failed' ? (
          <output className="type-meta text-muted-foreground">{copyFailed}</output>
        ) : null}
      </div>
      {detailsAction.status === 'failed' && detailsAction.fallbackText !== undefined ? (
        <code className="type-body max-w-prose break-words text-muted-foreground">
          {detailsAction.fallbackText}
        </code>
      ) : null}
    </div>
  );
}

function LocalizedErrorState({
  title,
  message,
  providerName,
  onRetry,
  retryDisabled = false,
  onBack,
  detailsAction,
  extraActions,
  labels,
}: AppErrorStateProps) {
  const { t } = useLingui();
  const copy = {
    back: t({ id: 'state.error.back', message: 'Go Back' }),
    retry: t({ id: 'state.error.retry', message: 'Retry' }),
    copied: t({ id: 'state.error.copied', message: 'Copied' }),
    copyFailed: t({ id: 'state.error.copyFailed', message: 'Couldn’t copy' }),
    ...labels,
  };
  const hasActions = onRetry !== undefined || onBack !== undefined;
  return (
    <ThemedStatusPage
      scene="error"
      size="compact"
      headingLevel={2}
      role="alert"
      live={false}
      title={title}
      description={
        providerName === undefined ? (
          message
        ) : (
          <>
            <span className="font-medium text-foreground">{providerName}: </span>
            {message}
          </>
        )
      }
      actions={
        hasActions ? (
          <>
            {onRetry !== undefined ? (
              <Button size="lg" disabled={retryDisabled} onClick={onRetry}>
                <RefreshCw aria-hidden />
                {copy.retry}
              </Button>
            ) : null}
            {onBack !== undefined ? (
              <Button size="lg" variant="outline" onClick={onBack}>
                <ArrowLeft aria-hidden />
                {copy.back}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
      tertiary={
        detailsAction === undefined ? undefined : (
          <ErrorDetailsControl
            detailsAction={detailsAction}
            copied={copy.copied}
            copyFailed={copy.copyFailed}
          />
        )
      }
    >
      {extraActions !== undefined ? (
        <div className="flex justify-center">{extraActions}</div>
      ) : null}
    </ThemedStatusPage>
  );
}

const EMPTY_COPY: Readonly<
  Record<
    EmptyStateType,
    { readonly title: MessageDescriptor; readonly description: MessageDescriptor }
  >
> = {
  'no-library': {
    title: msg({ id: 'state.empty.noLibrary.title', message: 'Your shelf is empty' }),
    description: msg({
      id: 'state.empty.noLibrary.description',
      message: "Add titles from Discover or Search and they'll live here, readable offline.",
    }),
  },
  'no-provider': {
    title: msg({ id: 'state.empty.noProvider.title', message: 'No shop installed' }),
    description: msg({
      id: 'state.empty.noProvider.description',
      message: 'Install a shop from the store to start discovering and reading manga.',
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
      message: 'Type a title to search your library and your enabled shops.',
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
    title: msg({ id: 'state.empty.providerNotFound.title', message: 'Shop not found' }),
    description: msg({
      id: 'state.empty.providerNotFound.description',
      message:
        'This shop is not installed on this device. It may have been removed, or the link is wrong.',
    }),
  },
  'no-chapters': {
    title: msg({ id: 'state.empty.noChapters.title', message: 'No chapters available' }),
    description: msg({
      id: 'state.empty.noChapters.description',
      message: "This manga doesn't have any chapters from this shop yet.",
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

/**
 * The app's empty state. The first-run library and no-results pages take two more outward paths
 * (the book's "actions lead outward"): a second action beside the first, and one quiet text link.
 */
export interface AppEmptyStateProps extends Omit<EmptyStateProps, 'action'> {
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
    /** Leading glyph on the primary action, such as the compass for Go to Discover. */
    readonly icon?: ReactNode;
  };
  readonly secondaryAction?: { readonly label: string; readonly onClick: () => void };
  readonly tertiaryAction?: { readonly label: string; readonly onClick: () => void };
  /** A suggestion chip or hint between the copy and the outward actions. */
  readonly suggestion?: ReactNode;
}

export function EmptyState(props: AppEmptyStateProps) {
  return (
    <LocaleScope>
      <LocalizedEmptyState {...props} />
    </LocaleScope>
  );
}

/** Empty states that wear the active theme's pet (brand rule: calm, never alarming). */
const PET_SCENES: Readonly<Partial<Record<EmptyStateType, 'empty' | 'noresults'>>> = {
  'no-library': 'empty',
  'no-results': 'noresults',
};

function LocalizedEmptyState({
  title,
  description,
  secondaryAction,
  tertiaryAction,
  suggestion,
  ...props
}: AppEmptyStateProps) {
  const { t, i18n } = useLingui();
  const copy = EMPTY_COPY[props.type];
  const scene = PET_SCENES[props.type];
  const heading = title ?? i18n._(copy.title);
  const body = description ?? i18n._(copy.description);
  if (scene === undefined) {
    return <BaseEmptyState {...props} title={heading} description={body} />;
  }
  const isLibrary = props.type === 'no-library';
  return (
    <ThemedStatusPage
      scene={scene}
      size="compact"
      headingLevel={2}
      eyebrow={
        isLibrary
          ? t({ id: 'status.empty.eyebrow', message: 'Nothing here yet' })
          : t({ id: 'status.noResults.eyebrow', message: 'No matches' })
      }
      title={heading}
      description={body}
      search={suggestion}
      actions={
        <>
          {props.action !== undefined ? (
            <Button size="lg" onClick={props.action.onClick}>
              {props.action.icon}
              {props.action.label}
            </Button>
          ) : null}
          {secondaryAction !== undefined ? (
            <Button
              size="lg"
              variant={props.action === undefined ? 'default' : 'outline'}
              onClick={secondaryAction.onClick}
            >
              {secondaryAction.label}
            </Button>
          ) : null}
        </>
      }
      tertiary={
        tertiaryAction !== undefined ? (
          <Button variant="ghost" onClick={tertiaryAction.onClick}>
            {tertiaryAction.label}
          </Button>
        ) : undefined
      }
    />
  );
}
