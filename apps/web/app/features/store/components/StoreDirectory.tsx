import {
  Chip,
  ChipGroup,
  cn,
  EmptyNote,
  Input,
  SectionHeader,
  SectionHeaderSkeleton,
  useStateReducer,
} from '@app/design-system';
import type { ContentSelection } from '@app/shared';
import { useLingui } from '@lingui/react/macro';
import { useId, type ReactNode } from 'react';

import { formatters } from '@/i18n/formatters.js';
import { languageDisplayName } from '@/lib/language-options.js';

import type { StoreActions } from '../model/store-actions.js';
import { filterSources, selectFilterOptions, type StoreFilter } from '../model/store-page.js';
import type { StoreSource } from '../model/store-source.js';
import { selectStreets, type StoreStreet } from '../model/streets.js';
import { SourceRow, SourceRowPlaceholder } from './SourceRow.js';
import { KIND_LABELS } from './store-labels.js';
import { usePlaceNames } from './use-place-names.js';

const GRID = 'grid grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3 @7xl:grid-cols-4';
/** No more columns than the longest block has sources, so its row reaches the right edge. */
const SOURCE_GRIDS = [
  GRID,
  'grid grid-cols-1 gap-3',
  'grid grid-cols-1 gap-3 @2xl:grid-cols-2',
  'grid grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3',
  GRID,
] as const;
/** As many columns as there are streets, up to four. */
const STREET_COLUMNS = [
  '',
  '',
  '@2xl:grid-cols-2',
  '@2xl:grid-cols-2 @5xl:grid-cols-3',
  '@2xl:grid-cols-2 @5xl:grid-cols-4',
] as const;
const PLACEHOLDERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
/** Fewer sources than this are found by looking. */
const MIN_TO_FILTER = 4;

export interface StoreDirectoryProps {
  readonly sources: readonly StoreSource[];
  readonly contentLanguages: ContentSelection;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly isBusy: (sourceId: string) => boolean;
  /** The streets side by side where there is room, as under the drawn street. */
  readonly inColumns?: boolean;
}

/** Every source by street, with search and filters: the store without the drawing. */
export function StoreDirectory({
  sources,
  contentLanguages,
  actions,
  offline,
  isBusy,
  inColumns = false,
}: StoreDirectoryProps) {
  const { t, i18n } = useLingui();
  const { locale } = i18n;
  const [filter, change] = useStateReducer(
    (current: StoreFilter, next: Partial<StoreFilter>): StoreFilter => ({ ...current, ...next }),
    { text: '', language: null, kind: null },
  );
  const options = selectFilterOptions(sources);
  const languages = options.languages
    .map((tag) => ({ tag, name: languageDisplayName(tag, locale) }))
    .sort((a, b) => formatters(locale).collator.compare(a.name, b.name));
  const found = filterSources(sources, filter);
  const streets = selectStreets(found, { contentLanguages, locale });
  // One grid for the whole page: rows of one width keep one height.
  const longest = Math.max(
    0,
    ...streets.flatMap(({ blocks }) => blocks.map((block) => block.sources.length)),
  );
  const grid = SOURCE_GRIDS[Math.min(longest, 4)] ?? GRID;
  const row = (source: StoreSource) => (
    <SourceRow
      key={source.id}
      source={source}
      actions={actions}
      offline={offline}
      busy={isBusy(source.id)}
    />
  );
  return (
    <div className="flex flex-col gap-6">
      {sources.length < MIN_TO_FILTER ? null : (
        <div className="flex flex-col gap-3">
          <Input
            type="search"
            // The shell's `/` shortcut looks for this field.
            data-testid="search-input"
            value={filter.text}
            onChange={(event) => change({ text: event.target.value })}
            placeholder={t({ id: 'store.search.placeholder', message: 'Find a source' })}
            aria-label={t({ id: 'store.search.label', message: 'Find a source' })}
          />
          {languages.length < 2 ? null : (
            <ChipGroup
              selection="single"
              layout="scroll"
              label={t({ id: 'store.search.language', message: 'Language' })}
              all={{ label: t({ id: 'store.search.allLanguages', message: 'All languages' }) }}
              value={filter.language}
              onValueChange={(language) => change({ language })}
            >
              {languages.map(({ tag, name }) => (
                <Chip key={tag} value={tag}>
                  {name}
                </Chip>
              ))}
            </ChipGroup>
          )}
          {options.kinds.length < 2 ? null : (
            <ChipGroup
              selection="single"
              layout="scroll"
              label={t({ id: 'store.search.kind', message: 'Type' })}
              all={{ label: t({ id: 'store.search.allKinds', message: 'All types' }) }}
              value={filter.kind}
              onValueChange={(next) =>
                change({ kind: options.kinds.find((kind) => kind === next) ?? null })
              }
            >
              {options.kinds.map((kind) => (
                <Chip key={kind} value={kind}>
                  {i18n._(KIND_LABELS[kind])}
                </Chip>
              ))}
            </ChipGroup>
          )}
        </div>
      )}
      {streets.length === 0 ? (
        <EmptyNote aria-live="polite">
          {t({
            id: 'store.search.empty',
            message: 'No source matches. Try another name, language or type.',
          })}
        </EmptyNote>
      ) : (
        <div className="@container">
          <div
            className={cn(
              'grid grid-cols-1 items-start gap-x-5 gap-y-6',
              inColumns && STREET_COLUMNS[Math.min(streets.length, 4)],
            )}
          >
            {streets.map((street) => (
              <Street
                key={street.language ?? 'more'}
                street={street}
                grid={grid}
                renderSource={row}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Street({
  street,
  grid,
  renderSource,
}: {
  readonly street: StoreStreet;
  readonly grid: string;
  readonly renderSource: (source: StoreSource) => ReactNode;
}) {
  const names = usePlaceNames();
  const headingId = useId();
  const count = street.blocks.reduce((total, block) => total + block.sources.length, 0);
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <SectionHeader id={headingId} title={names.street(street.language)} count={count} />
      {street.blocks.map(({ kind, sources }) => (
        <div key={kind ?? 'all'} className="@container flex flex-col gap-3">
          {kind === null ? null : (
            <h3 className="type-label text-muted-foreground">{names.kind(kind)}</h3>
          )}
          <ul className={grid}>{sources.map(renderSource)}</ul>
        </div>
      ))}
    </section>
  );
}

/** Same rows, same grid, while the device or the first request answers. */
export function StoreDirectoryPlaceholder({ isQuiet = false }: { readonly isQuiet?: boolean }) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-3" {...(isQuiet ? {} : { 'data-testid': 'store-loading' })}>
      {/* The street above already says it. */}
      {isQuiet ? null : (
        <output className="sr-only">
          {t({ id: 'store.loading', message: 'Loading the store' })}
        </output>
      )}
      <SectionHeaderSkeleton />
      <div className="@container">
        <ul className={GRID}>
          {PLACEHOLDERS.map((key) => (
            <SourceRowPlaceholder key={key} />
          ))}
        </ul>
      </div>
    </div>
  );
}
