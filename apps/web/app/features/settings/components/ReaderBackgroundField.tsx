import { useId } from 'react';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { cn, moveThroughRadios } from '@app/design-system';
import { READER_BACKGROUND_SWATCHES, readerBackgroundSwatch } from '@app/reader/core';

/** The names the reader's own settings give the same colours. */
const NAMES = {
  black: msg({ id: 'reader.settings.background.black', message: 'Black' }),
  stage: msg({ id: 'reader.settings.background.stage', message: 'Stage' }),
  graphite: msg({ id: 'reader.settings.background.graphite', message: 'Graphite' }),
  paper: msg({ id: 'reader.settings.background.paper', message: 'Paper' }),
  white: msg({ id: 'reader.settings.background.white', message: 'White' }),
  custom: msg({ id: 'reader.settings.background.custom', message: 'Custom' }),
} as const;

const TARGET = 'relative flex size-11 cursor-pointer items-center justify-center';
const DOT =
  'size-8 overflow-hidden rounded-full ring-1 ring-foreground/30 peer-checked:outline-2 peer-checked:outline-offset-3 peer-checked:outline-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring';

/**
 * The colour around the page: five named ones and one of your own, in one radio group. The name of
 * the choice stands where every other row has its answer; the preview above shows it.
 */
export function ReaderBackgroundField({
  label,
  value,
  'aria-describedby': describedBy,
  onPick,
  onMix,
  onCommit,
}: {
  readonly label: string;
  readonly value: string;
  readonly 'aria-describedby': string;
  readonly onPick: (hex: string) => void;
  /** Each step of the browser's colour picker, which reports as the pointer moves. */
  readonly onMix: (hex: string) => void;
  readonly onCommit: (() => void) | undefined;
}) {
  const { i18n } = useLingui();
  const name = useId();
  const chosen = readerBackgroundSwatch(value);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-describedby={describedBy}
      tabIndex={-1}
      onKeyDown={moveThroughRadios}
      className="flex flex-col gap-1"
    >
      <div aria-hidden className="flex items-center justify-between gap-4">
        <span className="type-label">{label}</span>
        <span className="type-body text-muted-foreground">{i18n._(NAMES[chosen])}</span>
      </div>
      <div className="-mx-1.5 flex flex-wrap justify-between">
        {READER_BACKGROUND_SWATCHES.map(([swatch, hex]) => (
          <label key={swatch} className={TARGET}>
            <input
              type="radio"
              name={name}
              value={hex}
              aria-label={i18n._(NAMES[swatch])}
              checked={chosen === swatch}
              tabIndex={chosen === 'custom' ? -1 : undefined}
              onChange={() => onPick(hex)}
              className="peer sr-only"
            />
            <span aria-hidden data-reader-swatch={swatch} className={DOT} />
          </label>
        ))}
        <label className={TARGET}>
          <input
            type="color"
            role="radio"
            aria-checked={chosen === 'custom'}
            tabIndex={chosen === 'custom' ? 0 : -1}
            aria-label={i18n._(NAMES.custom)}
            value={value}
            onChange={(event) => onMix(event.target.value)}
            onBlur={onCommit}
            className="peer sr-only"
          />
          <span
            aria-hidden
            data-reader-swatch="custom"
            className={cn(DOT, chosen === 'custom' && 'outline-2 outline-offset-3 outline-primary')}
          >
            {chosen === 'custom' ? (
              <svg viewBox="0 0 1 1" className="size-full">
                <rect width="1" height="1" fill={value} />
              </svg>
            ) : null}
          </span>
        </label>
      </div>
    </div>
  );
}
