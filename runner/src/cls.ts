import type { CollectedShift } from './types.ts';

/** A new session window opens after a 1s gap, and no window may exceed 5s. */
const SESSION_GAP_MS = 1000;
const SESSION_MAX_MS = 5000;

/**
 * Cumulative Layout Shift as the metric defines it: the largest session window of
 * shifts, with any shift within 500ms of input excluded by the browser via
 * `hadRecentInput`. An interaction that pushes content down therefore scores 0 here,
 * which is why `shiftAfterInteraction` is reported alongside it.
 */
export function cumulativeLayoutShift(shifts: readonly CollectedShift[]): number {
  const counted = shifts
    .filter((shift) => !shift.hadRecentInput)
    .sort((a, b) => a.startTime - b.startTime);

  let largest = 0;
  let windowSum = 0;
  let windowStart = 0;
  let previousStart = 0;

  for (const shift of counted) {
    const isNewWindow =
      windowSum === 0 ||
      shift.startTime - previousStart > SESSION_GAP_MS ||
      shift.startTime - windowStart > SESSION_MAX_MS;

    if (isNewWindow) {
      windowSum = shift.value;
      windowStart = shift.startTime;
    } else {
      windowSum += shift.value;
    }

    previousStart = shift.startTime;
    largest = Math.max(largest, windowSum);
  }

  return largest;
}

/**
 * Total shift starting at or after the interaction, whatever the browser decided about
 * input proximity. This is the number that shows a menu pushing the page around.
 */
export function shiftAfterInteraction(
  shifts: readonly CollectedShift[],
  interactionMark: number | null,
): number {
  if (interactionMark === null) return 0;
  return shifts
    .filter((shift) => shift.startTime >= interactionMark)
    .reduce((total, shift) => total + shift.value, 0);
}
