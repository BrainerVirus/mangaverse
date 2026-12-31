import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { History, Sparkles, ShieldCheck } from '@app/design-system/icons';
import type { ReactNode } from 'react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  LoadingState,
  PageContainer,
  PageHeader,
  SegmentedControl,
  Separator,
  Skeleton,
  RollingText,
} from '@app/design-system';
import { ErrorState } from '@/components/LocalizedStates';
import { formatters } from '@/i18n/formatters';
import type { ReadingRecapPeriod, ReadingRecapStats } from '@app/shared';

type ActivityRecapStatus = 'idle' | 'loading' | 'error' | 'ready';

export interface ActivityPageProps {
  readonly enabled: boolean;
  readonly settingsLoading: boolean;
  readonly settingsError: boolean;
  readonly onRetrySettings?: () => void;
  readonly onSetEnabled: (enabled: boolean) => void;
  readonly toggling: boolean;
  readonly period: ReadingRecapPeriod;
  readonly onPeriodChange: (period: ReadingRecapPeriod) => void;
  readonly recap: ReadingRecapStats | undefined;
  readonly recapStatus: ActivityRecapStatus;
  readonly onRetryRecap?: () => void;
  readonly onOpenHistory?: () => void;
  readonly onBack: () => void;
}

function ActivityFrame({
  children,
  onOpenHistory,
  onBack,
}: {
  readonly children: ReactNode;
  readonly onOpenHistory?: (() => void) | undefined;
  readonly onBack: () => void;
}) {
  const { t } = useLingui();
  const title = t({ id: 'activity.title', message: 'Activity' });
  const actions =
    onOpenHistory === undefined ? undefined : (
      <Button type="button" variant="outline" size="sm" onClick={onOpenHistory}>
        <History aria-hidden />
        {t({ id: 'library.history', message: 'History' })}
      </Button>
    );
  return (
    <PageContainer variant="read">
      <section aria-label={title} className="flex flex-col gap-6">
        <PageHeader
          title={title}
          description={t({
            id: 'activity.description',
            message: "A private recap of what you've been reading.",
          })}
          back={{
            label: t({ id: 'activity.back', message: 'Library' }),
            onClick: onBack,
          }}
          {...(actions === undefined ? {} : { actions })}
        />
        {children}
      </section>
    </PageContainer>
  );
}

function RecapLoadingCard() {
  const { t } = useLingui();
  return (
    <Card aria-busy="true">
      <CardHeader>
        <Skeleton className="h-5 w-36" />
        <Skeleton className="mt-2 h-7 w-56" />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div aria-hidden="true" className="grid grid-cols-3 gap-4">
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex flex-col gap-2">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-9 w-14" />
            </div>
          ))}
        </div>
        <span className="sr-only">
          {t({ id: 'activity.loading', message: 'Loading activity…' })}
        </span>
      </CardContent>
    </Card>
  );
}

function RecapStat({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="type-label text-muted-foreground">{label}</dt>
      <dd className="type-display-lg tabular-nums text-foreground">
        <RollingText text={value} />
      </dd>
    </div>
  );
}

