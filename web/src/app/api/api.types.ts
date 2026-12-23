/** Mirrors the API's JSON. Kept hand-written so the shapes stay readable. */
export type RunStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';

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

export interface Report {
  reportVersion: number;
  generatedAt: string;
  metric: { id: string; label: string; note: string };
  target: { kind: 'fixture' | 'url'; name: string; title: string; interaction: string };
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
}

export interface Run {
  id: string;
  scenario: string;
  throttling: string;
  repeats: number;
  status: RunStatus;
  report: Report | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RunRow {
  id: string;
  scenario: string;
  throttling: string;
  repeats: number;
  status: RunStatus;
  medianLatencyMs: number | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface CreateRun {
  scenario: string;
  throttling?: string;
  repeats?: number;
}

export function isTerminal(status: RunStatus): boolean {
  return status === 'COMPLETED' || status === 'FAILED';
}
