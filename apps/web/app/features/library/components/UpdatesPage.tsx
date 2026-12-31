import { msg, plural } from '@lingui/core/macro';
import type { I18n } from '@lingui/core';
import { useLingui } from '@lingui/react/macro';
import { useId, useRef } from 'react';
import { BookOpen, RefreshCw, X } from '@app/design-system/icons';
import {
  Badge,
  Button,
  ListRow,
  LoadingState,
  PageContainer,
  PageHeader,
} from '@app/design-system';
import { EmptyState, ErrorState } from '@/components/LocalizedStates';
import { LocaleScope } from '@/i18n/LocaleScope';
import { activeLocale } from '@/i18n/runtime';
import {
  humanizeProviderId,
  providerDisplayName,
  releaseLanguageOrder,
  resolveReadingRecapTimeZone,
  type ProviderId,
} from '@app/shared';
import type { ReleaseEventListItem } from '../release-events.js';
import type { LibraryUpdateItem } from '../update-queue.js';
import type { LibraryUpdatesControl } from './LibrarySections.js';
import { ChooseAnotherSourceButton, NoAlternateSourceHint } from './SourceSwitchControls.js';
import {
  formatReleaseEventTime,
  groupReleaseEventsByDay,
  groupUpdateFailures,
  selectNextNewEvent,
  type ReleaseDayGroup,
} from '../updates-grouping.js';

export interface UpdatesPageProps {
  readonly status: 'loading' | 'error' | 'ready';
  readonly events: readonly ReleaseEventListItem[];
  readonly unseenCount: number;
  readonly updates: LibraryUpdatesControl;
  readonly providerLabels?: Readonly<Record<string, string>> | undefined;
  /** Preferred content languages in priority order; falls back to the active app locale. */
  readonly preferredLanguages?: readonly string[] | undefined;
  /** Clock override for deterministic day grouping in tests. */
  readonly now?: Date | string | undefined;
  readonly timeZone?: string | undefined;
  readonly busy?: boolean | undefined;
  readonly onOpenChapter: (event: ReleaseEventListItem) => void;
  readonly onDismiss: (event: ReleaseEventListItem) => void | Promise<void>;
  readonly onMarkAllRead: () => void | Promise<void>;
  readonly onBack: () => void;
  readonly onRetry?: (() => void) | undefined;
  /** Hands a failing title to the migration flow with its source provider preselected. */
  readonly onChooseAnotherSource?: ((item: LibraryUpdateItem) => void) | undefined;
  /** Whether another installed, enabled provider can receive a failing title. */
  readonly canChooseAnotherSource?: ((providerId: ProviderId | undefined) => boolean) | undefined;
  /** Opens Extensions to install or enable another provider. */
  readonly onManageProviders?: (() => void) | undefined;
}

function sourceName(
  providerId: string | undefined,
  labels: Readonly<Record<string, string>> | undefined,
  i18n: I18n,
): string {
  if (providerId === undefined) {
    return i18n._(msg({ id: 'library.updates.noProviderSource', message: 'No shop linked' }));
  }
  return providerDisplayName(providerId, labels) ?? humanizeProviderId(providerId);
}

function UpdatesHeader({
  status,
  updates,
  nextNew,
  unseenCount,
  busy,
  onOpenChapter,
  onMarkAllRead,
  onBack,
}: {
  readonly status: UpdatesPageProps['status'];
  readonly updates: LibraryUpdatesControl;
  readonly nextNew: ReleaseEventListItem | undefined;
  readonly unseenCount: number;
  readonly busy: boolean;
  readonly onOpenChapter: UpdatesPageProps['onOpenChapter'];
  readonly onMarkAllRead: UpdatesPageProps['onMarkAllRead'];
  readonly onBack: () => void;
}) {
  const { t } = useLingui();
  const running = updates.status === 'running';
  const actions =
    status !== 'ready' ? undefined : (
      <>
        {running ? (
          <Button type="button" variant="outline" size="sm" onClick={updates.onCancel}>
            {t({ id: 'library.updates.cancel', message: 'Cancel updates' })}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={updates.onCheck}
          disabled={running || busy}
        >
          <RefreshCw aria-hidden />
          {running
            ? t({ id: 'releaseRadar.checkingShort', message: 'Checking…' })
            : t({ id: 'library.updates.check', message: 'Check for updates' })}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void onMarkAllRead()}
          disabled={running || busy || unseenCount === 0}
        >
          {t({ id: 'releaseRadar.markAllRead', message: 'Mark all read' })}
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            if (nextNew !== undefined) onOpenChapter(nextNew);
          }}
          disabled={running || busy || nextNew === undefined}
        >
          <BookOpen aria-hidden />
          {t({ id: 'releaseRadar.readNextNew', message: 'Read next new' })}
        </Button>
      </>
    );

  return (
    <PageHeader
      title={t({ id: 'releaseRadar.title', message: 'Updates' })}
      description={t({
        id: 'releaseRadar.description',
        message: 'New chapters from titles in your library, checked only when you ask.',
      })}
      back={{ label: t({ id: 'releaseRadar.back', message: 'Library' }), onClick: onBack }}
      {...(actions === undefined ? {} : { actions })}
    />
  );
}

