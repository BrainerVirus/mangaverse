import { buttonSizes, buttonVariants, cn } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { BrandLogo } from './BrandLogo.js';

/** An empty address is the page's own, search terms included. */
const SAME_ADDRESS = '';

interface LaunchSplashProps {
  /** Hidden by the stylesheet unless the root carries `data-returning`. */
  readonly returningOnly?: boolean;
}

/**
 * What the web app shows while it finds out who is reading: the logo on the theme's canvas
 * on phones, the plain canvas from the tablet class up. Never route content, so a signed-out
 * visitor cannot see a heading, provider UI or tab bar.
 *
 * If the start hangs (storage that never answers, scripts that never load) `LaunchSlow` offers a
 * way out. Its clock starts with this element, so a start must keep one splash from its first
 * frame to its last.
 */
export function LaunchSplash({ returningOnly = false }: LaunchSplashProps) {
  return (
    <LocaleScope>
      <LocalizedLaunchSplash returningOnly={returningOnly} />
    </LocaleScope>
  );
}

function LocalizedLaunchSplash({ returningOnly }: Required<LaunchSplashProps>) {
  const { t } = useLingui();
  return (
    <div
      data-launch-splash={returningOnly ? 'returning' : 'always'}
      className="fixed inset-0 grid place-items-center bg-background"
    >
      <output aria-label={t({ id: 'status.loadingPage', message: 'Loading page' })}>
        <span className="sr-only">
          {t({ id: 'library.paginator.loading', message: 'Loading…' })}
        </span>
        <span className="tablet:hidden">
          <BrandLogo size="xl" />
        </span>
      </output>
      <LocalizedLaunchSlow className="absolute inset-x-0 bottom-0 px-6 pb-16" />
    </div>
  );
}

/**
 * A line and a way to reload, a few seconds after it is mounted. The stylesheet alone times them,
 * and Reload is a link to the same address, so they work in the prerendered page too.
 */
function LocalizedLaunchSlow({ className }: { readonly className: string }) {
  const { t } = useLingui();
  return (
    <div data-launch-slow className={cn('flex flex-col items-center gap-3 text-center', className)}>
      <output className="text-sm text-muted-foreground">
        {t({ id: 'launch.slow', message: 'This is taking longer than usual.' })}
      </output>
      {/* react-doctor-disable-next-line react-doctor/anchor-is-valid -- ruling: launch-reload-link: Reload must work before any script runs and keep the search terms; a button needs a script and a form drops them. */}
      <a href={SAME_ADDRESS} className={cn(buttonVariants.outline, buttonSizes.default)}>
        {t({ id: 'launch.reload', message: 'Reload' })}
      </a>
    </div>
  );
}

/** The same way out under a page that stays while the next one loads. */
export function LaunchSlowBar() {
  return (
    <LocaleScope>
      <LocalizedLaunchSlow className="fixed inset-x-0 bottom-0 border-t border-border bg-background px-6 py-4" />
    </LocaleScope>
  );
}
