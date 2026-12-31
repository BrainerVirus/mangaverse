import { useCallback, useRef } from 'react';
import type { FormEvent, ReactNode, RefObject } from 'react';
import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { ArrowLeft, CircleAlert, LoaderCircle, Mail, RefreshCw } from '@app/design-system/icons';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  FieldError,
  Input,
  Label,
  OTPInput,
  cn,
  useStateReducer,
} from '@app/design-system';

/** The email carries a 6-digit code; anything shorter cannot be verified. */
const CODE_LENGTH = 6;

/** A pragmatic address shape (`local@host`, no spaces); the server still decides deliverability. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

export interface SignInFormProps {
  readonly isRequesting: boolean;
  readonly isSubmitting: boolean;
  /** True once a code request has resolved neutrally; shows the code step. */
  readonly codeSent: boolean;
  readonly error: string | null;
  /** A returned promise settles with the request; the form's double-tap guard follows it. */
  onRequestCode: (email: string) => void | Promise<unknown>;
  /** A returned promise settles with the submit, like {@link onRequestCode}. */
  onSubmit: (input: { readonly email: string; readonly code: string }) => void | Promise<unknown>;
  /** Returns to the email step (a different address, or after a neutral request). */
  onEditEmail: () => void;
  /**
   * `gate` is the landing's focused sign-in card (book Option A): step title and lead,
   * full-width primary buttons, a field hint and the two-up recovery row. `settings`
   * keeps the compact inline form inside Settings → Sync and its own invite intro.
   */
  readonly variant?: 'settings' | 'gate';
  /** Gate only: focus the email field when the visitor asked to open the panel. */
  readonly autoFocusEmail?: boolean;
}

interface FormState {
  readonly email: string;
  readonly code: string;
}

type FormEventAction =
  | { readonly type: 'email'; readonly value: string }
  | { readonly type: 'code'; readonly value: string };

/**
 * Single-flight guard for code requests/submits: `busy` flips only after the parent
 * re-renders, so a fast double tap could otherwise fire two OTP requests (each counts
 * toward the server's hourly send cap). Blocks while busy or in flight; resets when
 * busy falls, via render-adjust state, or when the action's own promise settles: a request
 * that answers before React renders `busy` never shows a fall, and must not block forever.
 */
function useSingleFlight(busy: boolean) {
  const [inFlight, setInFlight] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );
  const [wasBusy, setWasBusy] = useStateReducer((_previous: boolean, next: boolean) => next, busy);
  if (busy !== wasBusy) {
    setWasBusy(busy);
    if (!busy) setInFlight(false);
  }
  return {
    blocked: busy || inFlight,
    run: (action: () => void | Promise<unknown>) => {
      if (busy || inFlight) return;
      setInFlight(true);
      const release = () => setInFlight(false);
      const settled = action();
      if (settled !== undefined) settled.then(release, release);
    },
  };
}

function formReducer(state: FormState, event: FormEventAction): FormState {
  if (event.type === 'email') return { ...state, email: event.value };
  return { ...state, code: event.value };
}

/**
 * The current sync IPC contract returns only a message; translate known ones in the
 * active catalog and keep unknown failures intact.
 */
