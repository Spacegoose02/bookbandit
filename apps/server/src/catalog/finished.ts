/** When a book counts as finished, for every place that writes reading_progress. */

/**
 * The finish date to store with a new position: the first one is kept for good, so opening a
 * finished book again (or reading it again) never moves or erases it.
 */
export function finishedAtFor(current: { finishedAt: number | null } | undefined, finished: boolean, at: number): number | null {
  return current?.finishedAt ?? (finished ? at : null);
}
