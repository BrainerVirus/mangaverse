import { useLingui } from '@lingui/react/macro';
import { Link, useNavigate, useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import {
  BookOpen,
  ChevronRight,
  Compass,
  Copy,
  Mail,
  RefreshCw,
  Search,
  UserRound,
} from 'lucide-react';
import { useMemo } from 'react';
import { Button, Input, buttonSizes, buttonVariants, cn } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';

import { accountGateRequired } from '../lib/account-gate.js';
import { failureMessage } from '../lib/app-feedback.js';
import { WordmarkSeal } from './shell/ThemeMenu.js';
import { ThemedStatusPage } from './StatusPage.js';

const ACTION_SIZE = buttonSizes.lg;

/**
 * `reloadDocument` is for the root's own error page: the shell around the router is gone, so
 * only a fresh document (new providers, new root data) is a real way back.
 */
function BackToLibrary({
  reloadDocument = false,
  variant = 'outline',
}: {
  readonly reloadDocument?: boolean;
  readonly variant?: 'default' | 'outline';
}) {
  const { t } = useLingui();
  return (
    <Link
      to="/library"
      replace
      reloadDocument={reloadDocument}
      className={cn(buttonVariants[variant], ACTION_SIZE)}
    >
      <BookOpen aria-hidden />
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

/**
 * The root route's own failure: the shell, its providers and the root data broke, so the
 * route-level Retry (reset the boundary, reload the loaders) would render the same broken
 * tree again. Both ways out load a fresh document instead. It is chromeless (no shell) and
 * announced as an alert, because nothing else on screen can tell the user.
 */
export function RootErrorPage(props: ErrorComponentProps) {
  return (
    <LocaleScope>
      <LocalizedRouteErrorPage {...props} fatal />
    </LocaleScope>
  );
}

/** The chromeless pages' wordmark: the seal and the name, as the shell and landing draw it. */
function ChromelessWordmark({ className }: { readonly className?: string }) {
  return (
    <p className={cn('flex items-center gap-2.5 text-foreground', className)}>
      <WordmarkSeal />
      {/* oxlint-disable-next-line shadcn/no-unknown-classes -- app lint misses @utility classes. */}
      <span className="type-wordmark text-xl">MangaVerse</span>
    </p>
  );
}

/** A short reference for one failure, so a report and the log can be matched. */
function useErrorReport(error: unknown) {
  return useMemo(() => {
    const kind = error instanceof Error && error.name !== '' ? error.name : 'Error';
    const where = typeof globalThis.location === 'object' ? globalThis.location.pathname : '';
    // A stable short reference from the error and page, so the same failure keeps one ID.
    const seed = `${kind}|${where}|${error instanceof Error ? error.message : String(error)}`;
    let hash = 0;
    for (const char of seed) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
    const id = hash.toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
    return { kind, where, id, text: `${kind}${where === '' ? '' : ` · ${where}`} · ${id}` };
  }, [error]);
}

/** Only the error's type and the page it happened on: the thrown text stays in the log. */
function ErrorDetails({ report }: { readonly report: ReturnType<typeof useErrorReport> }) {
  const { t } = useLingui();
  return (
    <details className="group mx-auto w-full max-w-prose border-t border-border pt-3 text-center">
      <summary className="type-label mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center justify-center gap-1.5 text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        {t({ id: 'status.details', message: 'Technical details' })}
      </summary>
      <pre className="type-meta mt-2 rounded-control bg-muted p-3 text-start font-mono break-words whitespace-pre-wrap text-foreground">
        {report.text}
      </pre>
    </details>
  );
}

function LocalizedRouteErrorPage({
  error,
  reset,
  fatal = false,
}: ErrorComponentProps & { readonly fatal?: boolean }) {
  const { t } = useLingui();
  const router = useRouter();
  const report = useErrorReport(error);
  const page = (
    <ThemedStatusPage
      scene={fatal ? 'crash' : 'error'}
      focusHeading
      // The crash page's wrapper is already the alert; a second live region would read twice.
      live={!fatal}
      eyebrow={
        fatal
          ? t({ id: 'status.crash.eyebrow', message: 'App error' })
          : t({ id: 'status.error.eyebrow', message: 'Page error' })
      }
      title={t({ id: 'status.error.title', message: 'Something went wrong' })}
      description={failureMessage(
        error,
        t({
          id: 'status.error.fallback',
          message: 'This page could not be shown. Your library is safe on this device; try again.',
        }),
      )}
      actions={
        <>
          <Button
            size="lg"
            onClick={() => {
              if (fatal) {
                globalThis.location.reload();
                return;
              }
              // Reload the loaders first, then clear the boundary, so the page renders once from
              // fresh data instead of re-throwing on the data that just failed.
              void router.invalidate().finally(reset);
            }}
          >
            <RefreshCw aria-hidden />
            {t({ id: 'state.error.retry', message: 'Retry' })}
          </Button>
          <BackToLibrary reloadDocument={fatal} />
          <Button
            size="lg"
            variant="ghost"
            onClick={() => {
              void globalThis.navigator?.clipboard?.writeText(report.text);
            }}
          >
            <Copy aria-hidden />
            {t({ id: 'status.copyDetails', message: 'Copy error details' })} · {report.id}
          </Button>
        </>
      }
      details={<ErrorDetails report={report} />}
    />
  );
  if (!fatal) return page;
  return (
    <div role="alert" className="min-h-dvh bg-background px-4 pt-6">
      <ChromelessWordmark className="justify-center" />
      {page}
    </div>
  );
}

export function NotFoundPage() {
  return (
    <LocaleScope>
      <LocalizedNotFoundPage />
    </LocaleScope>
  );
}

/** Searches the library for what the broken address may have meant. */
function NotFoundSearch() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const label = t({ id: 'status.notFound.searchLabel', message: 'Search your library' });
  return (
    <search className="w-full max-w-md">
      {/* react-doctor-disable-next-line react-doctor/no-prevent-default -- ruling: status-404-search: the library search must stay a client route change on the status page; a native GET would reload the app shell and drop local route state. */}
      <form
        className="flex w-full items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const raw = new FormData(event.currentTarget).get('q');
          const q = typeof raw === 'string' ? raw.trim() : '';
          void navigate({ to: '/search', search: q === '' ? {} : { q } });
        }}
      >
        <Input
          type="search"
          name="q"
          aria-label={label}
          placeholder={label}
          enterKeyHint="search"
        />
        <Button type="submit" size="lg" variant="outline">
          <Search aria-hidden />
          {t({ id: 'status.notFound.search', message: 'Search' })}
        </Button>
      </form>
    </search>
  );
}

