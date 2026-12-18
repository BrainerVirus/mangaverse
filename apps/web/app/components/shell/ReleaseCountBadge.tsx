import { releaseBadgeText } from './release-badge.js';

/**
 * The Library nav item's unseen release count stamp. It is decorative inside a
 * labelled link (the link's accessible name carries the count), capped at 99+.
 */
export function ReleaseCountBadge({ count }: { readonly count: number }) {
  const text = releaseBadgeText(count);
  if (text === undefined) return null;
  return (
    <span
      data-nav-release-badge=""
      aria-hidden="true"
      className="inline-flex h-5 min-w-5 items-center justify-center rounded-badge border-(length:--edge-width) border-edge bg-primary px-1.5 type-micro font-semibold tabular-nums text-primary-foreground"
    >
      {text}
    </span>
  );
}
