import { chromium, type Browser, type BrowserContext } from 'playwright';
import { attributeScripts, longestInteraction } from './attribution.ts';
import { cumulativeLayoutShift, shiftAfterInteraction } from './cls.ts';
import { installCollectors } from './collect.ts';
import type { Scenario } from './scenarios.ts';
import { kbpsToBytesPerSecond, type ThrottlingProfile } from './throttling.ts';
import type { Collected, RunResult } from './types.ts';

const NAVIGATION_TIMEOUT_MS = 30_000;

export interface MeasureOptions {
  readonly scenario: Scenario;
  readonly throttling: ThrottlingProfile;
  readonly origin: string;
  /** Measured repeats, reported as a median. */
  readonly repeats: number;
  /** Discarded runs before measuring, to warm caches and JIT. */
  readonly warmups: number;
  readonly onRun?: (run: RunResult, total: number) => void;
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
  const browser = await chromium.launch(LAUNCH_OPTIONS);
  try {
    const runs: RunResult[] = [];
    const total = options.warmups + options.repeats;

    // One run at a time: concurrent pages would contend for the same CPU budget and
    // make the throttling meaningless.
    for (let index = 0; index < total; index++) {
      const collected = await runOnce(browser, options);
      const isWarmup = index < options.warmups;
      if (isWarmup) continue;

      const run = toRunResult(collected, runs.length + 1);
      runs.push(run);
      options.onRun?.(run, options.repeats);
    }

    return { runs, chromiumVersion: browser.version() };
  } finally {
    await browser.close();
  }
}

async function runOnce(browser: Browser, options: MeasureOptions): Promise<Collected> {
  const { scenario, throttling, origin } = options;
  const context: BrowserContext = await browser.newContext({
    viewport: { width: throttling.device.width, height: throttling.device.height },
    deviceScaleFactor: throttling.device.deviceScaleFactor,
    hasTouch: throttling.device.hasTouch,
    isMobile: throttling.device.isMobile,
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

    await page.goto(new URL(scenario.path, origin).href, {
      waitUntil: 'load',
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    await page.waitForTimeout(scenario.settleMs);

    await page.evaluate(() => {
      if (window.__inpLab) window.__inpLab.interactionMark = performance.now();
    });

    await page.tap(scenario.interaction.selector);

    // Long enough for late shifts and the final frame to be observed.
    await page.waitForTimeout(scenario.quietMs);

    const collected = await page.evaluate(() => window.__inpLab ?? null);
    if (collected === null) throw new Error('in-page collectors were not installed');
    return collected;
  } finally {
    await context.close();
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
