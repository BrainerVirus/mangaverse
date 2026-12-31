import { useRef, useSyncExternalStore } from 'react';
import { useLingui } from '@lingui/react/macro';
import { Button, GlassPanel } from '@app/design-system';
import { landingRise, useGsapContext, useReducedMotion } from '@app/design-system/motion';
import { LoaderCircle, RefreshCw } from '@app/design-system/icons';
import {
  applyUpdate,
  dismissUpdate,
  getUpdateState,
  subscribeToUpdateState,
} from '../lib/service-worker.js';
import { LocaleScope } from '../i18n/LocaleScope.js';

/**
 * Ask-first shell update (W9). The waiting worker is only activated when this button
 * is pressed, and `AppNotices` never renders this on the reader surface, so a chapter
 * is never swapped mid-read.
 */
export function UpdatePrompt() {
  return (
    <LocaleScope>
      <LocalizedUpdatePrompt />
    </LocaleScope>
  );
}

function LocalizedUpdatePrompt() {
  const state = useSyncExternalStore(subscribeToUpdateState, getUpdateState, getUpdateState);
  if (state === 'idle') return null;

  return <UpdatePromptCard isApplying={state === 'applying'} />;
}

function UpdatePromptCard({ isApplying }: { readonly isApplying: boolean }) {
  const { t } = useLingui();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const reducedMotion = useReducedMotion();

  useGsapContext(cardRef, () => {
    const card = cardRef.current;
    if (card === null) return;
    landingRise(card, { reducedMotion });
  }, [reducedMotion]);

  const title = t({ id: 'notices.update.title', message: 'A new version is ready' });

  return (
    <section
      aria-label={title}
      data-testid="update-prompt"
      data-notice-bottom=""
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col px-3 pb-3 tablet:px-6 tablet:pb-6"
    >
      <div
        ref={cardRef}
        className="pointer-events-auto mx-auto w-full max-w-md tablet:ms-auto tablet:me-0"
      >
        <GlassPanel data-alert="" level="thick" tone="raised" elevation={3} padding="sm" plate>
          <output className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="grid size-9 shrink-0 place-items-center rounded-control bg-primary text-primary-foreground shadow-sm"
            >
              {isApplying ? (
                <LoaderCircle className="size-4 motion-safe:animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <div className="flex flex-col gap-0.5">
                <p data-alert-title="" className="type-label font-semibold text-foreground">
                  {title}
                </p>
                <p className="type-meta text-glass-muted-foreground">
                  {t({
                    id: 'notices.update.body',
                    message: 'The reader stays on this chapter until you update.',
                  })}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={isApplying}
                  aria-busy={isApplying}
                  onClick={applyUpdate}
                >
                  {isApplying ? (
                    <>
                      <LoaderCircle
                        className="size-3.5 motion-safe:animate-spin"
                        aria-hidden="true"
                      />
                      {t({ id: 'notices.update.applying', message: 'Updating…' })}
                    </>
                  ) : (
                    t({ id: 'notices.update.now', message: 'Update now' })
                  )}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isApplying}
                  onClick={dismissUpdate}
                >
                  {t({ id: 'notices.update.later', message: 'Later' })}
                </Button>
              </div>
            </div>
          </output>
        </GlassPanel>
      </div>
      <div aria-hidden="true" className="safe-area-bottom">
        <div className="h-14 tablet:hidden" />
      </div>
    </section>
  );
}
