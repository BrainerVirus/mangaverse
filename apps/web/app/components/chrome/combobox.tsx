import type { ComponentProps } from 'react';
import { useLingui } from '@lingui/react/macro';
import {
  Combobox as BaseCombobox,
  ComboboxInput as BaseComboboxInput,
  ComboboxChips as BaseComboboxChips,
  ComboboxContent as BaseComboboxContent,
} from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useListAnnouncementLabels } from './use-list-announcement-labels';

export function Combobox(props: ComponentProps<typeof BaseCombobox>) {
  return (
    <LocaleScope>
      <LocalizedCombobox {...props} />
    </LocaleScope>
  );
}

function LocalizedCombobox({ labels, ...props }: ComponentProps<typeof BaseCombobox>) {
  const copy = useListAnnouncementLabels();
  return <BaseCombobox {...props} labels={{ ...copy, ...labels }} />;
}

export function ComboboxInput(props: ComponentProps<typeof BaseComboboxInput>) {
  return (
    <LocaleScope>
      <LocalizedComboboxInput {...props} />
    </LocaleScope>
  );
}

function LocalizedComboboxInput({
  triggerLabel,
  ...props
}: ComponentProps<typeof BaseComboboxInput>) {
  const { t } = useLingui();
  return (
    <BaseComboboxInput
      {...props}
      triggerLabel={
        triggerLabel ?? t({ id: 'chrome.combobox.showOptions', message: 'Show options' })
      }
    />
  );
}

export function ComboboxChips(props: ComponentProps<typeof BaseComboboxChips>) {
  return (
    <LocaleScope>
      <LocalizedComboboxChips {...props} />
    </LocaleScope>
  );
}

function LocalizedComboboxChips({
  removeLabel,
  triggerLabel,
  ...props
}: ComponentProps<typeof BaseComboboxChips>) {
  const { t } = useLingui();
  return (
    <BaseComboboxChips
      {...props}
      removeLabel={
        removeLabel ?? ((label) => t({ id: 'setup.languages.remove', message: `Remove ${label}` }))
      }
      triggerLabel={
        triggerLabel ?? t({ id: 'setup.languages.showOptions', message: `Show languages` })
      }
    />
  );
}

export function ComboboxContent(props: ComponentProps<typeof BaseComboboxContent>) {
  return (
    <LocaleScope>
      <LocalizedComboboxContent {...props} />
    </LocaleScope>
  );
}

function LocalizedComboboxContent({
  emptyMessage,
  doneLabel,
  ...props
}: ComponentProps<typeof BaseComboboxContent>) {
  const { t } = useLingui();
  return (
    <BaseComboboxContent
      {...props}
      emptyMessage={emptyMessage ?? t({ id: 'chrome.combobox.noMatches', message: 'No matches' })}
      doneLabel={
        doneLabel ??
        t({
          id: 'chrome.combobox.done',
          comment: 'Button that closes a list where several things can be chosen.',
          message: 'Done',
        })
      }
    />
  );
}
