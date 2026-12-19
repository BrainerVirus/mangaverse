import { useLingui } from '@lingui/react/macro';
import { Skeleton } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

/**
 * The sign-in card is one fixed shape while the database and session resolve: the same
 * header, field and full-width primary button the email step draws, plus a polite status
 * that is announced without painting text over the skeleton.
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
    <div className="flex flex-col gap-4">
      <output className="sr-only">
        {t({ id: 'landing.opening', message: `Opening sign-in…` })}
      </output>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3.5 w-12" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-3 w-52" />
        </div>
        <Skeleton className="h-11 w-full" />
      </div>
    </div>
  );
}
