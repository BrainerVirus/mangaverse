/* oxlint-disable shadcn/no-inline-styles -- the tap hint draws the measured hit-test rectangles, which cannot be static classes. */
import { useCallback } from 'react';
import { cn } from '@app/design-system';
import { calculateTapZones } from '../core/tap-zones.js';
import type {
  ReaderOverlayInsets,
  ReaderSessionInput,
  TapZoneAction,
  TapZoneRegion,
  ZoomStateSummary,
} from '../core/types.js';

/** How long the hint stays when nobody taps. */
export const TAP_ZONE_HINT_MS = 4000;

export interface TapZoneHintLabels {
  readonly hintPrevious: string;
  readonly hintNext: string;
  readonly hintMenu: string;
  /** The strip has no page zones, so it gets one line instead. */
  readonly hintStrip: string;
}

export const DEFAULT_TAP_ZONE_HINT_LABELS: TapZoneHintLabels = {
  hintPrevious: 'Previous',
  hintNext: 'Next',
  hintMenu: 'Controls',
  hintStrip: 'Swipe to read · tap the centre',
};

type HintAction = 'prevPage' | 'nextPage' | 'toggleChrome';

function hintAction(action: TapZoneAction): HintAction | undefined {
  return action.type === 'prevPage' || action.type === 'nextPage' || action.type === 'toggleChrome'
    ? action.type
    : undefined;
}

const PILL =
  'rounded-badge bg-glass-stage px-3 py-2 text-center type-label leading-tight text-stage-foreground';

/** One word per action, on its lowest zone: the one nearest the thumb. */
function labelledZones(zones: readonly TapZoneRegion[]): ReadonlySet<string> {
  const lowest = new Map<string, TapZoneRegion>();
  for (const zone of zones) {
    const current = lowest.get(zone.action.type);
    if (current === undefined || zone.y > current.y) lowest.set(zone.action.type, zone);
  }
  return new Set([...lowest.values()].map((zone) => zone.id));
}

/**
 * What a tap does, drawn over the page from the same `calculateTapZones` result the gestures hit
 * test, so it is right for every layout, direction and inversion. It never takes a pointer: the
 * first tap reaches the page and does its job.
 */
export function TapZoneHint({
  input,
  insets,
  zoom,
  canToggleChrome,
  aboveDeck = false,
  leaving,
  labels,
  onShown,
  onTimeout,
  onGone,
}: {
  readonly input: ReaderSessionInput;
  readonly insets: ReaderOverlayInsets;
  /** A zoomed page has no tap zones, so nothing is drawn over it. */
  readonly zoom?: ZoomStateSummary | undefined;
  /** False when the controls are pinned open or shut, so the centre has nothing to offer. */
  readonly canToggleChrome: boolean;
  /** The phone deck is open: the words move up, clear of it. The zones stay as they are. */
  readonly aboveDeck?: boolean | undefined;
  /** Fading out; `onGone` fires when the fade ends. */
  readonly leaving: boolean;
  readonly labels: TapZoneHintLabels;
  readonly onShown: () => void;
  readonly onTimeout: () => void;
  readonly onGone: () => void;
}) {
  const startClock = useCallback(
    (node: HTMLDivElement | null) => {
      if (node === null) return;
      onShown();
      const timer = setTimeout(onTimeout, TAP_ZONE_HINT_MS);
      return () => clearTimeout(timer);
    },
    [onShown, onTimeout],
  );
  const strip = input.settings.readingMode === 'vertical';
  const zones = calculateTapZones(input, insets, zoom).filter((zone) => {
    const action = hintAction(zone.action);
    return action !== undefined && (action !== 'toggleChrome' || (canToggleChrome && !strip));
  });
  const labelled = labelledZones(zones);
  const words: Readonly<Record<HintAction, string>> = {
    prevPage: labels.hintPrevious,
    nextPage: labels.hintNext,
    toggleChrome: labels.hintMenu,
  };

  return (
    <div
      ref={startClock}
      data-testid="reader-tap-hint"
      data-leaving={leaving ? '' : undefined}
      aria-hidden="true"
      onTransitionEnd={leaving ? onGone : undefined}
      className={cn(
        'pointer-events-none absolute inset-0 z-40 transition-opacity duration-300 motion-reduce:transition-none',
        leaving && 'opacity-0',
      )}
    >
      {zones.map((zone) => {
        const action = hintAction(zone.action)!;
        const onStartSide = zone.x + zone.width / 2 < input.viewport.width / 2;
        return (
          <div
            key={zone.id}
            data-hint-zone={zone.id}
            data-hint-action={action}
            className={cn(
              'absolute flex items-end justify-center p-2',
              // The insets already end the zones above a deck that is pinned open.
              aboveDeck && canToggleChrome ? 'pb-32' : 'pb-6',
              action === 'prevPage' && 'from-stage-zone-previous to-60%',
              action === 'nextPage' && 'from-stage-zone-next to-60%',
              action !== 'toggleChrome' && 'to-transparent',
              action !== 'toggleChrome' && (onStartSide ? 'bg-linear-to-r' : 'bg-linear-to-l'),
            )}
            style={{ left: zone.x, top: zone.y, width: zone.width, height: zone.height }}
          >
            {labelled.has(zone.id) ? <span className={PILL}>{words[action]}</span> : null}
          </div>
        );
      })}
      {strip && canToggleChrome ? (
        <div
          className={cn(
            'absolute inset-x-4 flex justify-center',
            aboveDeck ? 'bottom-60' : 'bottom-28',
          )}
        >
          <span className={PILL}>{labels.hintStrip}</span>
        </div>
      ) : null}
    </div>
  );
}
