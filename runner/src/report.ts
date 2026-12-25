import { existsSync, readFileSync } from 'node:fs';
import { arch, cpus, platform, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mergeAttributions } from './attribution.ts';
import { OBSERVABLE_THRESHOLD_MS } from './collect.ts';
import { targetInteraction, targetName, targetTitle, type Target } from './targets.ts';
import { round, summarise } from './stats.ts';
import type { ThrottlingProfile } from './throttling.ts';
import type { ElementResult, RunResult, Summary } from './types.ts';

/**
 * Bump when the shape changes; the API stores reports by this version.
 * v2 replaced `scenario` with `target`, which also describes a user-supplied URL.
 * v3 added `elements`, the ranked results of scanning a page for what to tap.
 * v4 added pictures: `elementScreenshot` for the measured element, and a `screenshot`
 *    on every element a scan tried.
 * v5 added `consentHidden`, for when a cookie dialog was hidden to get to the element.
 * v6 added `route` to every element, and `cpuRate` became the slowdown applied on this host.
 */
export const REPORT_VERSION = 6;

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
    /** True when the run chose the element itself rather than being told one. */
    readonly scanned: boolean;
    /**
     * Set when the measured interaction was a single-page app route change, naming where
     * it went. The document never reloaded, so this is an interaction, not a page load.
     */
    readonly routeChangedTo: string | null;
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
  /** Every element a scan tried, slowest first. Absent when an element was named. */
  readonly elements?: readonly ElementResult[];
  /**
   * A JPEG data URI showing the measured element ringed in its page. Null when the
   * picture could not be taken, which never fails a run.
   */
  readonly elementScreenshot: string | null;
  /** True when a cookie dialog was hidden, so the page differs from what a visitor meets. */
  readonly consentHidden: boolean;
}

export interface BuildReportOptions {
  readonly target: Target;
  readonly throttling: ThrottlingProfile;
  readonly runs: readonly RunResult[];
  readonly chromiumVersion: string;
  readonly cpuRate: number;
  readonly hostSpeed: number;
  readonly elements?: readonly ElementResult[];
  readonly measuredSelector?: string;
  readonly elementScreenshot?: string | null;
  readonly consentHidden?: boolean;
  readonly now?: Date;
}

export function buildReport(options: BuildReportOptions): Report {
  const { target, throttling, runs, chromiumVersion, elements, measuredSelector } = options;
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
      // A scan reports the element it settled on, not the fact that it looked.
      interaction: measuredSelector === undefined ? targetInteraction(target) : `tap ${measuredSelector}`,
      scanned: measuredSelector !== undefined,
      routeChangedTo:
        elements?.find((element) => element.chosen)?.routeChangedTo ?? null,
    },
    throttling: {
      name: throttling.name,
      description: throttling.description,
      cpuRate: options.cpuRate,
      network: throttling.network,
    },
    environment: {
      ...environment(chromiumVersion),
      hostSpeed: round(options.hostSpeed, 2),
      // Nothing can speed a host up, so here the numbers are worse than on the real thing.
      slowerThanDevice: throttling.cpuRate * options.hostSpeed < 1,
    },
    elementScreenshot: options.elementScreenshot ?? null,
    consentHidden: options.consentHidden ?? false,
    runs: runs.map(roundRun),
    summary: summarise_(runs),
    ...(elements === undefined ? {} : { elements: elements.map(roundElement) }),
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

function roundElement(element: ElementResult): ElementResult {
  return {
    ...element,
    latencyMs: element.latencyMs === null ? null : round(element.latencyMs),
    clsOfficial: round(element.clsOfficial, 4),
    shiftAfterInteraction: round(element.shiftAfterInteraction, 4),
    scripts: element.scripts.map((script) => ({
      ...script,
      durationMs: round(script.durationMs),
      forcedStyleAndLayoutMs: round(script.forcedStyleAndLayoutMs),
    })),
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