function RecapCard({
  period,
  stats,
}: {
  readonly period: ReadingRecapPeriod;
  readonly stats: ReadingRecapStats;
}) {
  const { t } = useLingui();
  const chaptersRead = stats.chaptersRead;
  const seriesRead = stats.seriesRead;
  const newTitles = stats.newTitles;
  const number = formatters().number;
  const title =
    period === 'week'
      ? t({ id: 'activity.recap.weekTitle', message: 'This week in reading' })
      : t({ id: 'activity.recap.monthTitle', message: 'This month in reading' });

  return (
    <Card className="relative overflow-hidden">
      <div aria-hidden="true" className="texture-hero absolute inset-x-0 top-0 h-7" />
      <CardHeader className="relative">
        <div className="flex flex-wrap items-center gap-2">
          <Badge icon={<Sparkles aria-hidden />}>
            {t({ id: 'activity.recap.badge', message: 'Reading recap' })}
          </Badge>
          <Badge variant="secondary" icon={<ShieldCheck aria-hidden />}>
            {t({ id: 'activity.recap.local', message: 'Local only' })}
          </Badge>
        </div>
        <CardTitle level={2}>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-3 gap-4">
          <RecapStat
            label={t({ id: 'activity.recap.chapters', message: 'Chapters read' })}
            value={number.format(chaptersRead)}
          />
          <RecapStat
            label={t({ id: 'activity.recap.series', message: 'Series read' })}
            value={number.format(seriesRead)}
          />
          <RecapStat
            label={t({ id: 'activity.recap.newTitles', message: 'New titles' })}
            value={number.format(newTitles)}
          />
        </dl>
        <p className="sr-only">
          <span>
            {t({
              id: 'activity.recap.countChapters',
              message: plural(chaptersRead, {
                one: '# chapter read',
                other: '# chapters read',
              }),
            })}
          </span>{' '}
          <span>
            {t({
              id: 'activity.recap.countSeries',
              message: plural(seriesRead, {
                one: '# series read',
                other: '# series read',
              }),
            })}
          </span>{' '}
          <span>
            {t({
              id: 'activity.recap.countNewTitles',
              message: plural(newTitles, {
                one: '# new title',
                other: '# new titles',
              }),
            })}
          </span>
        </p>
        <Separator />
        <p className="type-meta text-muted-foreground">
          {t({
            id: 'activity.recap.sourceNote',
            message: 'Counted from your local reading history. Stays on this device.',
          })}
        </p>
      </CardContent>
    </Card>
  );
}