function signInErrorMessageCopy(active: I18n, message: string): string {
  switch (message) {
    case 'Enter your email address.':
      return active._(msg({ id: 'signin.emailRequired', message: `Enter your email address.` }));
    case 'Could not reach the sync service. Check your connection.':
      return active._(
        msg({
          id: 'signin.unreachable',
          message: `Could not reach the sync service. Check your connection.`,
        }),
      );
    case 'Too many sign-in emails were requested. Wait up to an hour and try again.':
      return active._(
        msg({
          id: 'signin.emailLimit',
          message: `Too many sign-in emails were requested. Wait up to an hour and try again.`,
        }),
      );
    case 'Too many attempts. Wait a moment and try again.':
      return active._(
        msg({
          id: 'signin.attempts',
          message: `Too many attempts. Wait a moment and try again.`,
        }),
      );
    case 'That code is not valid or has expired. Request a new code.':
      return active._(
        msg({
          id: 'signin.expired',
          message: `That code is not valid or has expired. Request a new code.`,
        }),
      );
    case 'Enter your email and the code you were sent.':
      return active._(
        msg({
          id: 'signin.required',
          message: `Enter your email and the code you were sent.`,
        }),
      );
    case 'The sync service returned an unexpected sign-in response.':
      return active._(
        msg({
          id: 'signin.unexpected',
          message: `The sync service returned an unexpected sign-in response.`,
        }),
      );
    case 'This account is not set up for sync. Ask the project owner to provision it.':
      return active._(
        msg({
          id: 'signin.provision',
          message: `This account is not set up for sync. Ask the project owner to provision it.`,
        }),
      );
  }
  const status = /^(?:Could not send a code|Sign-in failed) \(HTTP (\d{3})\)\.$/.exec(message)?.[1];
  if (!status) return message;
  return message.startsWith('Sign-in')
    ? active._(msg({ id: 'signin.failed', message: `Sign-in failed (HTTP ${status}).` }))
    : active._(
        msg({ id: 'signin.sendFailed', message: `Could not send a code (HTTP ${status}).` }),
      );
}

/**
 * Passwordless email sign-in (#481): email → send a one-time code → enter the code.
 *
 * The app only calls Supabase's OTP endpoints, never sign-up. The "code sent" copy is
 * deliberately neutral ("if that email has an account"), so the form cannot be used to
 * find out whether a given address is provisioned.
 */
export function SignInForm(props: SignInFormProps) {
  return (
    <LocaleScope>
      <LocalizedSignInForm {...props} />
    </LocaleScope>
  );
}

/**
 * A server error as one destructive alert, announced politely via `role="alert"` and
 * focused once on mount so keyboard and screen-reader users land on the reason.
 */
function SignInErrorAlert({
  id,
  title,
  children,
}: {
  readonly id: string;
  readonly title?: string | undefined;
  readonly children: ReactNode;
}) {
  const focusOnMount = useCallback((node: HTMLDivElement | null) => {
    if (node !== null) node.focus();
  }, []);
  return (
    <Alert
      ref={focusOnMount}
      id={id}
      tabIndex={-1}
      variant="destructive"
      density="compact"
      role="alert"
    >
      <CircleAlert aria-hidden="true" />
      {title === undefined ? null : <AlertTitle>{title}</AlertTitle>}
      <AlertDescription className="wrap-anywhere">{children}</AlertDescription>
    </Alert>
  );
}

/**
 * True when the sign-in service itself failed (unreachable, or the code request answered
 * with an HTTP error), so nothing was sent. The gate answers that with a titled alert and a
 * "Try again" primary; validation and rate-limit messages keep their own text.
 */
function isServiceUnreachable(error: string | null): boolean {
  if (error === null) return false;
  return (
    error === 'Could not reach the sync service. Check your connection.' ||
    /^Could not send a code \(HTTP \d{3}\)\.$/.test(error)
  );
}

function SignInError({
  error,
  titled,
}: {
  readonly error: string | null;
  readonly titled: boolean;
}) {
  const { t, i18n: active } = useLingui();
  if (error === null) return null;
  if (titled && isServiceUnreachable(error)) {
    return (
      <SignInErrorAlert
        key={error}
        id="sync-signin-error"
        title={t({ id: 'signin.serviceDownTitle', message: `Couldn't reach the sign-in service` })}
      >
        {t({
          id: 'signin.serviceDownBody',
          message: `Check your connection, then try again. Nothing was sent.`,
        })}
      </SignInErrorAlert>
    );
  }
  return (
    <SignInErrorAlert key={error} id="sync-signin-error">
      {signInErrorMessageCopy(active, error)}
    </SignInErrorAlert>
  );
}

