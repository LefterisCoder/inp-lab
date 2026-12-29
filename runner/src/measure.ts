import { chromium, errors, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { attributeScripts, longestInteraction } from './attribution.ts';
import { cumulativeLayoutShift, shiftAfterInteraction } from './cls.ts';
import { installCollectors } from './collect.ts';
import {
  findCandidates,
  MAX_CANDIDATES,
  MAX_SAME_ORIGIN_LINKS,
  type Candidate,
} from './discover.ts';
import { calibratedRate, hostSpeed } from './host-speed.ts';
import { startEgress } from './egress.ts';
import { egressPolicy, type EgressPolicy } from './egress-policy.ts';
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
// Each route costs a page load to search and one more per element, so a few of each.
const MAX_ROUTES = 3;
const MAX_CANDIDATES_PER_ROUTE = 3;
// How many of the slowest get a second tap before one of them is believed.
const MAX_SECOND_TAPS = 3;
// On a slow phone that adds up, and others are waiting for the worker: past this, what has
// been tried so far has to do. The page itself is always tried in full.
const ROUTE_BUDGET_MS = 8 * 60_000;
// A page can keep its thread busy for ever, and asking it anything then never returns. The
// longest honest silence is a slow phone's load of a route, at under three minutes.
const STUCK_AFTER_MS = 4 * 60_000;
// Just before the API gives a run up, so the worker never goes on with one nobody waits for.
const GIVE_UP_AFTER_MS = 19 * 60_000;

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
  /** Aborting closes the browser, whatever the run is in the middle of. */
  readonly signal?: AbortSignal;
  /** How long a page may keep silent before the run is given up on. */
  readonly stuckAfterMs?: number;
  /** What a page may reach and transfer. Without one, any port of any public address. */
  readonly policy?: EgressPolicy;
}

/** The options once this host's speed is known. */
interface CalibratedOptions extends MeasureOptions {
  /** The slowdown to apply here so that the page meets the speed the profile stands for. */
  readonly cpuRate: number;
}

/** A tap that takes a single-page app to one of its routes. */
interface Entry {
  readonly selector: string;
  readonly label: string;
  readonly route: string;
}

/** What to tap, and how to get to it. */
interface Subject {
  readonly selector: string;
  /** For the notes: "the element", or its label in quotes. */
  readonly name: string;
  /** The tap that opens the route it is on; null on the page the run was given. */
  readonly entry: Entry | null;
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
  /**
   * Routes a tap has opened so far, which the scan will search too. Any at all proves this is
   * a single-page app; before that nothing does, whatever framework it was built with.
   */
  readonly routes?: readonly string[];
}

export interface MeasureOutcome {
  /** The CPU slowdown applied, after allowing for how fast this host is. */
  readonly cpuRate: number;
  /** This host's speed next to the reference machine's; below 1 is slower. */
  readonly hostSpeed: number;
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
  const limit = new AbortController();
  const giveUp = (why: string) => limit.abort(new Error(why));

  // The bundled pages are our own and served from loopback, so they need no way out.
  const policy = options.policy ?? egressPolicy();
  const egress =
    options.target.kind === 'url'
      ? await startEgress(options.target.validated, policy, () =>
          giveUp(`The page moved more than ${policy.maxBytes / 1_000_000} MB, so we gave up on it.`),
        )
      : null;
  const browser = await chromium
    .launch({ ...LAUNCH_OPTIONS, ...(egress && throughProxy(egress.url)) })
    .catch((error: unknown) => {
      egress?.close();
      throw error;
    });
  const stop = () => void browser.close();
  options.signal?.addEventListener('abort', stop, { once: true });

