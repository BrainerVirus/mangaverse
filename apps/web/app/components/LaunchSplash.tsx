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
    <output
      aria-label={t({ id: 'status.loadingPage', message: 'Loading page' })}
      data-launch-splash={returningOnly ? 'returning' : 'always'}
      className="fixed inset-0 grid place-items-center bg-background"
    >
      <span className="sr-only">{t({ id: 'library.paginator.loading', message: 'Loading…' })}</span>
      <span className="tablet:hidden">
        <BrandLogo size="xl" />
      </span>
    </output>
  );
}
