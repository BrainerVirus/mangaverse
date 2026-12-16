import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useLocaleOptions, useRejectedLanguages } from '@/i18n/options';
import {
  Button,
  Label,
  Progress,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  ThemeOption,
  ThemePreview,
  PageContainer,
  cn,
  useStateReducer,
} from '@app/design-system';
import { TokenInput } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';
import {
  normalizeLanguageTag,
  resolveContentSelection,
  type AppSettings,
  type ContentSelection,
  type ReaderSettings,
  type ThemeSettings,
} from '@app/shared';
import { ContentSelectionNoMatchAlert } from '@/components/ContentSelectionNoMatchAlert.js';
import { useRef, type ReactNode, type RefObject } from 'react';
import {
  getThemePreset,
  resolveEffectiveDark,
  toThemePreviewDefinitionForPreset,
} from '@/features/theme';

import { ONBOARDING_STEP_IDS, ONBOARDING_THEME_PRESET_IDS } from '../constants.js';
import { getOnboardingProgress, isOnboardingFinished } from '../onboarding-state.js';
import type { OnboardingState, OnboardingStepId } from '../types.js';
import { WelcomeStep } from './WelcomeStep.js';

interface OnboardingPageProps {
  readonly state: OnboardingState | undefined;
  readonly themeSettings: ThemeSettings | undefined;
  readonly appSettings: AppSettings | undefined;
  readonly readerSettings: ReaderSettings | undefined;
  /** Installed sources whose declared languages preview the app choice inline. */
  readonly installedSources?: readonly {
    readonly id: string;
    readonly name: string;
    readonly languages: readonly string[];
  }[];
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly isSaving?: boolean;
  onThemeChange: (next: ThemeSettings) => void;
  onAppSettingsChange: (next: AppSettings) => void;
  onReaderSettingsChange: (patch: Partial<ReaderSettings>) => void;
  onSkip: () => void;
  onBack: () => void;
  onNext: () => void;
  onInstallProvider: () => void;
  onFinish: () => void;
}

/** A single canonical language code (`en`, `es-419`), or null so the field announces it. */
function normalizeLanguage(fragment: string): string | null {
  return normalizeLanguageTag(fragment) ?? null;
}

const EDITOR_ID = 'onboarding-content-languages';

function isFocused(id: string): boolean {
  return document.activeElement?.id === id;
}

interface LanguagesDraft {
  /** The saved list this draft was made against. */
  readonly base: string;
  /** Chips not yet committed, or null to show the saved list. */
  readonly items: readonly string[] | null;
  /** The list last handed to onChange, until it comes back as the saved one. */
  readonly sent: string | null;
}

/**
 * Chips are a draft until blur or Enter, like the Settings field: a typed
 * separator makes a chip but does not save, because each save disables the
 * field, which closed a phone keyboard. An empty list reverts to the saved one.
 * The scope select writes the same atomic value: `all`, or the explicit list.
 */
