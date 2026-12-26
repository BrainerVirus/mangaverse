import type { ComponentProps } from 'react';
import { useLingui } from '@lingui/react/macro';
import {
  DialogContent as BaseDialogContent,
  SheetContent as BaseSheetContent,
} from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

export function DialogContent(props: ComponentProps<typeof BaseDialogContent>) {
  return (
    <LocaleScope>
      <LocalizedDialogContent {...props} />
    </LocaleScope>
  );
}

function LocalizedDialogContent({
  closeLabel,
  ...props
}: ComponentProps<typeof BaseDialogContent>) {
  const { t } = useLingui();
  return (
    <BaseDialogContent
      {...props}
      closeLabel={closeLabel ?? t({ id: 'chrome.close', message: 'Close' })}
    />
  );
}

export function SheetContent(props: ComponentProps<typeof BaseSheetContent>) {
  return (
    <LocaleScope>
      <LocalizedSheetContent {...props} />
    </LocaleScope>
  );
}

function LocalizedSheetContent({ closeLabel, ...props }: ComponentProps<typeof BaseSheetContent>) {
  const { t } = useLingui();
  return (
    <BaseSheetContent
      {...props}
      closeLabel={closeLabel ?? t({ id: 'chrome.close', message: 'Close' })}
    />
  );
}
