import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useLocaleOptions } from '@/i18n/options';
import { useRef, type ReactNode } from 'react';
import {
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
  SettingRow,
  type SaveState,
  Switch,
  useStateReducer,
} from '@app/design-system';
import { SaveStatus, Select } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';
import {
  MAX_IMAGE_CACHE_LIMIT_BYTES,
  MIN_IMAGE_CACHE_LIMIT_BYTES,
  type AppSettings,
  type ContentSelection,
} from '@app/shared';
import { bytesToMegabytes, formatCacheBytes, megabytesToBytes } from '@app/cache';
import type { PlatformDnsState } from '@app/platform';
import { ContentLanguagesPicker } from '@/components/ContentLanguagesPicker';
import { contentSelectionToDraft, type ContentLanguagesDraft } from '@/lib/content-languages.js';
import { DnsSettingsSection } from './DnsSettingsSection.js';

export interface AppSettingsPageProps {
  readonly settings: AppSettings | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetryLoad?: () => void;
  readonly onRetryCacheSave?: (settings: AppSettings) => void;
  /** Save feedback for the instant (toggle/select) commits; absent renders no status. */
  readonly saveState?: SaveState;
  readonly onRetrySave?: () => void;
  readonly dnsSaveError?: boolean;
  readonly cacheUsageBytes?: number;
  onChange: (next: AppSettings, field?: 'cache' | 'dns') => void;
  /** Pointer-up or blur: commit a coalesced edit without waiting for the quiet window. */
  onInteractionEnd?: () => void;
  cacheSaveError?: boolean;
  dnsEnabled?: boolean;
  dnsState?: PlatformDnsState | undefined;
  dnsSaving?: boolean;
  /** The Sync section, composed by the route so this page stays presentational. */
  syncSection?: ReactNode;
}

function SettingToggleRow({
  id,
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
  status,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  status?: ReactNode;
}) {
  return (
    <SettingRow label={label} description={description} status={status} as="li">
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onCheckedChange={onCheckedChange}
      />
    </SettingRow>
  );
}

/** The shared save feedback for instant commits; renders nothing until the route reports a state. */
function ToggleSaveStatus({
  saveState,
  onRetry,
}: {
  saveState: SaveState | undefined;
  onRetry?: () => void;
}) {
  if (saveState === undefined) return null;
  return (
    <SaveStatus
      state={saveState}
      {...(saveState === 'error' && onRetry !== undefined ? { onRetry } : {})}
    />
  );
}

const EDITOR_ID = 'content-languages';

interface LanguagesDraftState {
  /** The saved selection this draft was made against, as a stable key. */
  readonly base: string;
  /** The uncommitted edit, or null to show the saved selection. */
  readonly draft: ContentLanguagesDraft | null;
}

/**
 * The shared content-language picker, drafted here: a chip or mode change edits the draft;
 * the picker commits on a mode switch, closing the combobox, or leaving the field, and an
 * empty `only` list never commits (it shows its inline error and the saved list stays).
 * The choice is one atomic value, `all` or this explicit list; a provider override or a
 * temporary search filter is applied on top, never written back here.
 */
function ContentLanguagesField({
  selection,
  onChange,
  onInteractionEnd,
}: {
  selection: ContentSelection;
  onChange: (next: ContentSelection) => void;
  onInteractionEnd: (() => void) | undefined;
}) {
  const saved = contentSelectionToDraft(selection);
  const savedKey = saved.kind === 'all' ? 'all' : `only:${saved.tags.join(',')}`;
  const [state, setState] = useStateReducer(
    (_previous: LanguagesDraftState, next: LanguagesDraftState) => next,
    { base: savedKey, draft: null },
  );
  if (state.base !== savedKey) setState({ base: savedKey, draft: null });
  // The picker commits on close, chip blur and input blur in one gesture: send a value once.
  const sentKey = useRef<string | null>(null);
  const shown = state.base === savedKey && state.draft !== null ? state.draft : saved;

  return (
    <ContentLanguagesPicker
      value={shown}
      idPrefix={EDITOR_ID}
      flat
      onValueChange={(draft) => {
        sentKey.current = null;
        setState({ base: savedKey, draft });
      }}
      onCommit={(next) => {
        const nextKey = next.kind === 'all' ? 'all' : `only:${next.tags.join(',')}`;
        if (nextKey !== savedKey && nextKey !== sentKey.current) {
          sentKey.current = nextKey;
          onChange(next.kind === 'all' ? { kind: 'all' } : { kind: 'only', tags: next.tags });
          onInteractionEnd?.();
        }
      }}
    />
  );
}

