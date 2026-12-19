import type { ReactNode } from 'react';
import { Badge, ThemeOption } from '@app/design-system';
import type { ThemeDefinition } from '@app/design-system';

import { readableOn } from './readable-on.js';

/** Light paper, even while the rest of the wizard is in dark mode. */
function PaperPreview({ theme, readLabel }: { theme: ThemeDefinition; readLabel: string }) {
  return (
    <svg
      data-theme-preview=""
      aria-hidden="true"
      viewBox="0 0 132 92"
      preserveAspectRatio="none"
      className="h-23 w-full"
    >
      <rect
        x="1"
        y="1"
        width="130"
        height="90"
        rx="8"
        fill={theme.background}
        stroke={theme.border}
      />
      <rect x="9" y="9" width="58" height="6" rx="3" fill={theme.foreground} />
      {[9, 49, 89].map((x) => (
        <rect
          key={x}
          x={x}
          y="21"
          width="34"
          height="38"
          rx="4"
          fill={x === 49 ? theme.accent : theme.surface}
          stroke={theme.border}
        />
      ))}
      <rect x="9" y="65" width="66" height="19" rx="9.5" fill={theme.primary} />
      <text
        x="42"
        y="78"
        textAnchor="middle"
        fontSize="11"
        fontWeight="700"
        fill={readableOn(theme.primary, theme.background, theme.foreground)}
      >
        {readLabel}
      </text>
    </svg>
  );
}

export interface AppearanceTileProps {
  readonly presetId: string;
  readonly name: string;
  readonly theme: ThemeDefinition;
  readonly selected: boolean;
  readonly isDefault: boolean;
  readonly disabled: boolean | undefined;
  readonly label: string;
  readonly readLabel: string;
  readonly defaultLabel: ReactNode;
  readonly onSelect: () => void;
}

/** One theme tile: paper preview, name in the theme's display face, Default badge, check badge. */
export function AppearanceTile({
  presetId,
  name,
  theme,
  selected,
  isDefault,
  disabled,
  label,
  readLabel,
  defaultLabel,
  onSelect,
}: AppearanceTileProps) {
  return (
    <ThemeOption selected={selected} disabled={disabled} label={label} onSelect={onSelect}>
      <span className="relative flex w-full flex-col gap-2">
        <PaperPreview theme={theme} readLabel={readLabel} />
        <span className="flex w-full flex-col items-start gap-1.5 pb-1">
          <span data-theme-name={presetId} className="text-base leading-tight text-foreground">
            {name}
          </span>
          {isDefault ? (
            // Reserve a fixed-height row: the badge follows the theme's edge width, which
            // must not change the tile's box when another theme is selected.
            <span className="flex h-7 items-center">
              <Badge as="span" size="meta" variant="soft">
                {defaultLabel}
              </Badge>
            </span>
          ) : null}
        </span>
      </span>
    </ThemeOption>
  );
}
