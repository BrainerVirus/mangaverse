import { useLingui } from '@lingui/react/macro';
import { Button } from '@app/design-system';
import { sourcesPlaceAction } from '@/lib/sources-place.js';

export interface ChooseAnotherSourceButtonProps {
  readonly title: string;
  readonly disabled?: boolean | undefined;
  readonly ariaDescribedBy?: string | undefined;
  readonly onChoose: () => void;
}

/** The shared source-health action for one affected or failing title. */
export function ChooseAnotherSourceButton({
  title,
  disabled = false,
  ariaDescribedBy,
  onChoose,
}: ChooseAnotherSourceButtonProps) {
  const { t } = useLingui();
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={disabled}
      aria-label={t({
        id: 'sourceHealth.chooseSourceAria',
        comment: 'Accessible name; title follows.',
        message: `Choose another shop for ${title}`,
      })}
      {...(ariaDescribedBy === undefined ? {} : { 'aria-describedby': ariaDescribedBy })}
      onClick={onChoose}
    >
      {t({ id: 'sourceHealth.chooseSource', message: 'Choose another shop' })}
    </Button>
  );
}

export interface NoAlternateSourceHintProps {
  readonly id: string;
  readonly onManageProviders?: (() => void) | undefined;
}

/** Honest next step when no other provider is installed and enabled to switch to. */
export function NoAlternateSourceHint({ id, onManageProviders }: NoAlternateSourceHintProps) {
  const { t, i18n } = useLingui();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p id={id} className="text-sm text-muted-foreground">
        {t({
          id: 'sourceHealth.onlySource',
          message:
            'No other shop is installed and on. Add one in the store, then choose another shop.',
        })}
      </p>
      {onManageProviders === undefined ? null : (
        <Button type="button" size="sm" variant="outline" onClick={onManageProviders}>
          {i18n._(sourcesPlaceAction)}
        </Button>
      )}
    </div>
  );
}
