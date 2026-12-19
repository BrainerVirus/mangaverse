/**
 * Status page art and animation choices (owner-approved redesign, follow-up slice 10).
 *
 * The illustration style governs the error pages only (500, crash, 404, expired invite).
 * Empty states and onboarding always keep the active theme's pet, whatever style is chosen.
 */
export const STATUS_STYLES = ['theme-pets', 'broken-koma', 'hanko-kun'] as const;
export type StatusStyle = (typeof STATUS_STYLES)[number];
export const DEFAULT_STATUS_STYLE: StatusStyle = 'theme-pets';

/** The animation concept: Peek & Blink (default), Panel Slide, Stamp Impact. */
export const STATUS_ANIMATIONS = ['peek-blink', 'panel-slide', 'stamp-impact'] as const;
export type StatusAnimation = (typeof STATUS_ANIMATIONS)[number];
export const DEFAULT_STATUS_ANIMATION: StatusAnimation = 'peek-blink';

export function isStatusStyle(value: unknown): value is StatusStyle {
  return typeof value === 'string' && (STATUS_STYLES as readonly string[]).includes(value);
}

export function isStatusAnimation(value: unknown): value is StatusAnimation {
  return typeof value === 'string' && (STATUS_ANIMATIONS as readonly string[]).includes(value);
}

/**
 * Tolerant normaliser: absent, null and unknown (legacy or future) values read as unset, so
 * the default applies and old backups and rows stay valid.
 */
export function normalizeStatusStyle(value: unknown): StatusStyle | undefined {
  return isStatusStyle(value) ? value : undefined;
}

export function normalizeStatusAnimation(value: unknown): StatusAnimation | undefined {
  return isStatusAnimation(value) ? value : undefined;
}

export function resolveStatusStyle(value: StatusStyle | undefined): StatusStyle {
  return value ?? DEFAULT_STATUS_STYLE;
}

export function resolveStatusAnimation(value: StatusAnimation | undefined): StatusAnimation {
  return value ?? DEFAULT_STATUS_ANIMATION;
}
