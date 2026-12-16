import { Alert, AlertDescription, AlertTitle, Badge, Button, ListRow } from '@app/design-system';
import type { PublisherKeyTrustInfo, PublisherKeyTrustStatus } from '../core/index.js';
import { withLabelDefaults } from './label-defaults.js';

export interface KeyTrustPromptLabels {
  readonly heading: string;
  /** Badge text keyed by the stored key-trust status, with whether the pin was recorded. */
  readonly status: (status: PublisherKeyTrustStatus, recorded: boolean) => string;
  /** Body copy keyed by the stored key-trust status, with whether the pin was recorded. */
  readonly description: (status: PublisherKeyTrustStatus, recorded: boolean) => string;
  readonly publisher: string;
  readonly keyId: string;
  readonly fingerprint: string;
  readonly rotation: string;
  readonly rotationFrom: (keyId: string) => string;
  readonly compareTitle: string;
  readonly compareBody: string;
  readonly trustKey: string;
  readonly trustKeyHelp: string;
}

function defaultStatus(status: PublisherKeyTrustStatus, recorded: boolean): string {
  if (status === 'trusted-custom') return 'Trusted';
  if (status === 'first-use') return recorded ? 'First use (unverified)' : 'Not yet trusted';
  return 'Pinned (unverified)';
}

function defaultDescription(status: PublisherKeyTrustStatus, recorded: boolean): string {
  if (status === 'trusted-custom') {
    return 'This publisher key is trusted after explicit out-of-band fingerprint verification.';
  }
  if (status === 'first-use') {
    return recorded
      ? 'First use: this fingerprint was recorded as an unverified continuity pin. A first-use pin ensures continuity, not authorship.'
      : 'This fingerprint is computed from the key you entered. Nothing is recorded or trusted until you confirm out of band.';
  }
  return 'This fingerprint matches the saved pin, but the key has not been verified out of band.';
}

export const DEFAULT_KEY_TRUST_PROMPT_LABELS: KeyTrustPromptLabels = {
  heading: 'Publisher key verification',
  status: defaultStatus,
  description: defaultDescription,
  publisher: 'Publisher',
  keyId: 'Key ID',
  fingerprint: 'Key fingerprint (SHA-256, grouped)',
  rotation: 'Rotation',
  rotationFrom: (keyId) => `Signed rotation from key ${keyId}.`,
  compareTitle: 'Compare the fingerprint out of band',
  compareBody:
    'Verify this fingerprint with the publisher through a separate trusted channel. Trusting the key is a separate decision from installing or importing, and it installs nothing.',
  trustKey: 'Trust this key',
  trustKeyHelp: 'You can leave the key unverified; the fingerprint stays pinned for continuity.',
};

export interface KeyTrustPromptProps {
  readonly trust: PublisherKeyTrustInfo;
  /**
   * Explicit out-of-band verification confirmation. This is intentionally
   * separate from install/import confirmation: trusting a key installs
   * nothing, and installing does not mark a key trusted.
   */
  readonly onTrustKey?: (trust: PublisherKeyTrustInfo) => void;
  readonly isBusy?: boolean;
  readonly testId?: string;
  /**
   * False for a manual-entry preview whose fingerprint is derived before any
   * trust record exists; its first-use copy says nothing is recorded yet.
   */
  readonly recorded?: boolean;
  /** Caller-supplied copy; each key falls back to the English default. */
  readonly labels?: Partial<KeyTrustPromptLabels> | undefined;
}

/**
 * Publisher key trust prompt for custom registries and signed recipes. Bundled
 * official keys return null: they are pre-trusted by the shipped trust root
 * and never use trust-on-first-use. Unsigned manual recipes never reach this
 * prompt and never record key trust.
 */
export function KeyTrustPrompt({
  trust,
  onTrustKey,
  isBusy = false,
  testId = 'key-trust-prompt',
  recorded = true,
  labels,
}: KeyTrustPromptProps) {
  const copy = withLabelDefaults(DEFAULT_KEY_TRUST_PROMPT_LABELS, labels);
  if (trust.status === 'official') return null;
  const trusted = trust.status === 'trusted-custom';

  return (
    <ListRow tone="outline" padding="md" className="flex flex-col gap-3" data-testid={testId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{copy.heading}</p>
          <p className="text-sm text-muted-foreground">
            {copy.description(trust.status, recorded)}
          </p>
        </div>
        <Badge variant={trusted ? 'secondary' : 'outline'} data-testid="key-trust-status">
          {copy.status(trust.status, recorded)}
        </Badge>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{copy.publisher}</dt>
          <dd data-testid="key-trust-publisher">{trust.publisherId}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.keyId}</dt>
          <dd data-testid="key-trust-id">{trust.keyId}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">{copy.fingerprint}</dt>
          <dd>
            <code className="break-all text-xs" data-testid="key-trust-fingerprint">
              {trust.displayFingerprint}
            </code>
          </dd>
        </div>
        {trust.rotatedFromKeyId !== undefined ? (
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">{copy.rotation}</dt>
            <dd data-testid="key-trust-rotation">{copy.rotationFrom(trust.rotatedFromKeyId)}</dd>
          </div>
        ) : null}
      </dl>
      {trusted ? null : (
        <Alert>
          <AlertTitle>{copy.compareTitle}</AlertTitle>
          <AlertDescription>{copy.compareBody}</AlertDescription>
        </Alert>
      )}
      {!trusted && onTrustKey !== undefined ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onTrustKey(trust)}
            disabled={isBusy}
          >
            {copy.trustKey}
          </Button>
          <span className="text-sm text-muted-foreground">{copy.trustKeyHelp}</span>
        </div>
      ) : null}
    </ListRow>
  );
}
