/** Everything the in-page observers hand back for a single run. */
export interface CollectedEvent {
  name: string;
  interactionId: number;
  startTime: number;
  duration: number;
  processingStart: number;
  processingEnd: number;
}

export interface CollectedScript {
  sourceURL: string;
  sourceFunctionName: string;
  sourceCharPosition: number;
  invoker: string;
  invokerType: string;
  duration: number;
  forcedStyleAndLayoutDuration: number;
}

export interface CollectedFrame {
  startTime: number;
  duration: number;
  blockingDuration: number;
  scripts: CollectedScript[];
}

export interface CollectedShift {
  value: number;
  startTime: number;
  hadRecentInput: boolean;
}

export interface Collected {
  events: CollectedEvent[];
  frames: CollectedFrame[];
  shifts: CollectedShift[];
  /** performance.now() captured immediately before the interaction was dispatched. */
  interactionMark: number | null;
  /** True when the browser does not implement long-animation-frame. */
  frameObserverUnsupported: boolean;
}

/** A script blamed for time inside the interaction, after merging frames. */
export interface ScriptAttribution {
  sourceURL: string;
  functionName: string;
  invoker: string;
  invokerType: string;
  durationMs: number;
  forcedStyleAndLayoutMs: number;
}

export interface RunPhases {
  inputDelayMs: number;
  processingMs: number;
  presentationMs: number;
}

export interface RunResult {
  index: number;
  /** Null when no event-timing entry crossed the observable threshold. */
  latencyMs: number | null;
  eventName: string | null;
  phases: RunPhases | null;
  scripts: ScriptAttribution[];
  /** Cumulative layout shift as defined by the metric: session windows, input excluded. */
  clsOfficial: number;
  /** Shifts starting after the interaction, including ones excluded from CLS. */
  shiftAfterInteraction: number;
}

export interface Stats {
  median: number;
  min: number;
  max: number;
  p75: number;
}

export interface Summary {
  repeats: number;
  /** Null when no run produced an observable interaction. */
  latencyMs: Stats | null;
  runsBelowThreshold: number;
  clsOfficial: Stats;
  shiftAfterInteraction: Stats;
  topScripts: ScriptAttribution[];
}

/** One element the scan tried, so the report can say which one is slow. */
export interface ElementResult {
  readonly selector: string;
  readonly label: string;
  readonly tag: string;
  /** Null when the interaction stayed under the observable threshold. */
  readonly latencyMs: number | null;
  readonly clsOfficial: number;
  readonly shiftAfterInteraction: number;
  readonly scripts: ScriptAttribution[];
  /** Set when this element could not be measured, and why. */
  readonly skipped: string | null;
  /**
   * A JPEG data URI of this element ringed in its page, taken just before it was tapped.
   * Null when the tap failed before the picture could be taken.
   */
  readonly screenshot: string | null;
  /**
   * The path a single-page app routed to when this was tapped. A real interaction, not an
   * exit: the document never reloaded.
   */
  readonly routeChangedTo: string | null;
  /** The route it was found on, or null for the page the run was given. */
  readonly route: string | null;
  /** True for the element the full repeats were then run against. */
  readonly chosen: boolean;
}
