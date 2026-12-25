import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { i18n } from '@/i18n/runtime';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Button,
  DividedList,
  DividedRow,
  Input,
  Label,
  LoadingState,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  Slider,
  Switch,
} from '@app/design-system';
import { Select } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';
import { useReducedMotion } from '@app/design-system/motion';
import {
  resolveReaderPresentation,
  type ReaderPresentation,
  type ReaderResolutionContext,
} from '@app/reader/core';
import {
  KEYBOARD_SHORTCUT_ACTIONS,
  READER_SETTING_PRESENTATION,
  defaultKeyboardShortcuts,
  findKeyboardShortcutConflict,
  formatKeyboardShortcut,
  isModifierOnlyShortcutKey,
  isReservedShortcutKey,
  type KeyboardShortcut,
  type KeyboardShortcutAction,
  type ReaderSettings,
  type ReaderSettingsOverride,
} from '@app/shared';
import { useState, type ReactNode } from 'react';
import { recordedHotkeyToKeyboardShortcut, useHotkeyRecorder } from '@/lib/hotkeys';
import {
  KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS,
  READER_SETTING_DESCRIPTION_DESCRIPTORS,
  READER_SETTING_LABEL_DESCRIPTORS,
} from '../reader-vocabulary.js';
import {
  READER_CONTROLS,
  choiceLabel,
  formatReaderSetting,
  type ReaderControl,
} from './reader-setting-controls.js';

export interface ReaderSettingsPageProps {
  readonly settings: ReaderSettings | undefined;
  readonly globalSettings?: ReaderSettings | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetryLoad?: () => void;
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

/** Section keys match `READER_SETTING_PRESENTATION[key].section`; titles are catalog messages. */
const SECTIONS = [
  [
    'Reading',
    msg({ id: 'readerSettings.section.reading', message: `Reading` }),
    msg({
      id: 'readerSettings.section.readingHelp',
      message: `Direction, page layout, and spread alignment.`,
    }),
  ],
  [
    'Navigation',
    msg({ id: 'readerSettings.section.navigation', message: `Navigation` }),
    msg({
      id: 'readerSettings.section.navigationHelp',
      message: `Tap zones, scroll wheel, and keyboard shortcuts.`,
    }),
  ],
  [
    'Display',
    msg({ id: 'readerSettings.section.display', message: `Display` }),
    msg({
      id: 'readerSettings.section.displayHelp',
      message: `Page fit, background, strip width, and page numbers.`,
    }),
  ],
  [
    'Behavior',
    msg({ id: 'readerSettings.section.behavior', message: `Behavior` }),
    msg({
      id: 'readerSettings.section.behaviorHelp',
      message: `Reader controls, transitions, screen, and fullscreen.`,
    }),
  ],
  [
    'Performance',
    msg({ id: 'readerSettings.section.performance', message: `Performance` }),
    msg({
      id: 'readerSettings.section.performanceHelp',
      message: `Preloading, memory, and network use.`,
    }),
  ],
  [
    'Advanced',
    msg({ id: 'readerSettings.section.advanced', message: `Advanced` }),
    msg({
      id: 'readerSettings.section.advancedHelp',
      message: `Less common rendering, gesture, and diagnostic options.`,
    }),
  ],
] as const;
/** What each column holds on a wide page: the short sections together, in reading order. */
const SECTION_COLUMNS = [SECTIONS.slice(0, 2), SECTIONS.slice(2, 3), SECTIONS.slice(3)];

type SettingKey = Extract<keyof ReaderSettings, string>;
const SETTING_KEYS = Object.keys(READER_SETTING_PRESENTATION).filter((key): key is SettingKey =>
  Object.hasOwn(READER_SETTING_PRESENTATION, key),
);

interface KeyboardShortcutsEditorProps {
  settings: ReaderSettings;
  onChange: (patch: Partial<ReaderSettings>) => void;
  onCommit?: (() => void) | undefined;
}

export function KeyboardShortcutsEditor(props: KeyboardShortcutsEditorProps) {
  return (
    <LocaleScope>
      <LocalizedKeyboardShortcutsEditor {...props} />
    </LocaleScope>
  );
}

interface ShortcutRowProps {
  readonly action: KeyboardShortcutAction;
  readonly actionLabel: string;
  readonly binding: KeyboardShortcut | undefined;
  readonly validateCandidate: (candidate: KeyboardShortcut) => boolean | string;
  readonly onSave: (candidate: KeyboardShortcut) => void;
  readonly onError: (message: string | null) => void;
}

function ShortcutRow({
  action,
  actionLabel,
  binding,
  validateCandidate,
  onSave,
  onError,
}: ShortcutRowProps) {
  const { t } = useLingui();
  // TanStack's recorder owns the window keydown listener while this row is
  // armed: it pauses other app hotkeys, cancels on Escape/Tab (leaving Tab to
  // move focus), ignores modifier-only/dead/IME/repeat presses, and records a
  // single chord (maxSteps 1, so no sequences). Starting another row cancels
  // this recorder. Validation keeps recording active on reserved or
  // conflicting keys, as the old capture did.
  const recorder = useHotkeyRecorder({
    maxSteps: 1,
    validate: (_hotkey, context) =>
      validateCandidate(recordedHotkeyToKeyboardShortcut(context.parsedChord, action)),
    onRecord: (_hotkey, context) => {
      onSave(recordedHotkeyToKeyboardShortcut(context.parsedChord, action));
    },
    onReject: (rejection) => {
      if (rejection.message !== undefined) onError(rejection.message);
    },
    onCancel: () => onError(null),
    onClear: () => onError(null),
  });
  const isCapturing = recorder.isRecording;

  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm">{actionLabel}</span>
      <Button
        variant={isCapturing ? 'default' : 'outline'}
        size="sm"
        aria-label={t({
          id: 'readerSettings.shortcuts.change',
          message: `Change shortcut for ${actionLabel}`,
        })}
        aria-pressed={isCapturing}
        onClick={() => {
          if (isCapturing) {
            recorder.cancelRecording();
            return;
          }
          onError(null);
          recorder.startRecording();
        }}
        data-testid={`shortcut-${action}`}
      >
        {isCapturing
          ? t({ id: 'readerSettings.shortcuts.press', message: `Press keys…` })
          : binding
            ? formatKeyboardShortcut(binding)
            : t({ id: 'readerSettings.shortcuts.unset', message: `Not set` })}
      </Button>
    </div>
  );
}

