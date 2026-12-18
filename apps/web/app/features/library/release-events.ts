import type { LocalDataHandle } from '@/data/local-data-handle';
import type { ReleaseEventListItem } from '@/data/library-repository';

export type { ReleaseEventListItem } from '@/data/library-repository';

/** Active (not dismissed) release events joined with their title and chapter. */
export async function fetchActiveReleaseEvents(
  db: LocalDataHandle,
): Promise<ReleaseEventListItem[]> {
  const { listActiveReleaseEvents } = await import('@/data/library-repository');
  return listActiveReleaseEvents(db);
}

/** Unseen active release events; the Library nav badge count. */
export async function fetchUnseenReleaseCount(db: LocalDataHandle): Promise<number> {
  const { countUnseenReleaseEvents } = await import('@/data/library-repository');
  return countUnseenReleaseEvents(db);
}

/** Marks the given events (or every active unseen event when omitted) as seen. */
export async function markReleaseEventsRead(
  db: LocalDataHandle,
  input: { readonly eventIds?: readonly string[] },
): Promise<void> {
  const { markReleaseEventsSeen } = await import('@/data/library-repository');
  const result = await markReleaseEventsSeen(db, input);
  if (!result.ok) throw result.error;
}

/** Dismisses one release event from the active inbox. */
export async function dismissReleaseEvent(db: LocalDataHandle, eventId: string): Promise<void> {
  const { dismissReleaseEvent: dismiss } = await import('@/data/library-repository');
  const result = await dismiss(db, eventId);
  if (!result.ok) throw result.error;
}
