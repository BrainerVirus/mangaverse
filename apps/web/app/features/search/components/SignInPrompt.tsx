import { useLingui } from '@lingui/react/macro';
import { Button, ListRow } from '@app/design-system';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { ProviderSessionFailure } from '../session-state.js';

export interface SignInPromptProps {
  readonly reason: ProviderSessionFailure;
  readonly onSignIn: () => void;
}

/**
 * The compact replacement for provider error cards when no session can reach the
 * gateway (decision 78e75e0d): one quiet row on the page background, not a tinted
 * alert, and exactly one action.
 */
export function SignInPrompt(props: SignInPromptProps) {
  return (
    <LocaleScope>
      <LocalizedSignInPrompt {...props} />
    </LocaleScope>
  );
}

function LocalizedSignInPrompt({ reason, onSignIn }: SignInPromptProps) {
  const { t } = useLingui();
  const copy =
    reason === 'signed-out'
      ? {
          title: t({
            id: 'discover.signIn.title',
            message: 'Sign in to browse providers',
          }),
          body: t({
            id: 'discover.signIn.body',
            message: 'Provider titles need an account. Your library stays on this device.',
          }),
        }
      : {
          title: t({
            id: 'discover.sessionExpired.title',
            message: 'Your session ended',
          }),
          body: t({
            id: 'discover.sessionExpired.body',
            message: 'Sign in again to keep browsing provider titles.',
          }),
        };
  return (
    <ListRow
      as="section"
      aria-label={t({ id: 'discover.signIn.region', message: 'Provider sign-in' })}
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
        {t({ id: 'landing.signIn', message: 'Sign in' })}
      </Button>
    </ListRow>
  );
}
