import { useRef, type ReactNode } from 'react';
import {
  DividedList,
  DividedRow,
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
  Switch,
  TokenInput,
  useStateReducer,
} from '@app/design-system';
import {
  MAX_IMAGE_CACHE_LIMIT_BYTES,
  MIN_IMAGE_CACHE_LIMIT_BYTES,
  type AppSettings,
} from '@app/shared';
import { bytesToMegabytes, formatCacheBytes, megabytesToBytes } from '@app/cache';
import type { PlatformDnsState } from '@app/platform';
import { DnsSettingsSection } from './DnsSettingsSection.js';

export interface AppSettingsPageProps {
  readonly settings: AppSettings | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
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

const LOCALE_OPTIONS = [
  { value: 'system', label: 'System default' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Spanish' },
  { value: 'pt-BR', label: 'Portuguese (Brazil)' },
  { value: 'ja', label: 'Japanese' },
] as const;

function SettingToggleRow({
  id,
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <DividedRow className="items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        <p id={`${id}-description`} className="text-sm text-muted-foreground">
          {description}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        aria-label={label}
        aria-describedby={`${id}-description`}
        onCheckedChange={onCheckedChange}
      />
    </DividedRow>
  );
}

const LANGUAGE_PATTERN = /^[a-z]{2}(-[A-Z]{2})?$/;

/** A language code like `en` or `pt-BR`, or null so the field announces it. */
function normalizeLanguage(fragment: string): string | null {
  const code = fragment.trim();
  return LANGUAGE_PATTERN.test(code) ? code : null;
}

function describeRejectedLanguages(fragments: readonly string[]): string {
  return `Not language codes, not added: ${fragments.join(', ')}. Use codes like en or pt-BR.`;
}

const EDITOR_ID = 'preferred-languages';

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
 */
function PreferredLanguagesField({
  labelId,
  languages,
  onChange,
  onInteractionEnd,
}: {
  labelId: string;
  languages: readonly string[];
  onChange: (next: readonly string[]) => void;
  onInteractionEnd: (() => void) | undefined;
}) {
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
  const shown = draft.base === committed && draft.items !== null ? draft.items : languages;
  // The editor reports its chips and then commits in one event, before a re-render.
  const latest = useRef<readonly string[] | null>(null);

  const commit = (next: readonly string[]) => {
    latest.current = null;
    if (next.length === 0) {
      setDraft({ base: committed, items: null, sent: draft.sent });
    } else if (next.join(', ') !== committed) {
      setDraft({ base: committed, items: next, sent: next.join(', ') });
      onChange(next);
    }
    onInteractionEnd?.();
  };

  return (
    <TokenInput
      id={EDITOR_ID}
      aria-labelledby={labelId}
      placeholder="en, ja"
      value={shown}
      normalize={normalizeLanguage}
      describeRejected={describeRejectedLanguages}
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
    ? 'Enter a cache limit between 50 and 10,240 MiB.'
    : saveError
      ? 'Could not save the local cache limit. Check storage and change the value or blur the field to retry.'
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

const APP_SETTINGS_HEADER = {
  title: 'App settings',
  description: 'Global preferences for content, performance, and localization.',
} as const;

export function AppSettingsPage({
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
  syncSection,
}: AppSettingsPageProps) {
  if (isLoading) {
    return (
      <PageContainer variant="read">
        <section aria-label="App settings" className="flex flex-col gap-4">
          <PageHeader {...APP_SETTINGS_HEADER} />
          <LoadingState type="sections" count={4} />
        </section>
      </PageContainer>
    );
  }

  if (isError || settings === undefined) {
    return (
      <PageContainer variant="read">
        <section aria-label="App settings">
          <ErrorState
            title="Could not load app settings"
            message="Local settings failed to load. Try again in a moment."
          />
        </section>
      </PageContainer>
    );
  }

  const update = (patch: Partial<AppSettings>) => {
    onChange({ ...settings, ...patch });
  };
  const commit = (patch: Partial<AppSettings>) => {
    update(patch);
    onInteractionEnd?.();
  };

  return (
    <PageContainer variant="read">
      <section aria-label="App settings" className="flex flex-col gap-4">
        <PageHeader {...APP_SETTINGS_HEADER} />

        <SettingsSection
          title="Appearance"
          description="Adjust motion and transparency across the app."
        >
          <DividedList>
            <SettingToggleRow
              id="reduce-motion"
              label="Motion"
              description={settings.reduceMotion ? 'Reduced motion' : 'Full motion'}
              checked={settings.reduceMotion}
              onCheckedChange={(reduceMotion) => commit({ reduceMotion })}
            />
            <SettingToggleRow
              id="reduce-transparency"
              label="Transparency"
              description={
                settings.reduceTransparency ? 'Reduced transparency' : 'Full transparency'
              }
              checked={settings.reduceTransparency}
              onCheckedChange={(reduceTransparency) => commit({ reduceTransparency })}
            />
          </DividedList>
        </SettingsSection>

        <SettingsSection
          title="Content"
          description="Control what the app shows in search, browse, and recommendations."
        >
          <DividedList>
            <SettingToggleRow
              id="explicit-content"
              label="Explicit content"
              description="Allow mature series in search and browse results."
              checked={settings.explicitContent}
              onCheckedChange={(explicitContent) => commit({ explicitContent })}
            />
            <SettingToggleRow
              id="provider-errors"
              label="Show provider errors in search"
              description="Surface provider failures in search results instead of hiding them silently."
              checked={settings.showProviderErrors}
              onCheckedChange={(showProviderErrors) => commit({ showProviderErrors })}
            />
          </DividedList>
        </SettingsSection>

        {syncSection ?? null}

        <SettingsSection title="Storage" description="How much page data stays on this device.">
          <div className="grid gap-2">
            <Label htmlFor="image-cache-limit">Local cache limit</Label>
            <CacheLimitField
              bytes={settings.imageCacheLimitBytes}
              onChange={(imageCacheLimitBytes) =>
                onChange({ ...settings, imageCacheLimitBytes }, 'cache')
              }
              onInteractionEnd={onInteractionEnd}
              saveError={cacheSaveError}
            />
            <p className="text-sm text-muted-foreground">
              Covers and reader pages are stored locally and reused on later visits. Downloads are
              never removed automatically, even when the limit is reached. Limit:{' '}
              {formatCacheBytes(settings.imageCacheLimitBytes)}
              {cacheUsageBytes !== undefined
                ? ` · Used: ${formatCacheBytes(cacheUsageBytes)}`
                : null}
            </p>
          </div>
        </SettingsSection>

        {dnsEnabled ? (
          <DnsSettingsSection
            key={`${settings.dnsResolver}:${settings.dnsCustomUrl}`}
            saved={settings}
            state={dnsState}
            saving={dnsSaving}
            onApply={(next) => {
              onChange({ ...settings, ...next }, 'dns');
              onInteractionEnd?.();
            }}
          />
        ) : null}

        <SettingsSection
          title="Localization"
          description="Preferred languages and locale for content discovery."
        >
          <DividedList>
            <DividedRow layout="form">
              <Label id="preferred-languages-label">Preferred languages</Label>
              <PreferredLanguagesField
                labelId="preferred-languages-label"
                languages={settings.preferredLanguages}
                onChange={(preferredLanguages) => update({ preferredLanguages })}
                onInteractionEnd={onInteractionEnd}
              />
              <p className="text-sm text-muted-foreground">
                Comma-separated ISO language codes used when ranking search and browse results.
              </p>
            </DividedRow>

            <DividedRow layout="form">
              <Label htmlFor="locale">Locale</Label>
              <Select value={settings.locale} onValueChange={(value) => commit({ locale: value })}>
                <SelectTrigger id="locale" aria-label="Locale">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {LOCALE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </DividedRow>
          </DividedList>
        </SettingsSection>
      </section>
    </PageContainer>
  );
}
