import { useLingui } from '@lingui/react/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@app/design-system';
import { SheetContent } from '@/components/LocalizedChrome';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { ChapterId, LibraryStatus, MangaId } from '@app/shared';
import { toLibraryEntryId } from '@app/shared';
import { X } from '@app/design-system/icons';
import { fetchMangaDownloads, downloadsQueryKeys } from '@/features/downloads';
import { localMangaDetailQueryOptions } from '@/queries/manga-detail-refresh.js';
import {
  createAddToLibraryMutationOptions,
  createLibraryOrganizationMutationOptions,
} from '@/queries/library-mutation-options.js';
import { useLocalDb, useLocalDbStatus } from '@/providers/local-db-provider.js';
import { useQuickLookStore, type QuickLookTarget } from '@/stores/useQuickLookStore.js';
import { useQuickLookDocked } from '../use-quick-look-docked.js';
import { QuickLookPreview, type QuickLookDetailsState } from './QuickLookPreview.js';

export interface QuickLookHostProps {
  readonly onOpenManga: (mangaId: MangaId) => void;
  readonly onOpenChapter?: ((chapterId: ChapterId) => void) | undefined;
  readonly sourceLabels?: Readonly<Record<string, string>> | undefined;
}

/**
 * Mounts the Quick Look pane for the page's grid. Only the open session loads local data and
 * mutations, so closed pages (and their tests) need no query client or database handle.
 */
export function QuickLookHost(props: QuickLookHostProps) {
  const target = useQuickLookStore((state) => state.target);
  if (target === null) return null;
  return (
    <LocaleScope>
      <QuickLookSession target={target} {...props} />
    </LocaleScope>
  );
}

// tw-animate utilities are generated from the shared stylesheet; app lint cannot resolve them.
const DOCK_ENTER_CLASS =
  // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses tw-animate utilities.
  'animate-in fade-in slide-in-from-right-6 duration-standard ease-settle motion-reduce:animate-none';
const PREVIEW_CROSSFADE_CLASS =
  // oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses tw-animate utilities.
  'animate-in fade-in duration-micro motion-reduce:animate-none';

function focusActiveGridCard(): void {
  const active = document.querySelector<HTMLElement>('[data-roving-index][tabindex="0"]');
  active?.focus({ preventScroll: true });
}

function isPopupOwnedEscape(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) return true;
  const target = event.target;
  if (!(target instanceof Element)) return false;
  return (
    target.closest(
      '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [popover]',
    ) !== null
  );
}

interface QuickLookSessionProps extends QuickLookHostProps {
  readonly target: QuickLookTarget;
}

function QuickLookSession({
  target,
  onOpenManga,
  onOpenChapter,
  sourceLabels,
}: QuickLookSessionProps) {
  const { t } = useLingui();
  const docked = useQuickLookDocked();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const dbReady = dbStatus === 'ready' && db !== null;
  const queryClient = useQueryClient();
  const close = useQuickLookStore((state) => state.close);

  const detailQuery = useQuery({
    ...localMangaDetailQueryOptions(db!, target.mangaId),
    enabled: dbReady,
  });
  const downloadsQuery = useQuery({
    queryKey: downloadsQueryKeys.forManga(target.mangaId),
    queryFn: () => fetchMangaDownloads(db!, target.mangaId),
    enabled: dbReady,
  });
  const addMutation = useMutation(
    createAddToLibraryMutationOptions(db, queryClient, target.mangaId, target.manga),
  );
  const organizeMutation = useMutation(createLibraryOrganizationMutationOptions(db, queryClient));

  const detail = detailQuery.data ?? null;
  const detailsState: QuickLookDetailsState = detailQuery.isError
    ? 'error'
    : detailQuery.isPending || !dbReady
      ? 'loading'
      : 'ready';
  const manga = detail?.manga ?? target.manga;
  const title = manga?.canonicalTitle ?? t({ id: 'quickLook.title', message: 'Quick look' });

  // The docked pane is non-modal: Escape closes it from anywhere outside a popup it owns.
  // react-doctor-disable-next-line team-conventions/no-use-effect -- ruling: web-effect-quicklook-escape: the docked pane is non-modal, so Escape must be caught at window level even when focus is on the grid or inside the pane; the Sheet owns its own Escape below 1280px.
  useEffect(() => {
    if (!docked) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isPopupOwnedEscape(event)) return;
      event.preventDefault();
      focusActiveGridCard();
      close();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [close, docked]);

  const returnAndClose = () => {
    focusActiveGridCard();
    close();
  };

  const openDetails = () => {
    close();
    onOpenManga(target.mangaId);
  };

  const openChapter =
    onOpenChapter === undefined
      ? undefined
      : (chapterId: ChapterId) => {
          close();
          onOpenChapter(chapterId);
        };

  const handleStatusChange = (status: LibraryStatus) => {
    const entryId = detail?.libraryEntry?.id;
    if (entryId === undefined) return;
    organizeMutation.mutate({ type: 'set_entries_status', entryIds: [entryId], status });
  };

  const handleAddToLibrary = () => {
    if (addMutation.isPending) return;
    addMutation.mutate(toLibraryEntryId(globalThis.crypto.randomUUID()));
  };

  const preview = (
    <QuickLookPreview
      manga={manga}
      detail={detail}
      detailsState={detailsState}
      downloads={downloadsQuery.data}
      downloadsError={downloadsQuery.isError}
      sourceLabels={sourceLabels}
      isAddPending={addMutation.isPending}
      isStatusPending={organizeMutation.isPending}
      onStatusChange={handleStatusChange}
      onAddToLibrary={handleAddToLibrary}
      onOpenChapter={openChapter}
      onOpenDetails={openDetails}
      onRetry={() => void detailQuery.refetch()}
    />
  );

  if (docked) {
    return (
      <aside
        aria-label={t({ id: 'quickLook.title', message: 'Quick look' })}
        data-testid="quick-look-dock"
        className="sticky top-4 w-90 shrink-0 self-start"
      >
        <div className={DOCK_ENTER_CLASS}>
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-2">
              <CardTitle level={2} className="min-w-0 break-words">
                {title}
              </CardTitle>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t({ id: 'quickLook.close', message: 'Close quick look' })}
                onClick={returnAndClose}
              >
                <X aria-hidden="true" />
              </Button>
            </CardHeader>
            <CardContent>
              <div
                key={target.mangaId}
                data-testid="quick-look-preview"
                className={PREVIEW_CROSSFADE_CLASS}
              >
                {preview}
              </div>
            </CardContent>
          </Card>
        </div>
      </aside>
    );
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent className="tablet:max-w-md">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {t({
              id: 'quickLook.sheetDescription',
              message: 'Preview this title without leaving the grid.',
            })}
          </SheetDescription>
        </SheetHeader>
        <div data-testid="quick-look-sheet" className="min-h-0 flex-1 overflow-y-auto">
          <div
            key={target.mangaId}
            data-testid="quick-look-preview"
            className={PREVIEW_CROSSFADE_CLASS}
          >
            {preview}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
