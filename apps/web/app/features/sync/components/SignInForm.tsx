import { Button, Input, Label, useStateReducer } from '@app/design-system';

export interface SignInFormProps {
  readonly isSubmitting: boolean;
  readonly error: string | null;
  onSubmit: (input: { readonly email: string; readonly code: string }) => void;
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
 * Email + invite code. The code is the invited account's initial password, so this only
 * ever calls the password grant: the app has no sign-up form and the project refuses
 * public sign-up.
 */
export function SignInForm({ isSubmitting, error, onSubmit }: SignInFormProps) {
  const [form, dispatch] = useStateReducer(formReducer, { email: '', code: '' });
  const canSubmit = form.email.trim().length > 0 && form.code.trim().length > 0;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit || isSubmitting) return;
        onSubmit({ email: form.email.trim(), code: form.code.trim() });
      }}
    >
      <p className="type-body text-muted-foreground">
        Sync is invite-only. Enter the email and invite code from your invitation. There is no
        public sign-up.
      </p>

      <div className="grid gap-2">
        <Label htmlFor="sync-email">Email</Label>
        <Input
          id="sync-email"
          type="email"
          autoComplete="email"
          value={form.email}
          disabled={isSubmitting}
          onChange={(event) => dispatch({ type: 'email', value: event.target.value })}
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="sync-invite-code">Invite code</Label>
        <Input
          id="sync-invite-code"
          type="password"
          autoComplete="off"
          value={form.code}
          disabled={isSubmitting}
          onChange={(event) => dispatch({ type: 'code', value: event.target.value })}
        />
        <p className="text-sm text-muted-foreground">
          The code is used once to connect this device. Your library stays local until you choose
          what to upload.
        </p>
      </div>

      {error !== null ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <div>
        <Button type="submit" disabled={!canSubmit || isSubmitting}>
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </div>
    </form>
  );
}
