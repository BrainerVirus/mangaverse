import { cn } from '@app/design-system';

import { LocalDbErrorBanner, PersistenceErrorBanner } from './PersistenceErrorBanner.js';
import { RendererImportBanner } from './RendererImportBanner.js';
import { InstallGuidance } from './InstallGuidance.js';
import { UpdatePrompt } from './UpdatePrompt.js';
import { ContentFilterNotice } from './ContentFilterNotice.js';

/**
 * One in-flow notice stack shared by the shell and the reader. The banners used
 * to be fixed overlays at the top of the viewport, which covered the page header
 * and the first row of content at 390px and 1440px. Sticky keeps each notice
 * visible while scrolling without ever painting over the header.
 *
 * On a phone (`max-tablet:static`) a tall install/update banner pinned to the top
 * would take a quarter of the viewport and let content scroll under it; it now
 * scrolls away like the page. Desktop keeps the sticky stack.
 *
 * The install banner and the ask-first update prompt belong to the shell only:
 * the reader must never offer to swap the worker mid-chapter.
 */
export function AppNotices({
  className,
  surface = 'shell',
}: {
  readonly className?: string;
  readonly surface?: 'shell' | 'reader';
}) {
  return (
    <div
      data-app-notices
      className={cn('sticky top-0 z-40 flex shrink-0 flex-col gap-2 max-tablet:static', className)}
    >
      <LocalDbErrorBanner />
      <RendererImportBanner />
      <PersistenceErrorBanner />
      {surface === 'shell' ? (
        <>
          <UpdatePrompt />
          <ContentFilterNotice />
          <InstallGuidance />
        </>
      ) : null}
    </div>
  );
}
