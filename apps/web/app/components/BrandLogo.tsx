import { BrandMark, type BrandMarkProps } from '@app/design-system';

/**
 * The app's logo, wearing the active theme's pet and colours. Uses `pet="auto"` so the
 * prerendered mark follows `:root[data-pet]` (restored by `theme-boot.js`) before hydration
 * without flashing the default pet (#800). Works outside every provider.
 */
export function BrandLogo({ size = 'md' }: Pick<BrandMarkProps, 'size'>) {
  return <BrandMark pet="auto" size={size} />;
}
