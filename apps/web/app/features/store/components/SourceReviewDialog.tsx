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
import type { ReactNode } from 'react';

import { DialogContent } from '@/components/LocalizedChrome.js';
import { LocalizedUpdateReviewList } from '@/features/extensions/index.js';

import type { SourceFacts } from '../model/store-page.js';
import type { StoreSource } from '../model/store-source.js';
import type { ReviewStatus } from '../use-source-review.js';
import { SourceContentFlags, SourceFactsList } from './SourceFactsList.js';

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
  const versions =
    update?.remoteVersion === undefined
      ? undefined
      : `${update.currentVersion} → ${update.remoteVersion}`;
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {updating
            ? t({ id: 'store.review.updateTitle', message: `Update ${source.name}` })
            : t({ id: 'store.review.installTitle', message: `Install ${source.name}` })}
        </DialogTitle>
        <DialogDescription>
          {updating
            ? t({
                id: 'store.review.updateBody',
                message: 'Look at what changes before you update.',
              })
            : t({
                id: 'store.review.installBody',
                message:
                  'A source is a list of instructions, not a program. It can connect only to the sites below.',
              })}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {updating && (update?.reviewReasons?.length ?? 0) > 0 ? (
          <Alert density="compact" data-testid="update-additions">
            <AlertDescription>
              <LocalizedUpdateReviewList check={update!} />
            </AlertDescription>
          </Alert>
        ) : null}
        {notice}
        {updating && source.releaseNotes !== null ? (
          <p className="type-body text-muted-foreground">{source.releaseNotes}</p>
        ) : null}
        {facts === null ? null : (
          <>
            <SourceContentFlags facts={facts} />
            <SourceFactsList
              source={source}
              facts={facts}
              {...(versions === undefined ? {} : { version: versions })}
            />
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
  // Two lines are reserved, so the answer of the check moves nothing.
  return (
    <output className="type-meta block min-h-9 shrink-0 text-muted-foreground">{progress()}</output>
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
    <DialogFooter>
      <Button type="button" variant="outline" disabled={status === 'applying'} onClick={onClose}>
        {updating
          ? t({ id: 'store.review.notNow', message: 'Not now' })
          : t({ id: 'store.review.cancel', message: 'Cancel' })}
      </Button>
      {status === 'failed' || status === 'changed' ? (
        <Button type="button" onClick={onRetry}>
          {status === 'changed'
            ? t({ id: 'store.review.again', message: 'Review again' })
            : t({ id: 'store.review.retry', message: 'Try again' })}
        </Button>
      ) : (
        <Button
          type="button"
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
