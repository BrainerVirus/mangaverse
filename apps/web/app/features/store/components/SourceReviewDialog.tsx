import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@app/design-system';
import type { ProviderUpdateCheck } from '@app/extensions';
import { useLingui } from '@lingui/react/macro';
import { ShieldCheck, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

import { DialogContent } from '@/components/LocalizedChrome.js';

import type { SourceFacts } from '../model/store-page.js';
import type { StoreSource } from '../model/store-source.js';
import type { ReviewStatus } from '../use-source-review.js';
import { ShopDrawing } from './shop/Shop.js';
import { SourceContentFlags, SourceFactsList, UpdateFactsList } from './SourceFactsList.js';

export interface SourceReviewDialogProps {
  readonly open: boolean;
  readonly mode: 'install' | 'update';
  readonly source: StoreSource | null;
  readonly facts: SourceFacts | null;
  /** What the update adds; `undefined` for an install. */
  readonly update: ProviderUpdateCheck | undefined;
  readonly status: ReviewStatus;
  /** A warning about the reader's content languages. */
  readonly notice?: ReactNode;
  readonly onConfirm: () => void;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}

/** The confirmation every install needs, and every update that asks for something new. */
export function SourceReviewDialog({ open, onClose, ...props }: SourceReviewDialogProps) {
  return (
    <Dialog
      presentation="auto"
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {props.source === null ? null : (
        <DialogContent size="md" data-testid="source-review">
          <Review {...props} source={props.source} onClose={onClose} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function Review({
  mode,
  source,
  facts,
  update,
  status,
  notice,
  onConfirm,
  onRetry,
  onClose,
}: Omit<SourceReviewDialogProps, 'open' | 'source'> & { readonly source: StoreSource }) {
  const { t } = useLingui();
  const updating = mode === 'update';
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {updating
            ? t({ id: 'store.review.update', message: 'Review the update' })
            : t({ id: 'store.review.install', message: 'Review before you install' })}
        </DialogTitle>
      </DialogHeader>
      <DialogBody>
        <Identity source={source} verified={facts?.verified === true} />
        {updating ? <UpdateWarning update={update} /> : <InstallPromise />}
        {notice}
        {facts === null ? null : updating && update !== undefined ? (
          <UpdateFactsList source={source} facts={facts} update={update} />
        ) : (
          <>
            <SourceContentFlags facts={facts} />
            <SourceFactsList source={source} facts={facts} />
          </>
        )}
      </DialogBody>
      <Progress status={status} />
      <Answers
        updating={updating}
        status={status}
        onConfirm={onConfirm}
        onRetry={onRetry}
        onClose={onClose}
      />
    </>
  );
}

/** Whose shop it is, so the reader knows what the review is about before reading a fact. */
function Identity({
  source,
  verified,
}: {
  readonly source: StoreSource;
  readonly verified: boolean;
}) {
  const { t } = useLingui();
  const line = [
    verified ? t({ id: 'store.badge.verified', message: 'Verified publisher' }) : null,
    `v${source.version}`,
  ];
  return (
    <div className="flex items-center gap-3.5">
      <div className="flex h-21 w-16 shrink-0 items-end overflow-hidden rounded-control border border-edge bg-muted">
        <ShopDrawing source={source} />
      </div>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="type-heading break-words">{source.name}</h3>
        <DialogDescription>{line.filter((part) => part !== null).join(' · ')}</DialogDescription>
      </div>
    </div>
  );
}

function InstallPromise() {
  const { t } = useLingui();
  return (
    <Alert density="compact">
      <ShieldCheck aria-hidden="true" className="text-success" />
      <AlertDescription>
        {t({
          id: 'store.review.installBody',
          message:
            'A source is a list of instructions, not a program. It can connect only to the sites below.',
        })}
      </AlertDescription>
    </Alert>
  );
}

/** Why this update is not one tap. */
function UpdateWarning({ update }: { readonly update: ProviderUpdateCheck | undefined }) {
  const { t } = useLingui();
  const reasons = (update?.reviewReasons ?? []).map((reason): string => {
    switch (reason) {
      case 'domains':
        return t({ id: 'store.review.reason.domains', message: 'It will connect to a new site.' });
      case 'permissions':
        return t({
          id: 'store.review.reason.permissions',
          message: 'It asks for a new permission.',
        });
      case 'content-flags':
        return t({
          id: 'store.review.reason.content',
          message: 'It has content it did not have before.',
        });
      case 'publisher-key':
        return t({
          id: 'store.review.reason.key',
          message: 'It is signed with another key than the version you have.',
        });
      case 'provider-refused':
        return t({
          id: 'store.review.reason.refused',
          message: 'The version you have is on hold or blocked.',
        });
      case 'web-access':
        return t({
          id: 'store.review.reason.web',
          message: 'The new version does not work on the web, so this source would stop here.',
        });
    }
  });
  return (
    <Alert density="compact" data-testid="update-additions">
      <TriangleAlert aria-hidden="true" className="text-warning" />
      <AlertDescription>
        {reasons.length === 0 ? null : (
          <strong className="font-semibold">{reasons.join(' ')} </strong>
        )}
        {t({ id: 'store.review.updateWhy', message: 'That is why we ask before we update.' })}
      </AlertDescription>
    </Alert>
  );
}

function Progress({ status }: { readonly status: ReviewStatus }) {
  const { t } = useLingui();
  const progress = (): string => {
    switch (status) {
      case 'preparing':
        return t({ id: 'store.review.preparing', message: 'Checking the source…' });
      case 'applying':
        return t({ id: 'store.review.applying', message: 'Saving…' });
      case 'ready':
        return t({
          id: 'store.review.ready',
          message: 'Checked. Nothing changes until you confirm.',
        });
      case 'changed':
        return t({
          id: 'store.review.changed',
          message: 'The list has changed. Review this source again before you go on.',
        });
      case 'gone':
        return t({ id: 'store.review.gone', message: 'This source is not offered right now.' });
      case 'failed':
        return t({
          id: 'store.review.failed',
          message: 'The source could not be checked now. Nothing was changed.',
        });
    }
  };
  // The button already shows a check under way and its end, so only a problem takes a line.
  const isProblem = status === 'changed' || status === 'gone' || status === 'failed';
  return (
    <output className={isProblem ? 'block shrink-0 type-body font-semibold' : 'sr-only'}>
      {progress()}
    </output>
  );
}

function Answers({
  updating,
  status,
  onConfirm,
  onRetry,
  onClose,
}: Pick<SourceReviewDialogProps, 'status' | 'onConfirm' | 'onRetry' | 'onClose'> & {
  readonly updating: boolean;
}) {
  const { t } = useLingui();
  return (
    <DialogFooter className="flex-row flex-nowrap">
      <Button type="button" variant="ghost" disabled={status === 'applying'} onClick={onClose}>
        {updating
          ? t({ id: 'store.review.notNow', message: 'Not now' })
          : t({ id: 'store.review.cancel', message: 'Cancel' })}
      </Button>
      {status === 'failed' || status === 'changed' ? (
        <Button type="button" className="flex-1" onClick={onRetry}>
          {status === 'changed'
            ? t({ id: 'store.review.again', message: 'Review again' })
            : t({ id: 'store.review.retry', message: 'Try again' })}
        </Button>
      ) : (
        <Button
          type="button"
          className="flex-1"
          disabled={status !== 'ready'}
          aria-busy={status === 'preparing' || status === 'applying'}
          onClick={onConfirm}
        >
          {updating
            ? t({ id: 'store.action.update', message: 'Update' })
            : t({ id: 'store.action.install', message: 'Install' })}
        </Button>
      )}
    </DialogFooter>
  );
}
