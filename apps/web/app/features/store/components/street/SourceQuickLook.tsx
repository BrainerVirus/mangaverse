import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { useCallback } from 'react';

import { DialogContent } from '@/components/LocalizedChrome.js';

import type { StoreActions } from '../../model/store-actions.js';
import type { StoreSource } from '../../model/store-source.js';
import { ShopDrawing } from '../shop/Shop.js';
import { useShopCopy } from '../shop/use-shop-copy.js';
import { SourceNotice } from '../SourceNotice.js';
import { SourceActionButton } from '../SourceRow.js';

interface SourceQuickLookProps {
  readonly open: boolean;
  /** Kept while it closes, so its content does not vanish. */
  readonly source: StoreSource | null;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly busy: boolean;
  readonly onOpenDetails: (sourceId: string) => void;
  readonly onClose: () => void;
  /** Whether it is still on screen, its exit included. */
  readonly onPresence: (isUp: boolean) => void;
}

/** A shop up close, from a hold, a right-click or Space. The dock offers the same things. */
export function SourceQuickLook({ open, source, onClose, ...props }: SourceQuickLookProps) {
  return (
    <Dialog
      presentation="auto"
      open={open && source !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {source === null ? null : (
        <DialogContent size="md" data-testid="source-quick-look">
          <Look {...props} source={source} onClose={onClose} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function Look({
  source,
  actions,
  offline,
  busy,
  onOpenDetails,
  onClose,
  onPresence,
}: Omit<SourceQuickLookProps, 'open' | 'source'> & { readonly source: StoreSource }) {
  const { t } = useLingui();
  const copy = useShopCopy(source);
  const presence = useCallback(
    (_element: HTMLElement | null) => {
      onPresence(true);
      return () => onPresence(false);
    },
    [onPresence],
  );
  // The panel leaves first: what an action opens never shares the screen with it.
  const leave = (run: (id: string) => void) => (id: string) => {
    onClose();
    run(id);
  };
  const leaving: StoreActions = {
    ...actions,
    install: leave(actions.install),
    explore: leave(actions.explore),
    applyUpdate: leave(actions.applyUpdate),
    reviewUpdate: leave(actions.reviewUpdate),
    manage: leave(actions.manage),
    updateApp: leave(actions.updateApp),
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{source.name}</DialogTitle>
        <DialogDescription>
          {[copy.sign ?? copy.install, copy.kind, copy.languages]
            .filter((part) => part !== null)
            .join(' · ')}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div ref={presence} className="flex flex-col gap-4 pb-4">
          <div className="mx-auto w-52 max-w-full">
            <ShopDrawing source={source} />
          </div>
          <SourceNotice source={source} />
          {(source.description ?? source.pitch) === null ? null : (
            <p className="type-body">{source.description ?? source.pitch}</p>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => leave(onOpenDetails)(source.id)}>
          {t({ id: 'store.action.details', message: 'Details' })}
        </Button>
        <SourceActionButton source={source} actions={leaving} offline={offline} busy={busy} />
      </DialogFooter>
    </>
  );
}
