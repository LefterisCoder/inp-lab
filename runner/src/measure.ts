import { chromium, type Browser, type BrowserContext } from 'playwright';
import { attributeScripts, longestInteraction } from './attribution.ts';
import { cumulativeLayoutShift, shiftAfterInteraction } from './cls.ts';
import { installCollectors } from './collect.ts';
import {
  targetHref,
  targetQuietMs,
  targetSelector,
  targetSettleMs,
  type Target,
} from './targets.ts';
import { kbpsToBytesPerSecond, type ThrottlingProfile } from './throttling.ts';
import type { Collected, RunResult } from './types.ts';
import { resolverRulesFor, type ResolverMode } from './url-guard.ts';

const NAVIGATION_TIMEOUT_MS = 30_000;
const INTERACTION_TIMEOUT_MS = 15_000;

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
  readonly completed: number;
  readonly total: number;
  readonly warmups: number;
}

export interface MeasureOutcome {
  readonly runs: RunResult[];
  readonly chromiumVersion: string;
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
    const runs: RunResult[] = [];
    const total = options.warmups + options.repeats;

    // One run at a time: concurrent pages would contend for the same CPU budget and
    // make the throttling meaningless.
    for (let index = 0; index < total; index++) {
      options.onProgress?.({ completed: index, total, warmups: options.warmups });
      const collected = await runOnce(browser, options);
      const isWarmup = index < options.warmups;
      if (isWarmup) continue;

      const run = toRunResult(collected, runs.length + 1);
      runs.push(run);
      options.onRun?.(run, options.repeats);
    }

    options.onProgress?.({ completed: total, total, warmups: options.warmups });
    return { runs, chromiumVersion: browser.version() };
  } finally {
    await browser.close();
  }
}

async function runOnce(browser: Browser, options: MeasureOptions): Promise<Collected> {
  const { target, throttling, origin } = options;
  const context: BrowserContext = await browser.newContext({
    viewport: { width: throttling.device.width, height: throttling.device.height },
    deviceScaleFactor: throttling.device.deviceScaleFactor,
    hasTouch: throttling.device.hasTouch,
    isMobile: throttling.device.isMobile,
    // A user-supplied page must not be able to start a download in the worker.
    acceptDownloads: false,
  });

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

    await page.waitForTimeout(targetSettleMs(target));

    const selector = targetSelector(target);
    // On an unknown page the element may simply not be there; say so plainly rather than
    // letting it surface as an opaque timeout.
    if ((await page.locator(selector).count()) === 0) {
      throw new Error(`Nothing on the page matches "${selector}".`);
    }

    await page.evaluate(() => {
      if (window.__inpLab) window.__inpLab.interactionMark = performance.now();
    });

    await page.tap(selector, { timeout: INTERACTION_TIMEOUT_MS });

    // Long enough for late shifts and the final frame to be observed.
    await page.waitForTimeout(targetQuietMs(target));

    const collected = await page.evaluate(() => window.__inpLab ?? null);
    if (collected === null) throw new Error('in-page collectors were not installed');
    return collected;
  } finally {
    await context.close();
  }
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
