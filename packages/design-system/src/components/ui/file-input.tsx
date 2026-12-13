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
import { File as FileIcon, Upload, X } from 'lucide-react';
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
  /** Given to the trigger, so a `Label htmlFor` names it. */
  id?: string;
  className?: string;
  'aria-describedby'?: string;
}

const NO_REJECTIONS: readonly FileRejection[] = [];

function names(files: readonly File[]): string {
  return files.map((file) => file.name).join(', ');
}

/**
 * What screen readers hear after a change through the SDK's polite region. Rejections are left
 * to the component's own status line, so they are announced once, with their reasons.
 */
function announce(change: FileInputChange): string | null {
  const parts: string[] = [];
  if (change.added.length > 0) parts.push(`Added ${names(change.added)}.`);
  if (change.removed.length > 0) parts.push(`Removed ${names(change.removed)}.`);
  return parts.length > 0 ? parts.join(' ') : null;
}

function reasonText(reason: string, rules: FileInputRules): string {
  switch (reason) {
    case 'file-type':
      return 'not an accepted type';
    case 'file-too-large':
      return rules.maxSize === undefined
        ? 'too large'
        : `larger than ${formatFileSize(rules.maxSize)}`;
    case 'file-too-small':
      return rules.minSize === undefined
        ? 'too small'
        : `smaller than ${formatFileSize(rules.minSize)}`;
    case 'too-many-files':
      return rules.maxFiles === undefined || rules.multiple !== true
        ? 'only one file at a time'
        : `more than ${rules.maxFiles} files`;
    default:
      return reason;
  }
}

function defaultDescribeRejected(
  rejected: readonly FileRejection[],
  rules: FileInputRules,
): string {
  const lines = rejected.map(
    ({ file, reasons }) =>
      `${file.name} (${reasons.map((reason) => reasonText(reason, rules)).join(', ')})`,
  );
  return `Not added: ${lines.join('; ')}.`;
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
  const label = triggerLabel ?? (several ? 'Choose files' : 'Choose a file');
  const describe = describeRejected ?? ((list) => defaultDescribeRejected(list, rules));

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
      announcement={announce}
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
                  ? 'These files can’t be added'
                  : state.dragAccept
                    ? 'Release to add'
                    : (hint ?? (several ? 'Drop files here' : 'Drop a file here'))}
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
                <FileInputItemRemove className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center text-muted-foreground press-soft hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-disabled:pointer-events-none data-disabled:opacity-50 motion-reduce:transition-none">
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
export type { FileInputProps };
