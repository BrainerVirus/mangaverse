import type { ComponentProps } from 'react';
import { useLingui } from '@lingui/react/macro';
import { SaveStatus as BaseSaveStatus, type SaveStatusLabels } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

export function SaveStatus(props: ComponentProps<typeof BaseSaveStatus>) {
  return (
    <LocaleScope>
      <LocalizedSaveStatus {...props} />
    </LocaleScope>
  );
}

function LocalizedSaveStatus({ labels, ...props }: ComponentProps<typeof BaseSaveStatus>) {
  const { t } = useLingui();
  const copy: SaveStatusLabels = {
    saving: t({ id: 'chrome.saveStatus.saving', message: 'Saving…' }),
    saved: t({ id: 'chrome.saveStatus.saved', message: 'Saved' }),
    error: t({ id: 'chrome.saveStatus.error', message: "Couldn't save" }),
    retry: t({ id: 'chrome.saveStatus.retry', message: 'Retry' }),
  };
  return <BaseSaveStatus {...props} labels={{ ...copy, ...labels }} />;
}
