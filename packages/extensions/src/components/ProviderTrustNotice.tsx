import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@app/design-system';
import type { LocalizedText } from '../core/index.js';
import type { ProviderTrustSummary } from '../types.js';
import { withLabelDefaults } from './label-defaults.js';

export interface ProviderTrustBadgeLabels {
  readonly revoked: string;
  readonly held: string;
  readonly paused: string;
  readonly builtIn: string;
  readonly unverified: string;
}

export const DEFAULT_PROVIDER_TRUST_BADGE_LABELS: ProviderTrustBadgeLabels = {
  revoked: 'Revoked',
  held: 'On hold',
  paused: 'Paused',
  builtIn: 'Built-in',
  unverified: 'Unverified',
};

/**
 * One badge for the S15 trust/lifecycle state. A signed, trusted recipe needs
 * no badge; the bundled first-party provider is marked built-in, never legacy.
 */
export function ProviderTrustBadge({
  trust,
  labels,
}: {
  readonly trust: ProviderTrustSummary | undefined;
  readonly labels?: Partial<ProviderTrustBadgeLabels> | undefined;
}) {
  const copy = withLabelDefaults(DEFAULT_PROVIDER_TRUST_BADGE_LABELS, labels);
  if (trust === undefined) return null;
  if (trust.refused === 'revoked') {
    return (
      <Badge variant="destructive" data-testid="provider-trust-badge">
        {copy.revoked}
      </Badge>
    );
  }
  if (trust.refused === 'held') {
    return (
      <Badge variant="outline" data-testid="provider-trust-badge">
        {copy.held}
      </Badge>
    );
  }
  if (trust.refused === 'paused') {
    return (
      <Badge variant="outline" data-testid="provider-trust-badge">
        {copy.paused}
      </Badge>
    );
  }
  if (trust.trustClass === 'official-bundled') {
    return (
      <Badge variant="soft" data-testid="provider-trust-badge">
        {copy.builtIn}
      </Badge>
    );
  }
  if (trust.trustClass === 'unsigned' || trust.trustClass === 'signed-unverified') {
    return (
      <Badge variant="outline" data-testid="provider-trust-badge">
        {copy.unverified}
      </Badge>
    );
  }
  return null;
}

export interface ProviderTrustNoticeLabels {
  readonly revokedTitle: string;
  readonly revokedBody: string;
  readonly unsignedHeldTitle: string;
  /** Keyed by whether a verified reinstall is possible for this provider. */
  readonly unsignedHeldBody: (canReinstall: boolean) => string;
  readonly heldTitle: string;
  /** Keyed by whether a verified reinstall is possible for this provider. */
  readonly heldBody: (canReinstall: boolean) => string;
  readonly pausedTitle: string;
  readonly pausedBody: string;
  /** The owner's reason in the reader's language. */
  readonly pausedReason: (reason: LocalizedText) => string;
  readonly unsignedReason: string;
  readonly unverifiedKeyReason: string;
  readonly keptUnverifiedTitle: string;
  /** The trust-class reason, then whether a verified reinstall is possible. */
  readonly keptUnverifiedBody: (reason: string, canReinstall: boolean) => string;
  readonly unverifiedTitle: string;
  /** The trust-class reason sentence. */
  readonly unverifiedBody: (reason: string) => string;
  readonly reinstallFromSignedSource: string;
  readonly keepAsIs: string;
  readonly putOnHold: string;
  readonly holdDialogTitle: (providerName: string) => string;
  /** Keyed by whether a verified reinstall is possible for this provider. */
  readonly holdDialogBody: (canReinstall: boolean) => string;
  readonly close: string;
}

export const DEFAULT_PROVIDER_TRUST_NOTICE_LABELS: ProviderTrustNoticeLabels = {
  revokedTitle: 'Provider revoked',
  revokedBody:
    'Its version or publisher key is on a revocation list, so new searches, updates and downloads are refused. Chapters already stored on this device stay readable. Reinstall a verified version or uninstall it.',
  unsignedHeldTitle: 'Unsigned provider on hold',
  unsignedHeldBody: (canReinstall) =>
    `It was installed without a publisher signature, so it makes no new provider calls until you choose. Keep it as it is to use it${
      canReinstall ? ', or reinstall it from a signed source' : ''
    }. Chapters already stored on this device stay readable.`,
  heldTitle: 'Provider on hold',
  heldBody: (canReinstall) =>
    `You put it on hold, so new provider calls are refused until you keep it${
      canReinstall ? ' or reinstall it from a signed source' : ''
    }. Trusting its publisher key later does not lift the hold. Chapters already stored on this device stay readable.`,
  pausedTitle: 'Source paused',
  pausedBody:
    'MangaVerse paused this source, so it makes no new calls for now. Chapters already stored on this device stay readable.',
  pausedReason: (reason) => reason.en,
  unsignedReason: 'It was installed without a publisher signature.',
  unverifiedKeyReason: 'Its publisher key has not been verified out of band on this device.',
  keptUnverifiedTitle: 'Kept as unverified',
  keptUnverifiedBody: (reason, canReinstall) =>
    `${reason} You chose to keep it as it is. You can still ${
      canReinstall ? 'reinstall it from a signed source or ' : ''
    }put it on hold.`,
  unverifiedTitle: 'Unverified provider',
  unverifiedBody: (reason) =>
    `${reason} Nothing changes until you choose: reinstall it from a signed source, keep it as it is, or put it on hold so it makes no new provider calls.`,
  reinstallFromSignedSource: 'Reinstall from a signed source',
  keepAsIs: 'Keep as is',
  putOnHold: 'Put on hold',
  holdDialogTitle: (providerName) => `Put ${providerName} on hold?`,
  holdDialogBody: (canReinstall) =>
    `It stays installed and its stored chapters stay readable, but it makes no new provider calls until you keep it${
      canReinstall ? ' or reinstall it from a verified source' : ''
    }. Turning it on again does not lift the hold.`,
  close: 'Close',
};