function CacheLimitField({
  bytes,
  onChange,
  onInteractionEnd,
  saveError,
}: {
  bytes: number;
  onChange: (bytes: number) => void;
  onInteractionEnd: (() => void) | undefined;
  saveError: boolean;
}) {
  const { t } = useLingui();

  const [draft, setDraft] = useStateReducer(
    (_previous: string | null, next: string | null) => next,
    null,
  );
  const value = draft ?? String(bytesToMegabytes(bytes));
  const number = value.trim() === '' ? NaN : Number(value);
  const nextBytes = megabytesToBytes(number);
  const invalid =
    !Number.isFinite(number) ||
    nextBytes < MIN_IMAGE_CACHE_LIMIT_BYTES ||
    nextBytes > MAX_IMAGE_CACHE_LIMIT_BYTES;
  const message = invalid
    ? t({ id: 'settings.invalidLimit', message: `Enter a cache limit between 50 and 10,240 MiB.` })
    : saveError
      ? t({
          id: 'settings.saveError',
          message: `Could not save the local cache limit. Check storage and change the value or blur the field to retry.`,
        })
      : null;
  return (
    <>
      <Input
        id="image-cache-limit"
        type="number"
        min={50}
        max={10240}
        step={50}
        value={value}
        aria-invalid={message !== null}
        aria-describedby={message ? 'image-cache-limit-error' : undefined}
        onBlur={() => {
          if (!invalid && saveError) onChange(nextBytes);
          onInteractionEnd?.();
        }}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          const parsed = next.trim() === '' ? NaN : Number(next);
          const candidate = megabytesToBytes(parsed);
          if (
            !Number.isFinite(parsed) ||
            candidate < MIN_IMAGE_CACHE_LIMIT_BYTES ||
            candidate > MAX_IMAGE_CACHE_LIMIT_BYTES
          ) {
            return;
          }
          onChange(candidate);
        }}
      />
      {message && (
        <p id="image-cache-limit-error" className="text-sm text-destructive" role="alert">
          {message}
        </p>
      )}
    </>
  );
}

export function AppSettingsPage(props: AppSettingsPageProps) {
  return (
    <LocaleScope>
      <LocalizedAppSettingsPage {...props} />
    </LocaleScope>
  );
}