function EventRow({
  event,
  providerLabels,
  timeZone,
  locale,
  busy,
  onOpenChapter,
  onDismiss,
}: {
  readonly event: ReleaseEventListItem;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly timeZone: string;
  readonly locale: string;
  readonly busy: boolean;
  readonly onOpenChapter: UpdatesPageProps['onOpenChapter'];
  readonly onDismiss: UpdatesPageProps['onDismiss'];
}) {
  const { t, i18n } = useLingui();
  const unseen = event.seenAt === undefined;
  const chapterTitle =
    event.chapterTitle.trim().length > 0
      ? event.chapterTitle
      : t({ id: 'releaseRadar.chapterFallback', message: `Chapter ${event.chapterIndex}` });
  const source = sourceName(event.providerId, providerLabels, i18n);
  const time = formatReleaseEventTime(event.detectedAt, { timeZone, locale });
  const chapterNumber = t({
    id: 'releaseRadar.chapterNumber',
    message: `Ch. ${event.chapterIndex}`,
  });

  return (
    <ListRow
      as="li"
      tone="muted"
      padding="row"
      data-release-event={event.id}
      className="flex flex-wrap items-start justify-between gap-3"
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate type-label">{event.mangaTitle}</p>
          {unseen ? (
            <Badge as="span" size="meta">
              {t({ id: 'releaseRadar.row.new', message: 'New' })}
            </Badge>
          ) : null}
        </div>
        <p className="truncate type-meta text-muted-foreground">{chapterTitle}</p>
        <p className="type-meta text-muted-foreground">
          {source} · {chapterNumber} · {time}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          aria-label={t({
            id: 'releaseRadar.row.openChapterAria',
            comment: 'Accessible name; chapter title then manga title.',
            message: `Open ${chapterTitle} of ${event.mangaTitle}`,
          })}
          onClick={() => onOpenChapter(event)}
        >
          <BookOpen aria-hidden />
          {t({ id: 'releaseRadar.row.openChapter', message: 'Open chapter' })}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={busy}
          data-dismiss-event={event.id}
          aria-label={t({
            id: 'releaseRadar.row.dismissAria',
            comment: 'Dismiss button accessible name; chapter title then manga title.',
            message: `Dismiss ${chapterTitle} of ${event.mangaTitle}`,
          })}
          onClick={() => onDismiss(event)}
        >
          <X aria-hidden />
        </Button>
      </div>
    </ListRow>
  );
}

