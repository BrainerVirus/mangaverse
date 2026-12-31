import {
  Card,
  cn,
  Dialog,
  DialogDescription,
  DialogTitle,
  notify,
  sheetRowClass,
} from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import {
  ArrowRight,
  Download,
  EyeOff,
  Info,
  Link2,
  type IconComponent,
} from '@app/design-system/icons';
import { useCallback } from 'react';

import { DialogContent } from '@/components/LocalizedChrome.js';
import { copyText } from '@/lib/copy-details.js';

import { selectMainAction, type StoreActions } from '../../model/store-actions.js';
import { canHide } from '../../model/store-page.js';
import type { StoreSource } from '../../model/store-source.js';
import { ShopDrawing } from '../shop/Shop.js';
import { useShopCopy } from '../shop/use-shop-copy.js';
import { ACTION_LABELS } from '../store-labels.js';
import { useSourceNotice } from '../use-source-notice.js';

interface SourceQuickLookProps {
  readonly open: boolean;
  /** Kept while it closes, so its content does not vanish. */
  readonly source: StoreSource | null;
  readonly actions: StoreActions;
  readonly offline: boolean;
  readonly busy: boolean;
  readonly onOpenDetails: (sourceId: string) => void;
  readonly onHide: (sourceId: string) => void;
  readonly onClose: () => void;
  /** Whether it is still on screen, its exit included. */
  readonly onPresence: (isUp: boolean) => void;
}

/**
 * A shop lifted off the street beside its menu, from a hold, a right-click or Space. The dock and
 * the details offer the same things, except hiding the source, which the list undoes.
 */
export function SourceQuickLook({ open, source, onClose, ...props }: SourceQuickLookProps) {
  return (
    <Dialog
      open={open && source !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {source === null ? null : (
        <DialogContent size="lg" surface="none" data-testid="source-quick-look">
          <Look {...props} source={source} onClose={onClose} />
        </DialogContent>
      )}
    </Dialog>
  );
}

/** The app's own address on the web. The desktop app has none that opens for anyone else. */
function linkTo(sourceId: string): string | null {
  const { origin, protocol } = globalThis.location;
  return protocol.startsWith('http')
    ? `${origin}/extensions?source=${encodeURIComponent(sourceId)}`
    : null;
}

function Look({
  source,
  actions,
  offline,
  busy,
  onOpenDetails,
  onHide,
  onClose,
  onPresence,
}: Omit<SourceQuickLookProps, 'open' | 'source'> & { readonly source: StoreSource }) {
  const { t, i18n } = useLingui();
  const copy = useShopCopy(source);
  const notice = useSourceNotice(source);
  const presence = useCallback(
    (_element: HTMLElement | null) => {
      onPresence(true);
      return () => onPresence(false);
    },
    [onPresence],
  );
  // It leaves first: what an action opens never shares the screen with it.
  const leave = (run: (id: string) => void) => () => {
    onClose();
    run(source.id);
  };
  const copyLink = (link: string) => () => {
    onClose();
    void copyText(link).then((isCopied) => {
      if (isCopied) {
        notify.success(t({ id: 'detail.share.copied', message: 'Link copied' }));
      } else {
        notify.failure({
          key: 'store-copy-link',
          message: t({ id: 'store.toast.copyFailed', message: 'The link could not be copied' }),
        });
      }
    });
  };
  const main = selectMainAction(source, offline);
  const link = linkTo(source.id);
  return (
    <div
      ref={presence}
      className="flex flex-col items-center gap-3.5 tablet:flex-row tablet:justify-center tablet:gap-6"
    >
      <div className="street-look-shop shrink-0">
        <ShopDrawing source={source} />
      </div>
      <Card className="w-72 max-w-full shrink-0 overflow-hidden">
        <DialogTitle className="sr-only">{source.name}</DialogTitle>
        <div className="px-4 py-3">
          <DialogDescription>
            {notice ?? source.description ?? source.pitch ?? copy.plaque ?? copy.label}
          </DialogDescription>
        </div>
        <ul className="flex flex-col divide-y divide-border border-t border-border">
          {main === null ? null : (
            <Item
              icon={
                main.name === 'install' || source.state.kind === 'update' ? Download : ArrowRight
              }
              label={i18n._(ACTION_LABELS[main.name])}
              disabled={!main.enabled || busy}
              onChoose={leave(actions[main.name])}
            />
          )}
          <Item
            icon={Info}
            label={t({ id: 'store.look.details', message: 'See its details' })}
            onChoose={leave(onOpenDetails)}
          />
          {link === null ? null : (
            <Item
              icon={Link2}
              label={t({ id: 'store.look.copy', message: 'Copy link' })}
              onChoose={copyLink(link)}
            />
          )}
          {canHide(source) ? (
            <Item
              icon={EyeOff}
              label={t({ id: 'store.look.hide', message: 'Do not show in the store' })}
              onChoose={leave(onHide)}
            />
          ) : null}
        </ul>
      </Card>
    </div>
  );
}

function Item({
  icon: Icon,
  label,
  disabled = false,
  onChoose,
}: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly disabled?: boolean;
  readonly onChoose: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        disabled={disabled}
        className={cn(sheetRowClass, 'rounded-none px-4 font-semibold disabled:opacity-50')}
        onClick={onChoose}
      >
        <Icon aria-hidden="true" />
        {label}
      </button>
    </li>
  );
}