function LocalizedNotFoundPage() {
  const { t } = useLingui();
  return (
    <ThemedStatusPage
      scene="notfound"
      focusHeading
      eyebrow={t({ id: 'status.notFound.eyebrow', message: 'Error 404' })}
      title={t({ id: 'status.notFound.title', message: 'Page not found' })}
      description={t({
        id: 'status.notFound.description',
        message: "This address doesn't lead anywhere in MangaVerse.",
      })}
      search={<NotFoundSearch />}
      actions={
        <>
          <BackToLibrary variant="default" />
          <Link to="/discover" className={cn(buttonVariants.outline, ACTION_SIZE)}>
            <Compass aria-hidden />
            {t({ id: 'status.notFound.discover', message: 'Go to Discover' })}
          </Link>
        </>
      }
    />
  );
}

/**
 * Entry-flow status page for an expired invitation link (chromeless: no app shell or
 * navigation). Recovery goes back to the email-code sign-in or continues locally.
 */
export function InviteExpiredPage() {
  return (
    <LocaleScope>
      <LocalizedInviteExpiredPage />
    </LocaleScope>
  );
}

function LocalizedInviteExpiredPage() {
  const { t } = useLingui();
  return (
    <main className="relative isolate flex min-h-dvh flex-col bg-background">
      <header className="flex items-center gap-3 px-4 py-4 sm:px-8">
        <ChromelessWordmark />
      </header>
      <div className="flex flex-1 flex-col items-center">
        <ThemedStatusPage
          scene="invite"
          focusHeading
          eyebrow={t({ id: 'status.invite.eyebrow', message: 'Sign-in' })}
          title={t({ id: 'status.invite.title', message: 'This invite link has expired' })}
          description={t({
            id: 'status.invite.description',
            message:
              'Invite links work for 7 days. Ask for a new one, or sign in with a code sent to your email.',
          })}
          actions={
            <>
              <Link
                to="/"
                search={{ signIn: true }}
                className={cn(buttonVariants.default, ACTION_SIZE)}
              >
                <Mail aria-hidden />
                {t({ id: 'status.invite.code', message: 'Email me a code' })}
              </Link>
              <Link
                to="/"
                search={{ signIn: true }}
                className={cn(buttonVariants.outline, ACTION_SIZE)}
              >
                <UserRound aria-hidden />
                {t({ id: 'status.invite.otherEmail', message: 'Use a different email' })}
              </Link>
            </>
          }
          {...(accountGateRequired()
            ? {}
            : {
                tertiary: (
                  <Link to="/onboarding" className={cn(buttonVariants.link, buttonSizes.default)}>
                    {t({ id: 'status.invite.local', message: 'Continue without an account' })}
                  </Link>
                ),
              })}
        />
      </div>
    </main>
  );
}
