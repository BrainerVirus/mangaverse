import { useCallback } from 'react';
import { useStateReducer } from '@app/design-system';
import { tapZoneHintKey } from '../core/tap-zones.js';
import type { ReaderSessionInput } from '../core/types.js';

/** Which tap layouts this reader has already explained. The host owns where it is kept. */
export interface TapZoneHintMemory {
  readonly isSeen: (key: string) => boolean;
  readonly markSeen: (key: string) => void;
}

type HintPhase = 'hidden' | 'shown' | 'leaving';

interface HintState {
  /** The tap layout the phase belongs to. */
  readonly key: string | null;
  readonly phase: HintPhase;
}

/**
 * The tap hint's life: due the first time a mode, direction or layout is read, then gone after
 * the first tap or its own clock. Without a memory it only shows when asked for.
 */
export function useTapZoneHint({
  sessionInput,
  memory,
  reducedMotion,
}: {
  readonly sessionInput: ReaderSessionInput | null;
  readonly memory: TapZoneHintMemory | undefined;
  readonly reducedMotion: boolean;
}) {
  const [state, setState] = useStateReducer<HintState, HintState>((_, next) => next, {
    key: null,
    phase: 'hidden',
  });
  const key = sessionInput === null ? null : tapZoneHintKey(sessionInput.settings);
  // Adjusting state when the settings change, as the reader session does: it settles at once.
  if (key !== null && key !== state.key) {
    setState({ key, phase: memory !== undefined && !memory.isSeen(key) ? 'shown' : 'hidden' });
  }

  const show = useCallback(() => setState({ key, phase: 'shown' }), [key, setState]);
  const dismiss = useCallback(
    () => setState({ key, phase: reducedMotion ? 'hidden' : 'leaving' }),
    [key, reducedMotion, setState],
  );
  const remove = useCallback(() => setState({ key, phase: 'hidden' }), [key, setState]);
  const markSeen = useCallback(() => {
    if (key !== null) memory?.markSeen(key);
  }, [key, memory]);

  return { phase: key === state.key ? state.phase : 'hidden', show, dismiss, remove, markSeen };
}
