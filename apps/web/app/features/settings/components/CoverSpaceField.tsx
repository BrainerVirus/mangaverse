import { useLingui } from '@lingui/react/macro';
import { Slider } from '@app/design-system';
import { SaveStatus } from '@/components/LocalizedChrome';
import { bytesToMegabytes, megabytesToBytes } from '@app/cache';

/** The sizes worth choosing between, in MB: each about double the last. */
const STEPS = [100, 250, 500, 1024, 2048, 5120, 10_240] as const;

function sizeLabel(megabytes: number): string {
  if (megabytes < 1024) return `${Math.round(megabytes)} MB`;
  return `${Number((megabytes / 1024).toFixed(1))} GB`;
}

/** How much room covers may take: a slider over real sizes, with what they take now beneath it. */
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
  const { t } = useLingui();
  const megabytes = bytesToMegabytes(bytes);
  // A size saved before the steps existed keeps its own number, at the nearest place.
  const step = STEPS.reduce<number>(
    (best, size, index) =>
      Math.abs(size - megabytes) < Math.abs(STEPS[best]! - megabytes) ? index : best,
    0,
  );
  const used = usedBytes === undefined ? undefined : sizeLabel(bytesToMegabytes(usedBytes));
  const over = usedBytes !== undefined && usedBytes > bytes;
  return (
    <div className="flex flex-col gap-1">
      <Slider
        id="image-cache-limit"
        label={t({ id: 'settings.limit', message: `Space for covers` })}
        min={0}
        max={STEPS.length - 1}
        step={1}
        value={step}
        valueText={sizeLabel(megabytes)}
        aria-describedby="cover-space-used"
        onValueChange={(index) => {
          if (index !== step) onChange(megabytesToBytes(STEPS[index]!));
        }}
        onValueCommit={onInteractionEnd}
      />
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p id="cover-space-used" className="type-meta text-muted-foreground">
          {over
            ? t({
                id: 'settings.cacheOver',
                message: `${used} in use. The oldest covers go to make room.`,
              })
            : used === undefined
              ? null
              : t({
                  id: 'settings.cacheUsed',
                  comment: 'Under a slider that sets the most space covers may take.',
                  message: `${used} in use`,
                })}
        </p>
        {onRetry === undefined ? null : <SaveStatus state="error" onRetry={onRetry} />}
      </div>
    </div>
  );
}
