/** What a source's main button does in each state (provider store spec 7.3). */
import type { StoreSource, StoreSourceState } from './store-source.js';

type SourceAction = (sourceId: string) => void;

/** The handlers a store layout is given; it never decides which one applies. */
export interface StoreActions {
  /** Opens the review; nothing is installed before the reader confirms. */
  readonly install: SourceAction;
  readonly explore: SourceAction;
  readonly applyUpdate: SourceAction;
  readonly reviewUpdate: SourceAction;
  readonly check: SourceAction;
  /** Asks for the catalogue again. */
  readonly refresh: SourceAction;
  readonly updateApp: SourceAction;
  /** Opens the settings page of an installed source. */
  readonly manage: SourceAction;
}

interface StoreMainAction {
  readonly name: keyof StoreActions;
  readonly enabled: boolean;
}

/** The street says why there is nothing to do where the action is `null`. */
const ACTIONS: Readonly<
  Record<Exclude<StoreSourceState['kind'], 'update'>, keyof StoreActions | null>
> = {
  available: 'install',
  installed: 'explore',
  'not-responding': 'check',
  'needs-refresh': 'refresh',
  'needs-app-update': 'updateApp',
  stopped: 'manage',
  paused: null,
  'desktop-only': null,
};

function actionName(state: StoreSourceState): keyof StoreActions | null {
  if (state.kind === 'update') return state.needsReview ? 'reviewUpdate' : 'applyUpdate';
  return ACTIONS[state.kind];
}

/** `null` when there is nothing to do. Offline, only what is on the device works. */
export function selectMainAction(
  source: Pick<StoreSource, 'state'>,
  offline: boolean,
): StoreMainAction | null {
  const name = actionName(source.state);
  if (name === null) return null;
  return { name, enabled: !offline || name === 'explore' || name === 'manage' };
}
