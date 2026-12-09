import { Button, Input, Label, useStateReducer } from '@app/design-system';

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
export function SignInForm({
  isRequesting,
  isSubmitting,
  codeSent,
  error,
  onRequestCode,
  onSubmit,
  onEditEmail,
}: SignInFormProps) {
  const [form, dispatch] = useStateReducer(formReducer, { email: '', code: '' });
  const busy = isRequesting || isSubmitting;
  const canSend = form.email.trim().length > 0 && !busy;
  const canVerify = form.code.trim().length > 0 && !busy;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (!codeSent) {
          if (canSend) onRequestCode(form.email.trim());
          return;
        }
        if (canVerify) onSubmit({ email: form.email.trim(), code: form.code.trim() });
      }}
    >
      <p className="type-body text-muted-foreground">
        Sync is invite-only. Enter your email and we’ll send a one-time code. There is no public
        sign-up.
      </p>

      {codeSent ? (
        <output className="text-sm text-muted-foreground">
          If that email has an account, a one-time code is on its way to {form.email.trim()}.
        </output>
      ) : (
        <div className="grid gap-2">
          <Label htmlFor="sync-email">Email</Label>
          <Input
            id="sync-email"
            type="email"
            autoComplete="email"
            value={form.email}
            disabled={busy}
            onChange={(event) => dispatch({ type: 'email', value: event.target.value })}
          />
        </div>
      )}

      {codeSent ? (
        <div className="grid gap-2">
          <Label htmlFor="sync-otp-code">One-time code</Label>
          <Input
            id="sync-otp-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={form.code}
            disabled={busy}
            onChange={(event) => dispatch({ type: 'code', value: event.target.value })}
          />
          <p className="text-sm text-muted-foreground">
            Enter the 6-digit code from the email. Your library stays local until you choose what to
            upload.
          </p>
        </div>
      ) : null}

      {error !== null ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {codeSent ? (
          <>
            <Button type="submit" disabled={!canVerify}>
              {isSubmitting ? 'Verifying…' : 'Verify code'}
            </Button>
            <Button
              type="button"
              variant="link"
              disabled={!canSend}
              onClick={() => onRequestCode(form.email.trim())}
            >
              {isRequesting ? 'Sending…' : 'Resend code'}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={onEditEmail}>
              Use a different email
            </Button>
          </>
        ) : (
          <Button type="submit" disabled={!canSend}>
            {isRequesting ? 'Sending…' : 'Send code'}
          </Button>
        )}
      </div>
    </form>
  );
}
