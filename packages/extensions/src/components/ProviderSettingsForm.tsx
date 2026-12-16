import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  Switch,
  type ListAnnouncementLabels,
} from '@app/design-system';
import {
  ALL_CONTENT_LANGUAGES,
  type ContentRating,
  type ContentSelection,
  type ProviderManifest,
  type ProviderSettingsValues,
} from '@app/shared';
import { useState, type ReactNode } from 'react';

import {
  draftFromSettings,
  emptyProviderSettingsDraft,
  hasEditableProviderSettings,
  providerSettingsSelectionPreview,
  providerSettingsSupport,
  settingsFromDraft,
  type ProviderSettingsDraft,
  type ProviderSettingsSupportView,
} from '../settings-draft.js';
import { withLabelDefaults } from './label-defaults.js';

const DEFAULT_SELECT_VALUE = '__provider-default__';

export type ContentRatingOption = 'safe' | 'suggestive' | 'mature' | 'explicit';

const CONTENT_RATING_OPTIONS: readonly {
  value: ContentRatingOption;
  label: ContentRatingOption;
}[] = [
  { value: 'safe', label: 'safe' },
  { value: 'suggestive', label: 'suggestive' },
  { value: 'mature', label: 'mature' },
  { value: 'explicit', label: 'explicit' },
];

const DEFAULT_SORT_LABELS: Readonly<Record<string, string>> = {
  latest: 'Latest updates',
  popular: 'Popular',
};

function defaultSortLabel(sort: string): string {
  return DEFAULT_SORT_LABELS[sort] ?? sort;
}

export interface ProviderSettingsFormLabels {
  readonly providerDefault: string;
  /** Screen-reader announcements for the form's selects; English defaults keep UI SDK wording. */
  readonly selectAnnouncements: ListAnnouncementLabels;
  readonly contentLanguages: string;
  readonly contentLanguagesDescription: string;
  readonly useAppSetting: string;
  readonly selectedLanguages: string;
  readonly allLanguages: string;
  readonly selectedLanguagesDescription: string;
  readonly selectedLanguagesPlaceholder: string;
  readonly contentRatings: string;
  readonly ratingsDescription: string;
  readonly ratings: Readonly<Record<ContentRatingOption, string>>;
  readonly allowMatureContent: string;
  readonly allowMatureContentDescription: string;
  readonly includedTags: string;
  readonly includedTagsDescription: string;
  readonly includedTagsPlaceholder: string;
  readonly excludedTags: string;
  readonly excludedTagsDescription: string;
  readonly excludedTagsPlaceholder: string;
  readonly regionLocale: string;
  readonly regionLocaleDescription: string;
  readonly defaultSort: string;
  readonly defaultSortDescription: string;
  /** Display name for a provider sort code; unknown codes stay verbatim. */
  readonly defaultSortLabel: (sort: string) => string;
  readonly providerOptions: string;
  readonly rateLimit: string;
  readonly rateLimitDescription: string;
  /** The provider manifest's default requests-per-minute limit. */
  readonly rateLimitDescriptionWithDefault: (requestsPerMinute: number) => string;
  readonly authentication: string;
  readonly authenticationSession: string;
  readonly authenticationPlaceholder: string;
  readonly settingsNotSavedTitle: string;
  readonly settingsSaved: string;
  readonly resetToDefaults: string;
  readonly saveSettings: string;
  readonly sectionTitle: string;
  readonly sectionDescription: string;
  /**
   * Display copy for a draft validation error, keyed by its stable AppError
   * code; `fallbackMessage` is the core English message for unknown codes.
   */
  readonly validationError: (code: string, fallbackMessage: string) => string;
}

