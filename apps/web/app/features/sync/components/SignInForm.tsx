import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { Button, FieldError, Input, Label, OTPInput, useStateReducer } from '@app/design-system';

/** The email carries a 6-digit code; anything shorter cannot be verified. */
const CODE_LENGTH = 6;

/** A pragmatic address shape (`local@host`, no spaces); the server still decides deliverability. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

/**
 * The email field's `aria-describedby`: its format error, plus a server failure
 * while the email step is shown, so either announcement lands on the field.
 */
function emailDescribedBy({
  emailInvalidShown,
  codeSent,
  error,
}: {
  emailInvalidShown: boolean;
  codeSent: boolean;
  error: string | null;
}): string | undefined {
  const ids: string[] = [];
  if (emailInvalidShown) ids.push('sync-email-error');
  if (!codeSent && error !== null) ids.push('sync-otp-error');
  return ids.length > 0 ? ids.join(' ') : undefined;
}

export interface SignInFormProps {
  readonly isRequesting: boolean;
  readonly isSubmitting: boolean;
  /** True once a code request has resolved neutrally; shows the code step. */
  readonly codeSent: boolean;
  readonly error: string | null;
  onRequestCode: (email: string) => void;
  onSubmit: (input: { readonly email: string; readonly code: string }) => void;
  /** Returns to the email step (a different address, or after a neutral request). */
  onEditEmail: () => void;
}

interface FormState {
  readonly email: string;
  readonly code: string;
}

type FormEvent =
  | { readonly type: 'email'; readonly value: string }
  | { readonly type: 'code'; readonly value: string };

