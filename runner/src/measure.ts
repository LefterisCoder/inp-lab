import { chromium, type Browser, type BrowserContext } from 'playwright';
import { attributeScripts, longestInteraction } from './attribution.ts';
import { cumulativeLayoutShift, shiftAfterInteraction } from './cls.ts';
import { installCollectors } from './collect.ts';
import {
  findCandidates,
  MAX_CANDIDATES,
  MAX_SAME_ORIGIN_LINKS,
  type Candidate,
} from './discover.ts';
import {
  isScan,
  targetHref,
  targetQuietMs,
  targetSelector,
  targetSettleMs,
  type Target,
} from './targets.ts';
import { kbpsToBytesPerSecond, type ThrottlingProfile } from './throttling.ts';
import type { Collected, ElementResult, RunResult } from './types.ts';
import { resolverRulesFor, type ResolverMode } from './url-guard.ts';

const NAVIGATION_TIMEOUT_MS = 30_000;
const INTERACTION_TIMEOUT_MS = 15_000;
// A probe is one of many, so an element that will not take a tap should give up quickly
// rather than holding the whole scan up.
const PROBE_INTERACTION_TIMEOUT_MS = 5_000;

export interface MeasureOptions {
  readonly target: Target;
  readonly throttling: ThrottlingProfile;
  /** Where the bundled fixtures are served; unused by a URL target. */
  readonly origin: string;
  /** Measured repeats, reported as a median. */
  readonly repeats: number;
  /** Discarded runs before measuring, to warm caches and JIT. */
  readonly warmups: number;
  readonly onRun?: (run: RunResult, total: number) => void;
  /**
   * Called as each pass begins, so a UI can show which repeat is under way instead of an
   * indeterminate spinner. `completed` counts passes already finished, warm-ups included.
   */
  readonly onProgress?: (progress: MeasureProgress) => void;
  /** How tightly to lock down name resolution. Defaults to pinning the target only. */
  readonly resolverMode?: ResolverMode;
}

export interface MeasureProgress {
  /** "scanning" while probing candidates, "measuring" during the real repeats. */
  readonly phase: 'scanning' | 'measuring';
  readonly completed: number;
  readonly total: number;
  readonly warmups: number;
}

export interface MeasureOutcome {
  readonly runs: RunResult[];
  readonly chromiumVersion: string;
  /** Present only for a scanned run: every element tried, slowest first. */
  readonly elements?: ElementResult[];
  /** The element the repeats were run against. */
  readonly measuredSelector?: string;
}

/**
 * Chromium's own sandbox stays on. Playwright silently disables the sandbox when this
 * option is false, so it is set explicitly here and asserted in the tests; a container
 * that cannot provide a user namespace then fails loudly instead of quietly downgrading.
 */
export const LAUNCH_OPTIONS = {
  chromiumSandbox: true,
  headless: true,
} as const;

export async function measureScenario(options: MeasureOptions): Promise<MeasureOutcome> {
  const browser = await chromium.launch({ ...LAUNCH_OPTIONS, args: launchArgs(options) });
  try {
    if (isScan(options.target)) {
      return await scanThenMeasure(browser, options);
    }
    const selector = targetSelector(options.target);
    if (selector === null) throw new Error('no element to interact with');
    return {
      runs: await measurePasses(browser, options, selector),
      chromiumVersion: browser.version(),
    };
  } finally {
    await browser.close();
  }
}

/**
 * Tries every interactive element once, then measures the slowest one properly.
 *
 * A single probe is noisy, which is why it only decides *which* element to look at: the
 * headline numbers and the script attribution all come from the repeats that follow.
 */
async function scanThenMeasure(browser: Browser, options: MeasureOptions): Promise<MeasureOutcome> {
  const candidates = await discoverCandidates(browser, options);
  if (candidates.length === 0) {
    throw new Error(
      'Nothing on the page could be tapped. Links that lead to another page are skipped, ' +
        'so a page of only links has nothing to measure.',
    );
  }

  const probed: ElementResult[] = [];
  for (const [index, candidate] of candidates.entries()) {
    options.onProgress?.({
      phase: 'scanning',
      completed: index,
      total: candidates.length,
      warmups: 0,
    });
    probed.push(await probe(browser, options, candidate));
  }
  options.onProgress?.({
    phase: 'scanning',
    completed: candidates.length,
    total: candidates.length,
    warmups: 0,
  });

  const slowest = pickSlowest(probed);
  if (slowest === null) {
    const reasons = probed.map((element) => `${element.selector}: ${element.skipped}`).join('; ');
    throw new Error(`None of the ${probed.length} elements found could be measured. ${reasons}`);
  }

  const runs = await measurePasses(browser, options, slowest.selector);
  return {
    runs,
    chromiumVersion: browser.version(),
    elements: probed
      .map((element) => ({ ...element, chosen: element.selector === slowest.selector }))
      .sort(bySlowestFirst),
    measuredSelector: slowest.selector,
  };
}

