import * as React from 'react';
import {
  FileInput as UiSdkFileInput,
  FileInputDropzone,
  FileInputItem,
  FileInputItemRemove,
  FileInputList,
  FileInputTrigger,
  formatFileSize,
  type FileInputChange,
  type FileInputOptions,
  type FileRejection,
} from '@ui-sdk/react/file-input';
import { File as FileIcon, Upload, X } from '../../icons/index.js';
import { cn } from '@design-system/lib/cn.js';
import { buttonVariants } from '@design-system/components/ui/button-variants.js';

type FileInputRules = Pick<
  FileInputOptions,
  | 'accept'
  | 'maxFiles'
  | 'maxSize'
  | 'minSize'
  | 'validate'
  | 'multiple'
  | 'directory'
  | 'capture'
  | 'name'
  | 'form'
  | 'required'
  | 'disabled'
  | 'value'
  | 'defaultValue'
  | 'onValueChange'
  | 'onReject'
  | 'controller'
>;

interface FileInputProps extends FileInputRules {
  /** `dropzone` (default) is a dashed drop and paste area around the trigger; `button` is the trigger alone. */
  variant?: 'dropzone' | 'button';
  /** The trigger's text, which names it. */
  triggerLabel?: string;
  /** The drop zone's resting text. */
  hint?: React.ReactNode;
  /** The accessible name of the chosen-files list. */
  listLabel?: string;
  /** Hides the chosen-files list, for a picker whose consumer reads the files and moves on. */
  showList?: boolean;
  /** What the status line says about files that failed the checks. */
  describeRejected?: (rejected: readonly FileRejection[]) => string;
  /** The built-in copy, for a consumer with its own catalog; each one defaults to English. */
  labels?: FileInputLabels;
  /** Given to the trigger, so a `Label htmlFor` names it. */
  id?: string;
  className?: string;
  'aria-describedby'?: string;
}

/** Why a file was not added, with the limit it broke already formatted. */
type FileInputRejectionReason =
  | { readonly kind: 'file-type' }
  | { readonly kind: 'file-too-large'; readonly limit?: string | undefined }
  | { readonly kind: 'file-too-small'; readonly limit?: string | undefined }
  /** `limit` is undefined when only one file is accepted at a time. */
  | { readonly kind: 'too-many-files'; readonly limit?: number | undefined }
  | { readonly kind: 'other'; readonly code: string };

interface FileInputLabels {
  /** The trigger's text when `triggerLabel` is not set. */
  readonly chooseFile?: string | undefined;
  readonly chooseFiles?: string | undefined;
  /** The drop zone's resting text when `hint` is not set. */
  readonly dropFile?: string | undefined;
  readonly dropFiles?: string | undefined;
  /** The drop zone while a drag it accepts is over it. */
  readonly releaseToAdd?: string | undefined;
  /** The drop zone while a drag it rejects is over it. */
  readonly cannotAdd?: string | undefined;
  /** A remove button's name. */
  readonly remove?: ((fileName: string) => string) | undefined;
  /** What screen readers hear after files are added or removed; `fileNames` is comma-joined. */
  readonly added?: ((fileNames: string) => string) | undefined;
  readonly removed?: ((fileNames: string) => string) | undefined;
  /** The default status line around the rejected files, e.g. `Not added: a.txt (too large).` */
  readonly notAdded?: ((files: string) => string) | undefined;
  /** One rejection reason inside the default status line. */
  readonly reason?: ((reason: FileInputRejectionReason) => string) | undefined;
}

const NO_REJECTIONS: readonly FileRejection[] = [];
const NO_LABELS: FileInputLabels = {};

function names(files: readonly File[]): string {
  return files.map((file) => file.name).join(', ');
}

/**
 * What screen readers hear after a change through the SDK's polite region. Rejections are left
 * to the component's own status line, so they are announced once, with their reasons.
 */
