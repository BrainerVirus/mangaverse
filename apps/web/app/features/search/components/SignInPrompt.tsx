import { Button, ListRow } from '@app/design-system';
import type { ProviderSessionFailure } from '../session-state.js';

export interface SignInPromptProps {
  readonly reason: ProviderSessionFailure;
  readonly onSignIn: () => void;
}

/** Plain, short copy: what happened, and the one action that fixes it. */
const COPY: Readonly<Record<ProviderSessionFailure, { title: string; body: string }>> = {
  'signed-out': {
    title: 'Sign in to browse providers',
    body: 'Provider titles need an account. Your library stays on this device.',
  },
  expired: {
    title: 'Your session ended',
    body: 'Sign in again to keep browsing provider titles.',
  },
};

/**
 * The compact replacement for provider error cards when no session can reach the
 * gateway (decision 78e75e0d): one quiet row on the page background, not a tinted
 * alert, and exactly one action.
 */
export function SignInPrompt({ reason, onSignIn }: SignInPromptProps) {
  const copy = COPY[reason];
  return (
    <ListRow
      as="section"
      aria-label="Provider sign-in"
      tone="accent"
      padding="row"
      data-testid="provider-sign-in-prompt"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="type-label text-foreground">{copy.title}</h2>
        <p className="type-meta text-muted-foreground">{copy.body}</p>
      </div>
      <Button type="button" size="lg" className="self-start" onClick={onSignIn}>
        Sign in
      </Button>
    </ListRow>
  );
}
