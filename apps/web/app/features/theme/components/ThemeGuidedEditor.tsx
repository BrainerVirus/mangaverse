import { msg, plural } from '@lingui/core/macro';
import { Alert, AlertDescription, AlertTitle, Button, ListRow, Slider } from '@app/design-system';
import type { ReactElement, ReactNode } from 'react';
import type { ThemeDefinition, ThemeSeedTokenName } from '@app/shared';
import { i18n } from '@/i18n/runtime';

import type { ThemeAppearance } from '../tokens.js';
import type { ThemeEditorPanelProps } from './theme-editor-panel.js';
import {
  BODY_TEXT_TARGET,
  GUIDED_APPEARANCES,
  GUIDED_SEED_FIELDS,
  buildContrastPairs,
  describeContrast,
  fixContrastPair,
  readGuidedOklch,
  readSurfaceWarmth,
  readTextContrast,
  setSeedChannel,
  withSurfaceWarmth,
  withTextContrast,
  type GuidedContrastPair,
  type GuidedSeedField,
} from './theme-guided.js';

interface GuidedSectionProps {
  readonly title: string;
  readonly description: string;
  readonly children: ReactNode;
}

/** Flat grouping: the editor shell bans cards, so a section is a heading and spacing. */
function GuidedSection({ title, description, children }: GuidedSectionProps) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="type-label text-foreground">{title}</h3>
        <p className="type-body text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

// The view fragments below are plain render helpers, not components: they hold no
// state, so calling them keeps the panel hook-free and every control inspectable.
// Copy reads the active catalog through `i18n`; the editor page keys this panel by
// locale, so a language change renders it again.

/** A decorative colour swatch; `fill` carries the runtime color without inline CSS. */
function swatch(value: string, className: string): ReactElement {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 1 1" className={className}>
      <rect width="1" height="1" fill={value} />
    </svg>
  );
}

interface GuidedSliderRowProps {
  readonly id: string;
  readonly label: string;
  readonly ariaLabel?: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly format: (value: number) => string;
  readonly valueText?: string;
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
  readonly onCancel: () => void;
}

function sliderRow({
  id,
  label,
  ariaLabel,
  value,
  min,
  max,
  step,
  format,
  valueText,
  disabled,
  onChange,
  onCancel,
}: GuidedSliderRowProps): ReactElement {
  return (
    <Slider
      id={id}
      label={label}
      value={value}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      aria-label={ariaLabel}
      format={format}
      valueText={valueText ?? format(value)}
      onValueChange={onChange}
      onValueCancel={onCancel}
    />
  );
}

interface SeedControlProps {
  readonly seed: string;
  readonly field: GuidedSeedField;
  readonly value: string;
  readonly appearance: ThemeAppearance;
  readonly disabled: boolean;
  readonly onChange: (patch: { l?: number; c?: number; h?: number }) => void;
  readonly onCancel: () => void;
}

function seedControl({
  seed,
  field,
  value,
  appearance,
  disabled,
  onChange,
  onCancel,
}: SeedControlProps) {
  const oklch = readGuidedOklch(value);
  if (oklch === undefined) {
    return null;
  }
  const base = `guided-${appearance}-seed-${seed}`;
  const name = field.label;

  return (
    <ListRow
      key={seed}
      data-testid={`seed-${appearance}-${seed}`}
      tone="muted"
      padding="md"
      className="flex flex-col gap-2"
    >
      <div className="flex items-center gap-2">
        {swatch(value, 'h-4 w-4 shrink-0 rounded-full border border-border')}
        <p className="type-label text-foreground">{field.label}</p>
        <span className="ml-auto hidden font-mono text-xs text-muted-foreground sm:inline">
          {`L ${oklch.l.toFixed(2)} C ${oklch.c.toFixed(2)} H ${Math.round(oklch.h)}`}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{field.description}</p>
      {sliderRow({
        id: `${base}-l`,
        label: i18n._(msg({ id: 'theme.guided.lightness', message: 'Lightness' })),
        ariaLabel: i18n._(msg({ id: 'theme.guided.lightnessLabel', message: `${name} lightness` })),
        value: oklch.l,
        min: 0,
        max: 1,
        step: 0.01,
        format: (value) => value.toFixed(2),
        disabled,
        onChange: (lightness) => onChange({ l: lightness }),
        onCancel,
      })}
      {sliderRow({
        id: `${base}-c`,
        label: i18n._(msg({ id: 'theme.guided.chroma', message: 'Chroma' })),
        ariaLabel: i18n._(msg({ id: 'theme.guided.chromaLabel', message: `${name} chroma` })),
        value: oklch.c,
        min: 0,
        max: 0.37,
        step: 0.005,
        format: formatChroma,
        disabled,
        onChange: (chroma) => onChange({ c: chroma }),
        onCancel,
      })}
      {sliderRow({
        id: `${base}-h`,
        label: i18n._(msg({ id: 'theme.guided.hue', message: 'Hue' })),
        ariaLabel: i18n._(msg({ id: 'theme.guided.hueLabel', message: `${name} hue` })),
        value: Math.round(oklch.h),
        min: 0,
        max: 360,
        step: 1,
        format: formatHue,
        disabled,
        onChange: (hue) => onChange({ h: hue }),
        onCancel,
      })}
    </ListRow>
  );
}

