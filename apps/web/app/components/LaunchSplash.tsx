import { buttonSizes, buttonVariants, cn } from '@app/design-system';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { BrandLogo } from './BrandLogo.js';

interface LaunchSplashProps {
  /** Hidden by the stylesheet unless the root carries `data-returning`. */
  readonly returningOnly?: boolean;
}

/**
 * What the web app shows while it finds out who is reading: the logo on the theme's canvas
 * on phones, the plain canvas from the tablet class up. Never route content, so a signed-out
 * visitor cannot see a heading, provider UI or tab bar.
 *
 * If the start hangs (storage that never answers, scripts that never load) a line and a way to
 * reload appear after a few seconds. The stylesheet alone times them, and Reload is a link, so
 * they work in the prerendered page too.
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
      <div
        data-launch-slow
        className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 px-6 pb-16 text-center"
      >
        <p className="text-sm text-muted-foreground">
          {t({ id: 'launch.slow', message: 'This is taking longer than usual.' })}
        </p>
        <a href="?" className={cn(buttonVariants.outline, buttonSizes.default)}>
          {t({ id: 'launch.reload', message: 'Reload' })}
        </a>
      </div>
    </div>
  );
}