function announce(change: FileInputChange, labels: FileInputLabels): string | null {
  const parts: string[] = [];
  if (change.added.length > 0) {
    const added = names(change.added);
    parts.push(labels.added?.(added) ?? `Added ${added}.`);
  }
  if (change.removed.length > 0) {
    const removed = names(change.removed);
    parts.push(labels.removed?.(removed) ?? `Removed ${removed}.`);
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

function rejectionReason(reason: string, rules: FileInputRules): FileInputRejectionReason {
  switch (reason) {
    case 'file-type':
      return { kind: 'file-type' };
    case 'file-too-large':
      return {
        kind: 'file-too-large',
        limit: rules.maxSize === undefined ? undefined : formatFileSize(rules.maxSize),
      };
    case 'file-too-small':
      return {
        kind: 'file-too-small',
        limit: rules.minSize === undefined ? undefined : formatFileSize(rules.minSize),
      };
    case 'too-many-files':
      return {
        kind: 'too-many-files',
        limit: rules.maxFiles === undefined || rules.multiple !== true ? undefined : rules.maxFiles,
      };
    default:
      return { kind: 'other', code: reason };
  }
}

function reasonText(reason: FileInputRejectionReason): string {
  switch (reason.kind) {
    case 'file-type':
      return 'not an accepted type';
    case 'file-too-large':
      return reason.limit === undefined ? 'too large' : `larger than ${reason.limit}`;
    case 'file-too-small':
      return reason.limit === undefined ? 'too small' : `smaller than ${reason.limit}`;
    case 'too-many-files':
      return reason.limit === undefined
        ? 'only one file at a time'
        : `more than ${reason.limit} files`;
    default:
      return reason.code;
  }
}

function defaultDescribeRejected(
  rejected: readonly FileRejection[],
  rules: FileInputRules,
  labels: FileInputLabels,
): string {
  const describeReason = labels.reason ?? reasonText;
  const lines = rejected
    .map(
      ({ file, reasons }) =>
        `${file.name} (${reasons.map((reason) => describeReason(rejectionReason(reason, rules))).join(', ')})`,
    )
    .join('; ');
  return labels.notAdded?.(lines) ?? `Not added: ${lines}.`;
}

const triggerClass = cn(buttonVariants.outline, 'h-11 px-4 data-disabled:opacity-50');

/**
 * A file picker on UI SDK's file input: a keyboard-operable trigger, an optional drop and paste
 * zone whose drag state (`data-dragging`, `data-drag-accept`, `data-drag-reject`) is drawn in
 * tokens, and a one-tab-stop list of the chosen files with formatted sizes and a remove button
 * each (arrow keys move, Delete removes). `accept`, `maxFiles`, `maxSize`, `minSize`, `validate`,
 * `multiple` and `directory` are enforced by the SDK; rejected files never join the value, run
 * `onReject`, and are listed with their reasons in a polite live status line. With `name`, the
 * files submit with the surrounding form. Uploading is the consumer's job.
 */
function FileInput({
  variant = 'dropzone',
  triggerLabel,
  hint,
  listLabel = 'Chosen files',
  showList = true,
  describeRejected,
  labels = NO_LABELS,
  id,
  className,
  'aria-describedby': describedBy,
  onValueChange,
  onReject,
  ...rules
}: FileInputProps) {
  const [rejected, setRejected] = React.useReducer(
    (_: readonly FileRejection[], next: readonly FileRejection[]) => next,
    NO_REJECTIONS,
  );
  const statusId = React.useId();
  const several = rules.multiple === true || rules.directory === true;
  const label =
    triggerLabel ??
    (several ? (labels.chooseFiles ?? 'Choose files') : (labels.chooseFile ?? 'Choose a file'));
  const describe = describeRejected ?? ((list) => defaultDescribeRejected(list, rules, labels));

  const trigger = (
    <FileInputTrigger
      {...(id !== undefined ? { id } : {})}
      aria-describedby={[describedBy, statusId].filter(Boolean).join(' ')}
      className={triggerClass}
    >
      {label}
    </FileInputTrigger>
  );

  return (
    <UiSdkFileInput
      {...rules}
      announcement={(change) => announce(change, labels)}
      onValueChange={(value, details) => {
        onValueChange?.(value, details);
        setRejected(details.rejected);
      }}
      onReject={(list, details) => {
        onReject?.(list, details);
        setRejected(list);
      }}
      className={cn('flex w-full min-w-0 flex-col gap-3', className)}
    >
      {variant === 'dropzone' ? (
        // The drop zone is an interactive boundary, so it takes the theme's edge (DESIGN.md §2.6),
        // dashed; the canvas texture appears only while a drag is over it.
        <FileInputDropzone className="flex min-w-0 flex-col items-center justify-center gap-3 rounded-box border-(length:--edge-width) border-dashed border-edge bg-muted/40 px-4 py-8 text-center transition-colors duration-quick ease-ink-out data-dragging:border-primary data-dragging:texture-canvas data-drag-accept:border-primary data-drag-accept:bg-primary/10 data-drag-reject:border-destructive data-drag-reject:bg-destructive/10 data-disabled:cursor-not-allowed data-disabled:border-solid motion-reduce:transition-none">
          {(state) => (
            <>
              <Upload aria-hidden="true" className="size-6 text-muted-foreground" />
              <p
                className={cn(
                  'min-w-0 break-words text-sm',
                  state.dragReject ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {state.dragReject
                  ? (labels.cannotAdd ?? 'These files can’t be added')
                  : state.dragAccept
                    ? (labels.releaseToAdd ?? 'Release to add')
                    : (hint ??
                      (several
                        ? (labels.dropFiles ?? 'Drop files here')
                        : (labels.dropFile ?? 'Drop a file here')))}
              </p>
              {trigger}
            </>
          )}
        </FileInputDropzone>
      ) : (
        <div className="flex">{trigger}</div>
      )}
      {showList ? (
        <FileInputList
          aria-label={listLabel}
          className="flex min-w-0 flex-col divide-y divide-border overflow-hidden rounded-box border border-border empty:hidden"
        >
          <FileInputItem className="flex min-w-0 items-center gap-3 pl-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            {({ file }) => (
              <>
                <FileIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate" title={file.name}>
                  {file.name}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {formatFileSize(file.size)}
                </span>
                <FileInputItemRemove
                  {...(labels.remove !== undefined
                    ? { 'aria-label': labels.remove(file.name) }
                    : {})}
                  className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center text-muted-foreground press-soft hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-disabled:pointer-events-none data-disabled:opacity-50 motion-reduce:transition-none"
                >
                  <X aria-hidden="true" className="size-4" />
                </FileInputItemRemove>
              </>
            )}
          </FileInputItem>
        </FileInputList>
      ) : null}
      {/* A live status region: it stays mounted so the announcement is heard when it fills. */}
      <output
        id={statusId}
        aria-live="polite"
        className="min-w-0 break-words text-xs text-destructive empty:hidden"
      >
        {rejected.length > 0 ? describe(rejected) : ''}
      </output>
    </UiSdkFileInput>
  );
}

export { FileInput };
export type { FileInputProps, FileInputLabels, FileInputRejectionReason };
