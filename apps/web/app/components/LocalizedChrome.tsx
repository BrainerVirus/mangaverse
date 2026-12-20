import type { ComponentProps } from 'react';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  Combobox as BaseCombobox,
  ComboboxChips as BaseComboboxChips,
  ComboboxContent as BaseComboboxContent,
  ComboboxInput as BaseComboboxInput,
  Command as BaseCommand,
  DialogContent as BaseDialogContent,
  ExpandableText as BaseExpandableText,
  FileInput as BaseFileInput,
  RailControls as BaseRailControls,
  SaveStatus as BaseSaveStatus,
  Select as BaseSelect,
  SheetContent as BaseSheetContent,
  TabsList as BaseTabsList,
  TokenInput as BaseTokenInput,
  type FileInputLabels,
  type FileInputRejectionReason,
  type ListAnnouncementLabels,
  type SaveStatusLabels,
} from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

/**
 * The app's design-system chrome: close buttons, combobox, command, select,
 * rail, expandable text, file and token inputs, and scroll tabs. The design
 * system keeps English defaults for its stories and for packages without a
 * catalog; every web surface renders these instead, and a label the caller
 * passes still wins. `localized-states.test.ts` fails a web file that imports
 * the bare ones.
 */

/** The catalog copy for screen-reader list announcements (combobox, command, select). */
function useListAnnouncementLabels(): ListAnnouncementLabels {
  const { t } = useLingui();
  return {
    loading: t({ id: 'chrome.listAnnouncements.loading', message: 'Loading' }),
    noResults: t({ id: 'chrome.listAnnouncements.noResults', message: 'No results' }),
    results: (count) =>
      t({
        id: 'chrome.listAnnouncements.results',
        message: plural(count, { one: '# result', other: '# results' }),
      }),
    removed: (label) => t({ id: 'chrome.listAnnouncements.removed', message: `${label} removed` }),
  };
}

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

export function Select(props: ComponentProps<typeof BaseSelect>) {
  return (
    <LocaleScope>
      <LocalizedSelect {...props} />
    </LocaleScope>
  );
}

function LocalizedSelect({ labels, ...props }: ComponentProps<typeof BaseSelect>) {
  const copy = useListAnnouncementLabels();
  return <BaseSelect {...props} labels={{ ...copy, ...labels }} />;
}

export function Command(props: ComponentProps<typeof BaseCommand>) {
  return (
    <LocaleScope>
      <LocalizedCommand {...props} />
    </LocaleScope>
  );
}

function LocalizedCommand({ labels, ...props }: ComponentProps<typeof BaseCommand>) {
  const copy = useListAnnouncementLabels();
  return <BaseCommand {...props} labels={{ ...copy, ...labels }} />;
}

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
  ...props
}: ComponentProps<typeof BaseComboboxContent>) {
  const { t } = useLingui();
  return (
    <BaseComboboxContent
      {...props}
      emptyMessage={emptyMessage ?? t({ id: 'chrome.combobox.noMatches', message: 'No matches' })}
    />
  );
}

export function RailControls(props: ComponentProps<typeof BaseRailControls>) {
  return (
    <LocaleScope>
      <LocalizedRailControls {...props} />
    </LocaleScope>
  );
}

function LocalizedRailControls({
  previousLabel,
  nextLabel,
  ...props
}: ComponentProps<typeof BaseRailControls>) {
  const { t } = useLingui();
  return (
    <BaseRailControls
      {...props}
      previousLabel={previousLabel ?? t({ id: 'chrome.rail.previous', message: 'Previous' })}
      nextLabel={nextLabel ?? t({ id: 'chrome.rail.next', message: 'Next' })}
    />
  );
}

export function ExpandableText(props: ComponentProps<typeof BaseExpandableText>) {
  return (
    <LocaleScope>
      <LocalizedExpandableText {...props} />
    </LocaleScope>
  );
}

function LocalizedExpandableText({
  moreLabel,
  lessLabel,
  ...props
}: ComponentProps<typeof BaseExpandableText>) {
  const { t } = useLingui();
  return (
    <BaseExpandableText
      {...props}
      moreLabel={moreLabel ?? t({ id: 'chrome.expandable.more', message: 'Show more' })}
      lessLabel={lessLabel ?? t({ id: 'chrome.expandable.less', message: 'Show less' })}
    />
  );
}