/** Prefers a measured element; an unmeasurable one is never chosen. */
function pickSlowest(probed: readonly ElementResult[]): ElementResult | null {
  const measured = probed.filter((element) => element.skipped === null);
  if (measured.length === 0) return null;
  return [...measured].sort(bySlowestFirst)[0] ?? null;
}

/**
 * Slowest first, and where two are equally slow the one that moves the page more wins.
 * A tie on latency is common on a quick page, and the element that also shifts the layout
 * is the more interesting of the two to look at closely.
 */
function bySlowestFirst(a: ElementResult, b: ElementResult): number {
  if (a.skipped !== null && b.skipped === null) return 1;
  if (b.skipped !== null && a.skipped === null) return -1;

  const byLatency = (b.latencyMs ?? -1) - (a.latencyMs ?? -1);
  if (byLatency !== 0) return byLatency;
  return b.shiftAfterInteraction - a.shiftAfterInteraction;
}

async function discoverCandidates(browser: Browser, options: MeasureOptions): Promise<Candidate[]> {
  const context = await newContext(browser, options);
  try {
    const page = await context.newPage();
    const response = await page.goto(targetHref(options.target, options.origin), {
      waitUntil: 'load',
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    assertLandedWhereExpected(options.target, page.url(), response?.status());
    await page.waitForTimeout(targetSettleMs(options.target));
    return await page.evaluate(findCandidates, {
      max: MAX_CANDIDATES,
      maxSameOriginLinks: MAX_SAME_ORIGIN_LINKS,
    });
  } finally {
    await context.close();
  }
}

/** One tap on one element, recorded even when it cannot be measured. */
async function probe(
  browser: Browser,
  options: MeasureOptions,
  candidate: Candidate,
): Promise<ElementResult> {
  const base = {
    selector: candidate.selector,
    label: candidate.label,
    tag: candidate.tag,
    chosen: false,
    routeChangedTo: null,
  };

  try {
    const outcome = await runOnce(browser, options, candidate.selector, PROBE_INTERACTION_TIMEOUT_MS);
    if (outcome.documentReloaded) {
      // Timing a page load and calling it an interaction would be a lie.
      return { ...base, latencyMs: null, clsOfficial: 0, shiftAfterInteraction: 0, scripts: [],
        skipped: 'tapping it loaded another page' };
    }

    const run = toRunResult(outcome.collected, 1);
    return {
      ...base,
      // A route change handled in the browser is an interaction, and usually the
      // heaviest one a single-page app performs.
      routeChangedTo: outcome.routeChangedTo,
      latencyMs: run.latencyMs,
      clsOfficial: run.clsOfficial,
      shiftAfterInteraction: run.shiftAfterInteraction,
      scripts: run.scripts,
      skipped: null,
    };
  } catch (error) {
    return { ...base, latencyMs: null, clsOfficial: 0, shiftAfterInteraction: 0, scripts: [],
      skipped: describeProbeFailure(error) };
  }
}

/** Turns a probe's failure into something worth reading in the report. */
function describeProbeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/Timeout .* exceeded/i.test(message)) {
    return 'it would not take a tap, so it may be hidden or covered';
  }
  if (/intercepts pointer events/i.test(message)) {
    return 'something else on the page sits on top of it';
  }
  return (message.split('\n')[0] ?? 'it could not be tapped').slice(0, 160);
}

/** The measured repeats, after the discarded warm-ups. */
async function measurePasses(
  browser: Browser,
  options: MeasureOptions,
  selector: string,
): Promise<RunResult[]> {
  const runs: RunResult[] = [];
  const total = options.warmups + options.repeats;

  // One run at a time: concurrent pages would contend for the same CPU budget and
  // make the throttling meaningless.
  for (let index = 0; index < total; index++) {
    options.onProgress?.({
      phase: 'measuring',
      completed: index,
      total,
      warmups: options.warmups,
    });
    const outcome = await runOnce(browser, options, selector);
    if (outcome.documentReloaded) {
      throw new Error(
        `Tapping "${selector}" loaded another page, so there is no interaction to time.`,
      );
    }
    const collected = outcome.collected;
    if (index < options.warmups) continue;
    const run = toRunResult(collected, runs.length + 1);
    runs.push(run);
    options.onRun?.(run, options.repeats);
  }
  options.onProgress?.({ phase: 'measuring', completed: total, total, warmups: options.warmups });
  return runs;
}

interface PassOutcome {
  readonly collected: Collected;
  /** True when the tap threw the document away and loaded another one. */
  readonly documentReloaded: boolean;
  /**
   * Where a single-page app routed to, if it did. The document survived, so this was an
   * interaction worth timing rather than a page load.
   */
  readonly routeChangedTo: string | null;
}

/** A fresh context, so no cache or JIT state carries over between passes. */
async function newContext(browser: Browser, options: MeasureOptions): Promise<BrowserContext> {
  const { throttling } = options;
  return browser.newContext({
    viewport: { width: throttling.device.width, height: throttling.device.height },
    deviceScaleFactor: throttling.device.deviceScaleFactor,
    hasTouch: throttling.device.hasTouch,
    isMobile: throttling.device.isMobile,
    // A user-supplied page must not be able to start a download in the worker.
    acceptDownloads: false,
  });
}