  limit.signal.addEventListener('abort', stop, { once: true });
  const stuck = setTimeout(
    giveUp,
    options.stuckAfterMs ?? STUCK_AFTER_MS,
    'The page stopped responding, so we gave up on it.',
  );
  const tooLong = setTimeout(giveUp, GIVE_UP_AFTER_MS, 'The test took too long, so it was given up on.');
  try {
    // It may have been aborted while the browser was still starting.
    options.signal?.throwIfAborted();
    const speed = await hostSpeed(browser);
    const cpuRate = calibratedRate(options.throttling.cpuRate, speed);
    const calibrated: CalibratedOptions = {
      ...options,
      cpuRate,
      onProgress: (progress) => {
        stuck.refresh();
        options.onProgress?.(progress);
      },
    };
    const shared = { cpuRate, hostSpeed: speed, chromiumVersion: browser.version() };
    if (isScan(options.target)) {
      return { ...(await scanThenMeasure(browser, calibrated)), ...shared };
    }
    const selector = targetSelector(options.target);
    if (selector === null) throw new Error('no element to interact with');
    const subject = { selector, name: 'the element', entry: null };
    return { ...(await measurePasses(browser, calibrated, subject, 'Loading the page.')), ...shared };
  } catch (error) {
    // Closing the browser fails whatever was going on; what matters is why it was closed.
    throw limit.signal.aborted ? limit.signal.reason : error;
  } finally {
    clearTimeout(stuck);
    clearTimeout(tooLong);
    options.signal?.removeEventListener('abort', stop);
    await browser.close();
    egress?.close();
  }
}

/**
 * Tries every interactive element once, then measures the slowest one properly.
 *
 * Where a tap turns out to open a route of a single-page app, that route is searched as well:
 * its elements count toward the same visit's INP, and no address leads a scan to them.
 *
 * A single probe is noisy, so whichever comes out slowest is tapped once more before it is
 * believed. Even then probes only decide *which* element to look at: the
 * headline numbers and the script attribution all come from the repeats that follow.
 */
async function scanThenMeasure(
  browser: Browser,
  given: CalibratedOptions,
): Promise<Omit<MeasureOutcome, 'cpuRate' | 'hostSpeed' | 'chromiumVersion'>> {
  const probed: ElementResult[] = [];
  const options: CalibratedOptions = {
    ...given,
    onProgress: (progress) =>
      given.onProgress?.({ ...progress, routes: routesOpened(probed).map(({ route }) => pathOnly(route)) }),
  };
  const tellScan = (completed: number, total: number, note: string) =>
    options.onProgress?.({ phase: 'scanning', completed, total, warmups: 0, note });

  const deadline = Date.now() + ROUTE_BUDGET_MS;
  const landing = await discoverCandidates(browser, options, null, (note) => tellScan(0, 0, note));
  const candidates = landing.kept;
  if (candidates.length === 0) {
    throw new Error(
      'Nothing on the page could be tapped. Links that lead to another page are skipped, ' +
        'and so is anything hidden behind something else.',
    );
  }

  let before = `Found ${candidates.length} ${candidates.length === 1 ? 'thing' : 'things'} to tap.`;
  const probeAll = async (batch: readonly Candidate[], entry: Entry | null, total: number) => {
    for (const candidate of batch) {
      if (entry !== null && Date.now() > deadline) return;
      const tell = (note: string) => tellScan(probed.length, total, note);
      const where = entry === null ? 'the page again' : `the page again to reach ${entry.route}`;
      tell(`${before} Loading ${where} for “${candidate.label}”.`);
      const result = await probe(browser, options, candidate, entry, tell);
      probed.push(result);
      before =
        result.skipped === null
          ? `“${result.label}” ${tookWords(result.latencyMs)}.`
          : `“${result.label}” could not be timed.`;
    }
  };
  await probeAll(candidates, null, candidates.length);

  // Searched before any is tapped, so the count people see grows only once.
  const routes: { entry: Entry; found: Candidate[] }[] = [];
  // A header is on every route; tapping it again there would say nothing new.
  const known = new Set(landing.seen);
  for (const entry of routesOpened(probed)) {
    if (Date.now() > deadline) break;
    tellScan(probed.length, probed.length, `“${entry.label}” opens ${entry.route}. Looking there too.`);
    // One route that cannot be reached again is no reason to lose the rest.
    const route = await discoverCandidates(browser, options, entry, () => {}, known).catch(
      (error: unknown) => {
        if (error instanceof BlockedError) throw error;
        return null;
      },
    );
    if (route === null) continue;
    for (const key of route.seen) known.add(key);
    routes.push({ entry, found: route.kept });
  }
  const total = probed.length + routes.reduce((sum, { found }) => sum + found.length, 0);
  for (const { entry, found } of routes) await probeAll(found, entry, total);
  tellScan(total, total, `${before} Picking the slowest.`);
  await confirmSlowest(probed, (element) =>
    probe(
      browser,
      options,
      element,
      routes.find((each) => each.entry.route === element.route)?.entry ?? null,
      (note) => tellScan(total, total, note),
    ),
    (note) => tellScan(total, total, note),
  );

  // An element can pass its one probe and still fail a repeat. That rules out the element,
  // not the page, so the next slowest is measured instead.
  for (let slowest = pickSlowest(probed); slowest !== null; slowest = pickSlowest(probed)) {
    const { selector, label, latencyMs, route } = slowest;
    const entry = routes.find((each) => each.entry.route === route)?.entry ?? null;
    const intro =
      latencyMs === null
        ? `Everything was quick, so we test “${label}” properly.`
        : `“${label}” was the slowest at ${Math.round(latencyMs)} ms. Now we test it properly.`;
    try {
      const measured = await measurePasses(
        browser,
        options,
        { selector, name: `“${label}”`, entry },
        intro,
      );
      return {
        ...measured,
        elements: probed
          .map((element) => ({ ...element, chosen: element === slowest }))
          .sort(bySlowestFirst),
        measuredSelector: selector,
      };
    } catch (error) {
      if (error instanceof BlockedError) throw error;
      probed[probed.indexOf(slowest)] = { ...slowest, skipped: describeProbeFailure(error) };
    }
  }

  const reasons = probed.map((element) => `${element.selector}: ${element.skipped}`).join('; ');
  throw new Error(`None of the ${probed.length} elements found could be measured. ${reasons}`);
}

