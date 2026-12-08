import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@app/design-system';

import { copyText, useCopyDetails } from '../lib/copy-details.js';
import {
  closeProviderFailureDetails,
  useProviderFailureDetails,
} from '../lib/provider-failure-details.js';

/**
 * The toast's Details destination: the provider, the classified cause copy and
 * the redacted summary, with a Copy control. Focus trap, Escape and focus
 * return come from the sheet engine, so no motion is added here.
 */
export function ProviderFailureDetailsSheet() {
  const details = useProviderFailureDetails();
  const { status, copy } = useCopyDetails(copyText);

  return (
    <Sheet
      open={details !== null}
      onOpenChange={(open) => {
        if (!open) closeProviderFailureDetails();
      }}
    >
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>Provider unreachable</SheetTitle>
          <SheetDescription>
            {details === null
              ? 'A provider call failed.'
              : `${details.providerName} could not be reached.`}
          </SheetDescription>
        </SheetHeader>

        {details === null ? null : (
          <div className="flex flex-col gap-4">
            <p className="type-body">{details.message}</p>
            {/* Only the classified, redacted line; never a raw provider error. */}
            <pre className="whitespace-pre-wrap break-words rounded-control bg-muted p-3 text-xs text-muted-foreground">
              {details.details}
            </pre>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => copy(details.details)}
              >
                Copy
              </Button>
              {status === 'copied' ? <output>Copied</output> : null}
              {status === 'failed' ? <output>Couldn’t copy</output> : null}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