export interface ProviderTrustActions {
  readonly onReinstall?: (() => void) | undefined;
  readonly onDecline?: (() => void) | undefined;
  readonly onHold?: (() => void) | undefined;
  readonly isBusy?: boolean | undefined;
}

function noticeCopy(
  trust: ProviderTrustSummary,
  labels: ProviderTrustNoticeLabels,
): {
  readonly title: string;
  readonly body: string;
  readonly reason?: string;
  readonly destructive: boolean;
} | null {
  if (trust.refused === 'revoked') {
    return {
      title: labels.revokedTitle,
      body: labels.revokedBody,
      destructive: true,
    };
  }
  if (trust.refused === 'held' && trust.heldByDefault) {
    return {
      title: labels.unsignedHeldTitle,
      body: labels.unsignedHeldBody(trust.canReinstall),
      destructive: false,
    };
  }
  if (trust.refused === 'held') {
    return {
      title: labels.heldTitle,
      body: labels.heldBody(trust.canReinstall),
      destructive: false,
    };
  }
  if (trust.refused === 'paused') {
    const reason = trust.pausedReason ?? null;
    return {
      title: labels.pausedTitle,
      body: labels.pausedBody,
      ...(reason === null ? {} : { reason: labels.pausedReason(reason) }),
      destructive: false,
    };
  }
  if (trust.trustClass !== 'unsigned' && trust.trustClass !== 'signed-unverified') return null;
  const why = trust.trustClass === 'unsigned' ? labels.unsignedReason : labels.unverifiedKeyReason;
  if (trust.decision === 'declined') {
    return {
      title: labels.keptUnverifiedTitle,
      body: labels.keptUnverifiedBody(why, trust.canReinstall),
      destructive: false,
    };
  }
  return {
    title: labels.unverifiedTitle,
    body: labels.unverifiedBody(why),
    destructive: false,
  };
}

/** Keep lifts a hold (default or chosen) but never a revocation; nothing here lifts a pause. */
function availableActions(trust: ProviderTrustSummary) {
  const { refused } = trust;
  return {
    reinstall: trust.canReinstall && refused !== 'paused',
    decline: trust.canDecline && refused !== 'revoked' && refused !== 'paused',
    hold: trust.canHold && refused === null,
  };
}

/** Hold needs a confirmation: only Keep, a verified reinstall or uninstall lifts it. */
function HoldConfirmDialog({
  providerName,
  canReinstall,
  isBusy,
  onConfirm,
  labels,
}: {
  readonly providerName: string;
  readonly canReinstall: boolean;
  readonly isBusy: boolean;
  readonly onConfirm: () => void;
  readonly labels: ProviderTrustNoticeLabels;
}) {
  return (
    <Dialog>
      <DialogTrigger
        render={<Button type="button" size="sm" variant="outline" disabled={isBusy} />}
      >
        {labels.putOnHold}
      </DialogTrigger>
      <DialogContent size="sm" data-testid="provider-hold-dialog" closeLabel={labels.close}>
        <DialogHeader>
          <DialogTitle>{labels.holdDialogTitle(providerName)}</DialogTitle>
          <DialogDescription>{labels.holdDialogBody(canReinstall)}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" disabled={isBusy} onClick={onConfirm}>
            {labels.putOnHold}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The explicit S15 cutover choices for one provider: reinstall (full current
 * verification), keep as is (decline), or hold. Revoked and held rows explain
 * the refusal. Verified and built-in providers render nothing.
 */
export function ProviderTrustNotice({
  trust,
  providerName,
  onReinstall,
  onDecline,
  onHold,
  isBusy = false,
  labels,
}: ProviderTrustActions & {
  readonly trust: ProviderTrustSummary | undefined;
  readonly providerName: string;
  /** Caller-supplied copy; each key falls back to the English default. */
  readonly labels?: Partial<ProviderTrustNoticeLabels> | undefined;
}) {
  const copy = withLabelDefaults(DEFAULT_PROVIDER_TRUST_NOTICE_LABELS, labels);
  if (trust === undefined) return null;
  const notice = noticeCopy(trust, copy);
  if (notice === null) return null;
  const actions = availableActions(trust);
  const reinstall = actions.reinstall && onReinstall !== undefined;
  const decline = actions.decline && onDecline !== undefined;
  const holdAction = actions.hold ? onHold : undefined;
  const hold = holdAction !== undefined;
  return (
    <Alert
      {...(notice.destructive ? { variant: 'destructive' as const } : {})}
      data-testid="provider-trust-notice"
    >
      <AlertTitle>{notice.title}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-3">
          {notice.reason === undefined ? null : <p>{notice.reason}</p>}
          <p>{notice.body}</p>
          {reinstall || decline || hold ? (
            <div className="flex flex-wrap gap-2">
              {reinstall ? (
                <Button type="button" size="sm" disabled={isBusy} onClick={onReinstall}>
                  {copy.reinstallFromSignedSource}
                </Button>
              ) : null}
              {decline ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={onDecline}
                >
                  {copy.keepAsIs}
                </Button>
              ) : null}
              {holdAction !== undefined ? (
                <HoldConfirmDialog
                  providerName={providerName}
                  canReinstall={trust.canReinstall}
                  isBusy={isBusy}
                  onConfirm={holdAction}
                  labels={copy}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </AlertDescription>
    </Alert>
  );
}
