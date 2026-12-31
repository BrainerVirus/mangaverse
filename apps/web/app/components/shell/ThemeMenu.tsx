import type { ReactNode } from 'react';
import { useLingui } from '@lingui/react/macro';
import { useNavigate } from '@tanstack/react-router';
import { Check, Monitor, Moon, Sun } from '@app/design-system/icons';
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
  Separator,
  cn,
} from '@app/design-system';
import type { ThemeAppearancePreference } from '@app/shared';
import {
  getThemePreset,
  isCustomThemeId,
  MANGA_THEME_IDS,
  resolveThemeAppearance,
  themePresetName,
} from '@/features/theme';
import { useTheme } from '@/providers/theme-provider.js';

/**
 * A three-dot theme swatch. `themeId` paints that built-in theme's light swatch (the menu preview);
 * `live` paints the active theme's resolved tokens (the sidebar footer). `lg` is the sheet's tiles.
 */
export function ThemeSwatch({
  themeId,
  live = false,
  size,
}: {
  themeId?: string;
  live?: boolean;
  size?: 'lg';
}) {
  const attrs = live ? { 'data-swatch-live': '' } : { 'data-theme-swatch': themeId ?? '' };
  return (
    <span
      {...attrs}
      {...(size === undefined ? {} : { 'data-swatch-size': size })}
      aria-hidden="true"
      className="inline-flex shrink-0 items-center"
    >
      <span data-swatch-dot="" />
      <span data-swatch-dot="" />
      <span data-swatch-dot="" />
    </span>
  );
}

/** The active theme's name, resolved mode and the shared aria-label for its row. */
export function useThemeSummary() {
  const { t, i18n } = useLingui();
  const { settings, setThemeSettings, customThemes, themeDefinition } = useTheme();
  const resolvedMode = resolveThemeAppearance(settings);
  const modeLabel =
    resolvedMode === 'dark'
      ? t({ id: 'theme.advanced.dark', message: 'Dark' })
      : t({ id: 'theme.advanced.light', message: 'Light' });
  const customName = isCustomThemeId(settings.themeId)
    ? (customThemes.find((definition) => definition.id === settings.themeId)?.name ??
      themeDefinition?.name ??
      t({ id: 'theme.gallery.custom', message: 'Custom theme' }))
    : undefined;
  const themeName = customName ?? themePresetName(settings.themeId, i18n);
  const themeLabel = t({
    id: 'nav.theme.current',
    message: `Theme: ${themeName}, ${modeLabel}`,
  });
  return {
    settings,
    setThemeSettings,
    resolvedMode,
    themeName,
    modeLabel,
    themeLabel,
  };
}

export interface ThemeMenuProps {
  readonly trigger: ReactNode;
  readonly side?: 'top' | 'right' | 'bottom' | 'left' | undefined;
  readonly align?: 'start' | 'center' | 'end' | undefined;
}

interface ThemeOptionsProps {
  /**
   * `sheet` shows the modes as 44px text segments and the themes as two columns of tiles;
   * `popover` keeps the compact icon segments and one column of rows.
   */
  readonly layout: 'popover' | 'sheet';
}

/** A tile grows with a wrapped name, and with the other tile of its row. */
const THEME_TILE =
  'flex h-full min-h-13 w-full items-center gap-2.5 rounded-control border border-border px-2.5 py-2 text-start type-label font-semibold text-foreground transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised';

/** The outline takes the border's place, so choosing a theme never resizes its tile. */
const THEME_TILE_SELECTED = 'bg-primary-soft outline-2 -outline-offset-2 outline-primary';

/**
 * The seven built-in themes and the light/dark/system control, shared by the popover (rail and
 * sidebar) and the phone More sheet's Theme page. Names wrap rather than truncate; the mode
 * control owns a full-width row.
 */