/**
 * Taps the slowest element again, and the next one that comes out on top, until the one on top
 * has had two taps. The quicker counts: anything else going on can slow a tap down, never
 * speed it up.
 */
async function confirmSlowest(
  probed: ElementResult[],
  tapAgain: (element: ElementResult) => Promise<ElementResult>,
  tell: (note: string) => void,
): Promise<void> {
  // With nothing to compare it with, it is the slowest whatever a second tap says.
  if (probed.filter((element) => element.skipped === null).length < 2) return;

  const confirmed = new Set<ElementResult>();
  while (confirmed.size < MAX_SECOND_TAPS) {
    const slowest = pickSlowest(probed);
    if (slowest === null || slowest.latencyMs === null || confirmed.has(slowest)) return;

    tell(`“${slowest.label}” ${tookWords(slowest.latencyMs)}. Tapping it once more to be sure.`);
    const again = await tapAgain(slowest);
    // A second tap that could not be timed says nothing about the first.
    const quicker = again.skipped === null && (again.latencyMs ?? 0) < slowest.latencyMs;
    const kept = quicker
      ? { ...again, routeChangedTo: again.routeChangedTo ?? slowest.routeChangedTo }
      : slowest;
    probed[probed.indexOf(slowest)] = kept;
    confirmed.add(kept);
  }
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

/** The routes taps on the page itself opened, each once, with a tap that leads there. */
function routesOpened(probed: readonly ElementResult[]): Entry[] {
  const entries = new Map<string, Entry>();
  for (const { selector, label, route, routeChangedTo } of probed) {
    if (route !== null || routeChangedTo === null) continue;
    // The same route with another query is the same screen.
    const path = pathOnly(routeChangedTo);
    if (!entries.has(path)) entries.set(path, { selector, label, route: routeChangedTo });
  }
  return [...entries.values()].slice(0, MAX_ROUTES);
}

function pathOnly(route: string): string {
  return route.split('?')[0] as string;
}

/** Tells apart what a page shows; selectors differ between routes where the element does not. */
function keyOf({ tag, label }: Candidate): string {
  return `${tag} ${label}`;
}

/**
 * Finds what is worth tapping, on the page itself or on a route one tap away. `seen` is
 * everything found, including what there was no room for.
 */
async function discoverCandidates(
  browser: Browser,
  options: CalibratedOptions,
  entry: Entry | null,
  tell: (note: string) => void,
  known: ReadonlySet<string> = new Set(),
): Promise<{ kept: Candidate[]; seen: string[] }> {
  const limit = entry === null ? MAX_CANDIDATES : MAX_CANDIDATES_PER_ROUTE;
  const context = await newContext(browser, options);
  try {
    // Under the same throttling as the taps, so both meet the page in the same state.
    tell('Loading the page for the first time.');
    const page = await openPage(context, options);
    if (entry !== null) await enterRoute(page, entry, options);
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
    const seen = found.map(keyOf);
    const fresh = found.filter((candidate) => !known.has(keyOf(candidate)));
    const reachable = await reachableCandidates(page, fresh, limit);
    if (reachable.length === limit || !(await page.evaluate(hideConsentDialogs))) {
      return { kept: reachable, seen };
    }
    tell('Looking behind the cookie dialog.');
    // What the dialog covered comes first; its own buttons take the places left over.
    const behind = await reachableCandidates(page, fresh, limit);
    return { kept: [...new Set([...behind, ...reachable])].slice(0, limit), seen };
  } finally {
    await context.close();
  }
}

/** The best elements a tap would actually land on, so none of the few places is wasted. */
async function reachableCandidates(
  page: Page,
  found: readonly Candidate[],
  limit: number,
): Promise<Candidate[]> {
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
    if (kept.length === limit) break;
  }
  return kept;
}

