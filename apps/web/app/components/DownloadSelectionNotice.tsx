import { Plural, useLingui } from '@lingui/react/macro';
import { Alert, AlertDescription, AlertTitle } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

/**
 * Downloads are explicit chapter requests: a content-language change never
 * removes or hides them (proposal §5 fallback). The Storage surface names how
 * many stored downloads sit outside the current selection and stay available.
 */
export function DownloadSelectionNotice({ count }: { readonly count: number }) {
  return (
    <LocaleScope>
      <LocalizedDownloadSelectionNotice count={count} />
    </LocaleScope>
  );
}

function LocalizedDownloadSelectionNotice({ count }: { readonly count: number }) {
  const { t } = useLingui();
  if (count <= 0) return null;
  return (
    <Alert data-testid="download-selection-notice">
      <AlertTitle>
        {t({
          id: 'downloads.outsideSelectionTitle',
          message: `Downloads outside your content languages`,
        })}
      </AlertTitle>
      <AlertDescription>
        <Plural
          id="downloads.outsideSelection"
          value={count}
          one="# stored download is outside your current content languages and remains available for offline reading."
          other="# stored downloads are outside your current content languages and remain available for offline reading."
        />
      </AlertDescription>
    </Alert>
  );
}
