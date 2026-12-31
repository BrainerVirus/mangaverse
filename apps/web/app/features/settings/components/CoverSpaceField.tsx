import { useLingui } from '@lingui/react/macro';
import { Slider, useStateReducer } from '@app/design-system';
import { SaveStatus } from '@/components/LocalizedChrome';
import { bytesToMegabytes, megabytesToBytes } from '@app/cache';

/** The sizes worth choosing between, in MB: each about double the last. */
const STEPS = [100, 250, 500, 1024, 2048, 5120, 10_240] as const;

/** A size in the reader's own number format and unit name ("1,5 Go" in French). */
function sizeLabel(megabytes: number, locale: string): string {
  const large = megabytes >= 1024;
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: large ? 'gigabyte' : 'megabyte',
    maximumFractionDigits: large ? 1 : 0,
  }).format(large ? megabytes / 1024 : megabytes);
}

/**
 * How much room saved covers and pages may take: a slider over real sizes, with what they take now
 * beneath it. The size applies when the slider is let go, because a smaller one deletes at once.
 */
export function CoverSpaceField({
  bytes,
  usedBytes,
  onChange,
  onInteractionEnd,
  onRetry,
}: {
  readonly bytes: number;
  readonly usedBytes: number | undefined;
  readonly onChange: (bytes: number) => void;
  readonly onInteractionEnd: (() => void) | undefined;
  /** Set while the last save failed. */
  readonly onRetry: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  // The place under the finger. Let go, it stays until the saved size arrives, so the thumb never
  // shows the old place in between.
  const [held, setHeld] = useStateReducer(
    (_: number | null, next: number | null) => next,
    null as number | null,
  );
  const megabytes = bytesToMegabytes(bytes);
  // A size saved before the steps existed keeps its own number, at the nearest place.
  const step = STEPS.reduce<number>(
    (best, size, index) =>
      Math.abs(size - megabytes) < Math.abs(STEPS[best]! - megabytes) ? index : best,
    0,
  );
  const [savedStep, setSavedStep] = useStateReducer((_: number, next: number) => next, step);
  if (savedStep !== step) {
    setSavedStep(step);
    setHeld(null);
  }
  const shown = held === null || held === step ? megabytes : STEPS[held]!;
  const used =
    usedBytes === undefined ? undefined : sizeLabel(bytesToMegabytes(usedBytes), i18n.locale);
  const over = usedBytes !== undefined && usedBytes > bytes;
  return (
    <div className="flex flex-col gap-1">
      <Slider
        id="image-cache-limit"
        label={t({ id: 'settings.limit', message: `Space for covers and pages` })}
        min={0}
        max={STEPS.length - 1}
        step={1}
        value={held ?? step}
        valueText={sizeLabel(shown, i18n.locale)}
        aria-describedby="cover-space-used"
        commitKeys
        onValueChange={setHeld}
        onValueCommit={(index) => {
          setHeld(index === step ? null : index);
          if (index !== step) onChange(megabytesToBytes(STEPS[index]!));
          onInteractionEnd?.();
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p id="cover-space-used" className="type-meta text-muted-foreground">
          {over
            ? t({
                id: 'settings.cacheOver',
                message: `${used} in use. The oldest go to make room. Downloads stay.`,
              })
            : used === undefined
              ? null
              : t({
                  id: 'settings.cacheUsed',
                  comment:
                    'Under a slider that sets the most space saved covers and pages may take.',
                  message: `${used} in use`,
                })}
        </p>
        {onRetry === undefined ? null : <SaveStatus state="error" onRetry={onRetry} />}
      </div>
    </div>
  );
}