function ContentLanguagesField({
  selection,
  disabled,
  onChange,
}: {
  selection: ContentSelection;
  disabled: boolean | undefined;
  onChange: (next: ContentSelection) => void;
}) {
  const { t } = useLingui();
  const rejectedLanguages = useRejectedLanguages();
  const languages = selection.kind === 'only' ? selection.tags : [];
  const committed = languages.join(', ');
  const [draft, setDraft] = useStateReducer(
    (_previous: LanguagesDraft, next: LanguagesDraft) => next,
    { base: committed, items: null, sent: null },
  );
  if (draft.base !== committed) {
    // Our own save coming back keeps any edit made since; anything else resets.
    setDraft(
      draft.sent === committed
        ? { base: committed, items: draft.items, sent: null }
        : { base: committed, items: null, sent: null },
    );
  }
  const shown =
    selection.kind === 'only' && draft.base === committed && draft.items !== null
      ? draft.items
      : languages;
  // The editor reports its chips and then commits in one event, before a re-render.
  const latest = useRef<readonly string[] | null>(null);

  const commit = (next: readonly string[]) => {
    latest.current = null;
    if (next.length === 0) {
      setDraft({ base: committed, items: null, sent: draft.sent });
      return;
    }
    if (next.join(', ') !== committed) {
      setDraft({ base: committed, items: next, sent: next.join(', ') });
      onChange({ kind: 'only', tags: next });
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <SettingsSelectField
        id="onboarding-content-language-mode"
        label={t({ id: 'settings.contentScope', message: `Content language scope` })}
        value={selection.kind}
        {...(disabled !== undefined ? { disabled } : {})}
        options={[
          {
            value: 'only',
            label: t({ id: 'settings.contentScopeOnly', message: `Selected languages` }),
          },
          { value: 'all', label: t({ id: 'settings.contentScopeAll', message: `All languages` }) },
        ]}
        onChange={(kind) => {
          if (kind === selection.kind) return;
          onChange(kind === 'all' ? { kind: 'all' } : { kind: 'only', tags: ['en'] });
        }}
      />
      {selection.kind === 'only' ? (
        <TokenInput
          id={EDITOR_ID}
          aria-labelledby="onboarding-content-languages-label"
          aria-describedby="onboarding-content-languages-help"
          {...(disabled !== undefined ? { disabled } : {})}
          value={shown}
          normalize={normalizeLanguage}
          describeRejected={rejectedLanguages}
          onValueChange={(next) => {
            latest.current = next;
            setDraft({ base: committed, items: next, sent: draft.sent });
            // A chip removed without focusing the field gets no blur to commit it. A
            // blur also lands here, then commits itself: defer, and skip if it did.
            if (!isFocused(EDITOR_ID)) {
              queueMicrotask(() => {
                if (latest.current === next) commit(next);
              });
            }
          }}
          onCommit={() => commit(latest.current ?? shown)}
        />
      ) : null}
    </div>
  );
}

function ThemeStep({
  settings,
  disabled,
  onChange,
}: {
  settings: ThemeSettings;
  disabled?: boolean;
  onChange: (next: ThemeSettings) => void;
}) {
  const { t } = useLingui();
  const previewDark = resolveEffectiveDark(settings);

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 id="onboarding-step-theme" className="type-title text-foreground">
          {t({ id: 'setup.themeTitle', message: `Choose your look` })}
        </h1>
        <p className="type-body text-muted-foreground">
          {t({
            id: 'setup.themeHelp',
            message: `Pick a theme preset and appearance. You can customize further in Theme settings.`,
          })}
        </p>
      </header>

      <section className="flex flex-col gap-3" aria-labelledby="onboarding-appearance-heading">
        <h2 id="onboarding-appearance-heading" className="type-heading text-foreground">
          {t({ id: 'settings.appearance', message: `Appearance` })}
        </h2>
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="onboarding-dark-mode">
              {t({ id: 'setup.dark', message: `Dark appearance` })}
            </Label>
            <p className="type-body text-muted-foreground">
              {t({ id: 'setup.darkHelp', message: `Use dark surfaces for low-glare reading.` })}
            </p>
          </div>
          <Switch
            id="onboarding-dark-mode"
            checked={settings.dark}
            disabled={disabled}
            aria-label={t({ id: 'setup.dark', message: `Dark appearance` })}
            onCheckedChange={(dark) => onChange({ ...settings, dark })}
          />
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="onboarding-presets-heading">
        <h2 id="onboarding-presets-heading" className="type-heading text-foreground">
          {t({ id: 'setup.preset', message: `Theme preset` })}
        </h2>
        {/* Two columns from the phone up: one preview per row filled a 390px screen per
            preset and pushed the footer four screens down. */}
        <div
          className="grid grid-cols-2 gap-3 sm:gap-4"
          aria-label={t({ id: 'setup.presets', message: `Theme presets` })}
        >
          {ONBOARDING_THEME_PRESET_IDS.map((presetId) => {
            const preset = getThemePreset(presetId);
            const name = preset.name;
            const selected = settings.themeId === presetId;
            const preview = toThemePreviewDefinitionForPreset(presetId, previewDark);

            return (
              <ThemeOption
                key={presetId}
                selected={selected}
                disabled={disabled}
                label={t({
                  id: 'setup.selectPreset',
                  comment: 'Accessible name of a theme preset tile; name is the preset name.',
                  message: `Select ${name} theme`,
                })}
                onSelect={() => onChange({ ...settings, themeId: presetId })}
              >
                <ThemePreview theme={preview} />
                {/* Spans: the tile is a `<button>`, which allows only phrasing content. */}
                <span className="block w-full px-1">
                  <span className="block text-sm font-medium text-foreground">{preset.name}</span>
                  <span className="block text-sm text-muted-foreground">{preset.description}</span>
                </span>
              </ThemeOption>
            );
          })}
        </div>
      </section>
    </>
  );
}

