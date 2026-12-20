import type { ReactNode } from 'react';
import { useLingui } from '@lingui/react/macro';
import { useNavigate } from '@tanstack/react-router';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import {
  Badge,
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

/** The brand seal: a stamp-red square with the Mv monogram, drawn from theme tokens. */
export function WordmarkSeal({ className }: { readonly className?: string | undefined }) {
  return (
    <svg
      className={cn('size-8 shrink-0', className)}
      viewBox="0 0 32 32"
      width="32"
      height="32"
      aria-hidden="true"
    >
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="7"
        fill="var(--primary)"
        stroke="var(--edge)"
        strokeWidth="2"
      />
      <rect
        x="5.5"
        y="5.5"
        width="21"
        height="21"
        rx="4.5"
        fill="none"
        stroke="var(--primary-foreground)"
        strokeWidth="1.4"
        opacity=".75"
      />
      <path
        d="M10 22V11l6 7 6-7v11"
        fill="none"
        stroke="var(--primary-foreground)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * A three-dot theme swatch. `themeId` paints that built-in theme's light swatch (the menu preview);
 * `live` paints the active theme's resolved tokens (footer and More sheet).
 */
export function ThemeSwatch({ themeId, live = false }: { themeId?: string; live?: boolean }) {
  const attrs = live ? { 'data-swatch-live': '' } : { 'data-theme-swatch': themeId ?? '' };
  return (
    <span {...attrs} aria-hidden="true" className="inline-flex shrink-0 items-center">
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

function ThemeMenuItems({
  side,
  align,
}: {
  side?: ThemeMenuProps['side'];
  align?: ThemeMenuProps['align'];
}) {
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  const { settings, setThemeSettings, resolvedMode } = useThemeSummary();
  const themeTitle = t({ id: 'settings.nav.theme', message: 'Theme' });
  const appearanceTitle = t({ id: 'settings.appearance', message: 'Appearance' });
  const appearance: ThemeAppearancePreference = settings.appearance ?? resolvedMode;

  return (
    <PopoverContent side={side ?? 'top'} align={align ?? 'start'} aria-label={themeTitle}>
      <div className="flex flex-col gap-1">
        <p
          data-nav-group=""
          className="px-2 pb-1 type-micro font-bold uppercase text-muted-foreground"
        >
          {themeTitle}
        </p>
        <ul aria-label={themeTitle} className="flex flex-col gap-0.5">
          {MANGA_THEME_IDS.map((themeId) => {
            const preset = getThemePreset(themeId);
            const selected = settings.themeId === themeId;
            return (
              <li key={themeId}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setThemeSettings({ ...settings, themeId })}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-1.5 rounded-control-sm px-2 py-1.5 text-start text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    selected && 'bg-muted',
                  )}
                >
                  <ThemeSwatch themeId={themeId} />
                  <span data-theme-name={themeId} className="min-w-0 flex-1 truncate">
                    {themePresetName(themeId, i18n, preset.name)}
                  </span>
                  {themeId === 'hanko-pop' ? (
                    <Badge as="span" size="meta" variant="soft">
                      {t({ id: 'nav.theme.default', message: 'Default' })}
                    </Badge>
                  ) : null}
                  {selected ? (
                    <Check aria-hidden="true" className="size-4 shrink-0 text-foreground" />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
        <Separator className="my-2" />
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SegmentedControl<ThemeAppearancePreference>
              label={appearanceTitle}
              value={appearance}
              fill
              onChange={(next) =>
                setThemeSettings({
                  ...settings,
                  appearance: next,
                  ...(next === 'system' ? {} : { dark: next === 'dark' }),
                })
              }
              options={[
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
              ]}
            />
          </div>
          <PopoverClose asChild>
            <button
              type="button"
              onClick={() => void navigate({ to: '/theme' })}
              className="inline-flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-btn px-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              {t({ id: 'nav.allThemes', message: 'All themes…' })}
            </button>
          </PopoverClose>
        </div>
      </div>
    </PopoverContent>
  );
}

/** The 7-theme menu with its light/dark/system appearance control and "All themes…" link. */
export function ThemeMenu({ trigger, side, align }: ThemeMenuProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <ThemeMenuItems side={side} align={align} />
    </Popover>
  );
}
