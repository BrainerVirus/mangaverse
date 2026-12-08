import { useStateReducer } from '@app/design-system';

import { createAppPlatformAdapter } from '@/features/diagnostics/create-app-platform-adapter.js';

/** Writes text to the clipboard; false when the platform refuses or lacks the API. */
export async function copyText(text: string): Promise<boolean> {
  const result = await createAppPlatformAdapter().clipboard.writeText(text);
  return result.ok;
}

type CopyDetailsState = 'idle' | 'copied' | 'failed';
type CopyDetailsEvent = 'copied' | 'failed';

function copyDetailsReducer(_state: CopyDetailsState, event: CopyDetailsEvent): CopyDetailsState {
  return event;
}

/**
 * The Copy details control's state: idle, copied or failed. Local UI state stays
 * a reducer (E2), and the confirmation resolves without motion.
 */
export function useCopyDetails(onCopy: ((text: string) => Promise<boolean>) | undefined): {
  readonly status: CopyDetailsState;
  readonly copy: (text: string) => void;
} {
  const [status, dispatch] = useStateReducer<CopyDetailsState, CopyDetailsEvent>(
    copyDetailsReducer,
    'idle',
  );

  return {
    status,
    copy: (text) => {
      if (onCopy === undefined) return;
      void onCopy(text).then(
        (written) => {
          dispatch(written ? 'copied' : 'failed');
        },
        () => {
          dispatch('failed');
        },
      );
    },
  };
}
