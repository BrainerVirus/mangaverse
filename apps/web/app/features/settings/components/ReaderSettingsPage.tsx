import {
  Button,
  ErrorState,
  Input,
  Label,
  LoadingState,
  PageContainer,
  PageHeader,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  Slider,
  Switch,
} from '@app/design-system';
import { useReducedMotion } from '@app/design-system/motion';
import {
  resolveReaderPresentation,
  type ReaderPresentation,
  type ReaderResolutionContext,
} from '@app/reader/core';
import {
  KEYBOARD_SHORTCUT_ACTION_LABELS,
  KEYBOARD_SHORTCUT_ACTIONS,
  READER_SETTING_PRESENTATION,
  defaultKeyboardShortcuts,
  findKeyboardShortcutConflict,
  formatKeyboardShortcut,
  isReservedShortcutKey,
  normalizeKeyboardShortcut,
  type KeyboardShortcut,
  type KeyboardShortcutAction,
  type ReaderSettings,
  type ReaderSettingsOverride,
} from '@app/shared';
import { useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import {
  READER_CONTROLS,
  formatReaderSetting,
  type ReaderControl,
} from './reader-setting-controls.js';

export interface ReaderSettingsPageProps {
  readonly settings: ReaderSettings | undefined;
  readonly globalSettings?: ReaderSettings | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onChange: (patch: Partial<ReaderSettings>) => void;
  /** Pointer-up or blur: commit a coalesced edit without waiting for the quiet window. */
  readonly onInteractionEnd?: () => void;
  readonly onResetGlobal?: () => void;
  readonly isResettingGlobal?: boolean;
  /** Present when the page edits one title's overrides instead of the global defaults. */
  readonly titleScope?: {
    readonly overrides?: ReaderSettingsOverride;
    readonly onReset: () => void;
    readonly isResetting?: boolean;
  };
  /** Loaded only when arriving from a specific chapter of the selected title. */
  readonly chapterContext?: ReaderResolutionContext;
  readonly returnLink?: ReactNode;
}

const SECTIONS = [
  ['Reading', 'Direction, page layout, and spread alignment.'],
  ['Navigation', 'Tap zones, scroll wheel, and keyboard shortcuts.'],
  ['Display', 'Page fit, background, strip width, and page numbers.'],
  ['Behavior', 'Reader controls, transitions, screen, and fullscreen.'],
  ['Performance', 'Preloading, memory, and network use.'],
  ['Advanced', 'Less common rendering, gesture, and diagnostic options.'],
] as const;

type SettingKey = Extract<keyof ReaderSettings, string>;
const SETTING_KEYS = Object.keys(READER_SETTING_PRESENTATION).filter((key): key is SettingKey =>
  Object.hasOwn(READER_SETTING_PRESENTATION, key),
);

function modifierNames(event: {
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}): NonNullable<KeyboardShortcut['modifiers']> {
  return [
    ...(event.ctrlKey ? (['Control'] as const) : []),
    ...(event.altKey ? (['Alt'] as const) : []),
    ...(event.shiftKey ? (['Shift'] as const) : []),
    ...(event.metaKey ? (['Meta'] as const) : []),
  ];
}

export function KeyboardShortcutsEditor({
  settings,
  onChange,
  onCommit,
}: {
  settings: ReaderSettings;
  onChange: (patch: Partial<ReaderSettings>) => void;
  onCommit?: (() => void) | undefined;
}) {
  const [capturing, setCapturing] = useState<KeyboardShortcutAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An empty saved list means "use the defaults", including direction-aware
  // arrows; editing materializes them so the saved list is exactly what is shown.
  const bindings =
    settings.keyboardShortcuts.length > 0
      ? settings.keyboardShortcuts
      : defaultKeyboardShortcuts(settings.readingMode, settings.navigationDirection);

  const bindingFor = (action: KeyboardShortcutAction): KeyboardShortcut | undefined =>
    bindings.find((shortcut) => shortcut.action === action);

  const saveBindings = (next: readonly KeyboardShortcut[]) => {
    onChange({ keyboardShortcuts: next });
    onCommit?.();
  };

  const capture = (action: KeyboardShortcutAction, event: ReactKeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setCapturing(null);
      setError(null);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (isReservedShortcutKey(event.key)) {
      setError(`${event.key} is reserved by the reader.`);
      return;
    }
    const candidate = normalizeKeyboardShortcut({
      action,
      key: event.key,
      modifiers: modifierNames(event),
    });
    const conflict = findKeyboardShortcutConflict(bindings, candidate);
    if (conflict !== undefined) {
      setError(
        `${formatKeyboardShortcut(candidate)} is already used for ${KEYBOARD_SHORTCUT_ACTION_LABELS[conflict.action]}.`,
      );
      return;
    }
    const next = bindings.some((shortcut) => shortcut.action === action)
      ? bindings.map((shortcut) => (shortcut.action === action ? candidate : shortcut))
      : [...bindings, candidate];
    saveBindings(next);
    setCapturing(null);
    setError(null);
  };

  return (
    <div className="grid gap-3" data-testid="keyboard-shortcut-editor">
      <div className="grid gap-2">
        {KEYBOARD_SHORTCUT_ACTIONS.map((action) => {
          const binding = bindingFor(action);
          const isCapturing = capturing === action;
          return (
            <div key={action} className="flex items-center justify-between gap-4">
              <span className="text-sm">{KEYBOARD_SHORTCUT_ACTION_LABELS[action]}</span>
              <Button
                variant={isCapturing ? 'default' : 'outline'}
                size="sm"
                aria-label={`Change shortcut for ${KEYBOARD_SHORTCUT_ACTION_LABELS[action]}`}
                aria-pressed={isCapturing}
                onClick={() => {
                  setCapturing(isCapturing ? null : action);
                  setError(null);
                }}
                onKeyDown={(event) => {
                  if (isCapturing) capture(action, event);
                }}
                data-testid={`shortcut-${action}`}
              >
                {isCapturing
                  ? 'Press keys…'
                  : binding
                    ? formatKeyboardShortcut(binding)
                    : 'Not set'}
              </Button>
            </div>
          );
        })}
      </div>
      <p className="text-sm text-muted-foreground">
        Press Change, then the key combination. Escape still closes the reader and Tab still moves
        focus.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button variant="ghost" size="sm" className="w-fit" onClick={() => saveBindings([])}>
        Reset to defaults
      </Button>
    </div>
  );
}

function ReaderSettingsHeader({
  titleScoped,
  onReset,
  isResetting,
  returnLink,
}: {
  readonly titleScoped: boolean;
  readonly onReset: (() => void) | undefined;
  readonly isResetting: boolean;
  readonly returnLink: ReactNode;
}) {
  return (
    <PageHeader
      title="Reader settings"
      description={
        titleScoped
          ? 'Reading mode, layout, gestures, and display preferences for this title.'
          : 'Default reading mode, layout, gestures, and display preferences.'
      }
      actions={
        <>
          {returnLink}
          {onReset ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isResetting}
              onClick={onReset}
            >
              {isResetting
                ? 'Resetting…'
                : titleScoped
                  ? 'Reset title settings'
                  : 'Reset global settings'}
            </Button>
          ) : null}
        </>
      }
    />
  );
}

