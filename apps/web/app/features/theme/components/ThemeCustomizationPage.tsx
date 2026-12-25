import { useState } from 'react';
import { useLingui } from '@lingui/react/macro';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  LoadingState,
  SettingsSection,
  AppearanceSelector,
  ThemeOption,
  ThemePreview,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
  type ThemeDefinition as PreviewThemeDefinition,
} from '@app/design-system';
import { ErrorState } from '@/components/LocalizedStates';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { ThemeAppearancePreference, ThemeDefinition, ThemeSettings } from '@app/shared';

import { THEME_PRESETS } from '../presets.js';
import { themePresetDescription, themePresetName } from '../theme-preset-copy.js';
import { toThemePreviewDefinition, toThemePreviewDefinitionForPreset } from '../preview.js';
import { resolveEffectiveDark, resolveThemeAppearance } from '../resolve-theme.js';
import { ConfirmDeleteThemeDialog } from './ConfirmDeleteThemeDialog.js';
import { ThemePetPicker } from './ThemePetPicker.js';
import { ThemeStatusStylePicker } from './ThemeStatusStylePicker.js';

const NO_THEMES: readonly ThemeDefinition[] = [];

export interface ThemeCustomizationPageProps {
  readonly settings: ThemeSettings | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetryLoad?: () => void;
  readonly isSaving?: boolean;
  readonly customThemes?: readonly ThemeDefinition[];
  readonly areCustomThemesLoading?: boolean;
  readonly areCustomThemesError?: boolean;
  readonly isDeletingCustomTheme?: boolean;
  /** Fallback notice from ThemeProvider when the selected custom theme is unavailable. */
  readonly themeNotice?: string | null;
  /** Duplicate/delete failure from the route. */
  readonly actionError?: string | null;
  onChange: (next: ThemeSettings) => void;
  onDuplicatePreset?: (presetId: string) => void;
  onEditCustomTheme?: (themeId: string) => void;
  onDeleteCustomTheme?: (themeId: string) => void;
  onRetryCustomThemes?: () => void;
}

/**
 * The selected theme says so in words as well as with the Inner Seal check. A span badge:
 * the tile is a `<button>`, which only takes phrasing content.
 */
function CurrentMark() {
  const { t } = useLingui();
  return (
    <Badge as="span" size="meta" variant="outline" className="h-7 self-start">
      {t({ id: 'theme.gallery.current', message: 'Current' })}
    </Badge>
  );
}

/** The tile's name, reserved Current slot and description lines, as spans: the tile is a `<button>`. */
function ThemeTileText({
  name,
  selected,
  description,
}: {
  name: string;
  selected: boolean;
  description: string;
}) {
  return (
    <span className="flex flex-col gap-1">
      <span
        data-theme-tile-name=""
        className="flex items-center text-sm font-medium text-foreground"
      >
        {name}
      </span>
      {/* Fixed-height slot: the badge border follows the theme edge width, so both the badge
          and the empty placeholder keep the same 28px row and every tile's box identical. */}
      {selected ? <CurrentMark /> : <span aria-hidden="true" className="block h-7" />}
      <span className="block text-sm text-muted-foreground">{description}</span>
    </span>
  );
}

/** Two columns from the phone up: seventeen presets in one column ran past 8,000px. */
const THEME_GRID =
  'grid grid-cols-2 gap-3 @xl:gap-4 @4xl:grid-cols-3 @6xl:grid-cols-4 @min-[1536px]:grid-cols-5 @min-[2000px]:grid-cols-7';

function ThemePresetCard({
  presetId,
  name,
  description,
  selected,
  previewDark,
  disabled,
  onSelect,
  onDuplicate,
}: {
  presetId: string;
  name: string;
  description: string;
  selected: boolean;
  previewDark: boolean;
  disabled?: boolean;
  onSelect: () => void;
  onDuplicate?: () => void;
}) {
  const { t } = useLingui();
  const preview = {
    ...toThemePreviewDefinitionForPreset(presetId, previewDark),
    name,
  };

  return (
    <ThemeOption
      selected={selected}
      disabled={disabled}
      label={t({ id: 'theme.gallery.select', message: `Select ${name} theme` })}
      onSelect={onSelect}
      actions={
        onDuplicate === undefined ? undefined : (
          <div>
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              aria-label={t({
                id: 'theme.gallery.duplicateLabel',
                message: `Duplicate ${name} theme`,
              })}
              onClick={onDuplicate}
            >
              {t({ id: 'theme.editor.duplicate', message: 'Duplicate' })}
            </Button>
          </div>
        )
      }
    >
      <ThemePreview theme={preview} />
      <ThemeTileText name={name} selected={selected} description={description} />
    </ThemeOption>
  );
}