const formatChroma = (value: number) => value.toFixed(3);
const formatHue = (value: number) => `${Math.round(value)}°`;

function formatWarmth(warmth: number): string {
  if (warmth === 50) {
    return i18n._(msg({ id: 'theme.guided.warmth.neutral', message: 'Neutral' }));
  }
  const percent = Math.abs(warmth - 50);
  return warmth > 50
    ? i18n._(msg({ id: 'theme.guided.warmth.warm', message: `${percent}% warm` }))
    : i18n._(msg({ id: 'theme.guided.warmth.cool', message: `${percent}% cool` }));
}

interface PinnedOverridesProps {
  readonly draft: ThemeDefinition;
  readonly appearance: ThemeAppearance;
}

/** Read-only list of the tokens a preset fixed, so a seed edit that leaves them alone is not a surprise. */
function pinnedOverrides({ draft, appearance }: PinnedOverridesProps): ReactElement | null {
  const pinned = Object.entries(draft[appearance].overrides ?? {});
  if (pinned.length === 0) {
    return null;
  }
  const headingId = `guided-${appearance}-pinned-heading`;

  return (
    <ListRow
      as="section"
      aria-labelledby={headingId}
      data-testid={`pinned-${appearance}`}
      tone="muted"
      padding="md"
      className="flex flex-col gap-2"
    >
      <h3 id={headingId} className="type-label text-foreground">
        {i18n._(msg({ id: 'theme.guided.pinned.title', message: 'Pinned by this preset' }))}
      </h3>
      <p className="text-sm text-muted-foreground">
        {i18n._(
          msg({
            id: 'theme.guided.pinned.description',
            message: plural(pinned.length, {
              other:
                'These # tokens are fixed by the preset, not derived from the seeds, so editing the seeds leaves them as they are. Release them in the Advanced editor.',
            }),
          }),
        )}
      </p>
      <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {pinned.map(([token, value]) => (
          <li key={token} className="flex items-center gap-2 text-sm">
            {swatch(value, 'h-3 w-3 shrink-0 rounded-full border border-border')}
            <code className="font-mono text-xs text-foreground">{token}</code>
            <span className="ml-auto font-mono text-xs text-muted-foreground">{value}</span>
          </li>
        ))}
      </ul>
    </ListRow>
  );
}

interface ContrastMeterProps {
  readonly pair: GuidedContrastPair;
  readonly draft: ThemeDefinition;
  readonly appearance: ThemeAppearance;
  readonly disabled: boolean;
  readonly onChange: (next: ThemeDefinition) => void;
}