function RecapEmptyCard({ period }: { readonly period: ReadingRecapPeriod }) {
  const { t } = useLingui();
  const title =
    period === 'week'
      ? t({ id: 'activity.empty.weekTitle', message: 'Nothing read this week yet' })
      : t({ id: 'activity.empty.monthTitle', message: 'Nothing read this month yet' });
  return (
    <Card>
      <CardHeader>
        <CardTitle level={2} size="heading">
          {title}
        </CardTitle>
        <CardDescription>
          {t({
            id: 'activity.empty.description',
            message: 'Open a chapter and your recap will start filling in here.',
          })}
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

function OptInCard({
  toggling,
  onSetEnabled,
}: {
  readonly toggling: boolean;
  readonly onSetEnabled: (enabled: boolean) => void;
}) {
  const { t } = useLingui();
  return (
    <Card>
      <CardHeader>
        <CardTitle level={2} size="heading">
          {t({ id: 'activity.optIn.title', message: 'Turn on your reading recap' })}
        </CardTitle>
        <CardDescription>
          {t({
            id: 'activity.optIn.description',
            message:
              "See the chapters you've read, the series you've read, and the titles you've added to your library this week or month.",
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="type-body text-muted-foreground">
          {t({
            id: 'activity.optIn.privacy',
            message:
              'Your recap uses only your local reading history and stays on this device. Nothing is sent anywhere.',
          })}
        </p>
        <div>
          <Button type="button" onClick={() => onSetEnabled(true)} disabled={toggling}>
            <Sparkles aria-hidden className="size-4" />
            {t({ id: 'activity.optIn.enable', message: 'Enable recap' })}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function hasAnyActivity(stats: ReadingRecapStats): boolean {
  return stats.chaptersRead > 0 || stats.seriesRead > 0 || stats.newTitles > 0;
}

function RecapBody({
  period,
  recap,
  recapStatus,
  onRetryRecap,
}: {
  readonly period: ReadingRecapPeriod;
  readonly recap: ReadingRecapStats | undefined;
  readonly recapStatus: ActivityRecapStatus;
  readonly onRetryRecap?: () => void;
}) {
  const { t } = useLingui();
  if (recapStatus === 'loading') return <RecapLoadingCard />;
  if (recapStatus === 'error') {
    return (
      <ErrorState
        title={t({
          id: 'activity.loadErrorTitle',
          message: 'Could not load your activity',
        })}
        message={t({
          id: 'activity.loadErrorMessage',
          message: 'Local reading history failed to load. Try again in a moment.',
        })}
        {...(onRetryRecap === undefined ? {} : { onRetry: onRetryRecap })}
      />
    );
  }
  if (recap !== undefined && hasAnyActivity(recap)) {
    return <RecapCard period={period} stats={recap} />;
  }
  return <RecapEmptyCard period={period} />;
}

function EnabledRecap({
  period,
  onPeriodChange,
  recap,
  recapStatus,
  onRetryRecap,
  toggling,
  onSetEnabled,
}: {
  readonly period: ReadingRecapPeriod;
  readonly onPeriodChange: (period: ReadingRecapPeriod) => void;
  readonly recap: ReadingRecapStats | undefined;
  readonly recapStatus: ActivityRecapStatus;
  readonly onRetryRecap?: () => void;
  readonly toggling: boolean;
  readonly onSetEnabled: (enabled: boolean) => void;
}) {
  const { t } = useLingui();
  const periodOptions: readonly { value: ReadingRecapPeriod; label: string }[] = [
    { value: 'week', label: t({ id: 'activity.period.week', message: 'This week' }) },
    { value: 'month', label: t({ id: 'activity.period.month', message: 'This month' }) },
  ];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<ReadingRecapPeriod>
          label={t({ id: 'activity.period.label', message: 'Recap period' })}
          value={period}
          options={periodOptions}
          onChange={onPeriodChange}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onSetEnabled(false)}
          disabled={toggling}
        >
          {t({ id: 'activity.turnOff', message: 'Turn off recap' })}
        </Button>
      </div>
      <RecapBody
        period={period}
        recap={recap}
        recapStatus={recapStatus}
        {...(onRetryRecap === undefined ? {} : { onRetryRecap })}
      />
    </>
  );
}

export function ActivityPage({
  enabled,
  settingsLoading,
  settingsError,
  onRetrySettings,
  onSetEnabled,
  toggling,
  period,
  onPeriodChange,
  recap,
  recapStatus,
  onRetryRecap,
  onOpenHistory,
  onBack,
}: ActivityPageProps) {
  const { t } = useLingui();
  if (settingsLoading) {
    return (
      <ActivityFrame onOpenHistory={onOpenHistory} onBack={onBack}>
        <LoadingState type="sections" count={2} />
      </ActivityFrame>
    );
  }
  if (settingsError) {
    return (
      <ActivityFrame onOpenHistory={onOpenHistory} onBack={onBack}>
        <ErrorState
          title={t({
            id: 'activity.settingsErrorTitle',
            message: 'Could not load Activity settings',
          })}
          message={t({
            id: 'activity.settingsErrorMessage',
            message: 'Local settings failed to load. Try again in a moment.',
          })}
          {...(onRetrySettings === undefined ? {} : { onRetry: onRetrySettings })}
        />
      </ActivityFrame>
    );
  }
  if (!enabled) {
    return (
      <ActivityFrame onOpenHistory={onOpenHistory} onBack={onBack}>
        <OptInCard toggling={toggling} onSetEnabled={onSetEnabled} />
      </ActivityFrame>
    );
  }
  return (
    <ActivityFrame onOpenHistory={onOpenHistory} onBack={onBack}>
      <EnabledRecap
        period={period}
        onPeriodChange={onPeriodChange}
        recap={recap}
        recapStatus={recapStatus}
        {...(onRetryRecap === undefined ? {} : { onRetryRecap })}
        toggling={toggling}
        onSetEnabled={onSetEnabled}
      />
    </ActivityFrame>
  );
}
