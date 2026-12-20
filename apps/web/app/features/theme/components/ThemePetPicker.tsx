import { useLingui } from '@lingui/react/macro';
import { RadioCard, RadioGroup, SettingsSection, ThemePet } from '@app/design-system';
import {
  THEME_PET_AUTO,
  THEME_PET_IDS,
  isThemePetId,
  type ThemePetId,
  type ThemePetPreference,
  type ThemeSettings,
} from '@app/shared';
import { resolveThemePet } from '../resolve-theme.js';
import { themePresetName } from '../theme-preset-copy.js';

/** Pets are proper names, like the theme names; they are not translated. */
const PET_NAMES: Readonly<Record<ThemePetId, string>> = {
  pon: 'Pon',
  sumi: 'Sumi',
  kiri: 'Kiri',
  onimaru: 'Onimaru',
  momo: 'Momo',
  kon: 'Kon',
  kiko: 'Kiko',
};

const PRESET_BY_PET: Readonly<Record<ThemePetId, string>> = {
  pon: 'hanko-pop',
  sumi: 'sumi-tone',
  kiri: 'sumi-glass',
  onimaru: 'gekiga',
  momo: 'shojo-bloom',
  kon: 'neon-yatai',
  kiko: 'mecha-draft',
};

export interface ThemePetPickerProps {
  readonly settings: ThemeSettings;
  readonly disabled?: boolean;
  readonly onChange: (next: ThemeSettings) => void;
}

function PetPreview({ pet }: { pet: ThemePetId }) {
  return (
    <span aria-hidden="true" className="block w-16 shrink-0">
      <ThemePet scene="pet" decorative animated={false} size={280} pet={pet} />
    </span>
  );
}

/**
 * Settings → Theme: pin one of the seven theme pets, or let the pet follow the active
 * theme (`auto`). The choice is `ThemeSettings.pet`, which status, empty and onboarding
 * surfaces already resolve through `resolveThemePet`.
 */
export function ThemePetPicker({ settings, disabled = false, onChange }: ThemePetPickerProps) {
  const { t, i18n } = useLingui();
  const preference: ThemePetPreference = settings.pet ?? THEME_PET_AUTO;
  const followed = resolveThemePet({ ...settings, pet: THEME_PET_AUTO });
  const followedName = PET_NAMES[followed];
  const title = t({ id: 'theme.pet.title', message: 'Theme pet' });

  return (
    <SettingsSection
      title={title}
      description={t({
        id: 'theme.pet.description',
        message:
          'The pet that keeps you company on status pages, empty states and in setup. It follows your theme unless you pick one.',
      })}
    >
      <RadioGroup
        aria-label={title}
        value={preference}
        disabled={disabled}
        className="grid grid-cols-2 lg:grid-cols-4"
        onValueChange={(next) => {
          if (next === THEME_PET_AUTO) onChange({ ...settings, pet: THEME_PET_AUTO });
          else if (isThemePetId(next)) onChange({ ...settings, pet: next });
        }}
      >
        <RadioCard value={THEME_PET_AUTO}>
          <PetPreview pet={followed} />
          <span className="type-label text-foreground">
            {t({ id: 'theme.pet.auto', message: 'Follow theme' })}
          </span>
          <span className="type-meta text-muted-foreground">
            {t({
              id: 'theme.pet.autoHint',
              message: `Now ${followedName}`,
            })}
          </span>
        </RadioCard>
        {THEME_PET_IDS.map((pet) => (
          <RadioCard key={pet} value={pet}>
            <PetPreview pet={pet} />
            <span className="type-label text-foreground">{PET_NAMES[pet]}</span>
            <span className="type-meta text-muted-foreground">
              {themePresetName(PRESET_BY_PET[pet], i18n)}
            </span>
          </RadioCard>
        ))}
      </RadioGroup>
    </SettingsSection>
  );
}