async function runOnce(
  browser: Browser,
  options: MeasureOptions,
  selector: string,
  interactionTimeoutMs = INTERACTION_TIMEOUT_MS,
): Promise<PassOutcome> {
  const { target, throttling, origin } = options;
  const context = await newContext(browser, options);

  try {
    await context.addInitScript(installCollectors);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);

    if (throttling.network) {
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: throttling.network.latencyMs,
        downloadThroughput: kbpsToBytesPerSecond(throttling.network.downloadKbps),
        uploadThroughput: kbpsToBytesPerSecond(throttling.network.uploadKbps),
      });
    }
    // Applied before navigation so the page loads under the same CPU budget.
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttling.cpuRate });

    const response = await page.goto(targetHref(target, origin), {
      waitUntil: 'load',
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    assertLandedWhereExpected(target, page.url(), response?.status());
    const landedAt = withoutHash(page.url());

    await page.waitForTimeout(targetSettleMs(target));

    // Stamps this document. A client-side route change keeps it; a real page load does
    // not. That is the only reliable way to tell a router from a navigation, because the
    // URL changes either way.
    const documentStamp = await page.evaluate(() => {
      const stamp = `doc-${Math.random().toString(36).slice(2)}`;
      (window as unknown as Record<string, string>)['__inpLabDocument'] = stamp;
      return stamp;
    });

    // On an unknown page the element may simply not be there; say so plainly rather than
    // letting it surface as an opaque timeout.
    if ((await page.locator(selector).count()) === 0) {
      throw new Error(`Nothing on the page matches "${selector}".`);
    }

    await page.evaluate(() => {
      if (window.__inpLab) window.__inpLab.interactionMark = performance.now();
    });

    await page.locator(selector).first().tap({ timeout: interactionTimeoutMs });

    // Long enough for late shifts and the final frame to be observed.
    await page.waitForTimeout(targetQuietMs(target));

    const stampSurvived = await page.evaluate(
      (stamp) => (window as unknown as Record<string, string>)['__inpLabDocument'] === stamp,
      documentStamp,
    );
    if (!stampSurvived) {
      return { collected: emptyCollection(), documentReloaded: true, routeChangedTo: null };
    }

    const collected = await page.evaluate(() => window.__inpLab ?? null);
    if (collected === null) throw new Error('in-page collectors were not installed');

    const landedNow = withoutHash(page.url());
    return {
      collected,
      documentReloaded: false,
      routeChangedTo: landedNow === landedAt ? null : pathOf(landedNow),
    };
  } finally {
    await context.close();
  }
}

function withoutHash(url: string): string {
  return url.split('#')[0] ?? url;
}

/** Route changes read better as a path than as a whole address. */
function pathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

function emptyCollection(): Collected {
  return { events: [], frames: [], shifts: [], interactionMark: null, frameObserverUnsupported: false };
}

/**
 * A URL target is pinned to one validated address, so the page can never be rebound to
 * somewhere else between the check and the connection.
 */
function launchArgs(options: MeasureOptions): string[] {
  if (options.target.kind !== 'url') return [];
  return [
    `--host-resolver-rules=${resolverRulesFor(options.target.validated, options.resolverMode ?? 'pin-target-only')}`,
  ];
}

/**
 * Redirects are followed by the browser, so the address actually reached is re-checked
 * here: a hop onto a different host means the pin no longer describes where we ended up.
 */
export function assertLandedWhereExpected(target: Target, finalUrl: string, status: number | undefined): void {
  if (status !== undefined && status >= 400) {
    throw new Error(`The page returned HTTP ${status}.`);
  }
  if (target.kind !== 'url') return;

  const expected = new URL(target.validated.url).hostname;
  const landed = new URL(finalUrl).hostname;
  if (landed !== expected) {
    throw new Error(
      `That URL redirected from ${expected} to ${landed}. Measure ${landed} directly so its address can be checked too.`,
    );
  }
}

export function toRunResult(collected: Collected, index: number): RunResult {
  const interaction = longestInteraction(collected.events, collected.interactionMark);
  const scripts = interaction ? attributeScripts(collected.frames, interaction) : [];

  return {
    index,
    latencyMs: interaction ? interaction.duration : null,
    eventName: interaction ? interaction.name : null,
    phases: interaction
      ? {
          inputDelayMs: interaction.processingStart - interaction.startTime,
          processingMs: interaction.processingEnd - interaction.processingStart,
          presentationMs:
            interaction.startTime + interaction.duration - interaction.processingEnd,
        }
      : null,
    scripts,
    clsOfficial: cumulativeLayoutShift(collected.shifts),
    shiftAfterInteraction: shiftAfterInteraction(collected.shifts, collected.interactionMark),
  };
}
