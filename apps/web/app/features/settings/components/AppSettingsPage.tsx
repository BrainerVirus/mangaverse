import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { useLocaleOptions, useRejectedLanguages } from '@/i18n/options';
import { useRef, type ReactNode } from 'react';
import {
  DividedList,
  DividedRow,
  Input,
  Label,
  LoadingState,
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
import { SaveStatus, TokenInput, Select } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';
import {
  MAX_IMAGE_CACHE_LIMIT_BYTES,
  MIN_IMAGE_CACHE_LIMIT_BYTES,
  normalizeLanguageTag,
  type AppSettings,
  type ContentSelection,
} from '@app/shared';
import { bytesToMegabytes, formatCacheBytes, megabytesToBytes } from '@app/cache';
import type { PlatformDnsState } from '@app/platform';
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

/** A single canonical language code (`en`, `es-419`), or null so the field announces it. */
function normalizeLanguage(fragment: string): string | null {
  return normalizeLanguageTag(fragment) ?? null;
}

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
 * Chips are a draft until blur or Enter: a typed separator makes a chip but does
 * not save, so typing never churns the settings write. Removing a chip commits
 * with the next blur or Enter. An empty list reverts to the saved one.
 *
 * The choice itself is one atomic value: `all`, or this explicit list. A
 * provider override or a temporary search filter is applied on top, never
 * written back here.
 */
function ContentLanguagesField({
  labelId,
  selection,
  onChange,
  onInteractionEnd,
}: {
  labelId: string;
  selection: ContentSelection;
  onChange: (next: ContentSelection) => void;
  onInteractionEnd: (() => void) | undefined;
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
    } else if (next.join(', ') !== committed) {
      setDraft({ base: committed, items: next, sent: next.join(', ') });
      onChange({ kind: 'only', tags: next });
    }
    onInteractionEnd?.();
  };

  return (
    <div className="grid gap-3">
      <Select
        value={selection.kind}
        onValueChange={(kind) => {
          if (kind === selection.kind) return;
          onChange(kind === 'all' ? { kind: 'all' } : { kind: 'only', tags: ['en'] });
          onInteractionEnd?.();
        }}
      >
        <SelectTrigger
          id="content-language-mode"
          aria-label={t({ id: 'settings.contentScope', message: `Content language scope` })}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="only">
              {t({ id: 'settings.contentScopeOnly', message: `Selected languages` })}
            </SelectItem>
            <SelectItem value="all">
              {t({ id: 'settings.contentScopeAll', message: `All languages` })}
            </SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      {selection.kind === 'only' ? (
        <TokenInput
          id={EDITOR_ID}
          aria-labelledby={labelId}
          placeholder="en, ja"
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
  const APP_SETTINGS_HEADER = {
    title: t({ id: 'settings.title', message: `App settings` }),
    description: t({
      id: 'settings.description',
      message: `Global preferences for content, performance, and localization.`,
    }),
  } as const;

  if (isLoading) {
    return (
      <PageContainer variant="read">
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
  const commit = (patch: Partial<AppSettings>) => {
    update(patch);
    onInteractionEnd?.();
  };
  // Instant commits share the route write's feedback: each row announces the same save.
  const toggleStatus = (
    <ToggleSaveStatus
      saveState={saveState}
      {...(onRetrySave !== undefined ? { onRetry: onRetrySave } : {})}
    />
  );

  return (
    <PageContainer variant="read">
      <section
        aria-label={t({ id: 'settings.title', message: `App settings` })}
        className="flex flex-col gap-4"
      >
        <PageHeader {...APP_SETTINGS_HEADER} />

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
              onCheckedChange={(reduceMotion) => commit({ reduceMotion })}
              status={toggleStatus}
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
              onCheckedChange={(reduceTransparency) => commit({ reduceTransparency })}
              status={toggleStatus}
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
              onCheckedChange={(suspendCharacterShortcuts) => commit({ suspendCharacterShortcuts })}
              status={toggleStatus}
            />
          </DividedList>
        </SettingsSection>

        <SettingsSection title={t({ id: 'settings.content', message: `Content` })}>
          <DividedList>
            <DividedRow layout="form">
              <Label id="content-languages-label">
                {t({ id: 'settings.contentLanguages', message: `Content languages` })}
              </Label>
              <ContentLanguagesField
                labelId="content-languages-label"
                selection={settings.contentLanguages}
                onChange={(contentLanguages) => update({ contentLanguages })}
                onInteractionEnd={onInteractionEnd}
              />
              <p className="text-sm text-muted-foreground">
                {t({
                  id: 'settings.contentLanguagesHelp',
                  message: `Which chapter translations to show. A provider can override this, and a search filter applies only to that search.`,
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
              onCheckedChange={(explicitContent) => commit({ explicitContent })}
              status={toggleStatus}
            />
            <SettingToggleRow
              id="provider-errors"
              label={t({ id: 'settings.errors', message: `Show provider errors in search` })}
              description={t({
                id: 'settings.errorsHelp',
                message: `Surface provider failures in search results instead of hiding them silently.`,
              })}
              checked={settings.showProviderErrors}
              onCheckedChange={(showProviderErrors) => commit({ showProviderErrors })}
              status={toggleStatus}
            />
          </DividedList>
        </SettingsSection>

        {syncSection ?? null}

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
              status={toggleStatus}
            >
              <Select value={settings.locale} onValueChange={(value) => commit({ locale: value })}>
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
      </section>
    </PageContainer>
  );
}