function ReaderSettingsNote({
  titleScoped,
  chapterContext,
}: {
  readonly titleScoped: boolean;
  readonly chapterContext: ReaderSettingsPageProps['chapterContext'];
}) {
  return (
    <p className="text-sm text-muted-foreground">
      {titleScoped
        ? 'Changes here apply only to this title.'
        : 'Changes here update defaults without editing title overrides.'}
      {chapterContext === undefined
        ? ' Open More settings from a chapter to see how its pages affect Auto.'
        : ' Effective values are for the chapter you opened.'}
    </p>
  );
}

const MODE_SOURCE_LABELS = {
  title: 'title override',
  pageShape: 'page shape',
  metadata: 'provider tags',
  global: 'global default',
  fallback: 'fallback',
} as const;

function effectiveDisplay(
  key: SettingKey,
  settings: ReaderSettings,
  presentation: ReaderPresentation | undefined,
  reducedMotion: boolean,
): string {
  const { appliesWhen } = READER_SETTING_PRESENTATION[key];
  const strip = presentation?.readingMode === 'vertical';
  if (presentation !== undefined) {
    if ((appliesWhen === 'paged' || appliesWhen === 'spread') && strip) return 'Not used in Strip';
    if (appliesWhen === 'strip' && !strip) return 'Not used in paged reading';
    if (appliesWhen === 'spread' && presentation.pageLayout === 'single')
      return 'Not used in Single page';
  }
  switch (key) {
    case 'readingMode':
      return presentation
        ? `${formatReaderSetting(key, presentation.readingMode)} (${MODE_SOURCE_LABELS[presentation.readingModeSource]})`
        : 'Determined per chapter';
    case 'pageLayout':
    case 'fitMode':
      return presentation
        ? formatReaderSetting(key, presentation[key])
        : settings[key] === 'auto'
          ? 'Determined per chapter'
          : formatReaderSetting(key, settings[key]);
    case 'preloadAhead':
    case 'preloadBehind':
      return settings.dataSaver ? '0 pages (Data saver)' : formatReaderSetting(key, settings[key]);
    case 'prefetchBudgetBytes':
      return settings.dataSaver ? 'Off (Data saver)' : formatReaderSetting(key, settings[key]);
    case 'pageTransition':
      return reducedMotion ? 'None (reduced motion)' : formatReaderSetting(key, settings[key]);
    default:
      return formatReaderSetting(key, settings[key]);
  }
}

