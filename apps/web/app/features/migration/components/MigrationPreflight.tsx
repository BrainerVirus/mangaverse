import { useLingui } from '@lingui/react/macro';
import type { MigrationPreviewItem, MigrationPreviewReport } from '@/data/migration-repository';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DividedList,
  DividedRow,
  Fact,
  FactList,
  SettingsSection,
} from '@app/design-system';

import { migrationIssueText, migrationSeverityLabel } from '../migration-copy.js';
import { targetMappingLabel } from '../migration-labels.js';
import { summarizeMigrationPreview } from '../summarize-migration.js';

function LastReadCopy({ item }: { readonly item: MigrationPreviewItem }) {
  const { t } = useLingui();
  const comparison = item.lastRead;
  if (comparison === undefined || comparison.status === 'no_source_progress') {
    return (
      <p className="text-xs text-muted-foreground">
        {t({
          id: 'migration.lastRead.none',
          message: 'No reading progress on the old source to compare.',
        })}
      </p>
    );
  }
  const source = comparison.source;
  if (source === null) {
    return (
      <p className="text-xs text-muted-foreground">
        {t({
          id: 'migration.lastRead.none',
          message: 'No reading progress on the old source to compare.',
        })}
      </p>
    );
  }
  const sourcePercent = Math.round(source.readPercent ?? 0);
  if (comparison.status === 'comparable' && comparison.target !== null) {
    return (
      <p className="text-xs text-foreground">
        {t({
          id: 'migration.lastRead.comparable',
          message: `Last read on the old source: Ch. ${source.index} (${sourcePercent}%). Target has Ch. ${comparison.target.index}; progress is not copied, so the old chapter keeps it and the target starts from its own state.`,
        })}
      </p>
    );
  }
  if (comparison.status === 'target_missing_chapter') {
    return (
      <p className="text-xs text-foreground">
        {t({
          id: 'migration.lastRead.targetMissingChapter',
          message: `Last read on the old source: Ch. ${source.index} (${sourcePercent}%). Target has no Ch. ${source.index} (it has ${comparison.targetChapterCount}); progress stays on the old chapter and is not matched on the target.`,
        })}
      </p>
    );
  }
  return (
    <p className="text-xs text-foreground">
      {t({
        id: 'migration.lastRead.targetNoChapters',
        message: `Last read on the old source: Ch. ${source.index} (${sourcePercent}%). Target has no cached chapters yet; progress stays on the old chapter, and target chapters load from the new source after switching.`,
      })}
    </p>
  );
}