function SettingsSelectField({
  id,
  label,
  value,
  disabled = false,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  disabled?: boolean;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} aria-label={label}>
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

function ReadingStep({
  settings,
  disabled,
  onChange,
}: {
  settings: ReaderSettings;
  disabled?: boolean;
  onChange: (patch: Partial<ReaderSettings>) => void;
}) {
  const { t } = useLingui();

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 id="onboarding-step-reading" className="type-title text-foreground">
          {t({ id: 'setup.reading', message: `Reading defaults` })}
        </h1>
        <p className="type-body text-muted-foreground">
          {t({
            id: 'setup.readingHelp',
            message: `Set the default direction and page layout. Per-title overrides remain available in the reader.`,
          })}
        </p>
      </header>

      <div className="flex flex-col gap-6">
        <SettingsSelectField
          id="onboarding-reading-mode"
          label={t({ id: 'setup.direction', message: `Reading direction` })}
          value={settings.readingMode}
          disabled={disabled === true}
          options={[
            {
              value: 'auto',
              label: t({ id: 'setup.mode.auto', message: `Auto (detect per title)` }),
            },
            { value: 'ltr', label: t({ id: 'setup.mode.ltr', message: `Left to right` }) },
            { value: 'rtl', label: t({ id: 'setup.mode.rtl', message: `Right to left (manga)` }) },
            {
              value: 'vertical',
              label: t({ id: 'setup.mode.vertical', message: `Vertical (webtoon)` }),
            },
          ]}
          onChange={(value) => onChange({ readingMode: value as ReaderSettings['readingMode'] })}
        />

        <SettingsSelectField
          id="onboarding-page-layout"
          label={t({ id: 'setup.layout', message: `Page layout` })}
          value={settings.pageLayout}
          disabled={disabled === true}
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
      </div>
    </>
  );
}

function PreferencesStep({
  settings,
  disabled,
  installedSources,
  onChange,
}: {
  settings: AppSettings;
  disabled?: boolean;
  installedSources:
    | readonly {
        readonly id: string;
        readonly name: string;
        readonly languages: readonly string[];
      }[]
    | undefined;
  onChange: (next: AppSettings) => void;
}) {
  const { t } = useLingui();
  const noMatchSources = (installedSources ?? []).flatMap((source) => {
    const resolution = resolveContentSelection({
      app: settings.contentLanguages,
      declaredLanguages: source.languages,
    });
    return resolution.noMatch ? [{ label: source.name, available: resolution.available }] : [];
  });

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 id="onboarding-step-preferences" className="type-title text-foreground">
          {t({ id: 'setup.languageTitle', message: `Language and content` })}
        </h1>
        <p className="type-body text-muted-foreground">
          {t({
            id: 'setup.languageHelp',
            message: `Tune localization and mature content visibility for search and provider results.`,
          })}
        </p>
      </header>

      <section className="flex flex-col gap-4" aria-labelledby="onboarding-language-heading">
        <h2 id="onboarding-language-heading" className="type-heading text-foreground">
          {t({ id: 'setup.language', message: `Language` })}
        </h2>
        <SettingsSelectField
          id="onboarding-locale"
          label={t({ id: 'setup.appLanguage', message: `App language` })}
          value={settings.locale}
          disabled={disabled === true}
          options={useLocaleOptions(settings.locale)}
          onChange={(value) => onChange({ ...settings, locale: value })}
        />

        <div className="flex flex-col gap-2">
          <Label id="onboarding-content-languages-label">
            {t({ id: 'setup.preferred', message: `Preferred content languages` })}
          </Label>
          <ContentLanguagesField
            selection={settings.contentLanguages}
            disabled={disabled}
            onChange={(contentLanguages) => onChange({ ...settings, contentLanguages })}
          />
          <p id="onboarding-content-languages-help" className="type-body text-muted-foreground">
            {t({
              id: 'setup.codes',
              message: `Language codes separated by commas, for example en, ja, es.`,
            })}
          </p>
          {noMatchSources.length > 0 ? (
            <ContentSelectionNoMatchAlert
              testId="onboarding-content-no-match"
              context="onboarding"
              sources={noMatchSources}
            />
          ) : null}
        </div>
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="onboarding-content-heading">
        <h2 id="onboarding-content-heading" className="type-heading text-foreground">
          {t({ id: 'setup.content', message: `Content` })}
        </h2>
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="onboarding-explicit-content">
              {t({ id: 'setup.allow', message: `Allow explicit content` })}
            </Label>
            <p className="type-body text-muted-foreground">
              {t({
                id: 'setup.allowHelp',
                message: `When disabled, mature results are filtered from search and discovery.`,
              })}
            </p>
          </div>
          <Switch
            id="onboarding-explicit-content"
            checked={settings.explicitContent}
            // Ignore repeat activation during a save without dropping keyboard focus.
            aria-disabled={disabled}
            aria-label={t({ id: 'setup.allow', message: `Allow explicit content` })}
            onCheckedChange={(explicitContent) => {
              if (!disabled) onChange({ ...settings, explicitContent });
            }}
          />
        </div>
      </section>
    </>
  );
}

