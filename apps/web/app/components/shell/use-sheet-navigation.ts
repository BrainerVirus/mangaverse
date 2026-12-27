import { useCallback, useRef } from 'react';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { i18n } from '@/i18n/runtime';
import { feedback } from '../../lib/app-feedback.js';
import type { NavItem } from './nav-items.js';

/**
 * Upper bound on waiting for the sheet's exit (a 200 ms slide and backdrop fade)
 * before routing anyway, so a stuck or skipped animation cannot eat the tap.
 */
const SHEET_EXIT_FALLBACK_MS = 400;

/** A sheet link's destination, its label, and the path it was picked on. */
interface PendingPick {
  readonly to: string;
  readonly label: MessageDescriptor;
  readonly from: string;
}

function subscribeBeforeNavigate(
  router: ReturnType<typeof useRouter>,
  listener: () => void,
): () => void {
  if (typeof router.subscribe !== 'function') return () => {};
  return router.subscribe('onBeforeNavigate', listener);
}

export interface SheetNavigation {
  /** The sheet's `onOpenChange`: reopening before the exit finished cancels the pick. */
  changeOpen: (open: boolean) => void;
  /** The sheet's `onOpenChangeComplete`: routes a held pick once the exit has finished. */
  onOpenChangeComplete: (open: boolean) => void;
  /** A sheet link's plain click: close the sheet, then route. */
  closeThenNavigate: (item: Pick<NavItem, 'to' | 'label'>) => void;
  /** Cancels a held sheet pick (e.g. when a tab or rail item is tapped during the exit). */
  cancelPending: () => void;
  /** A ref callback for an element that lives as long as the trigger; unmounting drops a pick. */
  dropPickOnUnmount: () => () => void;
}

/**
 * Navigation from a nav sheet (the phone "More" sheet, the tablet rail's full navigation): a
 * picked link routes once the sheet has closed. Routing while the sheet slid out painted the next
 * page (and its route enter) under the fading scrim: a double exposure that read as a flicker on
 * iPhone (#497). A rejected navigation goes through the app's feedback pipeline under `source`.
 */
export function useSheetNavigation(
  setOpen: (open: boolean) => void,
  source: string,
): SheetNavigation {
  const navigate = useNavigate();
  const router = useRouter();
  const pendingRef = useRef<PendingPick | null>(null);
  const cleanupRef = useRef<(() => void) | undefined>(undefined);

  const dropPick = useCallback(() => {
    pendingRef.current = null;
    cleanupRef.current?.();
    cleanupRef.current = undefined;
  }, []);

  // Stable across renders: the trigger unmounting (a route that leaves this shell) drops a pick
  // still waiting on the sheet's exit.
  const dropPickOnUnmount = useCallback(() => dropPick, [dropPick]);

  // The sheet is already closed when the route runs, so a rejected navigation would leave the tap
  // with no answer: it is logged for Diagnostics and toasted with a Retry that routes again. Each
  // retry is the user's own press, so a failure never loops.
  const routeTo = (pick: PendingPick) => {
    navigate({ to: pick.to }).catch((error: unknown) => {
      const label = i18n._(pick.label);
      feedback.onFailure(error, {
        source,
        feedback: {
          surface: 'toast',
          message: i18n._(msg({ id: 'nav.openFailed', message: `Could not open ${label}.` })),
        },
        onRetry: () => routeTo(pick),
      });
    });
  };

  const routePending = (pending: PendingPick | null) => {
    if (pending === null || pendingRef.current !== pending) return;
    dropPick();
    // The page moved on during the exit (a tab tap, Back, or a route that left this shell): that
    // later choice wins over the pick.
    if (router.state.location.pathname !== pending.from) return;
    routeTo(pending);
  };

  const closeThenNavigate = ({ to, label }: Pick<NavItem, 'to' | 'label'>) => {
    dropPick();
    const pending = { to, label, from: router.state.location.pathname };
    pendingRef.current = pending;
    // Cancel the held pick the moment another navigation starts, even before a lazy route
    // commits and updates `router.state.location.pathname` (#909).
    const stopListening = subscribeBeforeNavigate(router, dropPick);
    const timer = window.setTimeout(() => routePending(pending), SHEET_EXIT_FALLBACK_MS);
    cleanupRef.current = () => {
      window.clearTimeout(timer);
      stopListening();
    };
    setOpen(false);
  };

  const changeOpen = (open: boolean) => {
    if (open) dropPick();
    setOpen(open);
  };

  const onOpenChangeComplete = (open: boolean) => {
    if (!open) routePending(pendingRef.current);
  };

  return {
    changeOpen,
    onOpenChangeComplete,
    closeThenNavigate,
    cancelPending: dropPick,
    dropPickOnUnmount,
  };
}