export const DEFAULT_PROVIDER_SETTINGS_FORM_LABELS: ProviderSettingsFormLabels = {
  providerDefault: 'Provider default',
  selectAnnouncements: {
    loading: 'Loading',
    noResults: 'No results',
    results: (count) => (count === 1 ? '1 result' : `${count} results`),
    removed: (label) => `${label} removed`,
  },
  contentLanguages: 'Content languages',
  contentLanguagesDescription:
    'Inherit follows the app setting. A list requests only those translations; all accepts every translation the provider publishes.',
  useAppSetting: 'Use app setting',
  selectedLanguages: 'Selected languages',
  allLanguages: 'All languages',
  selectedLanguagesDescription:
    "Comma-separated language codes for this provider's chapters and translations.",
  selectedLanguagesPlaceholder: 'en, ja',
  contentRatings: 'Content ratings',
  ratingsDescription:
    'Leave every rating off to use the provider default. Turning NSFW off in app settings still limits results to safe and suggestive.',
  ratings: {
    safe: 'Safe',
    suggestive: 'Suggestive',
    mature: 'Mature',
    explicit: 'Explicit',
  },
  allowMatureContent: 'Allow mature content',
  allowMatureContentDescription:
    "Request the provider's mature ratings when the app also allows explicit content.",
  includedTags: 'Included tags',
  includedTagsDescription:
    'Comma-separated tag identifiers the provider understands. Empty includes every tag.',
  includedTagsPlaceholder: 'tag-id-a, tag-id-b',
  excludedTags: 'Excluded tags',
  excludedTagsDescription: "Comma-separated tag identifiers to hide from this provider's results.",
  excludedTagsPlaceholder: 'tag-id-a, tag-id-b',
  regionLocale: 'Region / locale',
  regionLocaleDescription: "Preferred region for this provider's catalog.",
  defaultSort: 'Default sort',
  defaultSortDescription:
    'How search results are ordered before any filters. Browse sections keep their own order.',
  defaultSortLabel,
  providerOptions: 'Provider options',
  rateLimit: 'Rate limit override (requests per minute)',
  rateLimitDescription: 'Requests allowed per minute. Empty uses the provider default.',
  rateLimitDescriptionWithDefault: (requestsPerMinute) =>
    `Requests allowed per minute. Empty uses the provider default of ${requestsPerMinute}.`,
  authentication: 'Authentication',
  authenticationSession: 'The provider reports an active session on this device.',
  authenticationPlaceholder:
    'Provider sign-in is not available in this build. This placeholder is saved for when it is.',
  settingsNotSavedTitle: 'Settings not saved',
  settingsSaved: 'Settings saved.',
  resetToDefaults: 'Reset to defaults',
  saveSettings: 'Save settings',
  sectionTitle: 'Provider settings',
  sectionDescription:
    'Only settings this provider declares are shown; saved values apply to the next provider request.',
  validationError: (_code, fallbackMessage) => fallbackMessage,
};

type DraftUpdate = (patch: Partial<ProviderSettingsDraft>) => void;

function SettingToggleRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} aria-label={label} onCheckedChange={onCheckedChange} />
    </div>
  );
}

