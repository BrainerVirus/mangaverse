import { useLingui } from '@lingui/react/macro';
import { Badge, Button, DividedList, DividedRow, EmptyNote, ListRow } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  humanizeProviderId,
  providerDisplayName,
  type MangaProviderMapping,
  type ProviderMappingId,
} from '@app/shared';
import { networkCauseText } from '../../../lib/failure-copy.js';
import { useProviderUnreachableMap } from '../../../lib/provider-reachability.js';

export interface MangaProviderSwitcherProps {
  readonly mappings: readonly MangaProviderMapping[];
  readonly defaultMappingId: ProviderMappingId;
  readonly activeMappingId: ProviderMappingId;
  readonly preferredMappingId?: ProviderMappingId;
  readonly providerLabels?: Readonly<Record<string, string>>;
  readonly isPending?: boolean;
  onSelectMapping?: (mappingId: ProviderMappingId) => Promise<void> | void;
  onSetDefault?: (mappingId: ProviderMappingId) => Promise<void> | void;
  onSetPreferred?: (mappingId: ProviderMappingId) => Promise<void> | void;
  onUnmergeMapping?: (mappingId: ProviderMappingId) => Promise<void> | void;
}

export function MangaProviderSwitcher(props: MangaProviderSwitcherProps) {
  return (
    <LocaleScope>
      <LocalizedMangaProviderSwitcher {...props} />
    </LocaleScope>
  );
}

function LocalizedMangaProviderSwitcher({
  mappings,
  defaultMappingId,
  activeMappingId,
  preferredMappingId,
  providerLabels,
  isPending = false,
  onSelectMapping,
  onSetDefault,
  onSetPreferred,
  onUnmergeMapping,
}: MangaProviderSwitcherProps) {
  const { t } = useLingui();
  const unreachable = useProviderUnreachableMap();
  /**
   * A switch is a user's save: the caller's mutation reports a failure with its
   * toast, so a rejection is settled here and not shown a second time.
   */
  function run(action: () => Promise<void> | void): void {
    void Promise.resolve(action()).catch(() => undefined);
  }

  return (
    <section
      aria-label={t({ id: 'detail.providers.title', message: 'Providers' })}
      aria-busy={isPending}
      className="flex flex-col gap-3"
    >
      <h2 className="type-heading">{t({ id: 'detail.providers.title', message: 'Providers' })}</h2>

      {mappings.length === 0 ? (
        <EmptyNote>
          {t({
            id: 'detail.providers.empty',
            message: 'No provider source is attached to this title.',
          })}
        </EmptyNote>
      ) : (
        // One surface for the whole group and a hairline between providers: a bordered tile per
        // provider put a box inside a box for the common single-provider title.
        <ListRow as="div" tone="card" padding="md" data-providers-panel="">
          <DividedList>
            {mappings.map((mapping) => {
              const name =
                providerDisplayName(mapping.providerId, providerLabels) ??
                humanizeProviderId(mapping.providerId);
              const isDefault = mapping.id === defaultMappingId;
              const isActive = mapping.id === activeMappingId;
              const isPreferred = mapping.id === preferredMappingId;
              const failure = unreachable.get(mapping.providerId);
              return (
                <DividedRow key={mapping.id}>
                  <div className="min-w-0 flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 font-medium break-words">{name}</span>
                      {isDefault ? (
                        <Badge variant="secondary">
                          {t({ id: 'detail.providers.default', message: 'Default' })}
                        </Badge>
                      ) : null}
                      {isPreferred ? (
                        <Badge variant="outline">
                          {t({ id: 'detail.providers.chapterSource', message: 'Chapter source' })}
                        </Badge>
                      ) : null}
                      {isActive ? (
                        <Badge>{t({ id: 'detail.providers.viewing', message: 'Viewing' })}</Badge>
                      ) : null}
                      {failure === undefined ? null : (
                        <output
                          aria-label={t({
                            id: 'detail.providers.unreachableAria',
                            comment:
                              'Accessible name of an unreachable provider output; provider name and cause phrase follow.',
                            message: `${name} unreachable: ${networkCauseText(failure.cause)}`,
                          })}
                        >
                          <Badge variant="destructive">
                            {t({ id: 'detail.providers.unreachable', message: 'Unreachable' })}
                          </Badge>
                        </output>
                      )}
                    </div>
                    {/* Two sources on one provider differ only by the provider's own id for the
                      title, so it stays, labelled as what it is and clipped to the row. The
                      provider id stays out of the UI because it is an implementation token. */}
                    <p className="flex min-w-0 gap-1 text-xs text-muted-foreground">
                      <span className="shrink-0">
                        {t({ id: 'detail.providers.sourceId', message: 'Source ID' })}
                      </span>
                      <span className="truncate font-mono" title={mapping.providerMangaId}>
                        {mapping.providerMangaId}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!isActive && onSelectMapping !== undefined ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        onClick={() => run(() => onSelectMapping(mapping.id))}
                      >
                        {t({ id: 'detail.providers.viewChapters', message: 'View chapters' })}
                      </Button>
                    ) : null}
                    {!isDefault && onSetDefault !== undefined ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isPending}
                        onClick={() => run(() => onSetDefault(mapping.id))}
                      >
                        {t({ id: 'detail.providers.setDefault', message: 'Set default' })}
                      </Button>
                    ) : null}
                    {!isPreferred && onSetPreferred !== undefined ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isPending}
                        onClick={() => run(() => onSetPreferred(mapping.id))}
                      >
                        {t({ id: 'detail.providers.useForChapters', message: 'Use for chapters' })}
                      </Button>
                    ) : null}
                    {mappings.length > 1 && onUnmergeMapping !== undefined ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isPending}
                        onClick={() => run(() => onUnmergeMapping(mapping.id))}
                      >
                        {t({ id: 'detail.providers.split', message: 'Split title' })}
                      </Button>
                    ) : null}
                  </div>
                </DividedRow>
              );
            })}
          </DividedList>
        </ListRow>
      )}
    </section>
  );
}
