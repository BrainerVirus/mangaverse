import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useStateReducer } from '@app/design-system';
import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  cancelSignIn,
  completeSignIn,
  requestSignInCode,
  startSignIn,
  type PendingSignIn,
  type RequestCodeResult,
  type SignInChoice,
  type SignInProof,
  type StartSignInResult,
} from './actions.js';
import { readSyncConfig } from './config.js';
import { syncQueryKeys } from './query-keys.js';
import { EMPTY_SYNC_OVERVIEW, loadSyncOverview } from './status.js';

/** The first sign-in step that failed, as the one line the form shows under its fields. */
function signInErrorMessage(
  request: RequestCodeResult | undefined,
  start: StartSignInResult | undefined,
): string | null {
  if (request?.kind === 'error') return request.message;
  if (start?.kind === 'error') return start.message;
  return null;
}

/**
 * The shared email-code sign-in flow (#227/#481) behind both Settings → Sync and the
 * landing's focused sign-in gate: the overview query, the request/start/complete
 * mutations, the code-step state, the pending upload preview choice and its errors.
 * Keeping one hook here makes the two surfaces behave identically.
 */
export function useSignInFlow(db: LocalDataHandle | null, dbReady: boolean) {
  const config = readSyncConfig();
  const queryClient = useQueryClient();
  // Stays true while the code step is open, including across a failed resend.
  const [codeSent, setCodeSent] = useStateReducer(
    (_previous: boolean, next: boolean) => next,
    false,
  );

  const queryReady = dbReady && db !== null;
  const overviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, config !== null),
    enabled: queryReady,
  });
  const overview = overviewQuery.data ?? EMPTY_SYNC_OVERVIEW;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
  };

  const requestMutation = useMutation({
    mutationFn: (email: string) => requestSignInCode(db, config!, email),
    onSuccess: (result) => {
      if (result.kind === 'sent') setCodeSent(true);
    },
    onSettled: refresh,
  });
  const startMutation = useMutation({
    mutationFn: (input: SignInProof) => startSignIn(db, config!, input),
    onSettled: refresh,
  });
  const completeMutation = useMutation({
    mutationFn: (input: { pending: PendingSignIn; choice: SignInChoice }) =>
      completeSignIn(db, config!, input.pending, input.choice),
    onSuccess: (result) => {
      if (result.kind === 'signed-in') {
        requestMutation.reset();
        startMutation.reset();
        setCodeSent(false);
      }
    },
    onSettled: refresh,
  });

  const pending = startMutation.data?.kind === 'ready' ? startMutation.data.pending : null;
  const error = signInErrorMessage(requestMutation.data, startMutation.data);
  const completeError =
    completeMutation.data?.kind === 'error' ? completeMutation.data.message : null;

  return {
    config,
    overviewQuery,
    overview,
    refresh,
    codeSent,
    pending,
    error,
    completeError,
    isRequesting: requestMutation.isPending,
    isSubmitting: startMutation.isPending,
    isCompleting: completeMutation.isPending,
    requestCode: (email: string) => requestMutation.mutateAsync(email),
    submitCode: (input: { readonly email: string; readonly code: string }) =>
      startMutation.mutateAsync({ email: input.email, code: input.code }),
    signIn: (proof: SignInProof) => startMutation.mutateAsync(proof),
    startFailed: startMutation.isError || startMutation.data?.kind === 'error',
    complete: (preview: PendingSignIn, choice: SignInChoice) =>
      completeMutation.mutateAsync({ pending: preview, choice }),
    isSignedIn: completeMutation.data?.kind === 'signed-in',
    editEmail: () => {
      requestMutation.reset();
      startMutation.reset();
      completeMutation.reset();
      setCodeSent(false);
    },
    cancelPreview: () => {
      if (pending !== null && db !== null) void cancelSignIn(db, pending).catch(refresh);
      completeMutation.reset();
      startMutation.reset();
    },
    choose: (choice: SignInChoice) => {
      if (pending === null) return;
      completeMutation.reset();
      completeMutation.mutate({ pending, choice });
    },
  };
}
