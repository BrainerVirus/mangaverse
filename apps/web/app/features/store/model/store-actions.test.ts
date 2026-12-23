// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { selectMainAction, type StoreActions } from './store-actions.js';
import type { StoreSourceState } from './store-source.js';

const action = (state: StoreSourceState, offline = false) => selectMainAction({ state }, offline);

describe('selectMainAction', () => {
  it.each<[StoreSourceState, keyof StoreActions, boolean]>([
    [{ kind: 'available' }, 'install', false],
    [{ kind: 'installed' }, 'explore', true],
    [{ kind: 'update', version: '1.1.0', needsReview: false }, 'applyUpdate', false],
    [{ kind: 'update', version: '1.1.0', needsReview: true }, 'reviewUpdate', false],
    [{ kind: 'not-responding' }, 'check', false],
    [{ kind: 'needs-refresh' }, 'refresh', false],
    [{ kind: 'needs-app-update', minVersion: '2.0.0' }, 'updateApp', false],
    [{ kind: 'stopped', reason: 'held' }, 'manage', true],
  ])('%o offers %s', (state, name, worksOffline) => {
    expect(action(state)).toEqual({ name, enabled: true });
    expect(action(state, true)).toEqual({ name, enabled: worksOffline });
  });

  it('has nothing to offer while paused or on desktop only', () => {
    expect(action({ kind: 'paused', reason: 'Motivo' })).toBeNull();
    expect(action({ kind: 'desktop-only' })).toBeNull();
  });
});
