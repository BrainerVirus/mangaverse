import { useLingui } from '@lingui/react/macro';
import { Skeleton } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

/**
 * The sign-in card is one fixed shape while the database and session resolve: the same
 * header, field and full-width primary button the email step draws, plus a polite status
 * that is announced without painting text over the skeleton.
 *
 * The hidden copy keeps the real gate's type metrics and line wrapping (a fixed set of
 * bars could not match the intro across mobile and desktop widths), so the swap from
 * this skeleton to SignInGate does not move the hero or the card below it.
 */
export function SignInSkeleton() {
  return (
    <LocaleScope>
      <LocalizedSignInSkeleton />
    </LocaleScope>
  );
}

function LocalizedSignInSkeleton() {
  const { t } = useLingui();
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <output className="sr-only">
        {t({ id: 'landing.opening', message: `Opening sign-in…` })}
      </output>
      <div aria-hidden="true" className="flex min-w-0 flex-col gap-4">
        <header className="flex flex-col gap-1.5">
          <div className="relative">
            <h2 className="type-title invisible">
              {t({ id: 'signin.title', message: `Sign in to sync` })}
            </h2>
            <Skeleton className="absolute inset-y-0 left-0 w-44" />
          </div>
          <div className="relative">
            <p className="type-body invisible">
              {t({
                id: 'signin.gateIntro',
                message: `Enter your invite email and we’ll send a 6-digit code. Sync is invite-only, and there is no public sign-up.`,
              })}
            </p>
            <span className="absolute inset-0 flex flex-col justify-center gap-1.5">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </span>
          </div>
        </header>
        <div className="grid gap-2">
          <div className="relative">
            <span className="type-label invisible block">
              {t({ id: 'signin.email', message: `Email` })}
            </span>
            <Skeleton className="absolute inset-y-0 left-0 w-12" />
          </div>
          <Skeleton className="h-11 w-full" />
          <div className="relative">
            <p className="type-meta invisible">
              {t({
                id: 'signin.emailHint',
                message: `Invite-only: use the address your invite went to.`,
              })}
            </p>
            <Skeleton className="absolute inset-y-0 left-0 w-52" />
          </div>
        </div>
        <Skeleton className="h-11 w-full" />
      </div>
    </div>
  );
}
