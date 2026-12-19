import { useCallback, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Monitor, Moon, Sparkles, Sun } from 'lucide-react';
import { useLingui } from '@lingui/react/macro';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DividedList,
  DividedRow,
  Label,
  ListRow,
  RadioCard,
  RadioGroup,
  SegmentedControl,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  ThemeOption,
  ThemePet,
  ActionBar,
  cn,
  useStateReducer,
} from '@app/design-system';
import { Select } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';
import { ContentLanguagesPicker } from '@/components/ContentLanguagesPicker.js';
import {
  contentSelectionToDraft,
  isValidContentLanguagesDraft,
  type ContentLanguagesDraft,
} from '@/lib/content-languages.js';
import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import {
  contentSelectionKey,
  resolveContentSelection,
  type AppSettings,
  type ContentSelection,
  type ReaderSettings,
  type ThemeAppearancePreference,
  type ThemeSettings,
} from '@app/shared';
import {
  DEFAULT_THEME_ID,
  getThemePreset,
  isCustomThemeId,
  MANGA_THEME_IDS,
  resolveThemeAppearance,
  resolveThemePet,
  toThemePreviewDefinitionForPreset,
} from '@/features/theme';
import { useLocaleOptions } from '@/i18n/options';
import { LocaleScope } from '@/i18n/LocaleScope';
import { languageOptionsFor } from '@/lib/language-options.js';
import { WordmarkSeal } from '@/components/shell/ThemeMenu.js';

import { ONBOARDING_STEP_IDS } from '../constants.js';
import { getOnboardingProgress } from '../onboarding-state.js';
import type { OnboardingState, OnboardingStepId } from '../types.js';
import { AppearanceTile } from './AppearanceTile.js';
import { StepEyebrow } from './StepEyebrow.js';
import { WelcomeStep } from './WelcomeStep.js';

interface OnboardingInstalledSource {
  readonly id: string;
  readonly name: string;
  readonly languages: readonly string[];
  readonly enabled?: boolean | undefined;
}

export interface OnboardingPageProps {
  readonly state: OnboardingState | undefined;
  readonly themeSettings: ThemeSettings | undefined;
  readonly appSettings: AppSettings | undefined;
  readonly readerSettings: ReaderSettings | undefined;
  /** Installed sources whose declared languages preview the app choice inline. */
  readonly installedSources?: readonly OnboardingInstalledSource[] | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly isSaving?: boolean;
  /** True in the desktop app, where community recipes can be installed over the wizard. */
  readonly isDesktop?: boolean | undefined;
  onThemeChange: (next: ThemeSettings) => void;
  onAppSettingsChange: (next: AppSettings) => void;
  onReaderSettingsChange: (patch: Partial<ReaderSettings>) => void;
  onSkip: () => void;
  onBack: () => void;
  onNext: () => void;
  /** Desktop: opens the recipe install dialog without leaving the wizard. */
  onAddSource?: (() => void) | undefined;
  /** Ready summary: jump back to a step to edit it. */
  onEditStep?: ((step: OnboardingStepId) => void) | undefined;
  /** Ready: persist completion (flushed) then navigate to the target with replace. */
  onFinish: (target: '/library' | '/discover') => void;
}

function useStepLabels(): Record<OnboardingStepId, string> {
  const { t } = useLingui();
  return {
    welcome: t({ id: 'setup.step.welcome', message: `Welcome` }),
    appearance: t({ id: 'setup.step.appearance', message: `Appearance` }),
    reading: t({ id: 'setup.step.reading', message: `Reading` }),
    languages: t({ id: 'setup.step.languages', message: `Languages` }),
    sources: t({ id: 'setup.step.sources', message: `Sources` }),
    ready: t({ id: 'setup.step.ready', message: `Ready` }),
  };
}

type HeadingRef = (node: HTMLHeadingElement | null) => void;

function StepHeading({
  id,
  step,
  headingRef,
  title,
  lead,
}: {
  id: string;
  step: number;
  headingRef: HeadingRef;
  title: string;
  lead: string;
}) {
  return (
    <header className="flex flex-col gap-2">
      <StepEyebrow step={step} />
      <h1
        id={id}
        ref={headingRef}
        tabIndex={-1}
        className="type-display-lg text-foreground outline-none"
      >
        {title}
      </h1>
      <p className="text-base text-muted-foreground">{lead}</p>
    </header>
  );
}

function SettingsSelectField({
  id,
  label,
  value,
  disabled = false,
  options,
  onChange,
  triggerSize = 'default',
}: {
  id: string;
  label: string;
  value: string;
  disabled?: boolean;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  triggerSize?: 'default' | 'sm';
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} items={options} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} size={triggerSize}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

function themeDisplayName(themeId: string): string | null {
  if (isCustomThemeId(themeId)) return null;
  return getThemePreset(themeId).name;
}

