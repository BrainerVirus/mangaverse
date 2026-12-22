import type { ProviderUpdateCheck, ProviderUpdateReviewReason } from '../core/update-check.js';

export type ContentFlagNames = Readonly<Record<'nsfw' | 'suggestive' | 'violence', string>>;

export const DEFAULT_UPDATE_REVIEW_REASON_LABELS: Readonly<
  Record<ProviderUpdateReviewReason, string>
> = {
  domains: 'It reaches new network domains.',
  permissions: 'It requests new permissions.',
  'content-flags': 'It adds content flags.',
  'publisher-key': 'Its publisher key changed or cannot be matched to the installed one.',
  'provider-refused': 'This provider is on hold or revoked.',
  'web-access':
    'This version is not approved for the web app, so the provider would stop working here.',
};

/** Why an update needs confirmation, naming exactly what it adds. */
export function UpdateReviewList({
  check,
  reasonLabels,
  permissionLabel,
  contentFlagNames,
}: {
  readonly check: ProviderUpdateCheck;
  readonly reasonLabels: Readonly<Record<ProviderUpdateReviewReason, string>>;
  readonly permissionLabel: (key: string) => string;
  readonly contentFlagNames: ContentFlagNames;
}) {
  const reasons = check.reviewReasons ?? [];
  if (reasons.length === 0) return null;
  const added: Partial<Record<ProviderUpdateReviewReason, readonly string[] | undefined>> = {
    domains: check.additions?.domains,
    permissions: check.additions?.permissions.map(permissionLabel),
    'content-flags': check.additions?.contentFlags.map((flag) => contentFlagNames[flag]),
  };
  return (
    <ul className="list-disc pl-5 text-sm text-muted-foreground">
      {reasons.map((reason) => (
        <li key={reason}>
          <span className="block">{reasonLabels[reason]}</span>
          {added[reason]?.length ? (
            <span className="block break-all font-medium">{added[reason].join(', ')}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
