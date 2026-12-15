import { useLingui } from '@lingui/react/macro';
import { Alert, AlertDescription, AlertTitle, Button } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

interface ContentSelectionNoMatchSource {
  /** Provider title when the notice covers more than one source. */
  readonly label?: string | undefined;
  /** The declared languages the source accepts, in display order. */
  readonly available: readonly string[];
}

type NoticeContext = 'provider' | 'install' | 'onboarding' | 'search-selection' | 'search-filter';

export interface ContentSelectionNoMatchAlertProps {
  readonly testId: string;
  readonly context: NoticeContext;
  readonly sources: readonly ContentSelectionNoMatchSource[];
  /** Present only for the temporary search filter state. */
  readonly temporaryFilter?: string | undefined;
  readonly onClearTemporaryFilter?: (() => void) | undefined;
  readonly onUseAvailable?: (() => void) | undefined;
}

function Consequence({
  context,
  temporaryFilter,
}: {
  readonly context: NoticeContext;
  readonly temporaryFilter: string | undefined;
}) {
  const { t } = useLingui();
  switch (context) {
    case 'provider':
      return (
        <p>
          {t({
            id: 'contentNoMatch.providerSave',
            message: `Your other settings can still be saved. Requests for this source are skipped until one of its languages is selected.`,
          })}
        </p>
      );
    case 'install':
      return (
        <p>
          {t({
            id: 'contentNoMatch.installWarn',
            message: `You can still install this source. Change the app content languages or set a provider override to use it.`,
          })}
        </p>
      );
    case 'onboarding':
      return (
        <p>
          {t({
            id: 'contentNoMatch.onboardingWarn',
            message: `You can continue setup. Change the content languages later or set a provider override.`,
          })}
        </p>
      );
    case 'search-filter':
      return (
        <p>
          {t({
            id: 'contentNoMatch.filterDescription',
            message: `The temporary filter ${temporaryFilter ?? ''} applies only to this search and never changes saved content languages.`,
          })}
        </p>
      );
    case 'search-selection':
      return (
        <p>
          {t({
            id: 'contentNoMatch.searchSelection',
            message: `This search skips sources whose declared languages do not match your content languages. Change the content languages in settings to include one of their languages.`,
          })}
        </p>
      );
  }
}

function OffersList({ sources }: { readonly sources: readonly ContentSelectionNoMatchSource[] }) {
  const { t } = useLingui();
  const visible = sources.filter((source) => source.available.length > 0);
  if (visible.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1">
      {visible.map((source, index) => {
        const languages = source.available.join(', ');
        return (
          <li key={`${source.label ?? 'source'}:${index}`}>
            {source.label === undefined || source.label.length === 0
              ? t({
                  id: 'contentNoMatch.offers',
                  message: `This source offers: ${languages}.`,
                })
              : t({
                  id: 'contentNoMatch.labelOffers',
                  message: `${source.label} offers: ${languages}.`,
                })}
          </li>
        );
      })}
    </ul>
  );
}

function NoticeActions({
  isTemporary,
  onClearTemporaryFilter,
  onUseAvailable,
}: {
  readonly isTemporary: boolean;
  readonly onClearTemporaryFilter: (() => void) | undefined;
  readonly onUseAvailable: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const clear =
    isTemporary && onClearTemporaryFilter !== undefined ? (
      <Button type="button" variant="outline" size="sm" onClick={onClearTemporaryFilter}>
        {t({ id: 'contentNoMatch.clearFilter', message: `Clear language filter` })}
      </Button>
    ) : null;
  const useAvailable =
    onUseAvailable !== undefined ? (
      <Button type="button" variant="outline" size="sm" onClick={onUseAvailable}>
        {t({ id: 'contentNoMatch.useAvailable', message: `Use available languages` })}
      </Button>
    ) : null;
  if (clear === null && useAvailable === null) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {clear}
      {useAvailable}
    </div>
  );
}

/**
 * Typed inline no-match notice (proposal §5). It renders the declared choices
 * before a save/install/query completes and says explicitly whether the action
 * continues (warn and save) or is skipped (no provider request).
 */
export function ContentSelectionNoMatchAlert(props: ContentSelectionNoMatchAlertProps) {
  return (
    <LocaleScope>
      <LocalizedContentSelectionNoMatchAlert {...props} />
    </LocaleScope>
  );
}

function LocalizedContentSelectionNoMatchAlert({
  testId,
  context,
  sources,
  temporaryFilter,
  onClearTemporaryFilter,
  onUseAvailable,
}: ContentSelectionNoMatchAlertProps) {
  const { t } = useLingui();
  const isTemporary = context === 'search-filter';
  const title = isTemporary
    ? t({ id: 'contentNoMatch.filterTitle', message: `No results match the language filter` })
    : t({
        id: 'contentNoMatch.title',
        message: `No content matches your language selection`,
      });
  return (
    <Alert data-testid={testId}>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-2">
          <Consequence context={context} temporaryFilter={temporaryFilter} />
          <OffersList sources={sources} />
          <NoticeActions
            isTemporary={isTemporary}
            onClearTemporaryFilter={onClearTemporaryFilter}
            onUseAvailable={onUseAvailable}
          />
        </div>
      </AlertDescription>
    </Alert>
  );
}