function AppearanceStep({
  settings,
  headingRef,
  disabled,
  onChange,
}: {
  settings: ThemeSettings;
  headingRef: HeadingRef;
  disabled?: boolean;
  onChange: (next: ThemeSettings) => void;
}) {
  const { t } = useLingui();
  const appearance: ThemeAppearancePreference =
    settings.appearance ?? resolveThemeAppearance(settings);
  const isMangaTheme = (MANGA_THEME_IDS as readonly string[]).includes(settings.themeId);
  const currentName = isCustomThemeId(settings.themeId)
    ? t({ id: 'setup.customTheme', message: `Custom theme` })
    : (themeDisplayName(settings.themeId) ??
      t({ id: 'setup.customTheme', message: `Custom theme` }));

  return (
    <>
      <StepHeading
        id="onboarding-step-appearance"
        step={2}
        headingRef={headingRef}
        title={t({ id: 'setup.appearanceTitle', message: `Make it yours` })}
        lead={t({
          id: 'setup.appearanceLead',
          message: `Pick a theme. It applies to the whole app right away, and you can change it later in Settings.`,
        })}
      />

      <div className="flex flex-col gap-2">
        <span className="type-label text-foreground" id="onboarding-appearance-label">
          {t({ id: 'settings.appearance', message: `Appearance` })}
        </span>
        <SegmentedControl<ThemeAppearancePreference>
          label={t({ id: 'settings.appearance', message: `Appearance` })}
          value={appearance}
          disabled={disabled === true}
          onChange={(next) =>
            onChange({
              ...settings,
              appearance: next,
              ...(next === 'system' ? {} : { dark: next === 'dark' }),
            })
          }
          options={[
            {
              value: 'light',
              label: t({ id: 'setup.appearance.light', message: `Light` }),
              icon: (
                <span className="inline-flex items-center gap-2">
                  <Sun aria-hidden="true" className="size-4" />
                  {t({ id: 'setup.appearance.light', message: `Light` })}
                </span>
              ),
            },
            {
              value: 'dark',
              label: t({ id: 'setup.appearance.dark', message: `Dark` }),
              icon: (
                <span className="inline-flex items-center gap-2">
                  <Moon aria-hidden="true" className="size-4" />
                  {t({ id: 'setup.appearance.dark', message: `Dark` })}
                </span>
              ),
            },
            {
              value: 'system',
              label: t({ id: 'setup.appearance.system', message: `System` }),
              icon: (
                <span className="inline-flex items-center gap-2">
                  <Monitor aria-hidden="true" className="size-4" />
                  {t({ id: 'setup.appearance.system', message: `System` })}
                </span>
              ),
            },
          ]}
        />
      </div>

      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="type-label mb-3 text-foreground">
          {t({ id: 'setup.themeLabel', message: `Theme` })}
        </legend>
        {isMangaTheme ? null : (
          <div data-current-theme-tile className="mb-1">
            <ThemeOption
              selected
              disabled={disabled}
              label={t({
                id: 'setup.currentThemeTile',
                message: `Current theme: ${currentName}`,
              })}
              onSelect={() => undefined}
            >
              <span className="flex flex-col gap-1 rounded-box edge bg-card p-3 text-left">
                <span className="type-meta text-muted-foreground">
                  {t({ id: 'setup.currentTheme', message: `Current` })}
                </span>
                <span className="type-heading text-foreground">{currentName}</span>
              </span>
            </ThemeOption>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 p-1 sm:grid-cols-4">
          {MANGA_THEME_IDS.map((presetId) => {
            const preset = getThemePreset(presetId);
            const name = preset.name;
            return (
              <AppearanceTile
                key={presetId}
                presetId={presetId}
                name={name}
                theme={toThemePreviewDefinitionForPreset(presetId, false)}
                selected={settings.themeId === presetId}
                isDefault={presetId === DEFAULT_THEME_ID}
                disabled={disabled}
                label={t({
                  id: 'setup.selectPreset',
                  comment: 'Accessible name of a theme preset tile; name is the preset name.',
                  message: `Select ${name} theme`,
                })}
                readLabel={t({ id: 'setup.previewRead', message: `Read` })}
                defaultLabel={t({ id: 'setup.defaultTheme', message: `Default` })}
                onSelect={() => onChange({ ...settings, themeId: presetId })}
              />
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {settings.themeId !== DEFAULT_THEME_ID ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => onChange({ ...settings, themeId: DEFAULT_THEME_ID })}
          >
            {t({ id: 'setup.resetTheme', message: `Reset to Hanko Pop` })}
          </Button>
        ) : null}
        <p className="type-meta text-muted-foreground">
          {t({
            id: 'setup.classicThemesNote',
            message: `Minimal, Sakura and the other classic themes are under Settings → Theme.`,
          })}
        </p>
      </div>
    </>
  );
}

type ReadingChoice = 'auto' | 'rtl' | 'ltr' | 'vertical';

/** A page with three panel frames, drawn on a 22x30 grid at (x, y). */
function DiagramPage({ x, y, height = 30 }: { x: number; y: number; height?: number }) {
  const frame = (height - 8) / 3;
  return (
    <>
      <rect
        x={x}
        y={y}
        width="22"
        height={height}
        rx="2"
        className="fill-surface stroke-foreground"
        strokeWidth="1.6"
      />
      {[0, 1, 2].map((row) => (
        <rect
          key={row}
          x={x + 3}
          y={y + 3 + row * (frame + 1)}
          width="16"
          height={frame - 1}
          rx="1"
          className="fill-none stroke-foreground"
          strokeWidth="1.2"
        />
      ))}
    </>
  );
}

/**
 * The real page diagram for a reading mode (book Option A): two facing pages with the turn
 * arrow for the paged modes, one tall strip for Vertical, a sparkle for Auto. Decorative.
 */
function ReadingDiagram({ mode }: { mode: ReadingChoice }) {
  if (mode === 'auto') {
    return (
      <span
        aria-hidden="true"
        className="grid h-11 w-14 shrink-0 place-items-center rounded-control edge bg-surface"
      >
        <Sparkles className="size-5 text-foreground" />
      </span>
    );
  }
  const paged = mode === 'rtl' || mode === 'ltr';
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 56 44"
      className="h-11 w-14 shrink-0"
      data-reading-diagram={mode}
    >
      {paged ? (
        <>
          <DiagramPage x={4} y={4} />
          <DiagramPage x={30} y={4} />
          {mode === 'rtl' ? (
            <path
              d="M40 40H16m5-4-5 4 5 4"
              className="fill-none stroke-primary"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            <path
              d="M16 40h24m-5-4 5 4-5 4"
              className="fill-none stroke-primary"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </>
      ) : (
        <>
          <DiagramPage x={17} y={1} height={42} />
          <path
            d="M47 14v18m-4-5 4 5 4-5"
            className="fill-none stroke-primary"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}

function ReadingStep({
  settings,
  headingRef,
  disabled,
  onChange,
}: {
  settings: ReaderSettings;
  headingRef: HeadingRef;
  disabled?: boolean;
  onChange: (patch: Partial<ReaderSettings>) => void;
}) {
  const { t } = useLingui();
  const modes: readonly { value: ReadingChoice; title: string; hint: string }[] = [
    {
      value: 'auto',
      title: t({ id: 'setup.modeCard.auto', message: `Auto` }),
      hint: t({ id: 'setup.modeCard.autoHint', message: `Detect per title` }),
    },
    {
      value: 'rtl',
      title: t({ id: 'setup.modeCard.rtl', message: `Paged · right to left` }),
      hint: t({ id: 'setup.modeCard.rtlHint', message: `Manga` }),
    },
    {
      value: 'ltr',
      title: t({ id: 'setup.modeCard.ltr', message: `Paged · left to right` }),
      hint: t({ id: 'setup.modeCard.ltrHint', message: `Comics` }),
    },
    {
      value: 'vertical',
      title: t({ id: 'setup.modeCard.vertical', message: `Vertical strip` }),
      hint: t({ id: 'setup.modeCard.verticalHint', message: `Webtoons` }),
    },
  ];
  const selected: ReadingChoice = settings.readingMode;

  return (
    <>
      <StepHeading
        id="onboarding-step-reading"
        step={3}
        headingRef={headingRef}
        title={t({ id: 'setup.readingTitle', message: `How do you read?` })}
        lead={t({
          id: 'setup.readingLead',
          message: `Your default for new titles. Any title can override it from the reader.`,
        })}
      />

      <RadioGroup<ReadingChoice>
        aria-label={t({ id: 'setup.readingMode', message: `Reading mode` })}
        value={selected}
        disabled={disabled === true}
        className="grid grid-cols-1 sm:grid-cols-3"
        onValueChange={(value) => {
          if (value !== null) onChange({ readingMode: value });
        }}
      >
        {modes.map((mode) => (
          <RadioCard key={mode.value} value={mode.value} disabled={disabled === true}>
            <span className="flex min-w-0 items-center gap-3">
              <ReadingDiagram mode={mode.value} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="type-label text-foreground">{mode.title}</span>
                <span className="type-meta text-muted-foreground">{mode.hint}</span>
              </span>
            </span>
          </RadioCard>
        ))}
      </RadioGroup>

      <div className="grid gap-4 sm:grid-cols-2">
        <SettingsSelectField
          id="onboarding-page-layout"
          label={t({ id: 'setup.pageFit', message: `Page fit` })}
          value={settings.pageLayout}
          disabled={disabled === true}
          triggerSize="sm"
          options={[
            {
              value: 'auto',
              label: t({ id: 'setup.layout.auto', message: `Auto (spreads in landscape)` }),
            },
            { value: 'single', label: t({ id: 'setup.layout.single', message: `Single page` }) },
            { value: 'double', label: t({ id: 'setup.layout.double', message: `Double page` }) },
            {
              value: 'smartSpread',
              label: t({ id: 'setup.layout.smart', message: `Smart spread` }),
            },
          ]}
          onChange={(value) => onChange({ pageLayout: value as ReaderSettings['pageLayout'] })}
        />
        <div className="flex flex-col gap-2">
          <Label htmlFor="onboarding-keep-awake">
            {t({ id: 'setup.keepAwake', message: `Keep screen awake` })}
          </Label>
          <div className="flex min-h-11 items-center gap-3">
            <Switch
              id="onboarding-keep-awake"
              checked={settings.keepScreenOn}
              aria-disabled={disabled}
              onCheckedChange={(keepScreenOn) => {
                if (disabled !== true) onChange({ keepScreenOn });
              }}
            />
            <span className="type-meta text-muted-foreground">
              {t({ id: 'setup.keepAwakeHint', message: `While a chapter is open` })}
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

function LanguagesStep({
  settings,
  draft,
  headingRef,
  disabled,
  installedSources,
  onLocaleChange,
  onExplicitChange,
  onDraftChange,
  onDraftCommit,
}: {
  settings: AppSettings;
  draft: ContentLanguagesDraft;
  headingRef: HeadingRef;
  disabled?: boolean;
  installedSources: readonly OnboardingInstalledSource[] | undefined;
  onLocaleChange: (locale: string) => void;
  onExplicitChange: (explicitContent: boolean) => void;
  onDraftChange: (next: ContentLanguagesDraft) => void;
  onDraftCommit: (next: ContentLanguagesDraft) => void;
}) {
  const { t } = useLingui();
  const localeOptions = useLocaleOptions(settings.locale);
  const draftSelection: ContentSelection =
    draft.kind === 'all'
      ? { kind: 'all' }
      : draft.tags.length === 0
        ? settings.contentLanguages
        : { kind: 'only', tags: draft.tags };
  const noMatchSources = (installedSources ?? []).flatMap((source) => {
    const resolution = resolveContentSelection({
      app: draftSelection,
      declaredLanguages: source.languages,
    });
    return resolution.noMatch ? [{ label: source.name, available: resolution.available }] : [];
  });

  return (
    <>
      <StepHeading
        id="onboarding-step-languages"
        step={4}
        headingRef={headingRef}
        title={t({ id: 'setup.languagesTitle', message: `Languages` })}
        lead={t({
          id: 'setup.languagesLead',
          message: `The app's language, and which languages Discover and Search should show.`,
        })}
      />

      <div className="flex max-w-xs flex-col gap-2">
        <SettingsSelectField
          id="onboarding-locale"
          label={t({ id: 'setup.appLanguage', message: `App language` })}
          value={settings.locale}
          disabled={disabled === true}
          options={localeOptions}
          onChange={onLocaleChange}
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label id="onboarding-content-languages-label">
          {t({ id: 'setup.contentLanguages', message: `Content languages` })}
        </Label>
        <ContentLanguagesPicker
          value={draft}
          disabled={disabled === true}
          idPrefix="onboarding-content-languages"
          showNativeNames
          onValueChange={onDraftChange}
          onCommit={onDraftCommit}
        />
        {noMatchSources.length > 0 ? (
          <ContentSelectionNoMatchAlert
            testId="onboarding-content-no-match"
            context="onboarding"
            sources={noMatchSources}
          />
        ) : null}
      </div>

      <div className="flex min-h-11 items-center gap-3">
        <Switch
          id="onboarding-explicit-content"
          checked={settings.explicitContent}
          // Ignore repeat activation during a save without dropping keyboard focus.
          aria-disabled={disabled}
          aria-label={t({ id: 'setup.matureContent', message: `Show mature content` })}
          onCheckedChange={(explicitContent) => {
            if (!disabled) onExplicitChange(explicitContent);
          }}
        />
        <div className="flex flex-col gap-0.5">
          <Label htmlFor="onboarding-explicit-content">
            {t({ id: 'setup.matureContent', message: `Show mature content` })}
          </Label>
          <p className="type-meta text-muted-foreground">
            {t({
              id: 'setup.matureContentHelp',
              message: `Titles marked 18+ by their source. Off by default.`,
            })}
          </p>
        </div>
      </div>
    </>
  );
}

function sourceInitials(name: string): string {
  const words = name.trim().split(/\s+/).slice(0, 2);
  const initials = words.map((word) => word.slice(0, 1).toUpperCase()).join('');
  return initials.length > 0 ? initials : '?';
}

function SourcesStep({
  headingRef,
  installedSources,
  isDesktop,
  onAddSource,
}: {
  headingRef: HeadingRef;
  installedSources: readonly OnboardingInstalledSource[] | undefined;
  isDesktop: boolean;
  onAddSource?: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const localeOptions = languageOptionsFor(i18n.locale);
  const labelFor = (code: string) =>
    localeOptions.find((option) => option.value === code)?.label ?? code;
  const sources = (installedSources ?? []).filter((source) => source.enabled !== false);

  return (
    <>
      <StepHeading
        id="onboarding-step-sources"
        step={5}
        headingRef={headingRef}
        title={t({ id: 'setup.sourcesTitle', message: `Sources` })}
        lead={t({
          id: 'setup.sourcesLead',
          message: `Sources are where titles come from. MangaVerse ships with one; Continue always works.`,
        })}
      />

      {sources.length === 0 ? (
        <Alert>
          <AlertTitle>
            {t({ id: 'setup.sourcesEmptyTitle', message: `No sources enabled yet` })}
          </AlertTitle>
          <AlertDescription>
            {t({
              id: 'setup.sourcesEmptyBody',
              message: `You can still continue and enable or add sources later in Extensions.`,
            })}
          </AlertDescription>
        </Alert>
      ) : (
        <div className="flex flex-col gap-2">
          {sources.map((source) => {
            const builtIn = source.id.toLowerCase() === 'mangadex';
            const names = source.languages.slice(0, 3).map(labelFor);
            const more = source.languages.length - names.length;
            const languages =
              names.length > 0
                ? `${names.join(', ')}${more > 0 ? ` +${more}` : ''}`
                : t({ id: 'setup.sourceLanguagesUnknown', message: `Language list not declared` });
            return (
              <ListRow key={source.id} tone="card" className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="grid size-10 shrink-0 place-items-center rounded-control bg-primary type-label text-primary-foreground"
                >
                  {sourceInitials(source.name)}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="type-label text-foreground">{source.name}</span>
                  <span className="type-meta text-muted-foreground">
                    {builtIn
                      ? t({ id: 'setup.sourceBuiltIn', message: `Built in` })
                      : t({ id: 'setup.sourceInstalled', message: `Installed` })}{' '}
                    · {languages}
                  </span>
                </div>
                <Badge as="span" variant="outline" size="meta">
                  {t({ id: 'setup.sourceReady', message: `Ready` })}
                </Badge>
              </ListRow>
            );
          })}
        </div>
      )}

      {isDesktop ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button type="button" variant="outline" onClick={onAddSource}>
            {t({ id: 'setup.addCommunitySource', message: `Add a community source…` })}
          </Button>
          <p className="type-meta text-muted-foreground">
            {t({
              id: 'setup.sourceTrustNote',
              message: `Sources run third-party code. Only add ones you trust. You can manage sources later in Extensions.`,
            })}
          </p>
        </div>
      ) : (
        <Alert>
          <AlertTitle>
            {t({
              id: 'setup.sourcesDesktopTitle',
              message: `More sources are in the desktop app`,
            })}
          </AlertTitle>
          <AlertDescription>
            {t({
              id: 'setup.sourcesDesktopBody',
              message: `Community sources are available in the desktop app. MangaDex works everywhere; manage sources later in Extensions.`,
            })}
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}

function languageSummary(
  selection: ContentSelection,
  options: ReturnType<typeof languageOptionsFor>,
  allLabel: string,
): string {
  if (selection.kind === 'all') return allLabel;
  return selection.tags
    .map((tag) => options.find((option) => option.value === tag)?.label ?? tag)
    .join(', ');
}

/**
 * The Ready tap-zone diagram: a phone-shaped page with three vertical zones, the forward
 * zone tinted, so it reads as a picture of the reader and never as three buttons.
 * Non-interactive and hidden from assistive tech; the caption beside it carries the meaning.
 */
function TapZoneDiagram({
  zones,
  rightToLeft,
}: {
  zones: readonly string[];
  rightToLeft: boolean;
}) {
  const nextIndex = rightToLeft ? 0 : 2;
  return (
    <div
      aria-hidden="true"
      data-tap-zone-diagram=""
      className="grid h-32 w-23 shrink-0 grid-cols-3 overflow-hidden rounded-box edge bg-surface"
    >
      {zones.map((zone, index) => (
        <span
          key={zone}
          data-tap-zone={index === nextIndex ? 'next' : undefined}
          className={cn(
            'grid min-w-0 place-items-center border-dashed border-border type-micro font-bold text-muted-foreground not-last:border-r-2',
            index === nextIndex && 'bg-primary-soft text-foreground',
          )}
        >
          <span className="-rotate-90 whitespace-nowrap">{zone}</span>
        </span>
      ))}
    </div>
  );
}

function ReadyStep({
  headingRef,
  themeSettings,
  readerSettings,
  appSettings,
  installedSources,
  onEditStep,
}: {
  headingRef: HeadingRef;
  themeSettings: ThemeSettings;
  readerSettings: ReaderSettings;
  appSettings: AppSettings;
  installedSources: readonly OnboardingInstalledSource[] | undefined;
  onEditStep?: ((step: OnboardingStepId) => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const localeOptions = languageOptionsFor(i18n.locale);
  const themeName = isCustomThemeId(themeSettings.themeId)
    ? t({ id: 'setup.customTheme', message: `Custom theme` })
    : (themeDisplayName(themeSettings.themeId) ??
      t({ id: 'setup.customTheme', message: `Custom theme` }));
  const modeLabel =
    themeSettings.appearance === 'system'
      ? t({ id: 'setup.appearance.system', message: `System` })
      : resolveThemeAppearance(themeSettings) === 'dark'
        ? t({ id: 'setup.appearance.dark', message: `Dark` })
        : t({ id: 'setup.appearance.light', message: `Light` });
  const readingModeLabel =
    readerSettings.readingMode === 'rtl'
      ? t({ id: 'setup.modeCard.rtl', message: `Paged · right to left` })
      : readerSettings.readingMode === 'ltr'
        ? t({ id: 'setup.modeCard.ltr', message: `Paged · left to right` })
        : readerSettings.readingMode === 'vertical'
          ? t({ id: 'setup.modeCard.vertical', message: `Vertical strip` })
          : t({ id: 'setup.readingSummary.auto', message: `Auto (detect per title)` });
  const languages = languageSummary(
    appSettings.contentLanguages,
    localeOptions,
    t({ id: 'setup.contentLanguages.all', message: `All languages` }),
  );
  const sources = (installedSources ?? []).filter((source) => source.enabled !== false);
  const sourcesLabel =
    sources.length > 0
      ? sources.map((source) => source.name).join(', ')
      : t({ id: 'setup.sourcesNone', message: `None enabled yet` });
  const rightToLeft = readerSettings.readingMode !== 'ltr';
  const zones = rightToLeft
    ? [
        t({ id: 'setup.tapZones.next', message: `Next` }),
        t({ id: 'setup.tapZones.menu', message: `Menu` }),
        t({ id: 'setup.tapZones.previous', message: `Previous` }),
      ]
    : [
        t({ id: 'setup.tapZones.previous', message: `Previous` }),
        t({ id: 'setup.tapZones.menu', message: `Menu` }),
        t({ id: 'setup.tapZones.next', message: `Next` }),
      ];
  const edit = (step: OnboardingStepId, label: string) =>
    onEditStep === undefined ? null : (
      <Button
        type="button"
        variant="link"
        size="sm"
        aria-label={t({ id: 'setup.editLabel', message: `Edit ${label}` })}
        onClick={() => onEditStep(step)}
      >
        {t({ id: 'setup.edit', message: `Edit` })}
      </Button>
    );

  return (
    <>
      <div className="mx-auto flex w-40 justify-center" data-onboarding-pet="ready">
        <ThemePet
          scene="ready"
          decorative
          animated={false}
          size={340}
          themeId={themeSettings.themeId}
          pet={resolveThemePet(themeSettings)}
        />
      </div>
      <StepHeading
        id="onboarding-step-ready"
        step={6}
        headingRef={headingRef}
        title={t({ id: 'setup.readyTitle', message: `You're all set` })}
        lead={t({
          id: 'setup.readyLead',
          message: `Here's what we set up. Everything can be changed later in Settings.`,
        })}
      />

      <DividedList as="dl" aria-label={t({ id: 'setup.summary', message: `Setup summary` })}>
        <DividedRow as="div" layout="inline">
          <dt className="w-24 shrink-0 type-meta text-muted-foreground sm:w-28">
            {t({ id: 'setup.themeLabel', message: `Theme` })}
          </dt>
          <dd className="type-label min-w-0 flex-1 text-foreground">
            {themeName} · {modeLabel}
          </dd>
          {edit('appearance', t({ id: 'setup.themeLabel', message: `Theme` }))}
        </DividedRow>
        <DividedRow as="div" layout="inline">
          <dt className="w-24 shrink-0 type-meta text-muted-foreground sm:w-28">
            {t({ id: 'setup.step.reading', message: `Reading` })}
          </dt>
          <dd className="type-label min-w-0 flex-1 text-foreground">{readingModeLabel}</dd>
          {edit('reading', t({ id: 'setup.step.reading', message: `Reading` }))}
        </DividedRow>
        <DividedRow as="div" layout="inline">
          <dt className="w-24 shrink-0 type-meta text-muted-foreground sm:w-28">
            {t({ id: 'setup.step.languages', message: `Languages` })}
          </dt>
          <dd className="type-label min-w-0 flex-1 break-words text-foreground">{languages}</dd>
          {edit('languages', t({ id: 'setup.step.languages', message: `Languages` }))}
        </DividedRow>
        <DividedRow as="div" layout="inline">
          <dt className="w-24 shrink-0 type-meta text-muted-foreground sm:w-28">
            {t({ id: 'setup.step.sources', message: `Sources` })}
          </dt>
          <dd className="type-label min-w-0 flex-1 break-words text-foreground">{sourcesLabel}</dd>
          {edit('sources', t({ id: 'setup.step.sources', message: `Sources` }))}
        </DividedRow>
      </DividedList>

      <div className="flex items-center gap-4" data-tap-zones>
        <TapZoneDiagram zones={zones} rightToLeft={rightToLeft} />
        <p className="type-meta min-w-0 flex-1 text-muted-foreground">
          <span className="font-medium text-foreground">
            {rightToLeft
              ? t({ id: 'setup.tapZones.titleRtl', message: `Tap zones (right to left).` })
              : t({ id: 'setup.tapZones.titleLtr', message: `Tap zones (left to right).` })}
          </span>{' '}
          {t({
            id: 'setup.tapZones.body',
            message: `Tap the edge to go forward and the middle to show controls. Arrow keys and swipes work too.`,
          })}
        </p>
      </div>
    </>
  );
}

function OnboardingHeader({
  currentStep,
  progress,
  skip,
}: {
  currentStep: OnboardingStepId | undefined;
  progress: ReturnType<typeof getOnboardingProgress> | undefined;
  skip: ReactNode;
}) {
  const { t } = useLingui();
  const labels = useStepLabels();
  const stepLabel = currentStep === undefined ? undefined : labels[currentStep];
  return (
    <>
      <header
        data-onboarding-header
        className="sticky top-0 z-20 isolate border-b border-border bg-background"
      >
        {/* The theme's hero texture behind the header (DESIGN.md §2.6): decorative, no text over
            it beyond the fixed wordmark and progress, fading out toward the step. */}
        <div
          aria-hidden="true"
          data-onboarding-band=""
          className="texture-hero pointer-events-none absolute inset-0 -z-10 mask-b-from-30%"
        />
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-3 sm:gap-4 sm:px-6">
          <span className="inline-flex min-w-0 shrink-0 items-center gap-2">
            <WordmarkSeal />
            <span data-wordmark className="text-sm text-foreground">
              MangaVerse
            </span>
          </span>
          <div className="min-w-0 flex-1">
            {progress === undefined ? null : (
              <div className="flex flex-col gap-1">
                <progress
                  className="sr-only"
                  value={progress.current}
                  max={progress.total}
                  aria-label={t({ id: 'setup.progressbar', message: `Onboarding progress` })}
                />
                <span aria-hidden="true" className="flex gap-1">
                  {ONBOARDING_STEP_IDS.map((step, index) => (
                    <span
                      key={step}
                      className={cn(
                        'h-1 min-w-0 flex-1 rounded-badge',
                        index < progress.current ? 'bg-primary' : 'bg-border',
                      )}
                    />
                  ))}
                </span>
                <span aria-hidden="true" className="type-meta truncate text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {t({
                      id: 'setup.progress',
                      message: `Step ${progress.current} of ${progress.total}`,
                    })}
                  </span>
                  {stepLabel === undefined ? null : (
                    <span className="hidden sm:inline"> · {stepLabel}</span>
                  )}
                </span>
              </div>
            )}
          </div>
          {skip}
        </div>
      </header>
      <nav aria-label={t({ id: 'setup.steps', message: `Onboarding steps` })} className="sr-only">
        <ol>
          {ONBOARDING_STEP_IDS.map((step) => (
            <li key={step} aria-current={step === currentStep ? 'step' : undefined}>
              {labels[step]}
            </li>
          ))}
        </ol>
      </nav>
    </>
  );
}

type StepEnterDirection = 'forward' | 'back' | 'none';

interface ContentDraftState {
  readonly base: string;
  readonly value: ContentLanguagesDraft;
}

function initialContentState(settings: AppSettings | undefined): ContentDraftState {
  const selection = settings?.contentLanguages ?? { kind: 'all' as const };
  return { base: contentSelectionKey(selection), value: contentSelectionToDraft(selection) };
}

export function OnboardingPage(props: OnboardingPageProps) {
  return (
    <LocaleScope>
      <LocalizedOnboardingPage {...props} />
    </LocaleScope>
  );
}

// react-doctor-disable-next-line react-doctor/no-high-complexity-react-function -- ruling: onboarding-wizard-controller-complexity (ledger mxts9baq-6e708d1d201f): the wizard controller coordinates six step branches, the language draft validation gate and the keyboard/resume rules in one place; the step bodies are already extracted components.
// react-doctor-disable-next-line react-doctor/no-giant-component -- ruling: onboarding-wizard-controller-size (ledger mxts9bhn-196af02f9656): same wizard controller: extracting further would split one state machine across prop-drilling boundaries.
function LocalizedOnboardingPage({
  state,
  themeSettings,
  appSettings,
  readerSettings,
  installedSources,
  isLoading,
  isError,
  isSaving = false,
  isDesktop = false,
  onThemeChange,
  onAppSettingsChange,
  onReaderSettingsChange,
  onSkip,
  onBack,
  onNext,
  onAddSource,
  onEditStep,
  onFinish,
}: OnboardingPageProps) {
  const { t } = useLingui();
  const labels = useStepLabels();
  const sectionRef = useRef<HTMLElement>(null);
  const focusHeadingRef = useRef(false);
  const [enterDirection, setEnterDirection] = useStateReducer(
    (_previous: StepEnterDirection, next: StepEnterDirection) => next,
    'none' as StepEnterDirection,
  );
  const [contentState, setContentState] = useStateReducer(
    (_previous: ContentDraftState, next: ContentDraftState) => next,
    initialContentState(appSettings),
  );
  if (appSettings !== undefined) {
    const base = contentSelectionKey(appSettings.contentLanguages);
    if (contentState.base !== base) {
      setContentState({ base, value: contentSelectionToDraft(appSettings.contentLanguages) });
    }
  }

  const headingRef = useCallback<HeadingRef>((node) => {
    if (node !== null && focusHeadingRef.current) {
      focusHeadingRef.current = false;
      node.focus();
    }
  }, []);

  const keepStepAtTop = () => {
    const section = sectionRef.current;
    if (section !== null && 'scrollIntoView' in section) {
      section.scrollIntoView({ block: 'start' });
    }
  };
  const goNext = () => {
    setEnterDirection('forward');
    focusHeadingRef.current = true;
    keepStepAtTop();
    onNext();
  };
  const goBack = () => {
    setEnterDirection('back');
    focusHeadingRef.current = true;
    keepStepAtTop();
    onBack();
  };

  const commitContentLanguages = (next: ContentLanguagesDraft) => {
    if (appSettings === undefined) return;
    if (!isValidContentLanguagesDraft(next)) return;
    const selection: ContentSelection =
      next.kind === 'all' ? { kind: 'all' } : { kind: 'only', tags: [...next.tags] };
    if (contentSelectionKey(selection) === contentSelectionKey(appSettings.contentLanguages)) {
      return;
    }
    onAppSettingsChange({ ...appSettings, contentLanguages: selection });
  };

  const currentStep = state?.currentStep;
  const progress = state === undefined ? undefined : getOnboardingProgress(state);
  const isFirstStep = currentStep === undefined || currentStep === ONBOARDING_STEP_IDS[0];
  const isReady = currentStep === 'ready';
  const isLoadingView = isLoading;
  const errorView =
    !isLoadingView &&
    (isError ||
      state === undefined ||
      themeSettings === undefined ||
      appSettings === undefined ||
      readerSettings === undefined);

  const handleContinue = () => {
    if (currentStep === 'languages') {
      if (!isValidContentLanguagesDraft(contentState.value)) {
        const input = document.getElementById('onboarding-content-languages-input');
        if (input !== null && 'focus' in input) (input as HTMLElement).focus();
        return;
      }
      commitContentLanguages(contentState.value);
    }
    goNext();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.key !== 'Enter' ||
      event.defaultPrevented ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (
      target?.closest(
        'input, textarea, select, button, a, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="dialog"], [role="menu"]',
      )
    ) {
      return;
    }
    if (document.querySelector('[role="dialog"], [role="listbox"], [role="menu"]')) {
      return;
    }
    if (isLoadingView || errorView || isSaving || isReady) return;
    event.preventDefault();
    handleContinue();
  };

  const skip = isLoadingView ? (
    <Button type="button" variant="ghost" disabled>
      {t({ id: 'setup.skipAction', message: `Skip` })}
    </Button>
  ) : (
    <Button type="button" variant="ghost" disabled={isSaving} onClick={onSkip}>
      {t({ id: 'setup.skipAction', message: `Skip` })}
    </Button>
  );

  const stepEnterClass =
    enterDirection === 'forward'
      ? // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses tw-animate utilities.
        'animate-in fade-in-50 slide-in-from-end-2 motion-reduce:animate-none'
      : enterDirection === 'back'
        ? // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses tw-animate utilities.
          'animate-in fade-in-50 slide-in-from-start-2 motion-reduce:animate-none'
        : // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses tw-animate utilities.
          'animate-in fade-in-50 motion-reduce:animate-none';

  const liveAnnouncement =
    progress === undefined || currentStep === undefined
      ? ''
      : t({
          id: 'setup.announce.step',
          message: `Step ${progress.current} of ${progress.total}: ${labels[currentStep]}`,
        });

  const back =
    !isLoadingView && !errorView && !isFirstStep ? (
      <Button
        type="button"
        variant="ghost"
        className="min-h-11"
        disabled={isSaving}
        onClick={goBack}
      >
        {t({ id: 'setup.back', message: `Back` })}
      </Button>
    ) : null;

  const actions = isLoadingView ? (
    <Button type="button" className="min-h-11" disabled>
      {t({ id: 'setup.next', message: `Continue` })}
    </Button>
  ) : errorView ? null : isReady ? (
    <>
      <Button
        type="button"
        variant="secondary"
        className="min-h-11"
        disabled={isSaving}
        onClick={() => onFinish('/discover')}
      >
        {t({ id: 'setup.goDiscover', message: `Go to Discover` })}
      </Button>
      <Button
        type="button"
        className="min-h-11"
        disabled={isSaving}
        onClick={() => onFinish('/library')}
      >
        {t({ id: 'setup.openLibrary', message: `Open Library` })}
      </Button>
    </>
  ) : (
    <Button
      type="button"
      className="min-h-11 flex-1 sm:flex-none"
      disabled={isSaving}
      onClick={handleContinue}
    >
      {currentStep === 'welcome'
        ? t({ id: 'setup.getStarted', message: `Get started` })
        : t({ id: 'setup.next', message: `Continue` })}
    </Button>
  );

  return (
    <div data-no-bottom-fade className="relative flex min-h-full w-full flex-col">
      <div
        aria-hidden="true"
        data-onboarding-band-body=""
        className="texture-hero pointer-events-none absolute inset-x-0 top-16 h-44 mask-b-from-30%"
      />
      <OnboardingHeader currentStep={currentStep} progress={progress} skip={skip} />
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Enter continues the wizard from anywhere outside a field, combobox or open popup; focus can sit on the step heading or body. */}
      <section
        ref={sectionRef}
        aria-label={t({ id: 'setup.title', message: `Onboarding` })}
        onKeyDown={handleKeyDown}
        className="relative mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pb-44 pt-6 sm:px-6 sm:pt-8"
      >
        <output aria-live="polite" aria-atomic="true" className="sr-only">
          {liveAnnouncement}
        </output>
        {errorView ? (
          <ErrorState
            title={t({ id: 'setup.error', message: `Could not load onboarding` })}
            message={t({
              id: 'setup.retry',
              message: `Local setup data failed to load. Try again in a moment.`,
            })}
          />
        ) : (
          <div
            key={isLoadingView ? 'loading' : currentStep}
            data-onboarding-step-content
            className={cn(
              'flex flex-col focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
              currentStep === 'ready' ? 'gap-4' : 'gap-6',
              stepEnterClass,
            )}
          >
            {isLoadingView ? <WelcomeStep themeSettings={themeSettings} /> : null}
            {!isLoadingView && currentStep === 'welcome' && themeSettings !== undefined ? (
              <WelcomeStep themeSettings={themeSettings} headingRef={headingRef} />
            ) : null}
            {!isLoadingView && currentStep === 'appearance' && themeSettings !== undefined ? (
              <AppearanceStep
                settings={themeSettings}
                headingRef={headingRef}
                disabled={isSaving}
                onChange={onThemeChange}
              />
            ) : null}
            {!isLoadingView && currentStep === 'reading' && readerSettings !== undefined ? (
              <ReadingStep
                settings={readerSettings}
                headingRef={headingRef}
                disabled={isSaving}
                onChange={onReaderSettingsChange}
              />
            ) : null}
            {!isLoadingView &&
            currentStep === 'languages' &&
            appSettings !== undefined &&
            readerSettings !== undefined ? (
              <LanguagesStep
                settings={appSettings}
                draft={contentState.value}
                headingRef={headingRef}
                disabled={isSaving}
                installedSources={installedSources}
                onLocaleChange={(locale) => onAppSettingsChange({ ...appSettings, locale })}
                onExplicitChange={(explicitContent) =>
                  onAppSettingsChange({ ...appSettings, explicitContent })
                }
                onDraftChange={(next) => setContentState({ ...contentState, value: next })}
                onDraftCommit={commitContentLanguages}
              />
            ) : null}
            {!isLoadingView && currentStep === 'sources' ? (
              <SourcesStep
                headingRef={headingRef}
                installedSources={installedSources}
                isDesktop={isDesktop}
                onAddSource={onAddSource}
              />
            ) : null}
            {!isLoadingView &&
            currentStep === 'ready' &&
            themeSettings !== undefined &&
            readerSettings !== undefined &&
            appSettings !== undefined ? (
              <ReadyStep
                headingRef={headingRef}
                themeSettings={themeSettings}
                readerSettings={readerSettings}
                appSettings={appSettings}
                installedSources={installedSources}
                onEditStep={onEditStep}
              />
            ) : null}
          </div>
        )}
        <div aria-hidden="true" className="safe-area-bottom mt-auto" />
      </section>

      <ActionBar
        label={t({ id: 'setup.wizardNav', message: `Wizard navigation` })}
        placement="bottom-floating"
        reserveNav={false}
        className="max-w-2xl"
      >
        <div
          className={cn('min-w-0 flex-1 justify-start', back === null ? 'hidden sm:flex' : 'flex')}
        >
          {back}
        </div>
        <span aria-hidden="true" className="hidden items-center gap-1.5 sm:flex">
          {ONBOARDING_STEP_IDS.map((dotStep) => (
            <span
              key={dotStep}
              className={
                dotStep === currentStep
                  ? 'size-2 rounded-full bg-primary'
                  : 'size-2 rounded-full bg-border'
              }
            />
          ))}
        </span>
        <div className="flex min-w-0 flex-1 justify-end gap-2">{actions}</div>
      </ActionBar>
    </div>
  );
}