function PreflightItem({ item }: { readonly item: MigrationPreviewItem }) {
  const { t, i18n } = useLingui();
  const downloads = item.downloads;
  return (
    <DividedRow layout="stacked">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">{item.canonicalTitle}</span>
        {item.blocked ? (
          <Badge variant="destructive">
            {t({ id: 'migration.badge.blocked', message: 'blocked' })}
          </Badge>
        ) : (
          <Badge variant="secondary">{t({ id: 'migration.badge.ready', message: 'ready' })}</Badge>
        )}
      </div>
      <p className="text-muted-foreground">
        {item.sourceProviderMangaId} → {targetMappingLabel(item)}
      </p>
      {item.issues.length > 0 ? (
        <ul className="mt-1 flex flex-col gap-1">
          {item.issues.map((issue) => (
            <li key={`${issue.code}-${issue.message}`} className="text-xs text-muted-foreground">
              <Badge variant={issue.severity === 'error' ? 'destructive' : 'secondary'}>
                {migrationSeverityLabel(issue.severity, i18n)}
              </Badge>{' '}
              {migrationIssueText(issue, i18n)}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-1 flex flex-col gap-1">
        <p className="type-meta text-muted-foreground">
          {t({ id: 'migration.lastRead.label', message: 'Last read' })}
        </p>
        <LastReadCopy item={item} />
        {downloads !== undefined && downloads.totalCount > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t({
              id: 'migration.downloads.perTitle',
              message: `Downloads on the old source: ${downloads.totalCount} (${downloads.offlineCount} offline).`,
            })}
          </p>
        ) : null}
      </div>
    </DividedRow>
  );
}

export interface MigrationPreflightProps {
  readonly preview: MigrationPreviewReport;
  readonly sourceProviderName: string;
  readonly targetProviderName: string;
  readonly isApplying?: boolean;
  readonly isPreviewing?: boolean;
  readonly onBack: () => void;
  readonly onRequestApply: () => void;
  readonly onOpenStorage: () => void;
}

export function MigrationPreflight({
  preview,
  sourceProviderName,
  targetProviderName,
  isApplying = false,
  isPreviewing = false,
  onBack,
  onRequestApply,
  onOpenStorage,
}: MigrationPreflightProps) {
  const { t } = useLingui();
  const summary = summarizeMigrationPreview(preview);
  const readyItems = preview.items.filter((item) => !item.blocked);
  const downloads = readyItems.reduce(
    (totals, item) => ({
      count: totals.count + (item.downloads?.totalCount ?? 0),
      offline: totals.offline + (item.downloads?.offlineCount ?? 0),
    }),
    { count: 0, offline: 0 },
  );
  const mappingsAdded = readyItems.filter((item) => item.willAddMapping).length;
  const defaultsMoved = readyItems.filter((item) => item.willUpdateDefault).length;
  const activeMoved = readyItems.filter((item) => item.willUpdateActive).length;
  const sourceChapters = readyItems.reduce(
    (total, item) => total + (item.sourceChapterCount ?? 0),
    0,
  );
  const targetChapters = readyItems.reduce(
    (total, item) => total + (item.targetChapterCount ?? 0),
    0,
  );

  return (
    <SettingsSection
      title={t({ id: 'migration.preview.title', message: 'Migration preview' })}
      description={t({
        id: 'migration.review.description',
        message: 'Confirm warnings before applying migration.',
      })}
    >
      <div className="flex flex-col gap-4">
        <Alert>
          <AlertTitle>
            {t({ id: 'migration.preflight.reviewTitle', message: 'Preflight review' })}
          </AlertTitle>
          <AlertDescription>
            {summary.canApply
              ? t({
                  id: 'migration.preview.summary',
                  message: `${summary.appliedCount} title(s) ready to migrate. ${summary.skippedCount} blocked.`,
                })
              : t({
                  id: 'migration.preview.none',
                  message: 'No titles can be migrated with the current selections.',
                })}
          </AlertDescription>
        </Alert>

        <Alert>
          <AlertTitle>
            {t({
              id: 'migration.downloads.title',
              message: 'Offline downloads stay on the old source',
            })}
          </AlertTitle>
          <AlertDescription>
            {downloads.count === 0
              ? t({
                  id: 'migration.downloads.none',
                  message:
                    'No downloaded chapters are affected. Nothing is deleted from the old source.',
                })
              : t({
                  id: 'migration.downloads.body',
                  message: `Downloads kept on the old source: ${downloads.count} (${downloads.offline} offline). They stay saved and readable offline on the old source mapping; migration never deletes downloads or cached pages.`,
                })}
            <p className="mt-2">
              {t({
                id: 'migration.downloads.manageHint',
                message: 'You can review or remove them later in Storage.',
              })}
            </p>
            <Button className="mt-2" variant="outline" size="sm" onClick={onOpenStorage}>
              {t({ id: 'migration.downloads.openStorage', message: 'Open Storage' })}
            </Button>
          </AlertDescription>
        </Alert>

        <section
          aria-label={t({ id: 'migration.preflight.operationsAria', message: 'Migration changes' })}
        >
          <h3 className="type-label mb-2 text-foreground">
            {t({ id: 'migration.preflight.operationsTitle', message: 'What will change' })}
          </h3>
          <FactList layout="grid">
            <Fact term={t({ id: 'migration.preflight.ready', message: 'Titles ready' })}>
              {readyItems.length}
            </Fact>
            <Fact term={t({ id: 'migration.preflight.mappingsAdded', message: 'Mappings to add' })}>
              {mappingsAdded}
            </Fact>
            <Fact
              term={t({
                id: 'migration.preflight.defaultsMoved',
                message: 'Default providers moved',
              })}
            >
              {defaultsMoved}
            </Fact>
            <Fact
              term={t({ id: 'migration.preflight.activeMoved', message: 'Active sources moved' })}
            >
              {activeMoved}
            </Fact>
            <Fact
              term={t({
                id: 'migration.preflight.sourceChapters',
                message: 'Source chapters kept',
              })}
            >
              {sourceChapters}
            </Fact>
            <Fact
              term={t({
                id: 'migration.preflight.targetChapters',
                message: 'Target chapters present',
              })}
            >
              {targetChapters}
            </Fact>
            <Fact
              term={t({
                id: 'migration.preflight.progressCopied',
                message: 'Reading progress copied',
              })}
            >
              {t({
                id: 'migration.preflight.progressValue',
                message: 'None — stays on the old source',
              })}
            </Fact>
            <Fact term={t({ id: 'migration.preflight.downloadsKept', message: 'Downloads kept' })}>
              {t({
                id: 'migration.preflight.downloadsValue',
                message: `${downloads.count} (${downloads.offline} offline)`,
              })}
            </Fact>
          </FactList>
          <p className="mt-3 text-xs text-muted-foreground">
            {t({
              id: 'migration.preflight.providersNote',
              message: `Moving titles from ${sourceProviderName} to ${targetProviderName}. Old chapters, reading progress and downloads stay on the old source mapping.`,
            })}
          </p>
        </section>

        <DividedList
          aria-label={t({ id: 'migration.preview.itemsAria', message: 'Migration preview items' })}
        >
          {preview.items.map((item) => (
            <PreflightItem key={item.mangaId} item={item} />
          ))}
        </DividedList>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="outline" onClick={onBack} disabled={isApplying}>
            {t({ id: 'migration.back', message: 'Back' })}
          </Button>
          <Button
            onClick={onRequestApply}
            disabled={!summary.canApply || isApplying || isPreviewing}
          >
            {t({ id: 'migration.review.apply', message: 'Review and apply' })}
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}
