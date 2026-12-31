import { Check, CircleAlert, LoaderCircle } from '../icons/index.js';
import { cn } from '../lib/cn.js';
import { Button } from './ui/button.js';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export interface SaveStatusLabels {
  saving: string;
  saved: string;
  error: string;
  retry: string;
}

const DEFAULT_LABELS: SaveStatusLabels = {
  saving: 'Saving…',
  saved: 'Saved',
  error: "Couldn't save",
  retry: 'Retry',
};

export interface SaveStatusProps {
  /** `idle` renders the empty live region, so the first change is announced. */
  state: SaveState;
  /** Shows the Retry link beside the error. */
  onRetry?: () => void;
  /** Localised copy; each key falls back to the English default. */
  labels?: Partial<SaveStatusLabels>;
  className?: string;
}

/**
 * Inline save feedback for a setting, a section or an apply action (never a toast for the same
 * event, proposal P §5). "Saving…" is muted behind a spinner; "Saved" is `text-success` behind a
 * check and fades out after 2s (m13; reduced motion removes the fade, the text simply goes); "Couldn't
 * save" is `text-destructive` behind an alert icon, with a Retry link when `onRetry` is given.
 *
 * The status text lives in an `<output aria-live="polite" aria-atomic="true">` that stays mounted in
 * every state, so a screen reader hears each change once. Retry sits outside the live region so the
 * announcement is the status alone.
 *
 * Commit models (proposal §5.4): an instant control (switch, select, segmented) puts it in the
 * `SettingRow` `status` slot and goes `saved`/`error`; an on-blur or Enter commit (text, number,
 * tokens) shows `saving` first, and its error copy belongs in the field's `FieldError` as well.
 */
export function SaveStatus({ state, onRetry, labels, className }: SaveStatusProps) {
  const copy = { ...DEFAULT_LABELS, ...labels };
  return (
    <span
      data-slot="save-status"
      className={cn('inline-flex flex-wrap items-center gap-x-2', className)}
    >
      <output
        aria-live="polite"
        aria-atomic="true"
        data-state={state}
        className={cn(
          'inline-flex items-center gap-1.5 type-meta',
          state === 'saving' && 'text-muted-foreground',
          state === 'saved' && 'text-success',
          state === 'error' && 'text-destructive',
        )}
      >
        {state === 'saving' ? (
          <>
            <LoaderCircle
              aria-hidden="true"
              className="size-3.5 animate-spin motion-reduce:animate-none"
            />
            {copy.saving}
          </>
        ) : null}
        {state === 'saved' ? (
          // Keyed by the state's own mount: each new "saved" restarts the fade. `fill-mode-forwards`
          // holds the faded end; reduced motion zeroes the duration so the text goes in one step.
          <span className="inline-flex items-center gap-1.5 animate-out fade-out delay-2000 duration-300 fill-mode-forwards motion-reduce:duration-0">
            <Check aria-hidden="true" className="size-3.5" />
            {copy.saved}
          </span>
        ) : null}
        {state === 'error' ? (
          <>
            <CircleAlert aria-hidden="true" className="size-3.5" />
            {copy.error}
          </>
        ) : null}
      </output>
      {state === 'error' && onRetry !== undefined ? (
        <Button type="button" variant="link" size="sm" onClick={onRetry}>
          {copy.retry}
        </Button>
      ) : null}
    </span>
  );
}