function FailuresSection({
  updates,
  providerLabels,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
}: {
  readonly updates: LibraryUpdatesControl;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly onChooseAnotherSource?: ((item: LibraryUpdateItem) => void) | undefined;
  readonly canChooseAnotherSource?: ((providerId: ProviderId | undefined) => boolean) | undefined;
  readonly onManageProviders?: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const hintBaseId = useId();
  const groups = groupUpdateFailures(updates.report?.items ?? []);
  if (groups.length === 0) return null;
  const running = updates.status === 'running';
  const failedIds = groups.flatMap((group) =>
    group.items.filter((item) => item.status === 'failed').map((item) => item.entryId),
  );

  return (
    <section aria-labelledby="updates-failures-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="updates-failures-heading" className="type-heading">
          {t({ id: 'releaseRadar.failures.title', message: 'Shop failures' })}
        </h2>
        {failedIds.length > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={running}
            onClick={() => updates.onRetry(failedIds)}
          >
            {t({ id: 'library.updates.retryFailed', message: 'Retry failed' })}
          </Button>
        ) : null}
      </div>
      {groups.map((group) => {
        const provider = sourceName(
          group.providerId === undefined ? undefined : String(group.providerId),
          providerLabels,
          i18n,
        );
        const hintId = `${hintBaseId}-${group.providerId ?? 'none'}`;
        const switchable =
          group.providerId !== undefined &&
          (canChooseAnotherSource === undefined || canChooseAnotherSource(group.providerId));
        return (
          <div key={group.providerId ?? 'no-provider'} className="flex flex-col gap-2">
            <h3 className="type-heading">{provider}</h3>
            <ul
              aria-label={t({
                id: 'releaseRadar.failures.listAria',
                comment: 'Failure list accessible name; provider name follows.',
                message: `Failures from ${provider}`,
              })}
              className="grid grid-cols-1 gap-2 @4xl:grid-cols-2 @min-[1536px]:grid-cols-3"
            >
              {group.items.map((item) => (
                <ListRow
                  as="li"
                  key={item.entryId}
                  tone="muted"
                  padding="row"
                  className="flex flex-wrap items-start justify-between gap-2"
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="truncate text-sm font-medium">{item.title}</p>
                    <p className="text-xs break-words text-muted-foreground">
                      {item.status === 'skipped'
                        ? t({ id: 'library.updates.skipped', message: 'Skipped' })
                        : t({ id: 'library.updates.failed', message: 'Failed' })}
                      {item.reason === undefined ? '' : `: ${item.reason}`}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {item.status === 'failed' ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={running}
                        onClick={() => updates.onRetry([item.entryId])}
                      >
                        {t({ id: 'sync.retry', message: 'Retry' })}
                      </Button>
                    ) : null}
                    {onChooseAnotherSource !== undefined && group.providerId !== undefined ? (
                      <ChooseAnotherSourceButton
                        title={item.title}
                        disabled={running || !switchable}
                        ariaDescribedBy={switchable ? undefined : hintId}
                        onChoose={() => onChooseAnotherSource(item)}
                      />
                    ) : null}
                  </div>
                </ListRow>
              ))}
            </ul>
            {onChooseAnotherSource !== undefined &&
            group.providerId !== undefined &&
            !switchable ? (
              <NoAlternateSourceHint id={hintId} onManageProviders={onManageProviders} />
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

function InboxSection({
  events,
  unseenCount,
  providerLabels,
  now,
  timeZone,
  locale,
  busy,
  updates,
  inboxHeadingRef,
  listRef,
  onOpenChapter,
  onDismiss,
}: {
  readonly events: readonly ReleaseEventListItem[];
  readonly unseenCount: number;
  readonly providerLabels: Readonly<Record<string, string>> | undefined;
  readonly now: Date | string | undefined;
  readonly timeZone: string;
  readonly locale: string;
  readonly busy: boolean;
  readonly updates: LibraryUpdatesControl;
  readonly inboxHeadingRef: React.RefObject<HTMLHeadingElement | null>;
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly onOpenChapter: UpdatesPageProps['onOpenChapter'];
  readonly onDismiss: UpdatesPageProps['onDismiss'];
}) {
  const { t } = useLingui();
  const groups = groupReleaseEventsByDay(events, { now, timeZone, locale });
  const running = updates.status === 'running';
  const dayLabel = (group: ReleaseDayGroup): string => {
    if (group.kind === 'today') return t({ id: 'releaseRadar.day.today', message: 'Today' });
    if (group.kind === 'yesterday') {
      return t({ id: 'releaseRadar.day.yesterday', message: 'Yesterday' });
    }
    return group.dateLabel ?? group.key;
  };

  return (
    <section aria-labelledby="updates-inbox-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2
          id="updates-inbox-heading"
          ref={inboxHeadingRef}
          tabIndex={-1}
          className="type-heading focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          {t({ id: 'releaseRadar.inbox.title', message: 'New chapters' })}
        </h2>
        {unseenCount > 0 ? (
          <Badge as="span" variant="secondary" size="meta">
            {t({
              id: 'releaseRadar.unseenCount',
              message: plural(unseenCount, { one: '# new', other: '# new' }),
            })}
          </Badge>
        ) : null}
      </div>
      {events.length === 0 ? (
        <EmptyState
          type="no-results"
          title={t({ id: 'releaseRadar.empty.title', message: "You're all caught up" })}
          description={t({
            id: 'releaseRadar.empty.description',
            message:
              'New chapters from titles in your library will appear here after you check for updates.',
          })}
          {...(running
            ? {}
            : {
                action: {
                  label: t({ id: 'library.updates.check', message: 'Check for updates' }),
                  onClick: updates.onCheck,
                },
              })}
        />
      ) : (
        <div ref={listRef} className="flex flex-col gap-5">
          {groups.map((group) => (
            <section
              key={group.key}
              aria-labelledby={`updates-day-${group.key}`}
              className="flex flex-col gap-2"
            >
              <h3 id={`updates-day-${group.key}`} className="type-label text-muted-foreground">
                {dayLabel(group)}
              </h3>
              <ul
                aria-label={dayLabel(group)}
                className="grid grid-cols-1 gap-2 @4xl:grid-cols-2 @min-[1536px]:grid-cols-3"
              >
                {group.events.map((event) => (
                  <EventRow
                    key={event.id}
                    event={event}
                    providerLabels={providerLabels}
                    timeZone={timeZone}
                    locale={locale}
                    busy={busy}
                    onOpenChapter={onOpenChapter}
                    onDismiss={onDismiss}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

export function UpdatesPage(props: UpdatesPageProps) {
  return (
    <LocaleScope>
      <LocalizedUpdatesPage {...props} />
    </LocaleScope>
  );
}

function LocalizedUpdatesPage({
  status,
  events,
  unseenCount,
  updates,
  providerLabels,
  preferredLanguages,
  now,
  timeZone,
  busy = false,
  onOpenChapter,
  onDismiss,
  onMarkAllRead,
  onBack,
  onRetry,
  onChooseAnotherSource,
  canChooseAnotherSource,
  onManageProviders,
}: UpdatesPageProps) {
  const { t } = useLingui();
  const inboxHeadingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const locale = activeLocale();
  const resolvedZone = resolveReadingRecapTimeZone(timeZone);
  const nextNew = selectNextNewEvent(events, releaseLanguageOrder(preferredLanguages, locale));

  const focusAfterChange = (eventId: string, orderedIds: readonly string[]) => {
    const index = orderedIds.indexOf(eventId);
    const nextId = orderedIds[index + 1] ?? orderedIds[index - 1];
    requestAnimationFrame(() => {
      const nextButton =
        nextId === undefined
          ? null
          : (listRef.current?.querySelector<HTMLButtonElement>(
              `[data-dismiss-event="${nextId}"]`,
            ) ?? null);
      (nextButton ?? inboxHeadingRef.current)?.focus();
    });
  };

  const handleDismiss = (event: ReleaseEventListItem) => {
    const orderedIds = events.map((candidate) => candidate.id);
    void Promise.resolve(onDismiss(event)).then(
      () => focusAfterChange(event.id, orderedIds),
      () => undefined,
    );
  };

  const handleMarkAllRead = () => {
    void Promise.resolve(onMarkAllRead()).then(
      () => requestAnimationFrame(() => inboxHeadingRef.current?.focus()),
      () => undefined,
    );
  };

  const running = updates.status === 'running';

  return (
    <PageContainer variant="read" columns={events.length === 0 ? 1 : 3}>
      <section
        aria-label={t({ id: 'releaseRadar.title', message: 'Updates' })}
        className="@container flex flex-col gap-6"
      >
        <UpdatesHeader
          status={status}
          updates={updates}
          nextNew={nextNew}
          unseenCount={unseenCount}
          busy={busy}
          onOpenChapter={onOpenChapter}
          onMarkAllRead={handleMarkAllRead}
          onBack={onBack}
        />
        {status === 'loading' ? <LoadingState type="sections" count={2} /> : null}
        {status === 'error' ? (
          <ErrorState
            title={t({ id: 'releaseRadar.loadErrorTitle', message: 'Could not load updates' })}
            message={t({
              id: 'releaseRadar.loadErrorMessage',
              message: 'Your local updates inbox failed to load. Try again in a moment.',
            })}
            {...(onRetry === undefined ? {} : { onRetry })}
          />
        ) : null}
        {status === 'ready' ? (
          <>
            {running ? (
              <output aria-live="polite" className="type-meta text-muted-foreground">
                {t({ id: 'releaseRadar.checking', message: 'Checking for updates…' })}
              </output>
            ) : null}
            <InboxSection
              events={events}
              unseenCount={unseenCount}
              providerLabels={providerLabels}
              now={now}
              timeZone={resolvedZone}
              locale={locale}
              busy={busy}
              updates={updates}
              inboxHeadingRef={inboxHeadingRef}
              listRef={listRef}
              onOpenChapter={onOpenChapter}
              onDismiss={handleDismiss}
            />
            <FailuresSection
              updates={updates}
              providerLabels={providerLabels}
              onChooseAnotherSource={onChooseAnotherSource}
              canChooseAnotherSource={canChooseAnotherSource}
              onManageProviders={onManageProviders}
            />
          </>
        ) : null}
      </section>
    </PageContainer>
  );
}
