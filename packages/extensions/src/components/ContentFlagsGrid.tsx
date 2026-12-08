import { ListRow } from '@app/design-system';
import type { ProviderContentFlags } from '@app/shared';

const CONTENT_FLAGS = [
  { key: 'nsfw', label: 'NSFW' },
  { key: 'suggestive', label: 'Suggestive' },
  { key: 'violence', label: 'Violence' },
] as const;

/** One installer's content-flag grid; shared by manifest and recipe review. */
export function ContentFlagsGrid({ flags }: { flags: ProviderContentFlags }) {
  return (
    <dl className="flex flex-wrap gap-2 text-sm">
      {CONTENT_FLAGS.map((flag) => (
        <ListRow key={flag.key} tone="outline" padding="row" className="flex items-center gap-2">
          <dt>{flag.label}</dt>
          <dd className="font-medium">{flags[flag.key] ? 'Yes' : 'No'}</dd>
        </ListRow>
      ))}
    </dl>
  );
}