function SettingControl({
  setting,
  settings,
  presentation,
  onChange,
  onCommit,
}: {
  readonly setting: SettingKey;
  readonly settings: ReaderSettings;
  readonly presentation: ReaderPresentation | undefined;
  readonly onChange: (patch: Partial<ReaderSettings>) => void;
  readonly onCommit?: (() => void) | undefined;
}) {
  const { label } = READER_SETTING_PRESENTATION[setting];
  const value = settings[setting];
  const id = `reader-setting-${setting}`;
  const descriptionId = `${id}-description`;
  const update = (next: ReaderSettings[SettingKey], discrete: boolean) => {
    onChange({ [setting]: next });
    if (discrete) onCommit?.();
  };
  if (setting === 'keyboardShortcuts') {
    return (
      <>
        <h3 className="type-label">{label}</h3>
        <KeyboardShortcutsEditor
          settings={
            presentation ? { ...settings, readingMode: presentation.readingMode } : settings
          }
          onChange={onChange}
          onCommit={onCommit}
        />
      </>
    );
  }
  const control: ReaderControl = READER_CONTROLS[setting];
  switch (control.kind) {
    case 'toggle':
      return (
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor={id}>{label}</Label>
          <Switch
            id={id}
            aria-label={label}
            aria-describedby={descriptionId}
            checked={value === true}
            onCheckedChange={(checked) => update(checked, true)}
          />
        </div>
      );
    case 'color':
      return (
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor={id}>{label}</Label>
          <Input
            id={id}
            aria-describedby={descriptionId}
            type="color"
            value={String(value)}
            onBlur={onCommit}
            onChange={(event) => update(event.target.value, false)}
          />
        </div>
      );
    case 'slider': {
      const { min, max, step } = control;
      const display = formatReaderSetting(setting, value);
      return (
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor={id}>{label}</Label>
            <span aria-hidden className="text-sm tabular-nums text-muted-foreground">
              {display}
            </span>
          </div>
          <Slider
            id={id}
            value={Number(value)}
            min={setting === 'maxZoom' ? settings.minZoom : min}
            max={setting === 'minZoom' ? settings.maxZoom : max}
            step={step}
            aria-describedby={descriptionId}
            aria-valuetext={display}
            onPointerUp={onCommit}
            onBlur={onCommit}
            onChange={(event) => update(Number(event.target.value), false)}
          />
        </div>
      );
    }
    case 'select': {
      const choices = control.options;
      const hasChoice = choices.some(([choice]) => choice === value);
      return (
        <div className="grid gap-2">
          <Label htmlFor={id}>{label}</Label>
          <Select
            value={String(value)}
            onValueChange={(selected) => {
              const choice = choices.find(([candidate]) => String(candidate) === selected);
              if (choice) update(choice[0], true);
            }}
          >
            <SelectTrigger id={id} aria-label={label} aria-describedby={descriptionId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {choices.map(([choice, text]) => (
                  <SelectItem key={choice} value={String(choice)}>
                    {text}
                  </SelectItem>
                ))}
                {!hasChoice ? (
                  <SelectItem value={String(value)} disabled>
                    {formatReaderSetting(setting, value)}
                  </SelectItem>
                ) : null}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      );
    }
    default:
      return null;
  }
}

function SettingValues({
  setting,
  global,
  override,
  effective,
}: {
  readonly setting: SettingKey;
  readonly global: ReaderSettings[SettingKey];
  readonly override: ReaderSettings[SettingKey] | undefined;
  readonly effective: string;
}) {
  return (
    <fieldset>
      <legend className="sr-only">{READER_SETTING_PRESENTATION[setting].label} values</legend>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <div>
          <dt className="inline">Stored global: </dt>
          <dd className="inline">{formatReaderSetting(setting, global)}</dd>
        </div>
        <div>
          <dt className="inline">Title override: </dt>
          <dd className="inline">
            {override === undefined ? 'Inherits global' : formatReaderSetting(setting, override)}
          </dd>
        </div>
        <div>
          <dt className="inline">Effective: </dt>
          <dd className="inline">{effective}</dd>
        </div>
      </dl>
    </fieldset>
  );
}

export function ReaderSettingsPage({
  settings,
  globalSettings,
  isLoading,
  isError,
  onChange,
  onInteractionEnd,
  onResetGlobal,
  isResettingGlobal = false,
  titleScope,
  chapterContext,
  returnLink,
}: ReaderSettingsPageProps) {
  const reducedMotion = useReducedMotion();
  const titleScoped = titleScope !== undefined;
  const header = (
    <ReaderSettingsHeader
      titleScoped={titleScoped}
      onReset={titleScoped ? titleScope.onReset : onResetGlobal}
      isResetting={titleScoped ? titleScope.isResetting === true : isResettingGlobal}
      returnLink={returnLink}
    />
  );
  if (isLoading) {
    return (
      <PageContainer variant="read">
        <section aria-label="Reader settings" className="flex flex-col gap-6">
          {header}
          <ReaderSettingsNote titleScoped={titleScoped} chapterContext={chapterContext} />
          <LoadingState type="sections" count={4} />
        </section>
      </PageContainer>
    );
  }
  if (isError || settings === undefined) {
    return (
      <PageContainer variant="read">
        <section aria-label="Reader settings">
          <ErrorState
            title="Could not load reader settings"
            message="Local reader preferences failed to load. Try again in a moment."
          />
        </section>
      </PageContainer>
    );
  }

  const global = globalSettings ?? settings;
  const overrides = titleScope?.overrides;
  // A concrete title mode is effective even without a chapter; every other
  // mode must be resolved in a chapter so we do not invent page-shape evidence.
  const hasTitleMode = overrides?.readingMode !== undefined && overrides.readingMode !== 'auto';
  const presentation =
    chapterContext !== undefined || hasTitleMode
      ? resolveReaderPresentation({
          ...chapterContext,
          settings,
          globalSettings: global,
          titleOverrides: overrides,
        })
      : undefined;
  return (
    <PageContainer variant="read">
      <section aria-label="Reader settings" className="flex flex-col gap-6">
        {header}
        <ReaderSettingsNote titleScoped={titleScoped} chapterContext={chapterContext} />
        {SECTIONS.map(([section, description]) => (
          <SettingsSection
            key={section}
            title={section}
            description={description}
            collapsed={section === 'Advanced'}
          >
            <div className="grid gap-5">
              {SETTING_KEYS.filter((key) => {
                const meta = READER_SETTING_PRESENTATION[key];
                return meta.section === section && (meta.scope === 'both' || titleScoped);
              }).map((key) => (
                <div key={key} className="grid gap-2">
                  <SettingControl
                    setting={key}
                    settings={settings}
                    presentation={presentation}
                    onChange={onChange}
                    onCommit={onInteractionEnd}
                  />
                  <p
                    id={`reader-setting-${key}-description`}
                    className="text-sm text-muted-foreground"
                  >
                    {READER_SETTING_PRESENTATION[key].description}
                  </p>
                  {titleScoped ? (
                    <SettingValues
                      setting={key}
                      global={global[key]}
                      override={overrides?.[key]}
                      effective={effectiveDisplay(key, settings, presentation, reducedMotion)}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          </SettingsSection>
        ))}
      </section>
    </PageContainer>
  );
}
