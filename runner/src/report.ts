import { existsSync, readFileSync } from 'node:fs';
import { arch, cpus, platform, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mergeAttributions } from './attribution.ts';
import { OBSERVABLE_THRESHOLD_MS } from './collect.ts';
import { targetInteraction, targetName, targetTitle, type Target } from './targets.ts';
import { round, summarise } from './stats.ts';
import type { ThrottlingProfile } from './throttling.ts';
import type { RunResult, Summary } from './types.ts';

/**
 * Bump when the shape changes; the API stores reports by this version.
 * v2 replaced `scenario` with `target`, which also describes a user-supplied URL.
 */
export const REPORT_VERSION = 2;

const ZERO_STATS = { median: 0, min: 0, max: 0, p75: 0 } as const;

export interface Report {
  readonly reportVersion: number;
  readonly generatedAt: string;
  readonly metric: {
    readonly id: 'lab-interaction-latency';
    readonly label: 'lab interaction latency';
    readonly note: string;
  };
  readonly target: {
    /** "fixture" for a bundled page, "url" for a user-supplied one. */
    readonly kind: 'fixture' | 'url';
    readonly name: string;
    readonly title: string;
    readonly interaction: string;
  };
  readonly throttling: {
    readonly name: string;
    readonly description: string;
    readonly cpuRate: number;
    readonly network: ThrottlingProfile['network'];
  };
  readonly environment: Record<string, string | number | boolean>;
  readonly runs: readonly RunResult[];
  readonly summary: Summary;
}

export interface BuildReportOptions {
  readonly target: Target;
  readonly throttling: ThrottlingProfile;
  readonly runs: readonly RunResult[];
  readonly chromiumVersion: string;
  readonly now?: Date;
}

export function buildReport(options: BuildReportOptions): Report {
  const { target, throttling, runs, chromiumVersion } = options;
  if (runs.length === 0) throw new Error('cannot build a report from zero runs');

  return {
    reportVersion: REPORT_VERSION,
    generatedAt: (options.now ?? new Date()).toISOString(),
    metric: {
      id: 'lab-interaction-latency',
      label: 'lab interaction latency',
      note:
        'Measured in throttled Chromium in a lab, not collected from real users. ' +
        'It is not INP, which is a field metric gathered from real visits.',
    },
    target: {
      kind: target.kind,
      name: targetName(target),
      title: targetTitle(target),
      interaction: targetInteraction(target),
    },
    throttling: {
      name: throttling.name,
      description: throttling.description,
      cpuRate: throttling.cpuRate,
      network: throttling.network,
    },
    environment: environment(chromiumVersion),
    runs: runs.map(roundRun),
    summary: summarise_(runs),
  };
}

function summarise_(runs: readonly RunResult[]): Summary {
  const latencies = runs
    .map((run) => run.latencyMs)
    .filter((value): value is number => value !== null);

  const latencyStats = latencies.length > 0 ? summarise(latencies) : null;

  return {
    repeats: runs.length,
    latencyMs: latencyStats
      ? {
          median: round(latencyStats.median),
          min: round(latencyStats.min),
          max: round(latencyStats.max),
          p75: round(latencyStats.p75),
        }
      : null,
    runsBelowThreshold: runs.length - latencies.length,
    clsOfficial: roundStats(summariseOrZero(runs.map((run) => run.clsOfficial)), 4),
    shiftAfterInteraction: roundStats(
      summariseOrZero(runs.map((run) => run.shiftAfterInteraction)),
      4,
    ),
    topScripts: mergeAttributions(runs.map((run) => run.scripts)).map((script) => ({
      ...script,
      durationMs: round(script.durationMs),
      forcedStyleAndLayoutMs: round(script.forcedStyleAndLayoutMs),
    })),
  };
}

function summariseOrZero(values: readonly number[]) {
  return values.length > 0 ? summarise(values) : { ...ZERO_STATS };
}

function roundStats(stats: { median: number; min: number; max: number; p75: number }, decimals: number) {
  return {
    median: round(stats.median, decimals),
    min: round(stats.min, decimals),
    max: round(stats.max, decimals),
    p75: round(stats.p75, decimals),
  };
}

function roundRun(run: RunResult): RunResult {
  return {
    ...run,
    latencyMs: run.latencyMs === null ? null : round(run.latencyMs),
    phases:
      run.phases === null
        ? null
        : {
            inputDelayMs: round(run.phases.inputDelayMs),
            processingMs: round(run.phases.processingMs),
            presentationMs: round(run.phases.presentationMs),
          },
    scripts: run.scripts.map((script) => ({
      ...script,
      durationMs: round(script.durationMs),
      forcedStyleAndLayoutMs: round(script.forcedStyleAndLayoutMs),
    })),
    clsOfficial: round(run.clsOfficial, 4),
    shiftAfterInteraction: round(run.shiftAfterInteraction, 4),
  };
}

function environment(chromiumVersion: string): Record<string, string | number | boolean> {
  return {
    runnerVersion: packageVersion(),
    playwrightVersion: playwrightVersion(),
    chromiumVersion,
    chromiumSandbox: true,
    nodeVersion: process.versions.node,
    platform: platform(),
    arch: arch(),
    cpuCount: cpus().length,
    totalMemoryMb: Math.round(totalmem() / 1024 / 1024),
    inContainer: existsSync('/.dockerenv'),
    observableThresholdMs: OBSERVABLE_THRESHOLD_MS,
  };
}

function packageVersion(): string {
  return readJsonVersion(new URL('../package.json', import.meta.url));
}

function playwrightVersion(): string {
  return readJsonVersion(new URL('../node_modules/playwright/package.json', import.meta.url));
}

function readJsonVersion(url: URL): string {
  try {
    const parsed: unknown = JSON.parse(readFileSync(fileURLToPath(url), 'utf8'));
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
      const { version } = parsed as { version: unknown };
      if (typeof version === 'string') return version;
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}
