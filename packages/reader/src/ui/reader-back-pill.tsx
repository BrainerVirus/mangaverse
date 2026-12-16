import * as React from 'react';
import { withLabelDefaults } from './label-defaults.js';
import { ChevronLeft } from 'lucide-react';
import { cn, GlassSurface } from '@app/design-system';

export interface ReaderBackPillLabels {
  /** The round exit's accessible name. */
  readonly closeReader: string;
  /** The pill's accessible description. */
  readonly closesReader: string;
}

export const DEFAULT_READER_BACK_PILL_LABELS: ReaderBackPillLabels = {
  closeReader: 'Close reader',
  closesReader: 'Closes the reader',
};

export interface ReaderBackPillProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'children' | 'aria-label' | 'className'
> {
  /** What is being read, such as "Kuro no Shoukanshi · Ch. 1"; truncated when long. */
  label?: string | undefined;
  /**
   * The label below the `sm` breakpoint, chapter first, such as "Ch. 1 · Kuro no Shoukanshi", so a
   * phone shows which chapter is open before the series title truncates. `label` from `sm` up.
   */
  compactLabel?: string | undefined;
  /** `round` is the chevron alone: the exit while the reader chrome is hidden. */
  variant?: 'pill' | 'round';
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ReaderBackPillLabels> | undefined;
}

/**
 * The reader's way out: a glass back pill with a chevron and what is being read, or a round
 * glass back button when the chrome is hidden. The pill's name is its visible text alone
 * ("Kuro no Shoukanshi · Ch. 1", WCAG 2.5.3) and its description says what it does ("Closes the
 * reader"); the round button, with nothing to read, is named "Close reader". One 44px
 * control height wherever it sits, so the pending header, the chrome and the hidden-chrome exit
 * put it in the same place. Always the dark glass: it floats over pages and the stage, whatever
 * their colour.
 */
const ReaderBackPill = React.forwardRef<HTMLButtonElement, ReaderBackPillProps>(
  ({ label, compactLabel, variant = 'pill', labels, ...props }, ref) => {
    const copy = withLabelDefaults(DEFAULT_READER_BACK_PILL_LABELS, labels);
    const round = variant === 'round' || label === undefined || label === '';
    const compact = compactLabel !== undefined && compactLabel !== '' && compactLabel !== label;
    const descriptionId = React.useId();
    return (
      <GlassSurface
        level="thin"
        plate
        className={cn('dark flex rounded-full', round ? 'shrink-0' : 'min-w-0 max-w-md')}
      >
        <button
          ref={ref}
          type="button"
          {...props}
          aria-label={round ? copy.closeReader : undefined}
          aria-describedby={round ? undefined : descriptionId}
          data-variant={round ? 'round' : 'pill'}
          className={cn(
            // Stage ink for the ring, as on the rest of the chrome: the theme's `--ring` is not
            // tuned for the dark stage glass.
            'flex h-11 min-w-11 items-center rounded-full text-sm font-medium text-stage-foreground outline-none transition-colors hover:bg-glass-plate focus-visible:bg-glass-plate focus-visible:ring-2 focus-visible:ring-stage-foreground',
            round ? 'w-11 justify-center' : 'gap-1 pr-4 pl-2.5',
          )}
        >
          <ChevronLeft className="size-5 shrink-0" aria-hidden="true" />
          {round ? null : compact ? (
            // Only one is displayed, so the name stays the visible text at every width.
            <>
              <span className="min-w-0 truncate sm:hidden">{compactLabel}</span>
              <span className="hidden min-w-0 truncate sm:inline">{label}</span>
            </>
          ) : (
            <span className="min-w-0 truncate">{label}</span>
          )}
        </button>
        {round ? null : (
          <span id={descriptionId} className="sr-only">
            {copy.closesReader}
          </span>
        )}
      </GlassSurface>
    );
  },
);
ReaderBackPill.displayName = 'ReaderBackPill';

export { ReaderBackPill };
