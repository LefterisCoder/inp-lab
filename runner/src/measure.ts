import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { attributeScripts, longestInteraction } from './attribution.ts';
import { cumulativeLayoutShift, shiftAfterInteraction } from './cls.ts';
import { installCollectors } from './collect.ts';
import {
  findCandidates,
  MAX_CANDIDATES,
  MAX_SAME_ORIGIN_LINKS,
  type Candidate,
} from './discover.ts';
import { hideConsentDialogs, isReachable } from './obstacles.ts';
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
// Long enough for a tap with nothing in its way; the second try gets the full time.
const FIRST_TRY_TIMEOUT_MS = 2_000;
// How long to give an app that draws itself after the page has loaded.
const LATE_ELEMENT_TIMEOUT_MS = 10_000;
// A content site can have hundreds of links; the ones worth tapping come first.
const MAX_CONSIDERED = 150;
// How often to repeat a pass whose tap loaded another page before believing it.
const MAX_RELOAD_RETRIES = 2;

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
  /** What is happening right now, in words for whoever is waiting. */
  readonly note: string;
  /** "scanning" while probing candidates, "measuring" during the real repeats. */
  readonly phase: 'scanning' | 'measuring';
  readonly completed: number;
  /** Zero until the page has been searched for elements. */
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
  /** A JPEG data URI of the measured element in its page, taken just before the tap. */
  readonly elementScreenshot?: string | null;
  /** True when a cookie dialog was hidden to get to the measured element. */
  readonly consentHidden?: boolean;
}

/** How much of the page around the element to keep, so it can be recognised in place. */
const SCREENSHOT_PADDING_PX = 40;

/**
 * Chromium's own sandbox stays on. Playwright silently disables the sandbox when this
 * option is false, so it is set explicitly here and asserted in the tests; a container
 * that cannot provide a user namespace then fails loudly instead of quietly downgrading.
 */
export const LAUNCH_OPTIONS = {
  chromiumSandbox: true,
  headless: true,
  // Playwright would close the browser under a run the worker is still finishing.
  handleSIGTERM: false,
} as const;