function ProviderStep({ onInstallProvider }: { onInstallProvider: () => void }) {
  const { t } = useLingui();

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 id="onboarding-step-provider" className="type-title text-foreground">
          {t({ id: 'setup.firstProvider', message: `Add your first provider` })}
        </h1>
        <p className="type-body text-muted-foreground">
          {t({
            id: 'setup.providersHelp',
            message: `Providers supply catalog search and chapter sources. Install one now or finish setup and add providers later from Extensions.`,
          })}
        </p>
      </header>

      <section
        className="flex flex-col items-start gap-4"
        aria-labelledby="onboarding-review-heading"
      >
        <h2 id="onboarding-review-heading" className="type-heading text-foreground">
          {t({ id: 'setup.review', message: `Review before installing` })}
        </h2>
        <p className="type-body text-muted-foreground">
          {t({
            id: 'setup.reviewHelp',
            message: `You will review what a provider can access before anything is installed.`,
          })}
        </p>
        <Button type="button" variant="outline" onClick={onInstallProvider}>
          {t({ id: 'setup.install', message: `Open provider install` })}
        </Button>
      </section>
    </>
  );
}

function OnboardingStepNav({
  currentStep,
  progress,
}: {
  readonly currentStep: OnboardingStepId | undefined;
  readonly progress: ReturnType<typeof getOnboardingProgress> | undefined;
}) {
  const { t } = useLingui();
  const STEP_LABELS: Record<OnboardingStepId, string> = {
    welcome: t({ id: 'setup.welcome', message: `Welcome` }),
    theme: t({ id: 'setup.theme', message: `Theme` }),
    reading: t({ id: 'setup.reading', message: `Reading defaults` }),
    preferences: t({ id: 'setup.preferences', message: `Language & content` }),
    provider: t({ id: 'setup.provider', message: `Install a provider` }),
  };

  return (
    <nav aria-label={t({ id: 'setup.steps', message: `Onboarding steps` })}>
      <p className="text-xs text-muted-foreground sm:hidden">
        {progress === undefined
          ? t({ id: 'setup.setup', message: `Setup` })
          : t({ id: 'setup.progress', message: `Step ${progress.current} of ${progress.total}` })}
      </p>
      <ol className="type-body hidden gap-x-3 whitespace-nowrap sm:flex">
        {ONBOARDING_STEP_IDS.map((step) => (
          <li
            key={step}
            aria-current={step === currentStep ? 'step' : undefined}
            className={
              step === currentStep ? 'font-medium text-foreground' : 'text-muted-foreground'
            }
          >
            {STEP_LABELS[step]}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Which way the current step was entered (proposal m17), owned by the navigation handlers. */
type StepEnterDirection = 'forward' | 'back' | 'none';

function OnboardingFrame({
  step,
  direction = 'none',
  sectionRef,
  progress,
  skip,
  back,
  actions,
  children,
}: {
  step: OnboardingStepId;
  direction?: StepEnterDirection;
  sectionRef: RefObject<HTMLElement | null>;
  progress?: ReturnType<typeof getOnboardingProgress>;
  skip: ReactNode;
  back?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}) {
  const { t } = useLingui();
  // Direction-aware step enter (proposal m17, CSS on the keyed section below):
  // a forward step arrives from the inline-end, back from the inline-start
  // (the logical tw-animate utilities, so RTL mirrors correctly). The fade
  // starts at .5 opacity, so no frame is blank, and the footer and progress
  // stay anchored because only the keyed content moves. (Not GSAP: a tween on
  // this subtree starves the token field's blur commit under synthetic typing.)
  const stepEnterClass =
    direction === 'forward'
      ? // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses tw-animate utilities.
        'animate-in fade-in-50 slide-in-from-end-2 motion-reduce:animate-none'
      : direction === 'back'
        ? // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses tw-animate utilities.
          'animate-in fade-in-50 slide-in-from-start-2 motion-reduce:animate-none'
        : // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses tw-animate utilities.
          'animate-in fade-in-50 motion-reduce:animate-none';

  return (
    // The shell's main stays the page scroller: the in-flow notices must scroll
    // away and the column's top fade must keep working on a phone. The footer is
    // a sibling after the step content, so it can never paint over it; the
    // container fills the viewport so a short step still ends at the bottom.
    <PageContainer variant="read" className="flex min-h-full flex-col">
      <section
        ref={sectionRef}
        aria-label={t({ id: 'setup.title', message: `Onboarding` })}
        className="flex w-full max-w-2xl flex-1 flex-col"
      >
        <div className="mb-8 flex shrink-0 flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <OnboardingStepNav
              currentStep={progress === undefined ? undefined : step}
              progress={progress}
            />
            {skip}
          </div>
          {progress === undefined ? null : (
            <Progress
              value={(progress.current / progress.total) * 100}
              size="sm"
              aria-label={t({ id: 'setup.progressbar', message: `Onboarding progress` })}
              getValueLabel={() =>
                t({
                  id: 'setup.progress',
                  message: `Step ${progress.current} of ${progress.total}`,
                })
              }
            />
          )}
        </div>

        {/* Replace the step in the same commit as its heading: the new step
            starts at the top and never fades in from blank or double-paints. */}
        <div
          key={step}
          data-onboarding-step-content
          className={cn(
            'flex flex-col gap-6 pb-8 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
            stepEnterClass,
          )}
        >
          {children}
        </div>

        <footer
          data-no-bottom-fade
          className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background py-4"
        >
          {back}
          <span aria-hidden="true" className="flex items-center gap-1.5">
            {ONBOARDING_STEP_IDS.map((dotStep) => (
              <span
                key={dotStep}
                className={
                  dotStep === step
                    ? 'size-2 rounded-full bg-primary'
                    : 'size-2 rounded-full bg-border'
                }
              />
            ))}
          </span>
          <div className="flex flex-wrap justify-end gap-2">{actions}</div>
        </footer>
      </section>
    </PageContainer>
  );
}

export function OnboardingPage(props: OnboardingPageProps) {
  return (
    <LocaleScope>
      <LocalizedOnboardingPage {...props} />
    </LocaleScope>
  );
}

function LocalizedOnboardingPage({
  state,
  themeSettings,
  appSettings,
  readerSettings,
  installedSources,
  isLoading,
  isError,
  isSaving = false,
  onThemeChange,
  onAppSettingsChange,
  onReaderSettingsChange,
  onSkip,
  onBack,
  onNext,
  onInstallProvider,
  onFinish,
}: OnboardingPageProps) {
  const { t } = useLingui();

  const sectionRef = useRef<HTMLElement>(null);
  // The step-enter direction is recorded by the navigation handlers themselves
  // (Next/Back are the only in-flow step transitions; dots and the header list
  // are not controls), so it survives into the render that commits the new
  // step. Deriving it from the step prop during render loses it: a sync
  // re-render before commit would already read as the new step.
  const [enterDirection, setEnterDirection] = useStateReducer(
    (_previous: StepEnterDirection, next: StepEnterDirection) => next,
    'none' as StepEnterDirection,
  );
  // A step swap must show the new heading at the top instead of leaving the
  // page scrolled to the previous step's end; the shell owns the scroller.
  const keepStepAtTop = () => {
    const section = sectionRef.current;
    // jsdom (unit tests) does not implement scrolling; the browser shell does.
    if (section !== null && 'scrollIntoView' in section) {
      section.scrollIntoView({ block: 'start' });
    }
  };
  const goNext = () => {
    setEnterDirection('forward');
    keepStepAtTop();
    onNext();
  };
  const goBack = () => {
    setEnterDirection('back');
    keepStepAtTop();
    onBack();
  };

  if (isLoading) {
    return (
      <OnboardingFrame
        step="welcome"
        direction={enterDirection}
        sectionRef={sectionRef}
        skip={
          <Button type="button" variant="ghost" disabled>
            {t({ id: 'setup.skip', message: `Skip setup` })}
          </Button>
        }
        actions={
          <Button type="button" className="min-h-11" disabled>
            {t({ id: 'setup.next', message: `Continue` })}
          </Button>
        }
      >
        <WelcomeStep />
      </OnboardingFrame>
    );
  }

  if (
    isError ||
    state === undefined ||
    themeSettings === undefined ||
    appSettings === undefined ||
    readerSettings === undefined
  ) {
    return (
      <PageContainer variant="read">
        <section
          aria-label={t({ id: 'setup.title', message: `Onboarding` })}
          className="w-full max-w-2xl"
        >
          <ErrorState
            title={t({ id: 'setup.error', message: `Could not load onboarding` })}
            message={t({
              id: 'setup.retry',
              message: `Local setup data failed to load. Try again in a moment.`,
            })}
          />
        </section>
      </PageContainer>
    );
  }

  const progress = getOnboardingProgress(state);
  const isFirstStep = state.currentStep === ONBOARDING_STEP_IDS[0];
  const isLastStep = state.currentStep === 'provider';

  return (
    <OnboardingFrame
      step={state.currentStep}
      direction={enterDirection}
      sectionRef={sectionRef}
      progress={progress}
      skip={
        !isOnboardingFinished(state) && (
          <Button type="button" variant="ghost" disabled={isSaving} onClick={onSkip}>
            {t({ id: 'setup.skip', message: `Skip setup` })}
          </Button>
        )
      }
      back={
        !isFirstStep && (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            disabled={isSaving}
            onClick={goBack}
          >
            {t({ id: 'setup.back', message: `Back` })}
          </Button>
        )
      }
      actions={
        isLastStep ? (
          <>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              disabled={isSaving}
              onClick={onFinish}
            >
              {t({ id: 'setup.finish', message: `Finish without provider` })}
            </Button>
            <Button
              type="button"
              className="min-h-11"
              disabled={isSaving}
              onClick={onInstallProvider}
            >
              {t({ id: 'setup.provider', message: `Install a provider` })}
            </Button>
          </>
        ) : (
          <Button type="button" className="min-h-11" disabled={isSaving} onClick={goNext}>
            {t({ id: 'setup.next', message: `Continue` })}
          </Button>
        )
      }
    >
      {state.currentStep === 'welcome' ? <WelcomeStep /> : null}
      {state.currentStep === 'theme' ? (
        <ThemeStep settings={themeSettings} disabled={isSaving} onChange={onThemeChange} />
      ) : null}
      {state.currentStep === 'reading' ? (
        <ReadingStep
          settings={readerSettings}
          disabled={isSaving}
          onChange={onReaderSettingsChange}
        />
      ) : null}
      {state.currentStep === 'preferences' ? (
        <PreferencesStep
          settings={appSettings}
          disabled={isSaving}
          installedSources={installedSources}
          onChange={onAppSettingsChange}
        />
      ) : null}
      {state.currentStep === 'provider' ? (
        <ProviderStep onInstallProvider={onInstallProvider} />
      ) : null}
    </OnboardingFrame>
  );
}