function SettingSelectRow({
  id,
  label,
  description,
  value,
  options,
  providerDefault,
  selectAnnouncements,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  value: string;
  options: readonly { value: string; label: string }[];
  providerDefault: string;
  selectAnnouncements: ListAnnouncementLabels;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <p className="text-sm text-muted-foreground">{description}</p>
      <Select
        labels={selectAnnouncements}
        value={value.length > 0 ? value : DEFAULT_SELECT_VALUE}
        onValueChange={(next) => onChange(next === DEFAULT_SELECT_VALUE ? '' : next)}
      >
        <SelectTrigger id={id} aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={DEFAULT_SELECT_VALUE}>{providerDefault}</SelectItem>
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

function TextListField({
  id,
  label,
  description,
  placeholder,
  value,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <p className="text-sm text-muted-foreground">{description}</p>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

type ContentSelectionMode = ProviderSettingsDraft['contentSelection'];

function isContentSelectionMode(value: string): value is ContentSelectionMode {
  return value === 'inherit' || value === 'only' || value === 'all';
}

function LanguagesField({
  mode,
  languages,
  labels,
  onChange,
}: {
  mode: ContentSelectionMode;
  languages: string;
  labels: ProviderSettingsFormLabels;
  onChange: (
    patch: Partial<Pick<ProviderSettingsDraft, 'contentSelection' | 'contentLanguages'>>,
  ) => void;
}) {
  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor="provider-content-selection">{labels.contentLanguages}</Label>
        <p className="text-sm text-muted-foreground">{labels.contentLanguagesDescription}</p>
        <Select
          labels={labels.selectAnnouncements}
          value={mode}
          onValueChange={(value) => {
            if (isContentSelectionMode(value)) onChange({ contentSelection: value });
          }}
        >
          <SelectTrigger id="provider-content-selection" aria-label={labels.contentLanguages}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="inherit">{labels.useAppSetting}</SelectItem>
              <SelectItem value="only">{labels.selectedLanguages}</SelectItem>
              <SelectItem value="all">{labels.allLanguages}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      {mode === 'only' ? (
        <TextListField
          id="provider-preferred-languages"
          label={labels.selectedLanguages}
          description={labels.selectedLanguagesDescription}
          placeholder={labels.selectedLanguagesPlaceholder}
          value={languages}
          onChange={(contentLanguages) => onChange({ contentLanguages })}
        />
      ) : null}
    </div>
  );
}

function RatingsField({
  selected,
  labels,
  onToggle,
}: {
  selected: readonly ContentRating[];
  labels: ProviderSettingsFormLabels;
  onToggle: (rating: ContentRating, checked: boolean) => void;
}) {
  return (
    <fieldset className="grid gap-3">
      <legend className="text-sm font-medium">{labels.contentRatings}</legend>
      <p className="text-sm text-muted-foreground">{labels.ratingsDescription}</p>
      {CONTENT_RATING_OPTIONS.map((option) => (
        <div key={option.value} className="flex items-center justify-between gap-4">
          <Label htmlFor={`provider-rating-${option.value}`} className="text-sm">
            {labels.ratings[option.label]}
          </Label>
          <Switch
            id={`provider-rating-${option.value}`}
            aria-label={labels.ratings[option.label]}
            checked={selected.includes(option.value)}
            onCheckedChange={(checked) => onToggle(option.value, checked)}
          />
        </div>
      ))}
    </fieldset>
  );
}

function AuthPlaceholder({
  state,
  labels,
}: {
  state: ProviderSettingsValues['authStatePlaceholder'];
  labels: ProviderSettingsFormLabels;
}) {
  return (
    <div className="grid gap-1">
      <p className="text-sm font-medium">{labels.authentication}</p>
      <p className="text-sm text-muted-foreground">
        {state === 'session' ? labels.authenticationSession : labels.authenticationPlaceholder}
      </p>
    </div>
  );
}

function SettingsFeedback({
  localError,
  errorMessage,
  isSaved,
  labels,
}: {
  localError: string | null;
  errorMessage: string | null;
  isSaved: boolean;
  labels: ProviderSettingsFormLabels;
}) {
  if (localError !== null || errorMessage !== null) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{labels.settingsNotSavedTitle}</AlertTitle>
        <AlertDescription>{localError ?? errorMessage}</AlertDescription>
      </Alert>
    );
  }
  if (isSaved) {
    return <output className="block text-sm text-muted-foreground">{labels.settingsSaved}</output>;
  }
  return null;
}

function SettingsActions({
  isSaving,
  labels,
  onReset,
  onSubmit,
}: {
  isSaving: boolean;
  labels: ProviderSettingsFormLabels;
  onReset: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={isSaving} onClick={onReset}>
        {labels.resetToDefaults}
      </Button>
      <Button type="button" disabled={isSaving} onClick={onSubmit}>
        {labels.saveSettings}
      </Button>
    </div>
  );
}

function OptionalFields({
  support,
  draft,
  labels,
  update,
  onToggleRating,
  contentNoMatchNotice,
}: {
  support: ProviderSettingsSupportView;
  draft: ProviderSettingsDraft;
  labels: ProviderSettingsFormLabels;
  update: DraftUpdate;
  onToggleRating: (rating: ContentRating, checked: boolean) => void;
  contentNoMatchNotice?: ReactNode;
}) {
  return (
    <>
      {support.languages ? (
        <>
          <LanguagesField
            mode={draft.contentSelection}
            languages={draft.contentLanguages}
            labels={labels}
            onChange={update}
          />
          {contentNoMatchNotice}
        </>
      ) : null}
      {support.nsfw ? (
        <SettingToggleRow
          id="provider-nsfw-allowed"
          label={labels.allowMatureContent}
          description={labels.allowMatureContentDescription}
          checked={draft.nsfwAllowed}
          onCheckedChange={(checked) => update({ nsfwAllowed: checked })}
        />
      ) : null}
      {support.ratings ? (
        <RatingsField
          selected={draft.contentRatingFilters}
          labels={labels}
          onToggle={onToggleRating}
        />
      ) : null}
      {support.tags ? (
        <>
          <TextListField
            id="provider-included-tags"
            label={labels.includedTags}
            description={labels.includedTagsDescription}
            placeholder={labels.includedTagsPlaceholder}
            value={draft.includedTags}
            onChange={(value) => update({ includedTags: value })}
          />
          <TextListField
            id="provider-excluded-tags"
            label={labels.excludedTags}
            description={labels.excludedTagsDescription}
            placeholder={labels.excludedTagsPlaceholder}
            value={draft.excludedTags}
            onChange={(value) => update({ excludedTags: value })}
          />
        </>
      ) : null}
      {support.regionLocales.length > 0 ? (
        <SettingSelectRow
          id="provider-region-locale"
          label={labels.regionLocale}
          description={labels.regionLocaleDescription}
          value={draft.regionLocale}
          options={support.regionLocales.map((locale) => ({ value: locale, label: locale }))}
          providerDefault={labels.providerDefault}
          selectAnnouncements={labels.selectAnnouncements}
          onChange={(value) => update({ regionLocale: value })}
        />
      ) : null}
      {support.defaultSorts.length > 0 ? (
        <SettingSelectRow
          id="provider-default-sort"
          label={labels.defaultSort}
          description={labels.defaultSortDescription}
          value={draft.defaultSort}
          options={support.defaultSorts.map((sort) => ({
            value: sort,
            label: labels.defaultSortLabel(sort),
          }))}
          providerDefault={labels.providerDefault}
          selectAnnouncements={labels.selectAnnouncements}
          onChange={(value) => update({ defaultSort: value })}
        />
      ) : null}
    </>
  );
}

function AdvancedFields({
  manifest,
  support,
  draft,
  labels,
  update,
}: {
  manifest: ProviderManifest;
  support: ProviderSettingsSupportView;
  draft: ProviderSettingsDraft;
  labels: ProviderSettingsFormLabels;
  update: DraftUpdate;
}) {
  const rateLimitDefault = manifest.capabilityDetails?.find(
    (row) => row.rateLimitRpm !== undefined,
  )?.rateLimitRpm;
  return (
    <>
      {support.providerOptionKeys.length > 0 ? (
        <fieldset className="grid gap-4">
          <legend className="text-sm font-medium">{labels.providerOptions}</legend>
          {support.providerOptionKeys.map((key) => (
            <div key={key} className="grid gap-2">
              <Label htmlFor={`provider-option-${key}`}>{key}</Label>
              <Input
                id={`provider-option-${key}`}
                value={draft.providerOptions[key] ?? ''}
                onChange={(event) =>
                  update({
                    providerOptions: { ...draft.providerOptions, [key]: event.target.value },
                  })
                }
              />
            </div>
          ))}
        </fieldset>
      ) : null}
      {support.rateLimit ? (
        <div className="grid gap-2">
          <Label htmlFor="provider-rate-limit">{labels.rateLimit}</Label>
          <p className="text-sm text-muted-foreground">
            {rateLimitDefault === undefined
              ? labels.rateLimitDescription
              : labels.rateLimitDescriptionWithDefault(rateLimitDefault)}
          </p>
          <Input
            id="provider-rate-limit"
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            value={draft.rateLimitOverrideRpm}
            onChange={(event) => update({ rateLimitOverrideRpm: event.target.value })}
          />
        </div>
      ) : null}
      {support.auth ? (
        <AuthPlaceholder
          state={draft.authStatePlaceholder === '' ? undefined : draft.authStatePlaceholder}
          labels={labels}
        />
      ) : null}
    </>
  );
}

export interface ProviderSettingsFormProps {
  manifest: ProviderManifest;
  settings: ProviderSettingsValues;
  isSaving: boolean;
  isSaved: boolean;
  errorMessage: string | null;
  onSave: (settings: ProviderSettingsValues) => void;
  /** The app-wide content choice this provider's `inherit` follows. */
  appContentSelection?: ContentSelection;
  /** Renders the localized typed no-match notice beside the draft field. */
  renderContentNoMatch?: (input: {
    readonly label: string;
    readonly available: readonly string[];
    readonly source: 'app' | 'provider';
    readonly onUseAvailable: () => void;
  }) => ReactNode;
  /** Caller-supplied copy; each key falls back to the English default. */
  labels?: Partial<ProviderSettingsFormLabels> | undefined;
}

export function ProviderSettingsForm({
  manifest,
  settings,
  isSaving,
  isSaved,
  errorMessage,
  onSave,
  appContentSelection = ALL_CONTENT_LANGUAGES,
  renderContentNoMatch,
  labels,
}: ProviderSettingsFormProps) {
  const copy = withLabelDefaults(DEFAULT_PROVIDER_SETTINGS_FORM_LABELS, labels);
  const support = providerSettingsSupport(manifest);
  const [draft, setDraft] = useState<ProviderSettingsDraft>(() => draftFromSettings(settings));
  const [localError, setLocalError] = useState<string | null>(null);

  if (!hasEditableProviderSettings(support)) {
    return null;
  }

  const update: DraftUpdate = (patch) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const selectionPreview = providerSettingsSelectionPreview(
    draft,
    appContentSelection,
    manifest.languages ?? [],
  );
  const contentNoMatchNotice =
    support.languages && selectionPreview.noMatch && renderContentNoMatch !== undefined
      ? renderContentNoMatch({
          label: manifest.name,
          available: selectionPreview.available,
          source: selectionPreview.source === 'search' ? 'app' : selectionPreview.source,
          onUseAvailable: () =>
            update({
              contentSelection: 'only',
              contentLanguages: selectionPreview.available.join(', '),
            }),
        })
      : null;

  const toggleRating = (rating: ContentRating, checked: boolean) => {
    update({
      contentRatingFilters: checked
        ? [...draft.contentRatingFilters, rating]
        : draft.contentRatingFilters.filter((value) => value !== rating),
    });
  };

  const submit = () => {
    const result = settingsFromDraft(draft, support);
    if (!result.ok) {
      setLocalError(copy.validationError(result.error.code, result.error.message));
      return;
    }
    setLocalError(null);
    onSave(result.value);
  };

  return (
    <SettingsSection title={copy.sectionTitle} description={copy.sectionDescription}>
      <div className="flex flex-col gap-6" data-testid="provider-settings-form">
        <OptionalFields
          support={support}
          draft={draft}
          labels={copy}
          update={update}
          onToggleRating={toggleRating}
          {...(contentNoMatchNotice === null ? {} : { contentNoMatchNotice })}
        />
        <AdvancedFields
          manifest={manifest}
          support={support}
          draft={draft}
          labels={copy}
          update={update}
        />
        <SettingsFeedback
          localError={localError}
          errorMessage={errorMessage}
          isSaved={isSaved}
          labels={copy}
        />
        <SettingsActions
          isSaving={isSaving}
          labels={copy}
          onReset={() => {
            setDraft((current) => ({
              ...emptyProviderSettingsDraft(),
              authStatePlaceholder: current.authStatePlaceholder,
            }));
            setLocalError(null);
          }}
          onSubmit={submit}
        />
      </div>
    </SettingsSection>
  );
}