export async function measureScenario(options: MeasureOptions): Promise<MeasureOutcome> {
  const browser = await chromium.launch({ ...LAUNCH_OPTIONS, args: launchArgs(options) });
  try {
    if (isScan(options.target)) {
      return await scanThenMeasure(browser, options);
    }
    const selector = targetSelector(options.target);
    if (selector === null) throw new Error('no element to interact with');
    return { ...(await measurePasses(browser, options, selector)), chromiumVersion: browser.version() };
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
  const tellScan = (completed: number, total: number, note: string) =>
    options.onProgress?.({ phase: 'scanning', completed, total, warmups: 0, note });

  const candidates = await discoverCandidates(browser, options, (note) => tellScan(0, 0, note));
  if (candidates.length === 0) {
    throw new Error(
      'Nothing on the page could be tapped. Links that lead to another page are skipped, ' +
        'and so is anything hidden behind something else.',
    );
  }

  const probed: ElementResult[] = [];
  let before = `Found ${candidates.length} ${candidates.length === 1 ? 'thing' : 'things'} to tap.`;
  for (const [index, candidate] of candidates.entries()) {
    const tell = (note: string) => tellScan(index, candidates.length, note);
    tell(`${before} Loading the page again for “${candidate.label}”.`);
    const result = await probe(browser, options, candidate, tell);
    probed.push(result);
    before =
      result.skipped === null
        ? `“${result.label}” ${tookWords(result.latencyMs)}.`
        : `“${result.label}” could not be timed.`;
  }
  tellScan(candidates.length, candidates.length, `${before} Picking the slowest.`);

  // An element can pass its one probe and still fail a repeat. That rules out the element,
  // not the page, so the next slowest is measured instead.
  for (let slowest = pickSlowest(probed); slowest !== null; slowest = pickSlowest(probed)) {
    const { selector, label, latencyMs } = slowest;
    const intro =
      latencyMs === null
        ? `Everything was quick, so we test “${label}” properly.`
        : `“${label}” was the slowest at ${Math.round(latencyMs)} ms. Now we test it properly.`;
    try {
      const measured = await measurePasses(browser, options, selector, `“${label}”`, intro);
      return {
        ...measured,
        chromiumVersion: browser.version(),
        elements: probed
          .map((element) => ({ ...element, chosen: element.selector === selector }))
          .sort(bySlowestFirst),
        measuredSelector: selector,
      };
    } catch (error) {
      probed[probed.indexOf(slowest)] = { ...slowest, skipped: describeProbeFailure(error) };
    }
  }

  const reasons = probed.map((element) => `${element.selector}: ${element.skipped}`).join('; ');
  throw new Error(`None of the ${probed.length} elements found could be measured. ${reasons}`);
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

async function discoverCandidates(
  browser: Browser,
  options: MeasureOptions,
  tell: (note: string) => void,
): Promise<Candidate[]> {
  const context = await newContext(browser, options);
  try {
    // Under the same throttling as the taps, so both meet the page in the same state.
    tell('Loading the page for the first time.');
    const page = await openPage(context, options);
    tell('Looking for things to tap.');

    // An app that draws itself after load may have nothing on screen yet.
    const deadline = Date.now() + LATE_ELEMENT_TIMEOUT_MS;
    let found = await page.evaluate(findCandidates);
    while (found.length === 0 && Date.now() < deadline) {
      await page.waitForTimeout(500);
      found = await page.evaluate(findCandidates);
    }

    // Listed once, above: checking scrolls, and what a page only loads on scroll will not be
    // there when a fresh pass looks for it.
    const reachable = await reachableCandidates(page, found);
    if (reachable.length === MAX_CANDIDATES || !(await page.evaluate(hideConsentDialogs))) {
      return reachable;
    }
    tell('Looking behind the cookie dialog.');
    // What the dialog covered comes first; its own buttons take the places left over.
    const behind = await reachableCandidates(page, found);
    return [...new Set([...behind, ...reachable])].slice(0, MAX_CANDIDATES);
  } finally {
    await context.close();
  }
}

/** The best elements a tap would actually land on, so none of the few places is wasted. */
async function reachableCandidates(page: Page, found: readonly Candidate[]): Promise<Candidate[]> {
  const kept: Candidate[] = [];
  let links = 0;
  for (const candidate of found.slice(0, MAX_CONSIDERED)) {
    if (candidate.sameOriginLink && links === MAX_SAME_ORIGIN_LINKS) continue;
    const reachable = await page
      .locator(candidate.selector)
      .first()
      .evaluate(isReachable, undefined, { timeout: 1_000 })
      .catch(() => false);
    if (!reachable) continue;
    if (candidate.sameOriginLink) links += 1;
    kept.push(candidate);
    if (kept.length === MAX_CANDIDATES) break;
  }
  return kept;
}

/** One tap on one element, recorded even when it cannot be measured. */
async function probe(
  browser: Browser,
  options: MeasureOptions,
  candidate: Candidate,
  tell: (note: string) => void,
): Promise<ElementResult> {
  const base = {
    selector: candidate.selector,
    label: candidate.label,
    tag: candidate.tag,
    chosen: false,
    routeChangedTo: null,
  };

  try {
    const outcome = await runOnce(
      browser,
      options,
      candidate.selector,
      `“${candidate.label}”`,
      tell,
      PROBE_INTERACTION_TIMEOUT_MS,
      true,
    );
    if (outcome.documentReloaded) {
      // Timing a page load and calling it an interaction would be a lie.
      return { ...base, latencyMs: null, clsOfficial: 0, shiftAfterInteraction: 0, scripts: [],
        skipped: LOADED_ANOTHER_PAGE, screenshot: outcome.screenshot };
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
      screenshot: outcome.screenshot,
    };
  } catch (error) {
    // The tap is what failed, and the picture is taken just before it: there is none.
    return { ...base, latencyMs: null, clsOfficial: 0, shiftAfterInteraction: 0, scripts: [],
      skipped: describeProbeFailure(error), screenshot: null };
  }
}

/** How long a tap took, as the end of a sentence. */
function tookWords(latencyMs: number | null): string {
  return latencyMs === null ? 'was too quick to time' : `took ${Math.round(latencyMs)} ms`;
}

const LOADED_ANOTHER_PAGE = 'tapping it loaded another page';

/** Turns a probe's failure into something worth reading in the report. */
function describeProbeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/loaded another page/.test(message)) return LOADED_ANOTHER_PAGE;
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
  name = 'the element',
  intro = 'Loading the page.',
): Promise<Pick<MeasureOutcome, 'runs' | 'elementScreenshot' | 'consentHidden'>> {
  const runs: RunResult[] = [];
  let elementScreenshot: string | null = null;
  let consentHidden = false;
  const total = options.warmups + options.repeats;

  // One run at a time: concurrent pages would contend for the same CPU budget and
  // make the throttling meaningless.
  const tellPass = (completed: number, note: string) =>
    options.onProgress?.({ phase: 'measuring', completed, total, warmups: options.warmups, note });
  for (let index = 0; index < total; index++) {
    const tell = (note: string) => tellPass(index, note);
    const last = runs.at(-1);
    const before = last ? `That tap ${tookWords(last.latencyMs)}.` : 'Practice done.';
    tell(index === 0 ? intro : `${before} Loading a fresh copy of the page.`);
    // Only the first pass is photographed: every pass loads the same page.
    const pass = () =>
      runOnce(browser, options, selector, name, tell, INTERACTION_TIMEOUT_MS, index === 0);
    let outcome = await pass();
    // A server-rendered app's links load a page until its scripts take over, so a tap that
    // came a moment too early says nothing about the next one.
    for (let retry = 0; outcome.documentReloaded && retry < MAX_RELOAD_RETRIES; retry++) {
      tell('That tap opened another page. Trying it again.');
      outcome = await pass();
    }
    elementScreenshot ??= outcome.screenshot;
    consentHidden ||= outcome.consentHidden;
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
  tellPass(total, 'Working out what the numbers say.');
  return { runs, elementScreenshot, consentHidden };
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
  /** A JPEG data URI of the element in its page, when this pass was asked for one. */
  readonly screenshot: string | null;
  /** True when a cookie dialog was in the way and was hidden to get to the element. */
  readonly consentHidden: boolean;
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

/** The waits were tuned at a 4x slowdown; a slower phone needs proportionally longer. */
function patience({ cpuRate }: ThrottlingProfile): number {
  return Math.max(1, cpuRate / 4);
}

/** Loads the target under the run's throttling and lets it settle. */
async function openPage(context: BrowserContext, options: MeasureOptions): Promise<Page> {
  const { target, throttling, origin } = options;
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
    timeout: NAVIGATION_TIMEOUT_MS * patience(throttling),
  });
  assertLandedWhereExpected(target, page.url(), response?.status());
  await page.waitForTimeout(targetSettleMs(target) * patience(throttling));
  return page;
}