function emailDescribedBy({
  emailInvalidShown,
  gate,
  codeSent,
  hasError,
}: {
  readonly emailInvalidShown: boolean;
  readonly gate: boolean;
  readonly codeSent: boolean;
  readonly hasError: boolean;
}): string | undefined {
  const ids: string[] = [];
  if (emailInvalidShown) ids.push('sync-email-error');
  if (gate && !emailInvalidShown) ids.push('sync-email-hint');
  if (!codeSent && hasError) ids.push('sync-signin-error');
  return ids.length > 0 ? ids.join(' ') : undefined;
}

function EmailInput({
  assignRef,
  value,
  disabled,
  invalidShown,
  describedBy,
  placeholder,
  className,
  onChange,
  onValidEmail,
}: {
  assignRef: (node: HTMLInputElement | null) => void;
  value: string;
  disabled: boolean;
  invalidShown: boolean;
  describedBy: string | undefined;
  placeholder?: string;
  className?: string;
  onChange: (value: string) => void;
  onValidEmail: () => void;
}) {
  return (
    <Input
      ref={assignRef}
      id="sync-email"
      type="email"
      autoComplete="email"
      inputMode="email"
      enterKeyHint="send"
      value={value}
      disabled={disabled}
      {...(placeholder !== undefined ? { placeholder } : {})}
      {...(className !== undefined ? { className } : {})}
      {...(invalidShown ? { 'aria-invalid': true } : {})}
      {...(describedBy !== undefined ? { 'aria-describedby': describedBy } : {})}
      onChange={(event) => {
        onChange(event.target.value);
        if (isValidEmail(event.target.value)) onValidEmail();
      }}
    />
  );
}

function EmailField({
  value,
  disabled,
  invalidShown,
  describedBy,
  hint,
  gate,
  focusOnEntry,
  inputRef,
  onChange,
  onValidEmail,
}: {
  value: string;
  disabled: boolean;
  invalidShown: boolean;
  describedBy: string | undefined;
  hint: boolean;
  gate: boolean;
  focusOnEntry: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (value: string) => void;
  onValidEmail: () => void;
}) {
  const { t } = useLingui();
  // Select the kept address once when the field remounts focused (returning from the
  // code step or opening sign-in), never on every later click.
  const selectOnFocus = useRef(focusOnEntry);
  const assignRef = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (node !== null && selectOnFocus.current) {
        selectOnFocus.current = false;
        node.focus();
        node.select();
      }
    },
    [inputRef],
  );
  return (
    <div className="grid gap-2">
      <Label htmlFor="sync-email">{t({ id: 'signin.email', message: `Email` })}</Label>
      {gate ? (
        <div className="relative">
          <Mail
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground"
          />
          <EmailInput
            assignRef={assignRef}
            value={value}
            disabled={disabled}
            invalidShown={invalidShown}
            describedBy={describedBy}
            placeholder={t({ id: 'signin.emailPlaceholder', message: `you@example.com` })}
            className="h-11 pl-10"
            onChange={onChange}
            onValidEmail={onValidEmail}
          />
        </div>
      ) : (
        <EmailInput
          assignRef={assignRef}
          value={value}
          disabled={disabled}
          invalidShown={invalidShown}
          describedBy={describedBy}
          onChange={onChange}
          onValidEmail={onValidEmail}
        />
      )}
      {invalidShown ? (
        <FieldError id="sync-email-error" match>
          {t({
            id: 'signin.emailInvalid',
            message: `Enter a valid email address, like name@example.com.`,
          })}
        </FieldError>
      ) : hint ? (
        <p id="sync-email-hint" className="type-meta text-muted-foreground">
          {t({
            id: 'signin.emailHint',
            message: `Invite-only: use the address your invite went to.`,
          })}
        </p>
      ) : null}
    </div>
  );
}

