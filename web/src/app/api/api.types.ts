/** Mirrors the API's JSON. Kept hand-written so the shapes stay readable. */
export type RunStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'STOPPED';

export interface ScenarioOption {
  name: string;
  title: string;
  expectation: string;
}

export interface ThrottlingOption {
  name: string;
  description: string;
}

export interface Catalog {
  scenarios: ScenarioOption[];
  throttling: ThrottlingOption[];
  defaultThrottling: string;
  defaultRepeats: number;
}

export interface Stats {
  median: number;
  min: number;
  max: number;
  p75: number;
}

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

export interface MeasuredRun {
  index: number;
  latencyMs: number | null;
  eventName: string | null;
  phases: RunPhases | null;
  scripts: ScriptAttribution[];
  clsOfficial: number;
  shiftAfterInteraction: number;
}

/** One element a scan tried, so the report can say which is slow. */
export interface ElementResult {
  selector: string;
  label: string;
  tag: string;
  latencyMs: number | null;
  clsOfficial: number;
  shiftAfterInteraction: number;
  scripts: ScriptAttribution[];
  skipped: string | null;
  routeChangedTo: string | null;
  /** The route it was found on; null for the page itself, and absent before version 6. */
  route?: string | null;
  chosen: boolean;
  /** A JPEG data URI of this element, ringed in its page. Null when the tap failed. */
  screenshot?: string | null;
}

export interface Report {
  reportVersion: number;
  generatedAt: string;
  metric: { id: string; label: string; note: string };
  target: {
    kind: 'fixture' | 'url';
    name: string;
    title: string;
    interaction: string;
    scanned: boolean;
    routeChangedTo: string | null;
  };
  throttling: {
    name: string;
    description: string;
    cpuRate: number;
    network: { downloadKbps: number; uploadKbps: number; latencyMs: number } | null;
  };
  environment: Record<string, string | number | boolean>;
  runs: MeasuredRun[];
  summary: {
    repeats: number;
    latencyMs: Stats | null;
    runsBelowThreshold: number;
    clsOfficial: Stats;
    shiftAfterInteraction: Stats;
    topScripts: ScriptAttribution[];
  };
  /** Present only for a scanned run, slowest first. */
  elements?: ElementResult[];
  /** A JPEG data URI of the measured element, ringed in its page. Null when not taken. */
  elementScreenshot?: string | null;
  /** True when a cookie dialog was hidden to get to the element. */
  consentHidden?: boolean;
}

/** Live-only: pushed over SSE while a run is measuring, never stored. */
export interface RunProgress {
  phase: 'scanning' | 'measuring';
  completed: number;
  /** Zero until a scan has searched the page. */
  total: number;
  warmups: number;
  /** What the worker is doing right now, in its own words. */
  note?: string | null;
  /** Routes a tap opened, which proves a single-page app; the scan searches them too. */
  routes?: string[] | null;
}

export interface Run {
  id: string;
  scenario: string | null;
  url: string | null;
  selector: string | null;
  throttling: string;
  repeats: number;
  status: RunStatus;
  report: Report | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  progress: RunProgress | null;
  /** Whether this visitor may stop it. Missing from live updates, which everyone shares. */
  mine?: boolean | null;
}

export interface RunRow {
  id: string;
  scenario: string | null;
  url: string | null;
  label: string;
  throttling: string;
  repeats: number;
  status: RunStatus;
  medianLatencyMs: number | null;
  createdAt: string;
  finishedAt: string | null;
  mine: boolean;
}

export interface CreateRun {
  scenario?: string;
  url?: string;
  selector?: string;
  throttling?: string;
  repeats?: number;
}

export function isTerminal(status: RunStatus): boolean {
  return status !== 'QUEUED' && status !== 'RUNNING';
}
