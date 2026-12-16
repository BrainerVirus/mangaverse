/**
 * Screen-reader announcements for list-like components (Combobox, Select and Command).
 * The default wording matches UI SDK's English `describeList` output byte for byte; a host
 * with its own catalog passes formatters through the component's `labels` prop.
 */
interface ListAnnouncementLabels {
  /** While results load, or while a pending action runs. Default `Loading`. */
  readonly loading?: string | undefined;
  /** When nothing matches the query. Default `No results`. */
  readonly noResults?: string | undefined;
  /** The number of matching items (default `1 result` / `<count> results`). */
  readonly results?: ((count: number) => string) | undefined;
  /** The label of a removed value (default `<label> removed`). */
  readonly removed?: ((label: string) => string) | undefined;
}

/** What UI SDK's lists hand an announcement formatter. */
type ListAnnouncementChange =
  | {
      readonly type: 'results';
      readonly count: number;
      readonly query: string;
      readonly loading: boolean;
    }
  | {
      readonly type: 'removed';
      readonly label: string;
    };

function describeListAnnouncement(
  change: ListAnnouncementChange,
  labels?: ListAnnouncementLabels,
): string {
  if (change.type === 'removed') {
    return labels?.removed?.(change.label) ?? `${change.label} removed`;
  }
  if (change.loading) {
    return labels?.loading ?? 'Loading';
  }
  if (!change.count) {
    return labels?.noResults ?? 'No results';
  }
  const results = labels?.results;
  if (results !== undefined) return results(change.count);
  return change.count === 1 ? '1 result' : `${change.count} results`;
}

/** Builds the callback UI SDK's `announcement` option takes. */
function listAnnouncement(
  labels?: ListAnnouncementLabels,
): (change: ListAnnouncementChange) => string {
  return (change) => describeListAnnouncement(change, labels);
}

export { listAnnouncement, type ListAnnouncementLabels };