function LocalizedAppSettingsPage({
  settings,
  isLoading,
  isError,
  cacheUsageBytes,
  onChange,
  onInteractionEnd,
  cacheSaveError = false,
  dnsEnabled = false,
  dnsState,
  dnsSaving = false,
  dnsSaveError = false,
  syncSection,
  onRetryLoad,
  onRetryCacheSave,
  saveState,
  onRetrySave,
}: AppSettingsPageProps) {
  const { t } = useLingui();
  const localeOptions = useLocaleOptions(settings?.locale);
  const [lastEditedControl, setLastEditedControl] = useStateReducer(
    (_previous: string | null, next: string | null) => next,
    null,
  );
  const APP_SETTINGS_HEADER = {
    title: t({ id: 'settings.title', message: `App settings` }),
    description: t({
      id: 'settings.description',
      message: `Global preferences for content, performance, and localization.`,
    }),
  } as const;

  if (isLoading) {
    return (
      <PageContainer variant="read" columns={3}>
        <section
          aria-label={t({ id: 'settings.title', message: `App settings` })}
          className="flex flex-col gap-4"
        >
          <PageHeader {...APP_SETTINGS_HEADER} />
          <LoadingState type="sections" count={4} />
        </section>
      </PageContainer>
    );
  }

  if (isError || settings === undefined) {
    return (
      <PageContainer variant="read">
        <section aria-label={t({ id: 'settings.title', message: `App settings` })}>
          <ErrorState
            title={t({ id: 'settings.loadError', message: `Could not load app settings` })}
            message={t({
              id: 'settings.retry',
              message: `Local settings failed to load. Try again in a moment.`,
            })}
            {...(onRetryLoad !== undefined ? { onRetry: onRetryLoad } : {})}
          />
        </section>
      </PageContainer>
    );
  }

  const limit = formatCacheBytes(settings.imageCacheLimitBytes);
  const used = cacheUsageBytes === undefined ? '' : formatCacheBytes(cacheUsageBytes);
  const update = (patch: Partial<AppSettings>) => {
    onChange({ ...settings, ...patch });
  };
  const commit = (controlKey: string, patch: Partial<AppSettings>) => {
    setLastEditedControl(controlKey);
    update(patch);
    onInteractionEnd?.();
  };
  // Scope instant save feedback to the control the user just changed so toggling one row
  // does not flash "Saved" and reflow all six settings rows simultaneously.
  const statusFor = (controlKey: string) => {
    const active =
      lastEditedControl === controlKey || (lastEditedControl === null && saveState === 'error');
    return (
      <ToggleSaveStatus
        saveState={active ? saveState : saveState === undefined ? undefined : 'idle'}
        {...(onRetrySave !== undefined ? { onRetry: onRetrySave } : {})}
      />
    );
  };

  return (
    <PageContainer variant="read" columns={3}>
      <section
        aria-label={t({ id: 'settings.title', message: `App settings` })}
        className="flex flex-col gap-4"
      >
        <PageHeader {...APP_SETTINGS_HEADER} />

        <PageColumns>
          <PageColumn>
            <SettingsSection title={t({ id: 'settings.appearance', message: `Appearance` })}>
              <DividedList>
                <SettingToggleRow
                  id="reduce-motion"
                  label={t({ id: 'settings.motion', message: `Motion` })}
                  description={
                    settings.reduceMotion
                      ? t({ id: 'settings.reducedMotion', message: `Reduced motion` })
                      : t({ id: 'settings.fullMotion', message: `Full motion` })
                  }
                  checked={settings.reduceMotion}
                  onCheckedChange={(reduceMotion) => commit('reduceMotion', { reduceMotion })}
                  status={statusFor('reduceMotion')}
                />
                <SettingToggleRow
                  id="reduce-transparency"
                  label={t({ id: 'settings.transparency', message: `Transparency` })}
                  description={
                    settings.reduceTransparency
                      ? t({ id: 'settings.reducedTransparency', message: `Reduced transparency` })
                      : t({ id: 'settings.fullTransparency', message: `Full transparency` })
                  }
                  checked={settings.reduceTransparency}
                  onCheckedChange={(reduceTransparency) =>
                    commit('reduceTransparency', { reduceTransparency })
                  }
                  status={statusFor('reduceTransparency')}
                />
              </DividedList>
            </SettingsSection>

            <SettingsSection title={t({ id: 'settings.accessibility', message: `Accessibility` })}>
              <DividedList>
                <SettingToggleRow
                  id="suspend-character-shortcuts"
                  label={t({
                    id: 'settings.singleKeyShortcuts',
                    message: `Suspend single-key shortcuts`,
                  })}
                  description={t({
                    id: 'settings.singleKeyShortcutsHelp',
                    message: `Turn off shortcuts that use a single character, such as /, ?, G then L, and reader letter keys. Shortcuts with Ctrl or Command still work.`,
                  })}
                  checked={settings.suspendCharacterShortcuts}
                  onCheckedChange={(suspendCharacterShortcuts) =>
                    commit('suspendCharacterShortcuts', { suspendCharacterShortcuts })
                  }
                  status={statusFor('suspendCharacterShortcuts')}
                />
              </DividedList>
            </SettingsSection>
          </PageColumn>
          <PageColumn>
            <SettingsSection title={t({ id: 'settings.content', message: `Content` })}>
              <DividedList>
                <DividedRow layout="form">
                  <Label id="content-languages-label">
                    {t({ id: 'settings.contentLanguages', message: `Content languages` })}
                  </Label>
                  <ContentLanguagesField
                    selection={settings.contentLanguages}
                    onChange={(contentLanguages) => update({ contentLanguages })}
                    onInteractionEnd={onInteractionEnd}
                  />
                  <p className="text-sm text-muted-foreground">
                    {t({
                      id: 'settings.contentLanguagesHelp',
                      message: `Which chapter translations to show. A shop can override this, and a search filter applies only to that search.`,
                    })}
                  </p>
                </DividedRow>

                <SettingToggleRow
                  id="explicit-content"
                  label={t({ id: 'settings.explicit', message: `Explicit content` })}
                  description={t({
                    id: 'settings.explicitHelp',
                    message: `Allow mature series in search and browse results.`,
                  })}
                  checked={settings.explicitContent}
                  onCheckedChange={(explicitContent) =>
                    commit('explicitContent', { explicitContent })
                  }
                  status={statusFor('explicitContent')}
                />
                <SettingToggleRow
                  id="provider-errors"
                  label={t({ id: 'settings.errors', message: `Show shop errors in search` })}
                  description={t({
                    id: 'settings.errorsHelp',
                    message: `Surface shop failures in search results instead of hiding them silently.`,
                  })}
                  checked={settings.showProviderErrors}
                  onCheckedChange={(showProviderErrors) =>
                    commit('showProviderErrors', { showProviderErrors })
                  }
                  status={statusFor('showProviderErrors')}
                />
              </DividedList>
            </SettingsSection>

            {syncSection ?? null}
          </PageColumn>
          <PageColumn>
            <SettingsSection title={t({ id: 'settings.storage', message: `Storage` })}>
              <DividedList>
                <SettingRow
                  as="li"
                  label={t({ id: 'settings.limit', message: `Local cache limit` })}
                  description={
                    t({
                      id: 'settings.cacheHelp',
                      message: `Covers and reader pages are stored locally and reused on later visits. Downloads are never removed automatically, even when the limit is reached. Limit: ${limit}`,
                    }) +
                    (cacheUsageBytes !== undefined
                      ? t({ id: 'settings.used', message: ` · Used: ${used}` })
                      : '')
                  }
                  status={
                    <SaveStatus
                      state={cacheSaveError ? 'error' : 'idle'}
                      {...(cacheSaveError && onRetryCacheSave !== undefined
                        ? { onRetry: () => onRetryCacheSave(settings) }
                        : {})}
                    />
                  }
                  invalid={cacheSaveError}
                >
                  <CacheLimitField
                    bytes={settings.imageCacheLimitBytes}
                    onChange={(imageCacheLimitBytes) =>
                      onChange({ ...settings, imageCacheLimitBytes }, 'cache')
                    }
                    onInteractionEnd={onInteractionEnd}
                    saveError={cacheSaveError}
                  />
                </SettingRow>
              </DividedList>
            </SettingsSection>

            {dnsEnabled ? (
              <DnsSettingsSection
                key={`${settings.dnsResolver}:${settings.dnsCustomUrl}`}
                saved={settings}
                state={dnsState}
                saving={dnsSaving}
                saveError={dnsSaveError}
                onRetryApply={() => {
                  onChange(
                    {
                      ...settings,
                      dnsResolver: settings.dnsResolver,
                      dnsCustomUrl: settings.dnsCustomUrl,
                    },
                    'dns',
                  );
                  onInteractionEnd?.();
                }}
                onApply={(next) => {
                  onChange({ ...settings, ...next }, 'dns');
                  onInteractionEnd?.();
                }}
              />
            ) : null}

            <SettingsSection title={t({ id: 'settings.localization', message: `Localization` })}>
              <DividedList>
                <SettingRow
                  as="li"
                  label={t({ id: 'settings.locale', message: `Locale` })}
                  status={statusFor('locale')}
                >
                  <Select
                    value={settings.locale}
                    onValueChange={(value) => commit('locale', { locale: value })}
                  >
                    <SelectTrigger
                      id="locale"
                      aria-label={t({ id: 'settings.locale', message: `Locale` })}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {localeOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </SettingRow>
              </DividedList>
            </SettingsSection>
          </PageColumn>
        </PageColumns>
      </section>
    </PageContainer>
  );
}