function LocalizedKeyboardShortcutsEditor({
  settings,
  onChange,
  onCommit,
}: KeyboardShortcutsEditorProps) {
  const { t, i18n } = useLingui();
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

  const validateCandidate = (candidate: KeyboardShortcut): boolean | string => {
    if (isModifierOnlyShortcutKey(candidate.key)) return false;
    if (isReservedShortcutKey(candidate.key)) {
      const key = candidate.key;
      return t({
        id: 'readerSettings.shortcuts.reserved',
        message: `${key} is reserved by the reader.`,
      });
    }
    const conflict = findKeyboardShortcutConflict(bindings, candidate);
    if (conflict !== undefined) {
      const shortcut = formatKeyboardShortcut(candidate);
      const action = i18n._(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS[conflict.action]);
      return t({
        id: 'readerSettings.shortcuts.conflict',
        message: `${shortcut} is already used for ${action}.`,
      });
    }
    return true;
  };

  const saveCandidate = (candidate: KeyboardShortcut) => {
    setError(null);
    const next = bindings.some((shortcut) => shortcut.action === candidate.action)
      ? bindings.map((shortcut) => (shortcut.action === candidate.action ? candidate : shortcut))
      : [...bindings, candidate];
    saveBindings(next);
  };

  return (
    <div className="grid gap-3" data-testid="keyboard-shortcut-editor">
      <div className="grid gap-2">
        {KEYBOARD_SHORTCUT_ACTIONS.map((action) => (
          <ShortcutRow
            key={action}
            action={action}
            actionLabel={i18n._(KEYBOARD_SHORTCUT_ACTION_DESCRIPTORS[action])}
            binding={bindingFor(action)}
            validateCandidate={validateCandidate}
            onSave={saveCandidate}
            onError={setError}
          />
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        {t({
          id: 'readerSettings.shortcuts.help',
          message: `Press Change, then the key combination. Escape still closes the reader and Tab still moves focus.`,
        })}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button variant="ghost" size="sm" className="w-fit" onClick={() => saveBindings([])}>
        {t({ id: 'readerSettings.shortcuts.reset', message: `Reset to defaults` })}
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
  const { t } = useLingui();
  return (
    <PageHeader
      title={t({ id: 'readerSettings.title', message: `Reader settings` })}
      description={
        titleScoped
          ? t({
              id: 'readerSettings.titleHelp',
              message: `Reading mode, layout, gestures, and display preferences for this title.`,
            })
          : t({
              id: 'readerSettings.globalHelp',
              message: `Default reading mode, layout, gestures, and display preferences.`,
            })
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
                ? t({ id: 'readerSettings.resetting', message: `Resetting…` })
                : titleScoped
                  ? t({ id: 'readerSettings.resetTitle', message: `Reset title settings` })
                  : t({ id: 'readerSettings.resetGlobal', message: `Reset global settings` })}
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
  const { t } = useLingui();
  return (
    <p className="text-sm text-muted-foreground">
      {titleScoped
        ? t({ id: 'readerSettings.noteTitle', message: `Changes here apply only to this title.` })
        : t({
            id: 'readerSettings.noteGlobal',
            message: `Changes here update defaults without editing title overrides.`,
          })}{' '}
      {chapterContext === undefined
        ? t({
            id: 'readerSettings.noteNoChapter',
            message: `Open More settings from a chapter to see how its pages affect Auto.`,
          })
        : t({
            id: 'readerSettings.noteChapter',
            message: `Effective values are for the chapter you opened.`,
          })}
    </p>
  );
}

const MODE_SOURCE_LABELS = {
  title: msg({ id: 'readerSettings.source.title', message: `title override` }),
  pageShape: msg({ id: 'readerSettings.source.pageShape', message: `page shape` }),
  metadata: msg({ id: 'readerSettings.source.metadata', message: `provider tags` }),
  global: msg({ id: 'readerSettings.source.global', message: `global default` }),
  fallback: msg({ id: 'readerSettings.source.fallback', message: `fallback` }),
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
    if ((appliesWhen === 'paged' || appliesWhen === 'spread') && strip)
      return i18n._(msg({ id: 'readerSettings.unusedStrip', message: `Not used in Strip` }));
    if (appliesWhen === 'strip' && !strip)
      return i18n._(
        msg({ id: 'readerSettings.unusedPaged', message: `Not used in paged reading` }),
      );
    if (appliesWhen === 'spread' && presentation.pageLayout === 'single')
      return i18n._(msg({ id: 'readerSettings.unusedSingle', message: `Not used in Single page` }));
  }
  const perChapter = () =>
    i18n._(msg({ id: 'readerSettings.perChapter', message: `Determined per chapter` }));
  switch (key) {
    case 'readingMode': {
      if (!presentation) return perChapter();
      const mode = formatReaderSetting(key, presentation.readingMode);
      const source = i18n._(MODE_SOURCE_LABELS[presentation.readingModeSource]);
      return i18n._(
        msg({
          id: 'readerSettings.modeWithSource',
          comment: 'Effective reading mode, then why it was chosen (title override, page shape…).',
          message: `${mode} (${source})`,
        }),
      );
    }
    case 'pageLayout':
    case 'fitMode':
      return presentation
        ? formatReaderSetting(key, presentation[key])
        : settings[key] === 'auto'
          ? perChapter()
          : formatReaderSetting(key, settings[key]);
    case 'preloadAhead':
    case 'preloadBehind':
      return settings.dataSaver
        ? i18n._(msg({ id: 'readerSettings.saverPages', message: `0 pages (Data saver)` }))
        : formatReaderSetting(key, settings[key]);
    case 'prefetchBudgetBytes':
      return settings.dataSaver
        ? i18n._(msg({ id: 'readerSettings.saverOff', message: `Off (Data saver)` }))
        : formatReaderSetting(key, settings[key]);
    case 'pageTransition':
      return reducedMotion
        ? i18n._(msg({ id: 'readerSettings.reducedMotion', message: `None (reduced motion)` }))
        : formatReaderSetting(key, settings[key]);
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
  const { i18n } = useLingui();
  const label = i18n._(READER_SETTING_LABEL_DESCRIPTORS[setting]);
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
      const { min, max, step, format } = control;
      return (
        <Slider
          id={id}
          label={label}
          value={Number(value)}
          min={setting === 'maxZoom' ? settings.minZoom : min}
          max={setting === 'minZoom' ? settings.maxZoom : max}
          step={step}
          aria-describedby={descriptionId}
          format={format}
          onValueCommit={onCommit}
          onValueChange={(next) => update(next, false)}
        />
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
                    {choiceLabel(text)}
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
  const { t, i18n } = useLingui();
  const label = i18n._(READER_SETTING_LABEL_DESCRIPTORS[setting]);
  return (
    <fieldset>
      <legend className="sr-only">
        {t({ id: 'readerSettings.values', message: `${label} values` })}
      </legend>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <div>
          <dt className="inline">
            {t({ id: 'readerSettings.storedGlobal', message: `Stored global:` })}{' '}
          </dt>
          <dd className="inline">{formatReaderSetting(setting, global)}</dd>
        </div>
        <div>
          <dt className="inline">
            {t({ id: 'readerSettings.override', message: `Title override:` })}{' '}
          </dt>
          <dd className="inline">
            {override === undefined
              ? t({ id: 'readerSettings.inherits', message: `Inherits global` })
              : formatReaderSetting(setting, override)}
          </dd>
        </div>
        <div>
          <dt className="inline">
            {t({ id: 'readerSettings.effective', message: `Effective:` })}{' '}
          </dt>
          <dd className="inline">{effective}</dd>
        </div>
      </dl>
    </fieldset>
  );
}

export function ReaderSettingsPage(props: ReaderSettingsPageProps) {
  return (
    <LocaleScope>
      <LocalizedReaderSettingsPage {...props} />
    </LocaleScope>
  );
}

function LocalizedReaderSettingsPage({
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
  onRetryLoad,
}: ReaderSettingsPageProps) {
  const { t, i18n: active } = useLingui();
  const reducedMotion = useReducedMotion();
  const pageLabel = t({ id: 'readerSettings.title', message: `Reader settings` });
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
      <PageContainer variant="read" columns={3}>
        <section aria-label={pageLabel} className="flex flex-col gap-4">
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
        <section aria-label={pageLabel}>
          <ErrorState
            title={t({ id: 'readerSettings.loadError', message: `Could not load reader settings` })}
            message={t({
              id: 'readerSettings.loadErrorHelp',
              message: `Local reader preferences failed to load. Try again in a moment.`,
            })}
            {...(onRetryLoad !== undefined ? { onRetry: onRetryLoad } : {})}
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
    <PageContainer variant="read" columns={3}>
      <section aria-label={pageLabel} className="flex flex-col gap-4">
        {header}
        <ReaderSettingsNote titleScoped={titleScoped} chapterContext={chapterContext} />
        <PageColumns>
          {SECTION_COLUMNS.map((sections) => (
            <PageColumn key={sections[0]?.[0]}>
              {sections.map(([section, title, description]) => (
                <SettingsSection
                  key={section}
                  title={active._(title)}
                  description={active._(description)}
                  collapsed={section === 'Advanced'}
                >
                  <DividedList>
                    {SETTING_KEYS.filter((key) => {
                      const meta = READER_SETTING_PRESENTATION[key];
                      return meta.section === section && (meta.scope === 'both' || titleScoped);
                    }).map((key) => (
                      <DividedRow key={key} layout="form">
                        <SettingControl
                          setting={key}
                          settings={settings}
                          presentation={presentation}
                          onChange={onChange}
                          onCommit={onInteractionEnd}
                        />
                        {titleScoped ? (
                          <SettingValues
                            setting={key}
                            global={global[key]}
                            override={overrides?.[key]}
                            effective={effectiveDisplay(key, settings, presentation, reducedMotion)}
                          />
                        ) : null}
                        <p
                          id={`reader-setting-${key}-description`}
                          className="text-sm text-muted-foreground"
                        >
                          {active._(READER_SETTING_DESCRIPTION_DESCRIPTORS[key])}
                        </p>
                      </DividedRow>
                    ))}
                  </DividedList>
                </SettingsSection>
              ))}
            </PageColumn>
          ))}
        </PageColumns>
      </section>
    </PageContainer>
  );
}