async function runOnce(
  browser: Browser,
  options: MeasureOptions,
  selector: string,
  name: string,
  tell: (note: string) => void,
  interactionTimeoutMs: number,
  capture: boolean,
): Promise<PassOutcome> {
  const { target, throttling } = options;
  const context = await newContext(browser, options);

  try {
    await context.addInitScript(installCollectors);
    const page = await openPage(context, options);
    const landedAt = withoutHash(page.url());

    // On an unknown page the element may simply not be there; say so plainly rather than
    // letting it surface as an opaque timeout.
    const element = page.locator(selector).first();
    if ((await element.count()) === 0) {
      await element.waitFor({ state: 'attached', timeout: LATE_ELEMENT_TIMEOUT_MS }).catch(() => {
        throw new Error(`Nothing on the page matches "${selector}".`);
      });
      // It has only just been drawn, so its script may not be listening yet.
      await page.waitForTimeout(targetSettleMs(target) * patience(throttling));
    }

    let consentHidden =
      !(await element.evaluate(isReachable)) && (await page.evaluate(hideConsentDialogs));

    // Stamps this document. A client-side route change keeps it; a real page load does
    // not. That is the only reliable way to tell a router from a navigation, because the
    // URL changes either way.
    const documentStamp = await page.evaluate(() => {
      const stamp = `doc-${Math.random().toString(36).slice(2)}`;
      (window as unknown as Record<string, string>)['__inpLabDocument'] = stamp;
      return stamp;
    });

    // Before the mark, so nothing the screenshot costs lands inside the interaction.
    let screenshot = capture ? await captureElement(page, selector) : null;

    const tap = async (timeoutMs: number) => {
      await page.evaluate(() => {
        if (window.__inpLab) window.__inpLab.interactionMark = performance.now();
      });
      await element.tap({ timeout: timeoutMs * patience(throttling) });
    };
    try {
      await tap(FIRST_TRY_TIMEOUT_MS);
    } catch {
      // A cookie dialog can arrive between the check above and the tap it then blocks.
      if (await page.evaluate(hideConsentDialogs)) {
        consentHidden = true;
        // The first picture may well be of the dialog.
        if (capture) screenshot = await captureElement(page, selector);
      }
      await tap(interactionTimeoutMs);
    }

    tell(`Tapped ${name}. Watching how the page reacts.`);
    // Long enough for late shifts and the final frame to be observed.
    await page.waitForTimeout(targetQuietMs(target) * patience(throttling));

    const stampSurvived = await page.evaluate(
      (stamp) => (window as unknown as Record<string, string>)['__inpLabDocument'] === stamp,
      documentStamp,
    );
    if (!stampSurvived) {
      return { collected: emptyCollection(), documentReloaded: true, routeChangedTo: null, screenshot, consentHidden };
    }

    const collected = await page.evaluate(() => window.__inpLab ?? null);
    if (collected === null) throw new Error('in-page collectors were not installed');

    const landedNow = withoutHash(page.url());
    return {
      collected,
      documentReloaded: false,
      routeChangedTo: landedNow === landedAt ? null : pathOf(landedNow),
      screenshot,
      consentHidden,
    };
  } finally {
    await context.close();
  }
}

