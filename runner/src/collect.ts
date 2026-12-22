import type { Collected } from './types.ts';

declare global {
  interface Window {
    __inpLab?: Collected;
  }
}

/** The lowest threshold Chromium accepts for event-timing entries, in milliseconds. */
export const OBSERVABLE_THRESHOLD_MS = 16;

/**
 * Installed with `addInitScript`, so it runs before any page script on every navigation.
 * Serialised and executed in the page: it must not reference anything outside itself.
 */
export function installCollectors(): void {
  interface EventTimingEntry extends PerformanceEntry {
    interactionId?: number;
    processingStart: number;
    processingEnd: number;
  }
  interface ScriptTiming {
    sourceURL: string;
    sourceFunctionName: string;
    sourceCharPosition: number;
    invoker: string;
    invokerType: string;
    duration: number;
    forcedStyleAndLayoutDuration: number;
  }
  interface FrameTimingEntry extends PerformanceEntry {
    blockingDuration: number;
    scripts: ScriptTiming[];
  }
  interface ShiftEntry extends PerformanceEntry {
    value: number;
    hadRecentInput: boolean;
  }

  // durationThreshold is part of the event-timing spec but missing from lib.dom.
  interface EventObserverInit extends PerformanceObserverInit {
    durationThreshold?: number;
  }

  const eventObserverInit: EventObserverInit = {
    type: 'event',
    buffered: true,
    durationThreshold: 16,
  };

  const state: Collected = {
    events: [],
    frames: [],
    shifts: [],
    interactionMark: null,
    frameObserverUnsupported: false,
  };
  window.__inpLab = state;

  new PerformanceObserver((list) => {
    for (const raw of list.getEntries()) {
      const entry = raw as EventTimingEntry;
      // interactionId is 0 for events that are not part of a user interaction.
      if (!entry.interactionId) continue;
      state.events.push({
        name: entry.name,
        interactionId: entry.interactionId,
        startTime: entry.startTime,
        duration: entry.duration,
        processingStart: entry.processingStart,
        processingEnd: entry.processingEnd,
      });
    }
  }).observe(eventObserverInit);

  try {
    new PerformanceObserver((list) => {
      for (const raw of list.getEntries()) {
        const entry = raw as FrameTimingEntry;
        state.frames.push({
          startTime: entry.startTime,
          duration: entry.duration,
          blockingDuration: entry.blockingDuration,
          scripts: (entry.scripts ?? []).map((script) => ({
            sourceURL: script.sourceURL,
            sourceFunctionName: script.sourceFunctionName,
            sourceCharPosition: script.sourceCharPosition,
            invoker: script.invoker,
            invokerType: script.invokerType,
            duration: script.duration,
            forcedStyleAndLayoutDuration: script.forcedStyleAndLayoutDuration,
          })),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    // Long Animation Frames landed in Chromium 123; without it there is no attribution.
    state.frameObserverUnsupported = true;
  }

  new PerformanceObserver((list) => {
    for (const raw of list.getEntries()) {
      const entry = raw as ShiftEntry;
      state.shifts.push({
        value: entry.value,
        startTime: entry.startTime,
        hadRecentInput: entry.hadRecentInput,
      });
    }
  }).observe({ type: 'layout-shift', buffered: true });
}
