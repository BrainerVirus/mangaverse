import { BrandMark, type BrandMarkProps } from '@app/design-system';
import { useActivePet } from '@/lib/use-active-pet.js';

/** The app's logo, wearing the active theme's pet and colours. Works outside every provider. */
export function BrandLogo({ size = 'md' }: Pick<BrandMarkProps, 'size'>) {
  return <BrandMark pet={useActivePet()} size={size} />;
}