/**
 * Photographs the element in place: the page around it, with the element ringed, so the
 * report can show *what* was tapped rather than only naming a selector. JPEG because the
 * result travels inside the report JSON.
 */
async function captureElement(page: Page, selector: string): Promise<string | null> {
  try {
    const locator = page.locator(selector).first();
    // The tap scrolls to it anyway, so doing it here changes nothing about the measurement.
    await locator.scrollIntoViewIfNeeded({ timeout: 5_000 });
    const box = await locator.boundingBox();
    const viewport = page.viewportSize();
    if (box === null || viewport === null) return null;

    const shot = await page.screenshot({
      type: 'jpeg',
      quality: 80,
      clip: clipAround(box, viewport),
      style: `${withoutBraces(selector)} { outline: 3px solid #d6186c !important; outline-offset: 2px; }`,
    });
    return `data:image/jpeg;base64,${shot.toString('base64')}`;
  } catch {
    // A picture is a nicety; never fail a measured run over one.
    return null;
  }
}

/** The selector goes into a stylesheet, so a brace in it would end the rule early. */
function withoutBraces(selector: string): string {
  return selector.replace(/[{}]/g, '');
}

/** The element plus a margin, clamped to the viewport the screenshot is taken from. */
export function clipAround(
  box: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number },
  padding = SCREENSHOT_PADDING_PX,
): { x: number; y: number; width: number; height: number } {
  const left = Math.max(0, box.x - padding);
  const top = Math.max(0, box.y - padding);
  return {
    x: left,
    y: top,
    // At least a pixel: Chromium rejects an empty clip, and a zero-sized element is
    // something a page can legitimately have.
    width: Math.max(1, Math.min(viewport.width - left, box.width + padding * 2)),
    height: Math.max(1, Math.min(viewport.height - top, box.height + padding * 2)),
  };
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