function CodeField({
  value,
  disabled,
  hasError,
  onValueChange,
  onValueCommit,
}: {
  value: string;
  disabled: boolean;
  hasError: boolean;
  onValueChange: (value: string) => void;
  onValueCommit: (value: string) => void;
}) {
  const { t } = useLingui();
  // Focus the native input once when the code step mounts, without an autoFocus
  // attribute (the focus move is the step change, not an unrequested page autofocus).
  const focusOnMount = useCallback((node: HTMLDivElement | null) => {
    if (node !== null) node.querySelector<HTMLInputElement>('input')?.focus();
  }, []);
  return (
    <div className="grid gap-2">
      <Label htmlFor="sync-otp-code">{t({ id: 'signin.code', message: `One-time code` })}</Label>
      <div ref={focusOnMount} className="min-w-0">
        <OTPInput
          id="sync-otp-code"
          name="code"
          maxLength={CODE_LENGTH}
          pattern="digits"
          required
          value={value}
          disabled={disabled}
          invalid={hasError}
          aria-describedby={hasError ? 'sync-otp-help sync-signin-error' : 'sync-otp-help'}
          onValueChange={onValueChange}
          onValueCommit={onValueCommit}
        />
      </div>
      <p id="sync-otp-help" className="type-meta text-muted-foreground">
        {t({ id: 'signin.expires', message: `It expires in 10 minutes.` })}
      </p>
    </div>
  );
}

function Spinner() {
  return <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />;
}

function GateStepHeader({
  step,
  email,
}: {
  readonly step: 'email' | 'code';
  readonly email: string;
}) {
  const { t } = useLingui();
  if (step === 'code') {
    return (
      <header className="flex flex-col gap-1.5">
        <h2 tabIndex={-1} className="type-title text-foreground outline-none">
          {t({ id: 'signin.checkEmailTitle', message: `Check your email` })}
        </h2>
        <output className="type-body wrap-anywhere text-muted-foreground">
          {t({
            id: 'signin.sent',
            message: `If that email has an account, a one-time code is on its way to ${email}.`,
          })}
        </output>
      </header>
    );
  }
  return (
    <header className="flex flex-col gap-1.5">
      <h2 tabIndex={-1} className="type-title text-foreground outline-none">
        {t({ id: 'signin.title', message: `Sign in to sync` })}
      </h2>
      <p className="type-body text-muted-foreground">
        {t({
          id: 'signin.gateIntro',
          message: `Enter your invite email and we’ll send a 6-digit code. Sync is invite-only, and there is no public sign-up.`,
        })}
      </p>
    </header>
  );
}

