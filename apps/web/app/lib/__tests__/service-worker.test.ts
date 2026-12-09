import { describe, expect, it } from 'vitest';
import { decideUpdateAction, getUpdateState } from '../service-worker.js';

describe('service worker update decision', () => {
  it('Given a waiting worker and an idle screen, When deciding, Then the update is offered', () => {
    expect(decideUpdateAction({ hasWaiting: true, isReader: false, dismissed: false })).toBe(
      'offer',
    );
  });

  it('Given a waiting worker while a chapter is open, When deciding, Then it is deferred', () => {
    expect(decideUpdateAction({ hasWaiting: true, isReader: true, dismissed: false })).toBe(
      'defer',
    );
  });

  it('Given the prompt was dismissed or nothing is waiting, When deciding, Then nothing is shown', () => {
    expect(decideUpdateAction({ hasWaiting: true, isReader: false, dismissed: true })).toBe('none');
    expect(decideUpdateAction({ hasWaiting: false, isReader: false, dismissed: false })).toBe(
      'none',
    );
  });

  it('Given no one accepted an update, When the page first loads, Then the state is idle', () => {
    expect(getUpdateState()).toBe('idle');
  });
});
