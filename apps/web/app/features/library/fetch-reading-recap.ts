import type { LocalDataHandle } from '@/data/local-data-handle';
import type { ReadingRecapPeriod, ReadingRecapStats } from '@app/shared';

export interface FetchReadingRecapInput {
  readonly period: ReadingRecapPeriod;
  readonly timeZone: string;
}

/** Local-only recap stats for the calendar week or month in the user's time zone. */
export async function fetchReadingRecap(
  db: LocalDataHandle,
  input: FetchReadingRecapInput,
): Promise<ReadingRecapStats> {
  const { getReadingRecap } = await import('@/data/library-repository');
  return getReadingRecap(db, input);
}