interface EmailStepFormProps {
  readonly gate: boolean;
  readonly busy: boolean;
  readonly canSend: boolean;
  readonly isRequesting: boolean;
  /** The last request failed at the service: the primary reads "Try again". */
  readonly serviceFailed: boolean;
  readonly errorAlert: ReactNode;
  readonly emailValue: string;
  readonly emailInvalidShown: boolean;
  readonly describedBy: string | undefined;
  readonly focusOnEntry: boolean;
  readonly emailInputRef: RefObject<HTMLInputElement | null>;
  readonly onEmailChange: (value: string) => void;
  readonly onValidEmail: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

function EmailStepForm({
  gate,
  busy,
  canSend,
  isRequesting,
  serviceFailed,
  errorAlert,
  emailValue,
  emailInvalidShown,
  describedBy,
  focusOnEntry,
  emailInputRef,
  onEmailChange,
  onValidEmail,
  onSubmit,
}: EmailStepFormProps) {
  const { t } = useLingui();
  return (
    <>
      {gate ? (
        <GateStepHeader step="email" email={emailValue} />
      ) : (
        <p className="type-body text-muted-foreground">
          {t({
            id: 'signin.intro',
            message: `Sync is invite-only. Enter your email and we’ll send a one-time code. There is no public sign-up.`,
          })}
        </p>
      )}
      <form noValidate className="@container flex flex-col gap-4" onSubmit={onSubmit}>
        {errorAlert}
        <EmailField
          value={emailValue}
          disabled={busy}
          invalidShown={emailInvalidShown}
          describedBy={describedBy}
          hint={gate}
          gate={gate}
          focusOnEntry={focusOnEntry}
          inputRef={emailInputRef}
          onChange={onEmailChange}
          onValidEmail={onValidEmail}
        />
        <div className="flex">
          <Button
            type="submit"
            size={gate ? 'lg' : 'default'}
            className={gate ? 'w-full' : undefined}
            // The gate keeps its primary at full colour: an empty or malformed address is
            // answered by the inline FieldError on submit, not a washed-out disabled button.
            disabled={gate ? busy : !canSend}
            aria-busy={isRequesting}
          >
            {isRequesting ? (
              <>
                {gate ? <Spinner /> : null}
                {t({ id: 'signin.sending', message: `Sending…` })}
              </>
            ) : serviceFailed ? (
              <>
                <RefreshCw aria-hidden="true" />
                {t({ id: 'signin.tryAgain', message: `Try again` })}
              </>
            ) : gate ? (
              t({ id: 'signin.emailCode', message: `Email me a code` })
            ) : (
              t({ id: 'signin.send', message: `Send code` })
            )}
          </Button>
        </div>
      </form>
    </>
  );
}

interface CodeStepFormProps {
  readonly gate: boolean;
  readonly busy: boolean;
  readonly isRequesting: boolean;
  readonly isSubmitting: boolean;
  readonly errorAlert: ReactNode;
  readonly email: string;
  readonly code: string;
  readonly canSend: boolean;
  readonly canVerify: boolean;
  readonly hasError: boolean;
  readonly onCodeChange: (value: string) => void;
  readonly onCodeCommit: (value: string) => void;
  readonly onEditEmail: () => void;
  readonly onResend: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

function CodeStepForm({
  gate,
  busy,
  isRequesting,
  isSubmitting,
  errorAlert,
  email,
  code,
  canSend,
  canVerify,
  hasError,
  onCodeChange,
  onCodeCommit,
  onEditEmail,
  onResend,
  onSubmit,
}: CodeStepFormProps) {
  const { t } = useLingui();
  return (
    <>
      {gate ? (
        <GateStepHeader step="code" email={email} />
      ) : (
        <output className="type-body wrap-anywhere text-muted-foreground">
          {t({
            id: 'signin.sent',
            message: `If that email has an account, a one-time code is on its way to ${email}.`,
          })}
        </output>
      )}
      <form noValidate className="@container flex flex-col gap-4" onSubmit={onSubmit}>
        <CodeField
          value={code}
          disabled={busy}
          hasError={hasError}
          onValueChange={onCodeChange}
          onValueCommit={onCodeCommit}
        />
        {errorAlert}
        <div className="flex">
          <Button
            type="submit"
            size={gate ? 'lg' : 'default'}
            className={gate ? 'w-full' : undefined}
            disabled={!canVerify}
            aria-busy={isSubmitting}
          >
            {isSubmitting ? (
              <>
                {gate ? <Spinner /> : null}
                {t({ id: 'signin.verifying', message: `Verifying…` })}
              </>
            ) : (
              t({ id: 'signin.verify', message: `Verify code` })
            )}
          </Button>
        </div>
        {gate ? (
          <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="h-auto min-h-11 w-full whitespace-normal px-4 py-2 text-center"
              disabled={busy}
              onClick={onEditEmail}
            >
              <ArrowLeft aria-hidden="true" />
              {t({ id: 'signin.change', message: `Use a different email` })}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="lg"
              className="h-auto min-h-11 w-full whitespace-normal px-4 py-2 text-center"
              disabled={!canSend}
              aria-busy={isRequesting}
              onClick={onResend}
            >
              <RefreshCw aria-hidden="true" />
              {isRequesting
                ? t({ id: 'signin.sending', message: `Sending…` })
                : t({ id: 'signin.resend', message: `Resend code` })}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={onEditEmail}>
              {t({ id: 'signin.change', message: `Use a different email` })}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={!canSend}
              aria-busy={isRequesting}
              onClick={onResend}
            >
              {isRequesting
                ? t({ id: 'signin.sending', message: `Sending…` })
                : t({ id: 'signin.resend', message: `Resend code` })}
            </Button>
          </div>
        )}
      </form>
    </>
  );
}

function LocalizedSignInForm({
  isRequesting,
  isSubmitting,
  codeSent,
  error,
  onRequestCode,
  onSubmit,
  onEditEmail,
  variant = 'settings',
  autoFocusEmail = false,
}: SignInFormProps) {
  const gate = variant === 'gate';
  const [form, dispatch] = useStateReducer(formReducer, { email: '', code: '' });
  // The email-format error (proposal §3.5 Sign-in): shown inline after a submit
  // attempt with a malformed address, in place of the browser's own bubble, and
  // cleared as soon as the address becomes valid.
  const [emailInvalidShown, setEmailInvalidShown] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );
  // True once "Use a different email" asks to return to the email step: the remounted
  // field takes focus and selects the kept value.
  const [focusEmailOnReturn, setFocusEmailOnReturn] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );
  const emailInputRef = useRef<HTMLInputElement>(null);
  const email = form.email.trim();
  const busy = isRequesting || isSubmitting;
  const { blocked, run } = useSingleFlight(busy);
  const canSend = email.length > 0 && !blocked;
  const canVerify = form.code.trim().length === CODE_LENGTH && !blocked;

