import { useLingui } from '@lingui/react/macro';
import { Link, useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { buttonSizes, buttonVariants, cn } from '@app/design-system';
import { ErrorState } from '@/components/LocalizedStates';
import { LocaleScope } from '@/i18n/LocaleScope';

import { failureMessage } from '../lib/app-feedback.js';

function BackToLibrary() {
  const { t } = useLingui();
  return (
    <Link to="/library" replace className={cn(buttonVariants.outline, buttonSizes.default)}>
      {t({ id: 'status.backToLibrary', message: 'Back to library' })}
    </Link>
  );
}

/** Nothing useful can render on this route. The thrown text only reaches the log. */
export function RouteErrorPage(props: ErrorComponentProps) {
  return (
    <LocaleScope>
      <LocalizedRouteErrorPage {...props} />
    </LocaleScope>
  );
}

function LocalizedRouteErrorPage({ error, reset }: ErrorComponentProps) {
  const { t } = useLingui();
  const router = useRouter();
  const title = t({ id: 'status.error.title', message: 'Something went wrong' });
  return (
    <section aria-label={title} className="flex flex-col items-center pb-12">
      <ErrorState
        title={title}
        message={failureMessage(
          error,
          t({
            id: 'status.error.fallback',
            message: 'This page could not be shown. Try again.',
          }),
        )}
        onRetry={() => {
          reset();
          void router.invalidate();
        }}
      />
      <BackToLibrary />
    </section>
  );
}

export function NotFoundPage() {
  return (
    <LocaleScope>
      <LocalizedNotFoundPage />
    </LocaleScope>
  );
}

function LocalizedNotFoundPage() {
  const { t } = useLingui();
  const title = t({ id: 'status.notFound.title', message: 'Page not found' });
  return (
    <section aria-label={title} className="flex flex-col items-center gap-2 p-8 text-center">
      <h1 className="type-display-lg text-foreground">{title}</h1>
      <p className="mb-4 max-w-sm text-sm text-muted-foreground">
        {t({
          id: 'status.notFound.description',
          message: "This address doesn't lead anywhere in MangaVerse.",
        })}
      </p>
      <BackToLibrary />
    </section>
  );
}