/** One tap on one element, recorded even when it cannot be measured. */
async function probe(
  browser: Browser,
  options: CalibratedOptions,
  candidate: Pick<Candidate, 'selector' | 'label' | 'tag'>,
  entry: Entry | null,
  tell: (note: string) => void,
): Promise<ElementResult> {
  const base = {
    selector: candidate.selector,
    label: candidate.label,
    tag: candidate.tag,
    chosen: false,
    routeChangedTo: null,
    route: entry?.route ?? null,
  };

  try {
    const outcome = await runOnce(
      browser,
      options,
      { selector: candidate.selector, name: `“${candidate.label}”`, entry },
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
    if (error instanceof BlockedError) throw error;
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
  options: CalibratedOptions,
  subject: Subject,
  intro: string,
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
      runOnce(browser, options, subject, tell, INTERACTION_TIMEOUT_MS, index === 0);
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
        `Tapping "${subject.selector}" loaded another page, so there is no interaction to time.`,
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
async function newContext(browser: Browser, options: CalibratedOptions): Promise<BrowserContext> {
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

/**
 * The waits were tuned at a 4x slowdown; a slower phone needs proportionally longer. This
 * goes by the phone and not by the slowdown applied, which also depends on the host.
 */
function patience({ cpuRate }: ThrottlingProfile): number {
  return Math.max(1, cpuRate / 4);
}

/**
 * The site would not give our browser its scripts. Whatever is tapped then answers at once,
 * because nothing is behind it, so there is no result to report and no point in going on.
 */
class BlockedError extends Error {
  constructor() {
    super(
      'This site sent our browser a check for bots instead of its own scripts. Nothing on the ' +
        'page works then, so any result would be wrong. If the site is yours, ask whoever looks ' +
        'after its protection to let our tests through.',
    );
  }
}

/**
 * Counts the page's own scripts that came back as a web page. One can be an old link nobody
 * removed; when it is at least half of them, something stands between us and the site.
 */
function watchScripts(page: Page, origin: string): () => boolean {
  let scripts = 0;
  let pages = 0;
  page.on('response', (response) => {
    if (response.request().resourceType() !== 'script' || !response.url().startsWith(`${origin}/`)) return;
    scripts += 1;
    if (response.headers()['content-type']?.includes('text/html')) pages += 1;
  });
  return () => pages > 0 && pages * 2 >= scripts;
}

/** Loads the target under the run's throttling and lets it settle. */
async function openPage(context: BrowserContext, options: CalibratedOptions): Promise<Page> {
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
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: options.cpuRate });

  const href = targetHref(target, origin);
  const isBlocked = watchScripts(page, new URL(href).origin);
  const timeout = NAVIGATION_TIMEOUT_MS * patience(throttling);
  const response = await page.goto(href, { waitUntil: 'load', timeout }).catch((error: unknown) => {
    const reason = /net::ERR_\w+/.exec(String(error))?.[0];
    if (reason) throw new Error(`The page could not be opened (${reason}).`);
    if (!(error instanceof errors.TimeoutError)) throw error;
    throw new Error(`The page did not finish loading within ${Math.round(timeout / 1000)} seconds.`);
  });
  assertLandedWhereExpected(target, page.url(), response?.status());
  if (isBlocked()) throw new BlockedError();
  await page.waitForTimeout(targetSettleMs(target) * patience(throttling));
  // It may have moved itself somewhere else in the meantime.
  assertLandedWhereExpected(target, page.url(), undefined);
  return page;
}

/** Waits for an element a late-drawing app may not have on screen yet. */
async function findElement(page: Page, selector: string, options: CalibratedOptions): Promise<Locator> {
  const element = page.locator(selector).first();
  if ((await element.count()) === 0) {
    await element.waitFor({ state: 'attached', timeout: LATE_ELEMENT_TIMEOUT_MS }).catch(() => {
      throw new Error(`Nothing on the page matches "${selector}".`);
    });
    // It has only just been drawn, so its script may not be listening yet.
    await page.waitForTimeout(targetSettleMs(options.target) * patience(options.throttling));
  }
  return element;
}

/** Hides a cookie dialog if one is in the element's way. Returns whether it did. */
async function uncover(page: Page, element: Locator): Promise<boolean> {
  return !(await element.evaluate(isReachable)) && (await page.evaluate(hideConsentDialogs));
}

/** Taps, and tries once more if a dialog arrived between the last check and the tap. */
async function tapPastDialogs(
  page: Page,
  element: Locator,
  { firstMs, secondMs }: { firstMs: number; secondMs: number },
  beforeEach: () => Promise<void>,
  onHidden: () => Promise<void>,
): Promise<void> {
  try {
    await beforeEach();
    await element.tap({ timeout: firstMs });
  } catch {
    if (await page.evaluate(hideConsentDialogs)) await onHidden();
    await beforeEach();
    await element.tap({ timeout: secondMs });
  }
}

/**
 * Opens a route the way a visitor would, by tapping what leads there: its own address may
 * not work, or may show something else. Returns whether a cookie dialog had to be hidden.
 */
async function enterRoute(page: Page, entry: Entry, options: CalibratedOptions): Promise<boolean> {
  const wait = patience(options.throttling);
  const from = withoutHash(page.url());
  const element = await findElement(page, entry.selector, options);
  let hidden = await uncover(page, element);
  await tapPastDialogs(
    page,
    element,
    { firstMs: FIRST_TRY_TIMEOUT_MS * wait, secondMs: PROBE_INTERACTION_TIMEOUT_MS * wait },
    async () => {},
    async () => {
      hidden = true;
    },
  );
  await page
    .waitForURL((url) => withoutHash(url.href) !== from, {
      waitUntil: 'commit',
      timeout: LATE_ELEMENT_TIMEOUT_MS * wait,
    })
    .catch(() => {
      throw new Error(`Tapping "${entry.label}" did not open ${entry.route} this time.`);
    });
  assertLandedWhereExpected(options.target, page.url(), undefined);
  await page.waitForTimeout(targetSettleMs(options.target) * wait);
  return hidden;
}

async function runOnce(
  browser: Browser,
  options: CalibratedOptions,
  { selector, name, entry }: Subject,
  tell: (note: string) => void,
  interactionTimeoutMs: number,
  capture: boolean,
): Promise<PassOutcome> {
  const { target, throttling } = options;
  const context = await newContext(browser, options);

  try {
    await context.addInitScript(installCollectors);
    const page = await openPage(context, options);
    let consentHidden = entry !== null && (await enterRoute(page, entry, options));
    const landedAt = withoutHash(page.url());

    // On an unknown page the element may simply not be there; say so plainly rather than
    // letting it surface as an opaque timeout.
    const element = await findElement(page, selector, options);
    if (await uncover(page, element)) consentHidden = true;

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

    const mark = () =>
      page.evaluate(() => {
        if (window.__inpLab) window.__inpLab.interactionMark = performance.now();
      });
    const timeouts = {
      firstMs: FIRST_TRY_TIMEOUT_MS * patience(throttling),
      secondMs: interactionTimeoutMs * patience(throttling),
    };
    await tapPastDialogs(page, element, timeouts, mark, async () => {
      consentHidden = true;
      // The first picture may well be of the dialog.
      if (capture) screenshot = await captureElement(page, selector);
    });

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

/** Everything through the proxy: loopback is normally excused, and WebRTC goes around it. */
function throughProxy(server: string) {
  return {
    proxy: { server, bypass: '<-loopback>' },
    args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  };
}

/**
 * Redirects are followed by the browser, so the address actually reached is re-checked
 * here: on a different host, the result would be about a page nobody asked for.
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
      `That URL redirected from ${expected} to ${landed}. Measure ${landed} directly instead.`,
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