/**
 * Single-flight guard for code requests/submits: `busy` flips only after the parent
 * re-renders, so a fast double tap could otherwise fire two OTP requests (each counts
 * toward the server's hourly send cap). Blocks while busy or in flight; resets when
 * busy falls, via render-adjust state.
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
    run: (action: () => void) => {
      if (busy || inFlight) return;
      setInFlight(true);
      action();
    },
  };
}

function formReducer(state: FormState, event: FormEvent): FormState {
  if (event.type === 'email') return { ...state, email: event.value };
  return { ...state, code: event.value };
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

function EmailField({
  value,
  disabled,
  invalidShown,
  describedBy,
  onChange,
  onValidEmail,
}: {
  value: string;
  disabled: boolean;
  invalidShown: boolean;
  describedBy: string | undefined;
  onChange: (value: string) => void;
  onValidEmail: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="grid gap-2">
      <Label htmlFor="sync-email">{t({ id: 'signin.email', message: `Email` })}</Label>
      <Input
        id="sync-email"
        type="email"
        autoComplete="email"
        value={value}
        disabled={disabled}
        {...(invalidShown ? { 'aria-invalid': true } : {})}
        {...(describedBy !== undefined ? { 'aria-describedby': describedBy } : {})}
        onChange={(event) => {
          onChange(event.target.value);
          if (isValidEmail(event.target.value)) onValidEmail();
        }}
      />
      <FieldError id="sync-email-error" match={invalidShown}>
        {t({
          id: 'signin.emailInvalid',
          message: `Enter a valid email address, like name@example.com.`,
        })}
      </FieldError>
    </div>
  );
}

function CodeField({
  value,
  disabled,
  hasError,
  onValueChange,
}: {
  value: string;
  disabled: boolean;
  hasError: boolean;
  onValueChange: (value: string) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="grid gap-2">
      <Label htmlFor="sync-otp-code">{t({ id: 'signin.code', message: `One-time code` })}</Label>
      <OTPInput
        id="sync-otp-code"
        name="code"
        maxLength={CODE_LENGTH}
        pattern="digits"
        required
        value={value}
        disabled={disabled}
        {...(hasError ? { 'aria-describedby': 'sync-otp-error' } : {})}
        onValueChange={onValueChange}
      />
      <p className="text-sm text-muted-foreground">
        {t({
          id: 'signin.instructions',
          message: `Enter the 6-digit code from the email. It expires in 10 minutes. Your library stays local until you choose what to upload.`,
        })}
      </p>
    </div>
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
}: SignInFormProps) {
  const { t } = useLingui();

  // The current sync IPC contract returns only a message. Keep unknown failures intact.
  function translateError(message: string) {
    switch (message) {
      case 'Enter your email address.':
        return t({ id: 'signin.emailRequired', message: `Enter your email address.` });
      case 'Could not reach the sync service. Check your connection.':
        return t({
          id: 'signin.unreachable',
          message: `Could not reach the sync service. Check your connection.`,
        });
      case 'Too many sign-in emails were requested. Wait up to an hour and try again.':
        return t({
          id: 'signin.emailLimit',
          message: `Too many sign-in emails were requested. Wait up to an hour and try again.`,
        });
      case 'Too many attempts. Wait a moment and try again.':
        return t({
          id: 'signin.attempts',
          message: `Too many attempts. Wait a moment and try again.`,
        });
      case 'That code is not valid or has expired. Request a new code.':
        return t({
          id: 'signin.expired',
          message: `That code is not valid or has expired. Request a new code.`,
        });
      case 'Enter your email and the code you were sent.':
        return t({
          id: 'signin.required',
          message: `Enter your email and the code you were sent.`,
        });
      case 'The sync service returned an unexpected sign-in response.':
        return t({
          id: 'signin.unexpected',
          message: `The sync service returned an unexpected sign-in response.`,
        });
      case 'This account is not set up for sync. Ask the project owner to provision it.':
        return t({
          id: 'signin.provision',
          message: `This account is not set up for sync. Ask the project owner to provision it.`,
        });
    }
    const status = /^(?:Could not send a code|Sign-in failed) \(HTTP (\d{3})\)\.$/.exec(
      message,
    )?.[1];
    if (!status) return message;
    return message.startsWith('Sign-in')
      ? t({ id: 'signin.failed', message: `Sign-in failed (HTTP ${status}).` })
      : t({ id: 'signin.sendFailed', message: `Could not send a code (HTTP ${status}).` });
  }
  const [form, dispatch] = useStateReducer(formReducer, { email: '', code: '' });
  // The email-format error (proposal §3.5 Sign-in): shown inline after a submit
  // attempt with a malformed address, in place of the browser's own bubble, and
  // cleared as soon as the address becomes valid.
  const [emailInvalidShown, setEmailInvalidShown] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );
  const email = form.email.trim();
  const busy = isRequesting || isSubmitting;
  const { blocked, run } = useSingleFlight(busy);
  const tryRequestCode = () => {
    if (!isValidEmail(form.email)) {
      setEmailInvalidShown(true);
      return;
    }
    setEmailInvalidShown(false);
    run(() => {
      onRequestCode(form.email.trim());
    });
  };
  const trySubmitCode = () =>
    run(() => {
      onSubmit({ email: form.email.trim(), code: form.code.trim() });
    });
  const canSend = form.email.trim().length > 0 && !blocked;
  const canVerify = form.code.trim().length === CODE_LENGTH && !blocked;
  const describedBy = emailDescribedBy({ emailInvalidShown, codeSent, error });

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (!codeSent) {
          if (canSend) tryRequestCode();
          return;
        }
        if (canVerify) trySubmitCode();
      }}
    >
      {/* One lead line per step: the invite note introduces the email step, and the neutral
          "code sent" status replaces it once a code is on its way. */}
      {codeSent ? (
        <output className="type-body text-muted-foreground">
          {t({
            id: 'signin.sent',
            message: `If that email has an account, a one-time code is on its way to ${email}.`,
          })}
        </output>
      ) : (
        <>
          <p className="type-body text-muted-foreground">
            {t({
              id: 'signin.intro',
              message: `Sync is invite-only. Enter your email and we’ll send a one-time code. There is no public sign-up.`,
            })}
          </p>
          <EmailField
            value={form.email}
            disabled={busy}
            invalidShown={emailInvalidShown}
            describedBy={describedBy}
            onChange={(value) => dispatch({ type: 'email', value })}
            onValidEmail={() => setEmailInvalidShown(false)}
          />
        </>
      )}

      {codeSent ? (
        <CodeField
          value={form.code}
          disabled={busy}
          hasError={error !== null}
          onValueChange={(value) => dispatch({ type: 'code', value })}
        />
      ) : null}

      {error !== null ? (
        <p id="sync-otp-error" className="text-sm text-destructive" role="alert">
          {translateError(error)}
        </p>
      ) : null}

      {/* One primary action per step; the code step's recovery actions sit on their own quiet
          row instead of wrapping around the primary. */}
      {codeSent ? (
        <div className="flex flex-col items-start gap-2">
          <Button type="submit" disabled={!canVerify}>
            {isSubmitting
              ? t({ id: 'signin.verifying', message: `Verifying…` })
              : t({ id: 'signin.verify', message: `Verify code` })}
          </Button>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Button type="button" variant="link" disabled={!canSend} onClick={tryRequestCode}>
              {isRequesting
                ? t({ id: 'signin.sending', message: `Sending…` })
                : t({ id: 'signin.resend', message: `Resend code` })}
            </Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={onEditEmail}>
              {t({ id: 'signin.change', message: `Use a different email` })}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex">
          <Button type="submit" disabled={!canSend}>
            {isRequesting
              ? t({ id: 'signin.sending', message: `Sending…` })
              : t({ id: 'signin.send', message: `Send code` })}
          </Button>
        </div>
      )}
    </form>
  );
}
