// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReaderStatus } from './use-reader-status.js';

// Testing Library restores this after each wrapped call; the store's timers run
// through plain React act callbacks too.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('useReaderStatus', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('Given an info status, When four seconds pass, Then it clears itself', () => {
    const { result } = renderHook(() => useReaderStatus());
    expect(result.current.status).toBeNull();

    act(() => result.current.show('Chapter marked read'));
    expect(result.current.status).toMatchObject({ message: 'Chapter marked read', tone: 'info' });

    act(() => {
      vi.advanceTimersByTime(3_999);
    });
    expect(result.current.status).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.status).toBeNull();
  });

  it('Given a status is visible, When another status arrives, Then the timer restarts and the id changes', () => {
    const { result } = renderHook(() => useReaderStatus());

    act(() => result.current.show('Chapter marked read'));
    const first = result.current.status;
    act(() => {
      vi.advanceTimersByTime(3_000);
    });

    act(() => result.current.show('Chapter marked read'));
    const second = result.current.status;
    expect(second?.id).not.toBe(first?.id);
    expect(second?.message).toBe('Chapter marked read');

    // The second show gets a fresh four seconds from its own arrival.
    act(() => {
      vi.advanceTimersByTime(3_999);
    });
    expect(result.current.status).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.status).toBeNull();
  });

  it('Given a failure status, When six seconds pass, Then it clears', () => {
    const { result } = renderHook(() => useReaderStatus());

    act(() => result.current.show('Could not update read state. Try again.', { tone: 'error' }));
    expect(result.current.status?.tone).toBe('error');

    act(() => {
      vi.advanceTimersByTime(5_999);
    });
    expect(result.current.status).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.status).toBeNull();
  });

  it('Given a visible status, When clear is called, Then it disappears and schedules nothing further', () => {
    const { result } = renderHook(() => useReaderStatus());

    act(() => result.current.show('Chapter marked read'));
    expect(vi.getTimerCount()).toBe(1);
    act(() => result.current.clear());

    expect(result.current.status).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Given a pending timer, When the hook unmounts, Then the timer is cancelled without an update warning', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useReaderStatus());

    act(() => result.current.show('Chapter marked read'));
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
    act(() => {
      vi.runAllTimers();
    });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('Given an unmounted hook, When a late action tries to show a status, Then no timer is started', () => {
    const { result, unmount } = renderHook(() => useReaderStatus());
    const show = result.current.show;

    unmount();
    act(() => show('Chapter marked read'));
    expect(vi.getTimerCount()).toBe(0);
  });
});