function CustomThemeCard({
  definition,
  selected,
  previewDark,
  disabled,
  onSelect,
  onEdit,
  onDelete,
}: {
  definition: ThemeDefinition;
  selected: boolean;
  previewDark: boolean;
  disabled?: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useLingui();
  const name = definition.name;
  const basedOn = definition.basedOn;
  const preview = toThemePreviewDefinition(
    { themeId: definition.id, dark: previewDark },
    definition,
  );

  return (
    <ThemeOption
      selected={selected}
      disabled={disabled}
      label={t({ id: 'theme.gallery.select', message: `Select ${name} theme` })}
      onSelect={onSelect}
      actions={
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-label={t({
              id: 'theme.gallery.editLabel',
              message: `Edit ${name} theme`,
            })}
            onClick={onEdit}
          >
            {t({ id: 'theme.gallery.edit', message: 'Edit' })}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            aria-label={t({
              id: 'theme.gallery.deleteLabel',
              message: `Delete ${name} theme`,
            })}
            onClick={onDelete}
          >
            {t({ id: 'theme.gallery.delete', message: 'Delete' })}
          </Button>
        </div>
      }
    >
      <ThemePreview theme={preview} />
      <ThemeTileText
        name={definition.name}
        selected={selected}
        description={
          basedOn === undefined
            ? t({ id: 'theme.gallery.custom', message: 'Custom theme' })
            : t({
                id: 'theme.gallery.customBasedOn',
                message: `Custom theme · based on ${basedOn}`,
              })
        }
      />
    </ThemeOption>
  );
}

interface CustomThemesSectionProps {
  readonly customThemes: readonly ThemeDefinition[];
  readonly areCustomThemesLoading: boolean;
  readonly areCustomThemesError: boolean;
  readonly isSaving: boolean;
  readonly selectedThemeId: string;
  readonly previewDark: boolean;
  onSelect: (themeId: string) => void;
  onEdit: ((themeId: string) => void) | undefined;
  onDelete: (definition: ThemeDefinition) => void;
  onRetry: (() => void) | undefined;
}

function CustomThemesSection({
  customThemes,
  areCustomThemesLoading,
  areCustomThemesError,
  isSaving,
  selectedThemeId,
  previewDark,
  onSelect,
  onEdit,
  onDelete,
  onRetry,
}: CustomThemesSectionProps) {
  const { t } = useLingui();
  return (
    <ThemeSection
      title={t({ id: 'theme.gallery.yourThemes', message: 'Your themes' })}
      description={t({
        id: 'theme.gallery.yourThemes.description',
        message: 'Custom themes stored on this device.',
      })}
    >
      {areCustomThemesError ? (
        <Alert variant="destructive">
          <AlertTitle>
            {t({ id: 'theme.gallery.loadCustomFailed', message: 'Could not load your themes' })}
          </AlertTitle>
          <AlertDescription>
            {t({
              id: 'theme.gallery.loadCustomFailed.description',
              message: 'Your custom themes may be unavailable. Retry to load them again.',
            })}
          </AlertDescription>
          {onRetry === undefined ? null : (
            <Button size="sm" variant="outline" className="mt-3 text-foreground" onClick={onRetry}>
              {t({ id: 'state.error.retry', message: 'Retry' })}
            </Button>
          )}
        </Alert>
      ) : areCustomThemesLoading ? (
        <p className="type-body text-muted-foreground">
          {t({ id: 'theme.gallery.loadingCustom', message: 'Loading custom themes…' })}
        </p>
      ) : customThemes.length === 0 ? (
        <p className="type-body text-muted-foreground">
          {t({
            id: 'theme.gallery.emptyCustom',
            message: 'No custom themes yet. Duplicate a built-in theme to create one.',
          })}
        </p>
      ) : (
        <div className={THEME_GRID}>
          {customThemes.map((definition) => (
            <CustomThemeCard
              key={definition.id}
              definition={definition}
              selected={selectedThemeId === definition.id}
              previewDark={previewDark}
              disabled={isSaving}
              onSelect={() => onSelect(definition.id)}
              onEdit={() => onEdit?.(definition.id)}
              onDelete={() => onDelete(definition)}
            />
          ))}
        </div>
      )}
    </ThemeSection>
  );
}

function AppearanceSection({
  settings,
  usesSystemAppearance,
  appearanceLocked,
  isSaving,
  lightTheme,
  darkTheme,
  onChange,
}: {
  settings: ThemeSettings;
  usesSystemAppearance: boolean;
  appearanceLocked: boolean;
  isSaving: boolean;
  lightTheme: PreviewThemeDefinition;
  darkTheme: PreviewThemeDefinition;
  onChange: (next: ThemeSettings) => void;
}) {
  const { t } = useLingui();
  const description = usesSystemAppearance
    ? t({
        id: 'theme.gallery.appearance.system',
        message: 'System preset follows your device preference automatically.',
      })
    : appearanceLocked
      ? t({
          id: 'theme.gallery.appearance.locked',
          message: 'This preset uses a fixed appearance mode.',
        })
      : t({
          id: 'theme.appearance.modeHelp',
          message: 'Light, dark, or follow your device.',
        });
  const appearance: ThemeAppearancePreference =
    settings.appearance ?? resolveThemeAppearance(settings);
  const appearanceDisabled = isSaving || usesSystemAppearance || appearanceLocked;
  const colorModeLabel = t({ id: 'theme.appearance.mode', message: 'Color mode' });
  // Instant controls: they apply on tap and persist in the background, so they carry no
  // SaveStatus — a pending persist must not flash "Saving…" (same rule as app toggles). The
  // Color mode control is the single Light / Dark / System choice; there is no duplicate
  // Dark mode switch.
  return (
    <SettingsSection title={t({ id: 'settings.appearance', message: 'Appearance' })}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <span className="type-label text-foreground">{colorModeLabel}</span>
          <p className="type-meta text-muted-foreground">{description}</p>
        </div>
        <AppearanceSelector
          label={colorModeLabel}
          value={appearance}
          disabled={appearanceDisabled}
          framed={false}
          lightTheme={lightTheme}
          darkTheme={darkTheme}
          options={[
            {
              value: 'light',
              label: t({ id: 'theme.advanced.light', message: 'Light' }),
              description: t({
                id: 'theme.appearance.lightDescription',
                message: 'Bright pages, dark ink',
              }),
            },
            {
              value: 'dark',
              label: t({ id: 'theme.advanced.dark', message: 'Dark' }),
              description: t({
                id: 'theme.appearance.darkDescription',
                message: 'Low-glare surfaces for night reading',
              }),
            },
            {
              value: 'system',
              label: t({ id: 'nav.theme.system', message: 'System' }),
              description: t({
                id: 'theme.appearance.systemDescription',
                message: "Follows your device's light or dark setting",
              }),
            },
          ]}
          onChange={(next) =>
            onChange({
              ...settings,
              appearance: next,
              ...(next === 'system' ? {} : { dark: next === 'dark' }),
            })
          }
        />
      </div>
    </SettingsSection>
  );
}

function ThemeSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="@container flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="type-heading text-foreground">{title}</h2>
        {description === undefined ? null : (
          <p className="type-body text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

function ThemeHeading() {
  const { t } = useLingui();
  return (
    <PageHeader
      title={t({ id: 'settings.nav.theme', message: 'Theme' })}
      description={t({
        id: 'theme.gallery.description',
        message:
          'Choose a visual preset or one of your custom themes. Changes apply across the app and are saved locally.',
      })}
    />
  );
}

export function ThemeCustomizationPage(props: ThemeCustomizationPageProps) {
  return (
    <LocaleScope>
      <LocalizedThemeCustomizationPage {...props} />
    </LocaleScope>
  );
}

function LocalizedThemeCustomizationPage({
  settings,
  isLoading,
  isError,
  onRetryLoad,
  isSaving = false,
  customThemes = NO_THEMES,
  areCustomThemesLoading = false,
  areCustomThemesError = false,
  isDeletingCustomTheme = false,
  themeNotice = null,
  actionError = null,
  onChange,
  onDuplicatePreset,
  onEditCustomTheme,
  onDeleteCustomTheme,
  onRetryCustomThemes,
}: ThemeCustomizationPageProps) {
  const { t, i18n } = useLingui();
  const [pendingDelete, setPendingDelete] = useState<ThemeDefinition | null>(null);
  const title = t({ id: 'settings.nav.theme', message: 'Theme' });

  if (isLoading) {
    return (
      <PageContainer variant="read" columns={2}>
        <section aria-label={title} className="flex flex-col gap-6">
          <ThemeHeading />
          <LoadingState type="sections" count={2} />
        </section>
      </PageContainer>
    );
  }

  if (isError || settings === undefined) {
    return (
      <PageContainer variant="read">
        <section aria-label={title}>
          <ErrorState
            title={t({
              id: 'theme.gallery.loadFailed.title',
              message: 'Could not load theme settings',
            })}
            message={t({
              id: 'theme.editor.openFailed.description',
              message: 'Your local database may be unavailable. Try reloading the page.',
            })}
            {...(onRetryLoad !== undefined ? { onRetry: onRetryLoad } : {})}
          />
        </section>
      </PageContainer>
    );
  }

  const previewDark = resolveEffectiveDark(settings);
  const usesSystemAppearance = settings.themeId === 'system';
  const appearanceLocked =
    settings.themeId === 'minimal-light' ||
    settings.themeId === 'minimal-dark' ||
    settings.themeId === 'amoled-black';
  const selectedCustomTheme = customThemes.find((theme) => theme.id === settings.themeId);
  const appearanceLightTheme = toThemePreviewDefinitionForPreset(
    settings.themeId,
    false,
    selectedCustomTheme,
  );
  const appearanceDarkTheme = toThemePreviewDefinitionForPreset(
    settings.themeId,
    true,
    selectedCustomTheme,
  );

  return (
    <PageContainer variant="read" columns={2}>
      <section aria-label={title} className="flex flex-col gap-6">
        <ThemeHeading />

        {themeNotice === null ? null : (
          <Alert variant="destructive">
            <AlertTitle>
              {t({ id: 'theme.gallery.unavailableTitle', message: 'Theme unavailable' })}
            </AlertTitle>
            <p className="type-body">{themeNotice}</p>
          </Alert>
        )}

        {actionError === null ? null : (
          <Alert variant="destructive">
            <AlertTitle>
              {t({ id: 'theme.gallery.updateFailed.title', message: 'Could not update themes' })}
            </AlertTitle>
            <p className="type-body">{actionError}</p>
          </Alert>
        )}

        <PageColumns gap="loose">
          <PageColumn>
            <AppearanceSection
              settings={settings}
              usesSystemAppearance={usesSystemAppearance}
              appearanceLocked={appearanceLocked}
              isSaving={isSaving}
              lightTheme={appearanceLightTheme}
              darkTheme={appearanceDarkTheme}
              onChange={onChange}
            />

            <ThemePetPicker settings={settings} disabled={isSaving} onChange={onChange} />
          </PageColumn>
          <PageColumn>
            <ThemeStatusStylePicker settings={settings} disabled={isSaving} onChange={onChange} />
          </PageColumn>
        </PageColumns>
        <ThemeSection
          title={t({ id: 'theme.gallery.builtInThemes', message: 'Built-in themes' })}
          description={t({
            id: 'theme.gallery.builtInThemes.description',
            message: 'Duplicate a preset to start a custom theme.',
          })}
        >
          <div className={THEME_GRID}>
            {THEME_PRESETS.map((preset) => (
              <ThemePresetCard
                key={preset.id}
                presetId={preset.id}
                name={themePresetName(preset.id, i18n, preset.name)}
                description={themePresetDescription(preset.id, i18n, preset.description)}
                selected={settings.themeId === preset.id}
                previewDark={
                  preset.id === 'minimal-light'
                    ? false
                    : preset.id === 'minimal-dark' || preset.id === 'amoled-black'
                      ? true
                      : previewDark
                }
                disabled={isSaving}
                onSelect={() => onChange({ ...settings, themeId: preset.id })}
                {...(onDuplicatePreset === undefined
                  ? {}
                  : { onDuplicate: () => onDuplicatePreset(preset.id) })}
              />
            ))}
          </div>
        </ThemeSection>

        <CustomThemesSection
          customThemes={customThemes}
          areCustomThemesLoading={areCustomThemesLoading}
          areCustomThemesError={areCustomThemesError}
          isSaving={isSaving}
          selectedThemeId={settings.themeId}
          previewDark={previewDark}
          onSelect={(themeId) => onChange({ ...settings, themeId })}
          onEdit={onEditCustomTheme}
          onDelete={setPendingDelete}
          onRetry={onRetryCustomThemes}
        />

        <ConfirmDeleteThemeDialog
          open={pendingDelete !== null}
          themeName={pendingDelete?.name ?? ''}
          isDeleting={isDeletingCustomTheme}
          onOpenChange={(open) => {
            if (!open) setPendingDelete(null);
          }}
          onConfirm={() => {
            if (pendingDelete === null) return;
            const themeId = pendingDelete.id;
            setPendingDelete(null);
            onDeleteCustomTheme?.(themeId);
          }}
        />
      </section>
    </PageContainer>
  );
}
