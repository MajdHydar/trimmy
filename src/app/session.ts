/** Pure rules for the open clip's background work (main.ts holds the actual sessions and timers). */

/** A clip's claim on its cache folder: `key` is the folder's id, null until the clip has a folder. */
export interface FolderOwner { key: string | null }

/**
 * True when an open clip other than `self` owns the cache folder `key` (the same file was reopened). The one test
 * every delete in a cache folder goes through, both the closed clip's tidy and a failed thumbnail run's cleanup:
 * while it is true, `self` must not delete anything there, since the reopened clip's files have the same names.
 */
export function ownedByAnother(current: FolderOwner | null, self: FolderOwner, key: string): boolean {
  return current !== null && current !== self && current.key === key;
}

/** A start position on a given clip (compared by identity of `info`). */
export interface KeyframeTarget<I> { info: I; startS: number }

const same = <I>(a: KeyframeTarget<I> | null, b: KeyframeTarget<I>) => a !== null && a.info === b.info && a.startS === b.startS;

/**
 * What to do with the start-keyframe search after a state change, given the wanted start, the last answer found,
 * the search scheduled or running (if any), and the last search that failed (if any):
 * - 'keep': leave things as they are (answer known, the right search is already on its way, or the search for
 *   this very start already failed and would only fail again). Most changes (end handle, sound, thumbnails, save
 *   progress) end here, so they never kill a running ffprobe or start the same failing one over and over.
 * - 'stop': the outcome is known (an answer, or a failure), but a search for an abandoned start is still going;
 *   stop it.
 * - 'search': stop any pending search and start one for the wanted start.
 * A failed target is retried only once the start or the clip has changed (the caller forgets it on 'search').
 */
export function keyframePlan<I>(
  want: KeyframeTarget<I>, found: KeyframeTarget<I> | null, pending: KeyframeTarget<I> | null,
  failed: KeyframeTarget<I> | null = null,
): 'keep' | 'stop' | 'search' {
  if (same(found, want) || same(failed, want)) return pending && !same(pending, want) ? 'stop' : 'keep';
  return same(pending, want) ? 'keep' : 'search';
}