export function ThemeOptions({ layout }: ThemeOptionsProps) {
  const { t, i18n } = useLingui();
  const { settings, setThemeSettings, resolvedMode } = useThemeSummary();
  const appearance: ThemeAppearancePreference = settings.appearance ?? resolvedMode;
  const sheet = layout === 'sheet';
  const modes = [
    {
      value: 'light',
      label: t({ id: 'theme.advanced.light', message: 'Light' }),
      icon: <Sun aria-hidden="true" className="size-4" />,
    },
    {
      value: 'dark',
      label: t({ id: 'theme.advanced.dark', message: 'Dark' }),
      icon: <Moon aria-hidden="true" className="size-4" />,
    },
    {
      value: 'system',
      label: t({ id: 'nav.theme.system', message: 'System' }),
      icon: <Monitor aria-hidden="true" className="size-4" />,
    },
  ] as const;

  return (
    <div className={cn('flex flex-col', sheet ? 'gap-3.5' : 'gap-3')}>
      <SegmentedControl<ThemeAppearancePreference>
        label={t({ id: 'settings.appearance', message: 'Appearance' })}
        value={appearance}
        fill
        size={sheet ? 'lg' : 'default'}
        soft={sheet}
        onChange={(next) =>
          setThemeSettings({
            ...settings,
            appearance: next,
            ...(next === 'system' ? {} : { dark: next === 'dark' }),
          })
        }
        // Three words fit a 320px sheet at full size; an icon beside each would not.
        options={sheet ? modes.map(({ value, label }) => ({ value, label })) : modes}
      />
      <ul
        aria-label={t({ id: 'settings.nav.theme', message: 'Theme' })}
        className={sheet ? 'grid grid-cols-2 gap-2' : 'flex flex-col gap-0.5'}
      >
        {MANGA_THEME_IDS.map((themeId) => {
          const preset = getThemePreset(themeId);
          const selected = settings.themeId === themeId;
          return (
            <li key={themeId}>
              <button
                type="button"
                data-theme-choice={themeId}
                aria-pressed={selected}
                onClick={() => setThemeSettings({ ...settings, themeId })}
                className={
                  sheet
                    ? cn(THEME_TILE, selected ? THEME_TILE_SELECTED : 'hover:bg-muted')
                    : cn(
                        'flex min-h-11 w-full items-center gap-2 rounded-control-sm px-2 py-1.5 text-start text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                        selected && 'bg-muted',
                      )
                }
              >
                <ThemeSwatch themeId={themeId} {...(sheet ? { size: 'lg' } : {})} />
                {/* The popover sets each name in its theme's own face; the tiles keep one. */}
                <span
                  {...(sheet ? {} : { 'data-theme-name': themeId })}
                  className="min-w-0 flex-1 wrap-break-word"
                >
                  {themePresetName(themeId, i18n, preset.name)}
                </span>
                {selected && !sheet ? (
                  <Check aria-hidden="true" className="size-4 shrink-0 text-foreground" />
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The full-width "All themes…" row under the options. */
const ALL_THEMES_CLASS =
  'flex min-h-11 w-full items-center justify-center rounded-control-sm px-2 py-1.5 text-center text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

/**
 * The theme popover of the tablet rail and the desktop sidebar: the theme options and "All
 * themes…". It is capped to the room beside its trigger and scrolls inside. On phones the More
 * sheet shows the same options as its own second page instead (DESIGN.md §7.4).
 */
export function ThemeMenu({ trigger, side, align }: ThemeMenuProps) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const themeTitle = t({ id: 'settings.nav.theme', message: 'Theme' });
  return (
    <Popover>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        side={side ?? 'top'}
        align={align ?? 'start'}
        aria-label={themeTitle}
        scrollable
      >
        <p
          data-nav-group=""
          className="px-2 pb-2 type-micro font-bold uppercase text-muted-foreground"
        >
          {themeTitle}
        </p>
        <ThemeOptions layout="popover" />
        <Separator className="my-1" />
        <PopoverClose asChild>
          <button
            type="button"
            onClick={() => void navigate({ to: '/theme' })}
            className={ALL_THEMES_CLASS}
          >
            {t({ id: 'nav.allThemes', message: 'All themes…' })}
          </button>
        </PopoverClose>
      </PopoverContent>
    </Popover>
  );
}
