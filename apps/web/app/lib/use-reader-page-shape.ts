import { useCallback, useMemo, useRef } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { useStateReducer } from '@app/design-system';
import type { AppDrizzleDb } from '@app/db';
import {
  applyPageShapeDecision,
  isUsableMeasurement,
  pageHasSize,
  readerQueryKeys,
  resolveAutoStripSwitch,
  type PageShapeDecision,
  type ReaderPageData,
  type ReaderPageMeasurement,
} from '@app/reader/core';
import type { ChapterId } from '@app/shared';
import { usePageDimensionWriter } from './use-page-dimension-writer.js';

export { PAGE_DIMENSIONS_WRITE_DELAY_MS } from './use-page-dimension-writer.js';

/**
 * Takes the reader's decoded page sizes for one chapter (spec R6). The first
 * decode may switch Auto to the strip for this open: the decision lives in
 * state, so a chapter refetch (which may read the old, size-less rows) cannot
 * undo it, and the session resolves again on the same page. Every new size is
 * stored, coalesced, so the next open resolves before paint.
 */
export function useReaderPageShape({
  chapterId,
  db,
  queryClient,
  data,
}: {
  readonly chapterId: ChapterId;
  readonly db: AppDrizzleDb | null;
  readonly queryClient: QueryClient;
  /** The raw chapter query data; the returned data carries the shape decision. */
  readonly data: ReaderPageData | null | undefined;
}): {
  readonly data: ReaderPageData | null | undefined;
  readonly onMeasured: (measurement: ReaderPageMeasurement) => void;
} {
  const [decision, setDecision] = useStateReducer<PageShapeDecision, PageShapeDecision>(
    (_current, next) => next,
    { decision: null, measurements: new Map() },
  );
  // Two decodes can land in one tick, before a render: the first decision must
  // be visible to the second synchronously.
  const decisionRef = useRef<PageShapeDecision>(decision);
  const { write } = usePageDimensionWriter({ chapterId, db });

  const onMeasured = useCallback(
    (measurement: ReaderPageMeasurement) => {
      if (!isUsableMeasurement(measurement)) return;
      if (data == null || data.chapterId !== chapterId) return;
      const page = data.chapter.pages.find((item) => item.index === measurement.pageIndex);
      if (page === undefined) return;

      // Only the first decode decides: a tall credits page met later in a
      // paged chapter must not turn it into a strip mid-read. The decision is
      // state, so a refetch cannot replace it with the old shape; the ref makes
      // it visible synchronously to a second decode in the same tick.
      const current = decisionRef.current;
      const first = current.decision === null;
      const switched = first ? resolveAutoStripSwitch(data, measurement) : undefined;
      let next = current;
      if (first) {
        next = {
          decision: switched !== undefined ? 'strip' : 'paged',
          measurements: new Map([[measurement.pageIndex, measurement]]),
        };
      } else if (!pageHasSize(page, measurement)) {
        const measurements = new Map(current.measurements);
        const previous = measurements.get(measurement.pageIndex);
        if (previous?.width === measurement.width && previous.height === measurement.height) return;
        measurements.set(measurement.pageIndex, measurement);
        next = { decision: current.decision, measurements };
      }
      if (next !== current) {
        decisionRef.current = next;
        setDecision(next);
      }
      if (switched !== undefined) {
        queryClient.setQueryData(readerQueryKeys.chapter(chapterId), switched);
      }

      if (!pageHasSize(page, measurement)) {
        // The size that switched the reader is stored at once: a refetch of the
        // chapter before it lands would read the old shape.
        write(
          [
            {
              pageIndex: measurement.pageIndex,
              width: measurement.width,
              height: measurement.height,
            },
          ],
          switched !== undefined,
        );
      }
    },
    [chapterId, data, queryClient, setDecision, write],
  );

  const shapedData = useMemo(
    () => (data == null ? data : applyPageShapeDecision(data, decision)),
    [data, decision],
  );
  return {
    data: shapedData,
    onMeasured,
  };
}