function contrastMeter({ pair, draft, appearance, disabled, onChange }: ContrastMeterProps) {
  const base = `contrast-${appearance}-${pair.id}`;
  const ratio = pair.ratio.toFixed(2);
  const status = pair.statusLabel;
  const target = BODY_TEXT_TARGET;
  const label = pair.label;

  return (
    <ListRow
      as="li"
      key={pair.id}
      data-testid={base}
      tone="muted"
      padding="md"
      className="flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="type-label text-foreground">{pair.label}</p>
        <p className="text-sm tabular-nums text-muted-foreground">
          {i18n._(msg({ id: 'theme.guided.pairRatio', message: `${ratio}:1 · ${status}` }))}
        </p>
      </div>
      <div className="flex items-center gap-2" aria-hidden="true">
        {swatch(pair.background, 'h-6 flex-1 rounded-control')}
        {swatch(pair.foreground, 'h-6 flex-1 rounded-control')}
      </div>
      {pair.passes ? (
        <p className="text-sm text-muted-foreground">
          {i18n._(
            msg({
              id: 'theme.guided.pairMeets',
              message: `Meets the ${target}:1 body-text target.`,
            }),
          )}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p id={`${base}-hint`} className="text-sm text-muted-foreground">
            {pair.fixHint}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            disabled={disabled}
            aria-label={i18n._(msg({ id: 'theme.guided.fixLabel', message: `Fix ${label}` }))}
            aria-describedby={`${base}-hint`}
            onClick={() => {
              const fix = fixContrastPair(draft, appearance, pair.id);
              if (fix !== undefined) {
                onChange(fix.definition);
              }
            }}
          >
            {i18n._(msg({ id: 'theme.guided.fix', message: 'Fix contrast' }))}
          </Button>
        </div>
      )}
    </ListRow>
  );
}

export interface GuidedAppearancePanelProps {
  readonly draft: ThemeDefinition;
  readonly appearance: ThemeAppearance;
  onChange: (next: ThemeDefinition) => void;
  readonly disabled?: boolean;
}

/** One appearance's seeds, accent/surface feel and contrast meters. */
export function GuidedAppearancePanel({
  draft,
  appearance,
  onChange,
  disabled = false,
}: GuidedAppearancePanelProps) {
  const seeds = draft[appearance].seeds;
  const accent = readGuidedOklch(seeds.accent) ?? { l: 0.5, c: 0, h: 0 };
  const warmth = readSurfaceWarmth(seeds);
  const textContrast = readTextContrast(seeds);
  const textStatus = describeContrast(textContrast);
  const pairs = buildContrastPairs(draft, appearance);
  const attention = pairs.filter((pair) => !pair.passes);
  const setSeed = (seed: ThemeSeedTokenName, patch: { l?: number; c?: number; h?: number }) =>
    onChange(setSeedChannel(draft, appearance, seed, patch));
  // One channel moves the others when a colour leaves what a screen can show, so a press that turned
  // out to be a scroll puts the whole theme back, not its one number.
  const restore = () => onChange(draft);
  const contrast = textContrast.toFixed(1);
  const textStatusLabel = textStatus.label;
  const target = BODY_TEXT_TARGET;
  const count = attention.length;
  const pairNames = attention.map((pair) => pair.label).join(', ');

  return (
    <div className="flex flex-col gap-6">
      <GuidedSection
        title={i18n._(msg({ id: 'theme.guided.seeds.title', message: 'Seeds' }))}
        description={i18n._(
          msg({
            id: 'theme.guided.seeds.description',
            message:
              'Every other token is derived from these ten colors. The preview updates as you drag.',
          }),
        )}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {GUIDED_SEED_FIELDS.map((field) =>
            seedControl({
              seed: field.name,
              field,
              value: seeds[field.name],
              appearance,
              disabled,
              onChange: (patch) => setSeed(field.name, patch),
              onCancel: restore,
            }),
          )}
        </div>
      </GuidedSection>

      <GuidedSection
        title={i18n._(msg({ id: 'theme.guided.feel.title', message: 'Accent and surfaces' }))}
        description={i18n._(
          msg({
            id: 'theme.guided.feel.description',
            message: 'Plain-language feel controls that move the accent and surface seeds.',
          }),
        )}
      >
        <div className="flex flex-col gap-4">
          {sliderRow({
            id: `guided-${appearance}-accent-h`,
            label: i18n._(msg({ id: 'theme.guided.accentHue', message: 'Accent hue' })),
            value: Math.round(accent.h),
            min: 0,
            max: 360,
            step: 1,
            format: formatHue,
            disabled,
            onChange: (hue) => setSeed('accent', { h: hue }),
            onCancel: restore,
          })}
          {sliderRow({
            id: `guided-${appearance}-accent-c`,
            label: i18n._(msg({ id: 'theme.guided.accentChroma', message: 'Accent chroma' })),
            value: accent.c,
            min: 0,
            max: 0.37,
            step: 0.005,
            format: formatChroma,
            disabled,
            onChange: (chroma) => setSeed('accent', { c: chroma }),
            onCancel: restore,
          })}
          {sliderRow({
            id: `guided-${appearance}-warmth`,
            label: i18n._(msg({ id: 'theme.guided.warmth', message: 'Surface warmth' })),
            value: warmth,
            min: 0,
            max: 100,
            step: 1,
            format: formatWarmth,
            disabled,
            onChange: (value) => onChange(withSurfaceWarmth(draft, appearance, value)),
            onCancel: restore,
          })}
        </div>
      </GuidedSection>

      {pinnedOverrides({ draft, appearance })}

      <GuidedSection
        title={i18n._(msg({ id: 'theme.guided.contrast.title', message: 'Contrast' }))}
        description={i18n._(
          msg({
            id: 'theme.guided.contrast.description',
            message: 'WCAG 2.1 ratios for the text and glass pairs this theme paints.',
          }),
        )}
      >
        <div className="flex flex-col gap-4">
          {sliderRow({
            id: `guided-${appearance}-text-contrast`,
            label: i18n._(msg({ id: 'theme.guided.textContrast', message: 'Text contrast' })),
            ariaLabel: i18n._(
              msg({ id: 'theme.guided.textContrastLabel', message: 'Text contrast level' }),
            ),
            value: Math.min(textContrast, 7),
            min: 3,
            max: 7,
            step: 0.1,
            format: (value) => `${value.toFixed(1)}:1`,
            valueText: i18n._(
              msg({
                id: 'theme.guided.textContrastValue',
                message: `${contrast}:1 · ${textStatusLabel}`,
              }),
            ),
            disabled,
            onChange: (ratio) => onChange(withTextContrast(draft, appearance, ratio)),
            onCancel: restore,
          })}
          {attention.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {i18n._(
                msg({
                  id: 'theme.guided.allPass',
                  message: `Every pair meets the ${target}:1 body-text target.`,
                }),
              )}
            </p>
          ) : (
            <Alert>
              <AlertTitle>
                {i18n._(
                  msg({
                    id: 'theme.guided.attention.title',
                    message: plural(count, {
                      one: '# pair needs attention',
                      other: '# pairs need attention',
                    }),
                  }),
                )}
              </AlertTitle>
              <AlertDescription>
                {i18n._(
                  msg({
                    id: 'theme.guided.attention.description',
                    message: `${pairNames}. You can still save; the preview shows these colors as they are and nothing is blocked.`,
                  }),
                )}
              </AlertDescription>
            </Alert>
          )}
          <ul
            className="flex flex-col gap-3"
            aria-label={
              appearance === 'light'
                ? i18n._(
                    msg({
                      id: 'theme.guided.checks.light',
                      message: 'Contrast checks for the light appearance',
                    }),
                  )
                : i18n._(
                    msg({
                      id: 'theme.guided.checks.dark',
                      message: 'Contrast checks for the dark appearance',
                    }),
                  )
            }
          >
            {pairs.map((pair) => contrastMeter({ pair, draft, appearance, disabled, onChange }))}
          </ul>
        </div>
      </GuidedSection>
    </div>
  );
}

