import * as React from 'react';
import { withLabelDefaults } from './label-defaults.js';
import { ChevronLeft } from '@app/design-system/icons';
import { cn, GlassSurface } from '@app/design-system';
import {
  createReaderBackPillMotion,
  useGsapContext,
  useReducedMotion,
  type ReaderBackPillMotion,
} from '@app/design-system/motion';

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
  /** The first line of what is being read: the series title when known, else the chapter title. */
  label?: string | undefined;
  /** The second line, the chapter metadata the chrome title control also carries. */
  meta?: string | undefined;
  /** Rich second-line metadata nodes (e.g. chapter, page counter, source, offline/incognito). */
  metaContent?: React.ReactNode | undefined;
  /** Primitive identity for `metaContent` so width morphs react cleanly to metadata updates. */
  metaKey?: string | undefined;
  /** `round` is the chevron alone: the exit while the reader chrome is hidden. */
  variant?: 'pill' | 'round';
  /** Drop the floating glass shell when the pill already sits over a stage plate. */
  bare?: boolean | undefined;
  /** Animate width and chrome morph transitions; set to `false` to snap at rest. Defaults to `true`. */
  animate?: boolean | undefined;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ReaderBackPillLabels> | undefined;
}

function useReaderBackPillMorph(
  buttonRef: React.RefObject<HTMLButtonElement | null>,
  expanded: boolean,
  contentKey: string,
  bare: boolean,
  animate: boolean,
) {
  const motionRef = React.useRef<ReaderBackPillMotion | null>(null);
  const reducedMotion = useReducedMotion();
  const snap = reducedMotion || !animate;

  useGsapContext(
    buttonRef,
    () => {
      const button = buttonRef.current;
      if (button === null) return;
      const created = motionRef.current === null;
      if (motionRef.current === null) {
        motionRef.current = createReaderBackPillMotion({
          button,
          content: () => button.querySelector<HTMLElement>('[data-back-pill-content]'),
          backdrop: () => button.querySelector<HTMLElement>('[data-back-pill-backdrop]'),
          surfaceLayers: () => {
            const surface = button.closest<HTMLElement>('[data-glass-tier]');
            if (surface === null) return [];
            return [
              ...surface.querySelectorAll<HTMLElement>('[data-glass-plate], [data-refraction]'),
            ];
          },
        });
      }
      motionRef.current.to({ expanded, contentKey, bare }, { reducedMotion: snap });
      if (!created) return;
      return () => {
        motionRef.current?.dispose();
        motionRef.current = null;
      };
    },
    [expanded, contentKey, bare, snap],
    { revertOnUpdate: false },
  );
}

function ReaderBackPillContent({
  label,
  meta,
  metaContent,
}: {
  readonly label: string;
  readonly meta: string | undefined;
  readonly metaContent: React.ReactNode | undefined;
}) {
  return (
    <span data-back-pill-content="" className="flex min-w-0 flex-col text-left leading-tight">
      <span className="min-w-0 truncate type-stage-chrome-title text-stage-foreground">
        {label}
      </span>
      {metaContent !== undefined ? (
        <span className="flex min-w-0 items-center gap-1.5 type-meta text-stage-muted-foreground tabular-nums">
          {metaContent}
        </span>
      ) : meta !== undefined && meta !== '' ? (
        <span className="min-w-0 truncate type-meta text-stage-muted-foreground">{meta}</span>
      ) : null}
    </span>
  );
}

/**
 * The reader's way out: a glass back pill with a chevron and the two-line series-over-chapter
 * control the chrome title uses, or a round glass back button when the chrome is hidden. The
 * pill's name is its visible text alone (WCAG 2.5.3) and its description says what it does
 * ("Closes the reader"); the round button, with nothing to read, is named "Close reader". One
 * 44px control height wherever it sits, so the pending header, the chrome and the hidden-chrome
 * exit put it in the same place. Switching between `pill` and `round` smoothly morphs the single
 * button's width and fades the title lines via `@app/design-system/motion`, snapping immediately
 * under reduced motion.
 */
const ReaderBackPill = React.forwardRef<HTMLButtonElement, ReaderBackPillProps>(
  (
    {
      label,
      meta,
      metaContent,
      metaKey,
      variant = 'pill',
      bare = false,
      animate = true,
      labels,
      ...props
    },
    ref,
  ) => {
    const copy = withLabelDefaults(DEFAULT_READER_BACK_PILL_LABELS, labels);
    const round = variant === 'round' || label === undefined || label === '';
    const descriptionId = React.useId();
    const buttonRef = React.useRef<HTMLButtonElement | null>(null);
    React.useImperativeHandle(ref, () => buttonRef.current as HTMLButtonElement, []);

    const contentKey = round ? '' : `${label}|${metaKey ?? meta ?? ''}`;
    useReaderBackPillMorph(buttonRef, !round, contentKey, bare, animate);

    return (
      <GlassSurface
        level="thin"
        plate
        bare={bare}
        className={cn('dark flex rounded-full', round ? 'shrink-0' : 'min-w-0 max-w-md')}
      >
        <button
          ref={buttonRef}
          type="button"
          {...props}
          aria-label={round ? copy.closeReader : undefined}
          aria-describedby={round ? undefined : descriptionId}
          data-variant={round ? 'round' : 'pill'}
          className={cn(
            // Stage ink for the ring, as on the rest of the chrome: the theme's `--ring` is not
            // tuned for the dark stage glass. `pl-3` (12px) centres the 20px chevron inside the
            // 44px (`w-11`) circle so expanding and collapsing never shifts the chevron.
            // `overflow-hidden` stays on the button (never on the outer GlassSurface) so the
            // collapsing ghost clips inside the pill without clipping `focus-visible:ring-2`.
            'dark pointer-events-auto relative isolate flex h-11 min-w-11 items-center overflow-hidden rounded-full pl-3 text-stage-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-stage-foreground',
            bare
              ? 'hover:bg-stage-foreground/10 focus-visible:bg-stage-foreground/10'
              : 'hover:bg-glass-plate focus-visible:bg-glass-plate',
            round ? 'w-11' : 'min-w-0 max-w-md gap-2 pr-4',
          )}
        >
          <span
            aria-hidden="true"
            data-back-pill-backdrop=""
            className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-glass-stage opacity-0"
          />
          <ChevronLeft className="size-5 shrink-0" aria-hidden="true" />
          {round ? null : (
            <ReaderBackPillContent label={label} meta={meta} metaContent={metaContent} />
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
