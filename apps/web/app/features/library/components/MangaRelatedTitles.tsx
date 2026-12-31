import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { RefreshCw } from '@app/design-system/icons';
import { ResultCard } from '@/features/search/components/ResultCard.js';
import { Button, EmptyNote, LoadingState, RELATED_GRID_CLASSES } from '@app/design-system';
import { ThemedStatusPage } from '@/components/StatusPage.js';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { MangaId, MangaIdentity } from '@app/shared';

type RelatedTitlesKind = 'recommendations' | 'related';

const RELATED_COPY: Record<
  RelatedTitlesKind,
  {
    readonly heading: MessageDescriptor;
    readonly errorTitle: MessageDescriptor;
    readonly empty: MessageDescriptor;
  }
> = {
  recommendations: {
    heading: msg({ id: 'detail.related.recommendations', message: 'Recommendations' }),
    errorTitle: msg({
      id: 'detail.related.recommendationsLoadError',
      message: 'Could not load recommendations',
    }),
    empty: msg({
      id: 'detail.related.recommendationsEmpty',
      message: 'No recommendations from this shop.',
    }),
  },
  related: {
    heading: msg({ id: 'detail.related.relatedTitles', message: 'Related titles' }),
    errorTitle: msg({
      id: 'detail.related.relatedTitlesLoadError',
      message: 'Could not load related titles',
    }),
    empty: msg({
      id: 'detail.related.relatedTitlesEmpty',
      message: 'No related titles from this shop.',
    }),
  },
};

export interface MangaRelatedTitlesProps {
  readonly kind: RelatedTitlesKind;
  readonly items?: readonly MangaIdentity[];
  readonly isLoading?: boolean;
  readonly error?: string;
  onRetry?: () => void;
  onOpenManga: (mangaId: MangaId) => void;
  /** Runs a card's heart and menu actions; omitted shows covers that only open. */
  onCardAction?: ((manga: MangaIdentity, action: string) => void) | undefined;
}

export function MangaRelatedTitles(props: MangaRelatedTitlesProps) {
  return (
    <LocaleScope>
      <LocalizedMangaRelatedTitles {...props} />
    </LocaleScope>
  );
}

function LocalizedMangaRelatedTitles({
  kind,
  items,
  isLoading = false,
  error,
  onRetry,
  onOpenManga,
  onCardAction,
}: MangaRelatedTitlesProps) {
  const { t, i18n: active } = useLingui();
  const copy = RELATED_COPY[kind];
  const heading = active._(copy.heading);
  const errorTitle = active._(copy.errorTitle);
  const emptyText = active._(copy.empty);
  return (
    <section aria-label={heading} className="flex flex-col gap-4">
      <h2 className="type-heading">{heading}</h2>

      {isLoading ? (
        <LoadingState type="grid" count={4} columns="related" />
      ) : error !== undefined ? (
        <ThemedStatusPage
          scene="error"
          size="compact"
          headingLevel={2}
          title={errorTitle}
          description={error}
          actions={
            onRetry === undefined ? undefined : (
              <Button type="button" size="lg" onClick={onRetry}>
                <RefreshCw aria-hidden />
                {t({ id: 'state.error.retry', message: 'Retry' })}
              </Button>
            )
          }
        />
      ) : items === undefined ? null : items.length === 0 ? (
        <EmptyNote>{emptyText}</EmptyNote>
      ) : (
        <div className="@container cover-grid-inset">
          <div className={RELATED_GRID_CLASSES}>
            {items.map((manga) => (
              <ResultCard
                key={manga.id}
                manga={manga}
                density="rail"
                onOpen={() => onOpenManga(manga.id)}
                {...(onCardAction === undefined
                  ? {}
                  : { onAction: (action: string) => onCardAction(manga, action) })}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
