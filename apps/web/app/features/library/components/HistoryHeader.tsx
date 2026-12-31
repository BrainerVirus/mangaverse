import { useLingui } from '@lingui/react/macro';
import type { RefObject } from 'react';
import {
  Activity,
  EyeOff,
  ListChecks,
  Ellipsis,
  Search,
  Trash2,
  X,
} from '@app/design-system/icons';
import { ActionMenu, type ActionMenuEntry, Button, Input, PageHeader } from '@app/design-system';
import type { ReadingHistoryClearPeriod } from '@app/shared';

const CLEAR_PERIODS = ['hour', 'today', '7d', '30d'] as const;

export interface HistoryHeaderProps {
  readonly hasItems: boolean;
  readonly busy: boolean;
  readonly incognito: boolean;
  readonly onIncognitoChange: (enabled: boolean) => void;
  /** Whether there is anything to search; the button goes with it. */
  readonly canSearch: boolean;
  readonly searchOpen: boolean;
  readonly onToggleSearch: () => void;
  readonly onSelect: () => void;
  readonly onClearPeriod: (period: ReadingHistoryClearPeriod) => void;
  readonly onOpenActivity: (() => void) | undefined;
}

/** The "…" on the title's line: everything that is not needed while reading the list. */
function HistoryMenu({
  hasItems,
  busy,
  onSelect,
  onClearPeriod,
  onOpenActivity,
}: HistoryHeaderProps) {
  const { t } = useLingui();
  const clearLabels: Readonly<Record<(typeof CLEAR_PERIODS)[number], string>> = {
    hour: t({ id: 'history.clear.hour', message: 'Clear last hour' }),
    today: t({ id: 'history.clear.today', message: 'Clear today' }),
    '7d': t({ id: 'history.clear.7d', message: 'Clear last 7 days' }),
    '30d': t({ id: 'history.clear.30d', message: 'Clear last 30 days' }),
  };
  const items: readonly ActionMenuEntry[] = [
    ...(hasItems
      ? [
          {
            value: 'select',
            label: t({ id: 'history.select', message: 'Select' }),
            icon: <ListChecks aria-hidden className="size-4" />,
          },
        ]
      : []),
    ...(onOpenActivity === undefined
      ? []
      : [
          {
            value: 'activity',
            label: t({ id: 'library.activity', message: 'Activity' }),
            icon: <Activity aria-hidden className="size-4" />,
          },
        ]),
    ...(hasItems
      ? [
          { type: 'separator' as const },
          ...CLEAR_PERIODS.map((value) => ({
            value,
            label: clearLabels[value],
            icon: <Trash2 aria-hidden className="size-4" />,
            disabled: busy,
          })),
          {
            value: 'all',
            label: t({ id: 'history.clear.all', message: 'Clear all history…' }),
            icon: <Trash2 aria-hidden className="size-4" />,
            destructive: true,
            disabled: busy,
          },
        ]
      : []),
  ];
  if (items.length === 0) return null;
  return (
    <ActionMenu
      items={items}
      label={t({ id: 'library.history', message: 'History' })}
      align="end"
      onAction={(value) => {
        if (value === 'select') onSelect();
        else if (value === 'activity') onOpenActivity?.();
        else onClearPeriod(value as ReadingHistoryClearPeriod);
      }}
      trigger={
        <Button
          type="button"
          size="title"
          variant="ghost"
          aria-label={t({ id: 'history.moreActions', message: 'More history actions' })}
        >
          <Ellipsis aria-hidden />
        </Button>
      }
    />
  );
}

export function HistoryHeader(props: HistoryHeaderProps) {
  const { t } = useLingui();
  const { incognito, onIncognitoChange, canSearch, searchOpen, onToggleSearch } = props;
  return (
    <PageHeader
      title={t({ id: 'library.history', message: 'History' })}
      {...(incognito
        ? {
            description: t({
              id: 'history.incognito.note',
              message: 'Incognito is on. What you read now is not saved here.',
            }),
          }
        : {})}
      titleActions={
        <>
          <Button
            type="button"
            size="title"
            variant={incognito ? 'default' : 'ghost'}
            aria-pressed={incognito}
            aria-label={t({ id: 'history.incognito.label', message: 'Incognito mode' })}
            onClick={() => onIncognitoChange(!incognito)}
          >
            <EyeOff aria-hidden />
          </Button>
          {canSearch ? (
            <Button
              type="button"
              size="title"
              variant={searchOpen ? 'secondary' : 'ghost'}
              aria-expanded={searchOpen}
              aria-label={t({
                id: 'history.searchAria',
                message: 'Filter reading history by title',
              })}
              onClick={onToggleSearch}
            >
              <Search aria-hidden />
            </Button>
          ) : null}
          <HistoryMenu {...props} />
        </>
      }
    />
  );
}

export function HistorySearchField({
  query,
  inputRef,
  onQueryChange,
  onClose,
}: {
  readonly query: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onQueryChange: (query: string) => void;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="relative flex items-center">
      <Search
        aria-hidden
        className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
      />
      <Input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          onClose();
        }}
        placeholder={t({ id: 'history.searchPlaceholder', message: 'Filter by title…' })}
        aria-label={t({ id: 'history.searchAria', message: 'Filter reading history by title' })}
        className="pr-10 pl-9"
      />
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={t({ id: 'history.closeSearch', message: 'Close search' })}
        onClick={onClose}
        className="absolute right-1"
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}