  const tryRequestCode = () => {
    if (!isValidEmail(form.email)) {
      setEmailInvalidShown(true);
      emailInputRef.current?.focus();
      return;
    }
    setEmailInvalidShown(false);
    run(() => onRequestCode(email));
  };
  const trySubmitCode = (code: string) => {
    const trimmed = code.trim();
    if (trimmed.length !== CODE_LENGTH) return;
    run(() => onSubmit({ email, code: trimmed }));
  };
  const editEmail = () => {
    dispatch({ type: 'code', value: '' });
    setFocusEmailOnReturn(true);
    onEditEmail();
  };
  const submitEmail = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy && (gate || canSend)) tryRequestCode();
  };
  const submitCode = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy && canVerify) trySubmitCode(form.code);
  };
  const describedBy = emailDescribedBy({
    emailInvalidShown,
    gate,
    codeSent,
    hasError: error !== null,
  });
  const serviceFailed = gate && !codeSent && isServiceUnreachable(error);
  const errorAlert = <SignInError error={error} titled={serviceFailed} />;

  return (
    <div className={cn('flex flex-col gap-4', gate && 'min-w-0')}>
      {codeSent ? (
        <CodeStepForm
          gate={gate}
          busy={busy}
          isRequesting={isRequesting}
          isSubmitting={isSubmitting}
          errorAlert={errorAlert}
          email={email}
          code={form.code}
          canSend={canSend}
          canVerify={canVerify}
          hasError={error !== null}
          onCodeChange={(value) => dispatch({ type: 'code', value })}
          onCodeCommit={trySubmitCode}
          onEditEmail={editEmail}
          onResend={tryRequestCode}
          onSubmit={submitCode}
        />
      ) : (
        <EmailStepForm
          gate={gate}
          busy={busy}
          canSend={canSend}
          isRequesting={isRequesting}
          serviceFailed={serviceFailed}
          errorAlert={errorAlert}
          emailValue={form.email}
          emailInvalidShown={emailInvalidShown}
          describedBy={describedBy}
          focusOnEntry={autoFocusEmail || focusEmailOnReturn}
          emailInputRef={emailInputRef}
          onEmailChange={(value) => dispatch({ type: 'email', value })}
          onValidEmail={() => setEmailInvalidShown(false)}
          onSubmit={submitEmail}
        />
      )}
    </div>
  );
}
