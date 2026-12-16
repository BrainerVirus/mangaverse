import { useLingui } from '@lingui/react/macro';
import {
  Button,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useStateReducer,
} from '@app/design-system';
import { SheetContent } from '@/components/LocalizedChrome';

import { LocaleScope } from '@/i18n/LocaleScope';
import { copyText, useCopyDetails } from '../lib/copy-details.js';
import {
  closeProviderFailureDetails,
  useProviderFailureDetails,
  type ProviderFailureDetails,
} from '../lib/provider-failure-details.js';

/**
 * The toast's Details destination: the provider, the classified cause copy and
 * the redacted summary, with a Copy control. Focus trap, Escape and focus
 * return come from the sheet engine, so no motion is added here.
 */
export function ProviderFailureDetailsSheet() {
  return (
    <LocaleScope>
      <LocalizedProviderFailureDetailsSheet />
    </LocaleScope>
  );
}

function LocalizedProviderFailureDetailsSheet() {
  const { t } = useLingui();
  const details = useProviderFailureDetails();
  const [exitingDetails, setExitingDetails] = useStateReducer<
    ProviderFailureDetails | null,
    ProviderFailureDetails | null
  >((_previous, next) => next, null);
  const presentedDetails = details ?? exitingDetails;
  const name = presentedDetails?.providerName ?? '';
  const description =
    presentedDetails === null
      ? t({ id: 'providerFailure.sheet.generic', message: 'A provider call failed.' })
      : t({ id: 'providerFailure.sheet.description', message: `${name} could not be reached.` });

  return (
    <Sheet
      open={details !== null}
      onOpenChange={(open) => {
        if (open || details === null) return;
        // Keep the same content while the sheet and scrim leave.
        setExitingDetails(details);
        closeProviderFailureDetails();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) setExitingDetails(null);
      }}
    >
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>
            {t({ id: 'providerFailure.sheet.title', message: 'Provider unreachable' })}
          </SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>

        {presentedDetails === null ? null : <FailureDetails details={presentedDetails} />}
      </SheetContent>
    </Sheet>
  );
}

function FailureDetails({ details }: { readonly details: ProviderFailureDetails }) {
  const { t } = useLingui();
  const { status, copy } = useCopyDetails(copyText);

  return (
    <div className="flex flex-col gap-4">
      <p className="type-body">{details.message}</p>
      {/* Only the classified, redacted line; never a raw provider error. */}
      <pre className="whitespace-pre-wrap break-words rounded-control bg-muted p-3 text-xs text-muted-foreground">
        {details.details}
      </pre>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => copy(details.details)}>
          {t({ id: 'providerFailure.sheet.copy', message: 'Copy' })}
        </Button>
        {status === 'copied' ? (
          <output>{t({ id: 'providerFailure.sheet.copied', message: 'Copied' })}</output>
        ) : null}
        {status === 'failed' ? (
          <output>{t({ id: 'providerFailure.sheet.copyFailed', message: 'Couldn’t copy' })}</output>
        ) : null}
      </div>
    </div>
  );
}
