import type { CollectedEvent, CollectedFrame, ScriptAttribution } from './types.ts';

/**
 * Picks the interaction to report. Chromium emits several entries per interaction
 * (pointerdown, pointerup, click) sharing one interactionId; the interaction's latency
 * is the longest of them, which is also how INP is derived from the same entries.
 */
export function longestInteraction(
  events: readonly CollectedEvent[],
  interactionMark: number | null,
): CollectedEvent | null {
  const candidates =
    interactionMark === null
      ? events
      : events.filter((event) => event.startTime + event.duration >= interactionMark);

  let longest: CollectedEvent | null = null;
  for (const event of candidates) {
    if (longest === null || event.duration > longest.duration) longest = event;
  }
  return longest;
}

/**
 * Blames scripts for an interaction by taking every long animation frame that overlaps
 * the interaction window and merging its scripts by source and function name.
 */
export function attributeScripts(
  frames: readonly CollectedFrame[],
  interaction: Pick<CollectedEvent, 'startTime' | 'duration'>,
): ScriptAttribution[] {
  const windowStart = interaction.startTime;
  const windowEnd = interaction.startTime + interaction.duration;

  const merged = new Map<string, ScriptAttribution>();
  for (const frame of frames) {
    const overlaps = frame.startTime < windowEnd && frame.startTime + frame.duration > windowStart;
    if (!overlaps) continue;

    for (const script of frame.scripts) {
      const key = `${script.sourceURL}#${script.sourceFunctionName}#${script.invoker}`;
      const existing = merged.get(key);
      if (existing) {
        existing.durationMs += script.duration;
        existing.forcedStyleAndLayoutMs += script.forcedStyleAndLayoutDuration;
      } else {
        merged.set(key, {
          sourceURL: script.sourceURL,
          functionName: script.sourceFunctionName,
          invoker: script.invoker,
          invokerType: script.invokerType,
          durationMs: script.duration,
          forcedStyleAndLayoutMs: script.forcedStyleAndLayoutDuration,
        });
      }
    }
  }

  return [...merged.values()].sort((a, b) => b.durationMs - a.durationMs);
}

/** Merges per-run attributions into one ranking, averaged over the runs that saw each script. */
export function mergeAttributions(perRun: readonly ScriptAttribution[][]): ScriptAttribution[] {
  const totals = new Map<string, { script: ScriptAttribution; runs: number }>();

  for (const run of perRun) {
    for (const script of run) {
      const key = `${script.sourceURL}#${script.functionName}#${script.invoker}`;
      const existing = totals.get(key);
      if (existing) {
        existing.script.durationMs += script.durationMs;
        existing.script.forcedStyleAndLayoutMs += script.forcedStyleAndLayoutMs;
        existing.runs += 1;
      } else {
        totals.set(key, { script: { ...script }, runs: 1 });
      }
    }
  }

  return [...totals.values()]
    .map(({ script, runs }) => ({
      ...script,
      durationMs: script.durationMs / runs,
      forcedStyleAndLayoutMs: script.forcedStyleAndLayoutMs / runs,
    }))
    .sort((a, b) => b.durationMs - a.durationMs);
}
