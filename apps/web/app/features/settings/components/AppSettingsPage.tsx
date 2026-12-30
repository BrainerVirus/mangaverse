import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { ReactNode } from 'react';
import {
  DividedList,
  DividedRow,
  Label,
  LoadingState,
  PageColumn,
  PageColumns,
  PageContainer,
  PageHeader,
  SettingsSection,
  SettingRow,
  type SaveState,
  Switch,
  useStateReducer,
} from '@app/design-system';
import { SaveStatus } from '@/components/LocalizedChrome';
import { ErrorState } from '@/components/LocalizedStates';
import type { AppSettings } from '@app/shared';
import type { PlatformDnsState } from '@app/platform';
import { ContentLanguagesField } from './ContentLanguagesField.js';
import { CoverSpaceField } from './CoverSpaceField.js';
import { DnsSettingsSection } from './DnsSettingsSection.js';
import { LanguageSelect } from './LanguageSelect.js';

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
  note,
  checked,
  disabled,
  onCheckedChange,
  status,
}: {
  id: string;
  label: string;
  /** For screen readers: the name alone is what the row shows. */
  description?: string;
  /** What the choice in force costs; it shows with that choice only. */
  note?: string | undefined;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  status?: ReactNode;
}) {
  return (
    <SettingRow
      label={label}
      {...(description !== undefined ? { description, hideDescription: true } : {})}
      note={note}
      status={status}
      as="li"
    >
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
  const [lastEditedControl, setLastEditedControl] = useStateReducer(
    (_previous: string | null, next: string | null) => next,
    null,
  );
  const APP_SETTINGS_HEADER = {
    title: t({ id: 'settings.title', message: `App settings` }),
  } as const;

  if (isLoading) {
    return (
      <PageContainer variant="read" columns={2}>
        <section
          aria-label={t({ id: 'settings.title', message: `App settings` })}
          className="flex flex-col gap-8"
        >
          <PageHeader {...APP_SETTINGS_HEADER} />
          <LoadingState type="sections" count={4} paired />
        </section>
      </PageContainer>
    );
  }

  if (isError || settings === undefined) {
    return (
      <PageContainer variant="read" columns={2}>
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
    <PageContainer variant="read" columns={2}>
      <section
        aria-label={t({ id: 'settings.title', message: `App settings` })}
        className="flex flex-col gap-8"
      >
        <PageHeader {...APP_SETTINGS_HEADER} />

        <PageColumns snug>
          <PageColumn>
            <SettingsSection title={t({ id: 'settings.appearance', message: `Appearance` })}>
              <DividedList rules="wide">
                <SettingToggleRow
                  id="reduce-motion"
                  label={t({ id: 'settings.motion', message: `Motion` })}
                  note={
                    settings.reduceMotion
                      ? t({
                          id: 'settings.motionOffNote',
                          message: `Screens change at once, without movement.`,
                        })
                      : undefined
                  }
                  // The switch says what you get: on is full motion, whatever the stored flag is called.
                  checked={!settings.reduceMotion}
                  onCheckedChange={(motion) => commit('reduceMotion', { reduceMotion: !motion })}
                  status={statusFor('reduceMotion')}
                />
                <SettingToggleRow
                  id="reduce-transparency"
                  label={t({ id: 'settings.transparency', message: `Transparency` })}
                  checked={!settings.reduceTransparency}
                  onCheckedChange={(transparency) =>
                    commit('reduceTransparency', { reduceTransparency: !transparency })
                  }
                  status={statusFor('reduceTransparency')}
                />
              </DividedList>
            </SettingsSection>

            <SettingsSection title={t({ id: 'settings.content', message: `Content` })}>
              <DividedList rules="wide">
                <DividedRow layout="form">
                  <Label id="content-languages-label">
                    {t({ id: 'settings.contentLanguages', message: `Languages you read` })}
                  </Label>
                  <ContentLanguagesField
                    selection={settings.contentLanguages}
                    onChange={(contentLanguages) => update({ contentLanguages })}
                    onInteractionEnd={onInteractionEnd}
                  />
                </DividedRow>

                <SettingToggleRow
                  id="explicit-content"
                  label={t({ id: 'settings.explicit', message: `Explicit content` })}
                  description={t({
                    id: 'settings.explicitHelp',
                    message: `Allow mature series in search and browse results.`,
                  })}
                  note={
                    settings.explicitContent
                      ? t({
                          id: 'settings.explicitOnNote',
                          message: `Covers can show adult content.`,
                        })
                      : undefined
                  }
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
          </PageColumn>
          <PageColumn>
            <SettingsSection title={t({ id: 'settings.device', message: `This device` })}>
              <DividedList rules="wide">
                <SettingRow
                  as="li"
                  label={t({ id: 'settings.locale', message: `Language` })}
                  status={statusFor('locale')}
                >
                  <LanguageSelect
                    value={settings.locale}
                    onValueChange={(locale) => commit('locale', { locale })}
                  />
                </SettingRow>
                <DividedRow layout="form">
                  <CoverSpaceField
                    bytes={settings.imageCacheLimitBytes}
                    usedBytes={cacheUsageBytes}
                    onChange={(imageCacheLimitBytes) =>
                      onChange({ ...settings, imageCacheLimitBytes }, 'cache')
                    }
                    onInteractionEnd={onInteractionEnd}
                    onRetry={
                      cacheSaveError && onRetryCacheSave !== undefined
                        ? () => onRetryCacheSave(settings)
                        : undefined
                    }
                  />
                </DividedRow>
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

            {syncSection ?? null}
          </PageColumn>
        </PageColumns>
      </section>
    </PageContainer>
  );
}
