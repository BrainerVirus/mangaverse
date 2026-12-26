import type { ComponentProps } from 'react';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  FileInput as BaseFileInput,
  type FileInputLabels,
  type FileInputRejectionReason,
} from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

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