/**
 * Guided colour controls: seeds, the accent/surface feel and live contrast meters.
 * The shell owns preview, save and delete; every edit goes through `onChange`.
 */
export function ThemeGuidedEditor({ draft, onChange, disabled = false }: ThemeEditorPanelProps) {
  return (
    <div data-testid="theme-guided-editor" className="flex flex-col gap-4">
      <p className="type-body text-muted-foreground">
        {i18n._(
          msg({
            id: 'theme.guided.description',
            message:
              'Pick the seeds and tune the accent, surface and contrast feel. The light and dark previews update immediately, and you can save at any time.',
          }),
        )}
      </p>
      {GUIDED_APPEARANCES.map((appearance) => (
        <section
          key={appearance}
          aria-labelledby={`guided-${appearance}-heading`}
          className="flex flex-col gap-3"
        >
          <h2 id={`guided-${appearance}-heading`} className="type-heading text-foreground">
            {appearance === 'light'
              ? i18n._(msg({ id: 'theme.guided.light', message: 'Light appearance' }))
              : i18n._(msg({ id: 'theme.guided.dark', message: 'Dark appearance' }))}
          </h2>
          <GuidedAppearancePanel
            draft={draft}
            appearance={appearance}
            onChange={onChange}
            disabled={disabled}
          />
        </section>
      ))}
    </div>
  );
}
