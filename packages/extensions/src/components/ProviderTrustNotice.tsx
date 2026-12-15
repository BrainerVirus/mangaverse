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
import type { ProviderTrustSummary } from '../types.js';

/**
 * One badge for the S15 trust/lifecycle state. A signed, trusted recipe needs
 * no badge; the bundled first-party provider is marked built-in, never legacy.
 */
export function ProviderTrustBadge({
  trust,
}: {
  readonly trust: ProviderTrustSummary | undefined;
}) {
  if (trust === undefined) return null;
  if (trust.refused === 'revoked') {
    return (
      <Badge variant="destructive" data-testid="provider-trust-badge">
        Revoked
      </Badge>
    );
  }
  if (trust.refused === 'held') {
    return (
      <Badge variant="outline" data-testid="provider-trust-badge">
        On hold
      </Badge>
    );
  }
  if (trust.trustClass === 'official-bundled') {
    return (
      <Badge variant="secondary" data-testid="provider-trust-badge">
        Built-in
      </Badge>
    );
  }
  if (trust.trustClass === 'unsigned' || trust.trustClass === 'signed-unverified') {
    return (
      <Badge variant="outline" data-testid="provider-trust-badge">
        Unverified
      </Badge>
    );
  }
  return null;
}

export interface ProviderTrustActions {
  readonly onReinstall?: (() => void) | undefined;
  readonly onDecline?: (() => void) | undefined;
  readonly onHold?: (() => void) | undefined;
  readonly isBusy?: boolean | undefined;
}

function noticeCopy(trust: ProviderTrustSummary): {
  readonly title: string;
  readonly body: string;
  readonly destructive: boolean;
} | null {
  if (trust.refused === 'revoked') {
    return {
      title: 'Provider revoked',
      body: 'Its version or publisher key is on a revocation list, so new searches, updates and downloads are refused. Chapters already stored on this device stay readable. Reinstall a verified version or uninstall it.',
      destructive: true,
    };
  }
  if (trust.refused === 'held' && trust.heldByDefault) {
    return {
      title: 'Unsigned provider on hold',
      body: `It was installed without a publisher signature, so it makes no new provider calls until you choose. Keep it as it is to use it${
        trust.canReinstall ? ', or reinstall it from a signed source' : ''
      }. Chapters already stored on this device stay readable.`,
      destructive: false,
    };
  }
  if (trust.refused === 'held') {
    return {
      title: 'Provider on hold',
      body: `You put it on hold, so new provider calls are refused until you keep it${
        trust.canReinstall ? ' or reinstall it from a signed source' : ''
      }. Trusting its publisher key later does not lift the hold. Chapters already stored on this device stay readable.`,
      destructive: false,
    };
  }
  if (trust.trustClass !== 'unsigned' && trust.trustClass !== 'signed-unverified') return null;
  const why =
    trust.trustClass === 'unsigned'
      ? 'It was installed without a publisher signature.'
      : 'Its publisher key has not been verified out of band on this device.';
  if (trust.decision === 'declined') {
    return {
      title: 'Kept as unverified',
      body: `${why} You chose to keep it as it is. You can still ${
        trust.canReinstall ? 'reinstall it from a signed source or ' : ''
      }put it on hold.`,
      destructive: false,
    };
  }
  return {
    title: 'Unverified provider',
    body: `${why} Nothing changes until you choose: reinstall it from a signed source, keep it as it is, or put it on hold so it makes no new provider calls.`,
    destructive: false,
  };
}

/** Hold needs a confirmation: only Keep, a verified reinstall or uninstall lifts it. */
function HoldConfirmDialog({
  providerName,
  canReinstall,
  isBusy,
  onConfirm,
}: {
  readonly providerName: string;
  readonly canReinstall: boolean;
  readonly isBusy: boolean;
  readonly onConfirm: () => void;
}) {
  return (
    <Dialog>
      <DialogTrigger
        render={<Button type="button" size="sm" variant="outline" disabled={isBusy} />}
      >
        Put on hold
      </DialogTrigger>
      <DialogContent size="sm" data-testid="provider-hold-dialog">
        <DialogHeader>
          <DialogTitle>Put {providerName} on hold?</DialogTitle>
          <DialogDescription>
            It stays installed and its stored chapters stay readable, but it makes no new provider
            calls until you keep it{canReinstall ? ' or reinstall it from a verified source' : ''}.
            Turning it on again does not lift the hold.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" disabled={isBusy} onClick={onConfirm}>
            Put on hold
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
}: ProviderTrustActions & {
  readonly trust: ProviderTrustSummary | undefined;
  readonly providerName: string;
}) {
  if (trust === undefined) return null;
  const copy = noticeCopy(trust);
  if (copy === null) return null;
  const reinstall = trust.canReinstall && onReinstall !== undefined;
  // Keep lifts a hold (default or chosen) but never a revocation.
  const decline = trust.canDecline && trust.refused !== 'revoked' && onDecline !== undefined;
  const holdAction = trust.canHold && trust.refused === null ? onHold : undefined;
  const hold = holdAction !== undefined;
  return (
    <Alert
      {...(copy.destructive ? { variant: 'destructive' as const } : {})}
      data-testid="provider-trust-notice"
    >
      <AlertTitle>{copy.title}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-3">
          <p>{copy.body}</p>
          {reinstall || decline || hold ? (
            <div className="flex flex-wrap gap-2">
              {reinstall ? (
                <Button type="button" size="sm" disabled={isBusy} onClick={onReinstall}>
                  Reinstall from a signed source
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
                  Keep as is
                </Button>
              ) : null}
              {holdAction !== undefined ? (
                <HoldConfirmDialog
                  providerName={providerName}
                  canReinstall={trust.canReinstall}
                  isBusy={isBusy}
                  onConfirm={holdAction}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </AlertDescription>
    </Alert>
  );
}
