import { ListRow } from '@app/design-system';
import type { ProviderContentFlags } from '@app/shared';
import { withLabelDefaults } from './label-defaults.js';

type ContentFlagKey = keyof ProviderContentFlags;

const CONTENT_FLAGS: readonly {
  readonly key: ContentFlagKey;
  readonly label: keyof ContentFlagsGridLabels;
}[] = [
  { key: 'nsfw', label: 'nsfw' },
  { key: 'suggestive', label: 'suggestive' },
  { key: 'violence', label: 'violence' },
];

export interface ContentFlagsGridLabels {
  readonly nsfw: string;
  readonly suggestive: string;
  readonly violence: string;
  readonly yes: string;
  readonly no: string;
}

export const DEFAULT_CONTENT_FLAGS_GRID_LABELS: ContentFlagsGridLabels = {
  nsfw: 'NSFW',
  suggestive: 'Suggestive',
  violence: 'Violence',
  yes: 'Yes',
  no: 'No',
};

/** One installer's content-flag grid; shared by manifest and recipe review. */
export function ContentFlagsGrid({
  flags,
  labels,
}: {
  flags: ProviderContentFlags;
  labels?: Partial<ContentFlagsGridLabels> | undefined;
}) {
  const copy = withLabelDefaults(DEFAULT_CONTENT_FLAGS_GRID_LABELS, labels);
  return (
    <dl className="flex flex-wrap gap-2 text-sm">
      {CONTENT_FLAGS.map((flag) => (
        <ListRow key={flag.key} tone="outline" padding="row" className="flex items-center gap-2">
          <dt>{copy[flag.label]}</dt>
          <dd className="font-medium">{flags[flag.key] ? copy.yes : copy.no}</dd>
        </ListRow>
      ))}
    </dl>
  );
}
