import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { getThemePreset, type ThemePresetId } from './presets.js';

interface ThemePresetCopy {
  readonly name: MessageDescriptor;
  readonly description: MessageDescriptor;
}

/**
 * Built-in preset display copy keyed by the stable preset id. `presets.ts` keeps the
 * English source defaults; hosts with a catalog resolve these descriptors so preset
 * names and descriptions follow the active locale while stored ids never change.
 */
const THEME_PRESET_COPY: Readonly<Record<ThemePresetId, ThemePresetCopy>> = {
  'hanko-pop': {
    name: msg({ id: 'theme.preset.hankoPop.name', message: 'Hanko Pop' }),
    description: msg({
      id: 'theme.preset.hankoPop.description',
      message: 'Stamp red and sunflower, ink edges and hard offset shadows.',
    }),
  },
  'sumi-tone': {
    name: msg({ id: 'theme.preset.sumiTone.name', message: 'Sumi & Tone' }),
    description: msg({
      id: 'theme.preset.sumiTone.description',
      message: 'Quiet ink on paper with screentone and a coral seal.',
    }),
  },
  'sumi-glass': {
    name: msg({ id: 'theme.preset.sumiGlass.name', message: 'Sumi Glass' }),
    description: msg({
      id: 'theme.preset.sumiGlass.description',
      message: 'Frosted glass over screentone paper, with pill controls.',
    }),
  },
  gekiga: {
    name: msg({ id: 'theme.preset.gekiga.name', message: 'Gekiga' }),
    description: msg({
      id: 'theme.preset.gekiga.description',
      message: 'Newsprint greys, heavy blacks and a single blood red.',
    }),
  },
  'shojo-bloom': {
    name: msg({ id: 'theme.preset.shojoBloom.name', message: 'Shōjo Bloom' }),
    description: msg({
      id: 'theme.preset.shojoBloom.description',
      message: 'Rose and lavender tones with sparkle screentone.',
    }),
  },
  'neon-yatai': {
    name: msg({ id: 'theme.preset.neonYatai.name', message: 'Neon Yatai' }),
    description: msg({
      id: 'theme.preset.neonYatai.description',
      message: 'Night-market signage: violet black with magenta and cyan light.',
    }),
  },
  'mecha-draft': {
    name: msg({ id: 'theme.preset.mechaDraft.name', message: 'Mecha Draft' }),
    description: msg({
      id: 'theme.preset.mechaDraft.description',
      message: 'Blueprint greys and blues with a hazard-amber primary.',
    }),
  },
  default: {
    name: msg({ id: 'theme.preset.minimal.name', message: 'Minimal' }),
    description: msg({
      id: 'theme.preset.minimal.description',
      message: 'Balanced light and dark surfaces for everyday reading.',
    }),
  },
  'minimal-light': {
    name: msg({ id: 'theme.preset.minimalLight.name', message: 'Minimal Light' }),
    description: msg({
      id: 'theme.preset.minimalLight.description',
      message: 'Quiet white and gray surfaces for daytime use.',
    }),
  },
  'minimal-dark': {
    name: msg({ id: 'theme.preset.minimalDark.name', message: 'Minimal Dark' }),
    description: msg({
      id: 'theme.preset.minimalDark.description',
      message: 'Balanced dark UI for low-glare browsing.',
    }),
  },
  'vercel-monochrome': {
    name: msg({ id: 'theme.preset.vercelMonochrome.name', message: 'Vercel Monochrome' }),
    description: msg({
      id: 'theme.preset.vercelMonochrome.description',
      message: 'Crisp black, white, and gray hierarchy.',
    }),
  },
  sakura: {
    name: msg({ id: 'theme.preset.sakura.name', message: 'Sakura' }),
    description: msg({
      id: 'theme.preset.sakura.description',
      message: 'Warm whites with soft pink accents.',
    }),
  },
  cyberpunk: {
    name: msg({ id: 'theme.preset.cyberpunk.name', message: 'Cyberpunk' }),
    description: msg({
      id: 'theme.preset.cyberpunk.description',
      message: 'Deep dark surfaces with electric accent glow.',
    }),
  },
  'amoled-black': {
    name: msg({ id: 'theme.preset.amoledBlack.name', message: 'AMOLED Black' }),
    description: msg({
      id: 'theme.preset.amoledBlack.description',
      message: 'True black surfaces tuned for OLED displays.',
    }),
  },
  'warm-paper': {
    name: msg({ id: 'theme.preset.warmPaper.name', message: 'Warm Paper' }),
    description: msg({
      id: 'theme.preset.warmPaper.description',
      message: 'Sepia paper tones with low-glare text.',
    }),
  },
  'high-contrast': {
    name: msg({ id: 'theme.preset.highContrast.name', message: 'High Contrast' }),
    description: msg({
      id: 'theme.preset.highContrast.description',
      message: 'Strict contrast and strong focus states.',
    }),
  },
  system: {
    name: msg({ id: 'theme.preset.system.name', message: 'System' }),
    description: msg({
      id: 'theme.preset.system.description',
      message: 'Follows your device light or dark preference.',
    }),
  },
};

const COPY_NAME = msg({ id: 'theme.editor.copyName', message: '{name} copy' });

function copyFor(id: string): ThemePresetCopy | undefined {
  return Object.hasOwn(THEME_PRESET_COPY, id) ? THEME_PRESET_COPY[id as ThemePresetId] : undefined;
}

/** Localized display name for a built-in preset id; unknown ids keep the caller fallback. */
export function themePresetName(id: string, i18n: I18n, fallback?: string): string {
  const copy = copyFor(id);
  if (copy !== undefined) return i18n._(copy.name);
  return fallback ?? getThemePreset(id).name;
}

/** Localized description for a built-in preset id; unknown ids keep the caller fallback. */
export function themePresetDescription(id: string, i18n: I18n, fallback?: string): string {
  const copy = copyFor(id);
  if (copy !== undefined) return i18n._(copy.description);
  return fallback ?? getThemePreset(id).description;
}

/** Suggested editable name for a duplicated theme, with the {name} placeholder filled. */
export function themeCopyName(name: string, i18n: I18n): string {
  return i18n._(COPY_NAME.id, { name });
}