export function TabsList(props: ComponentProps<typeof BaseTabsList>) {
  return (
    <LocaleScope>
      <LocalizedTabsList {...props} />
    </LocaleScope>
  );
}

function LocalizedTabsList({ overflowLabel, ...props }: ComponentProps<typeof BaseTabsList>) {
  const { t } = useLingui();
  return (
    <BaseTabsList
      {...props}
      overflowLabel={
        overflowLabel ??
        ((hiddenCount: number) => t({ id: 'chrome.tabs.more', message: `${hiddenCount} more` }))
      }
    />
  );
}

export function TokenInput(props: ComponentProps<typeof BaseTokenInput>) {
  return (
    <LocaleScope>
      <LocalizedTokenInput {...props} />
    </LocaleScope>
  );
}

function LocalizedTokenInput({
  removeLabel,
  describeRejected,
  ...props
}: ComponentProps<typeof BaseTokenInput>) {
  const { t } = useLingui();
  return (
    <BaseTokenInput
      {...props}
      removeLabel={
        removeLabel ??
        ((label: string) => t({ id: 'chrome.tokenInput.remove', message: `Remove ${label}` }))
      }
      describeRejected={
        describeRejected ??
        ((fragments: readonly string[]) => {
          const list = fragments.join(', ');
          return t({ id: 'chrome.tokenInput.notAdded', message: `Not added: ${list}` });
        })
      }
    />
  );
}

export function FileInput(props: ComponentProps<typeof BaseFileInput>) {
  return (
    <LocaleScope>
      <LocalizedFileInput {...props} />
    </LocaleScope>
  );
}

function LocalizedFileInput({ listLabel, labels, ...props }: ComponentProps<typeof BaseFileInput>) {
  const { t } = useLingui();
  const reason = (rejection: FileInputRejectionReason): string => {
    switch (rejection.kind) {
      case 'file-type':
        return t({ id: 'chrome.fileInput.reason.type', message: 'not an accepted type' });
      case 'file-too-large': {
        const limit = rejection.limit;
        return limit === undefined
          ? t({ id: 'chrome.fileInput.reason.tooLarge', message: 'too large' })
          : t({ id: 'chrome.fileInput.reason.largerThan', message: `larger than ${limit}` });
      }
      case 'file-too-small': {
        const limit = rejection.limit;
        return limit === undefined
          ? t({ id: 'chrome.fileInput.reason.tooSmall', message: 'too small' })
          : t({ id: 'chrome.fileInput.reason.smallerThan', message: `smaller than ${limit}` });
      }
      case 'too-many-files': {
        const limit = rejection.limit;
        return limit === undefined
          ? t({ id: 'chrome.fileInput.reason.oneAtATime', message: 'only one file at a time' })
          : t({
              id: 'chrome.fileInput.reason.moreThan',
              message: plural(limit, { other: 'more than # files' }),
            });
      }
      default:
        // An SDK reason this list does not know yet keeps its code, as the English default does.
        return rejection.code;
    }
  };
  const copy: FileInputLabels = {
    chooseFile: t({ id: 'chrome.fileInput.chooseFile', message: 'Choose a file' }),
    chooseFiles: t({ id: 'chrome.fileInput.chooseFiles', message: 'Choose files' }),
    dropFile: t({ id: 'chrome.fileInput.dropFile', message: 'Drop a file here' }),
    dropFiles: t({ id: 'chrome.fileInput.dropFiles', message: 'Drop files here' }),
    releaseToAdd: t({ id: 'chrome.fileInput.releaseToAdd', message: 'Release to add' }),
    cannotAdd: t({ id: 'chrome.fileInput.cannotAdd', message: 'These files can’t be added' }),
    remove: (fileName) => t({ id: 'chrome.fileInput.remove', message: `Remove ${fileName}` }),
    added: (fileNames) => t({ id: 'chrome.fileInput.added', message: `Added ${fileNames}.` }),
    removed: (fileNames) => t({ id: 'chrome.fileInput.removed', message: `Removed ${fileNames}.` }),
    notAdded: (files) => t({ id: 'chrome.fileInput.notAdded', message: `Not added: ${files}.` }),
    reason,
  };
  return (
    <BaseFileInput
      {...props}
      listLabel={listLabel ?? t({ id: 'chrome.fileInput.list', message: 'Chosen files' })}
      labels={{ ...copy, ...labels }}
    />
  );
}
