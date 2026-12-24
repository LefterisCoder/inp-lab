import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertLandedWhereExpected, measureScenario } from '../src/measure.ts';
import { median } from '../src/stats.ts';
import { urlTarget } from '../src/targets.ts';
import { findThrottling } from '../src/throttling.ts';
import { checkUrl, type AllowedTarget } from '../src/url-guard.ts';
import { startFixtureServer, type FixtureServer } from '../src/server.ts';

let server: FixtureServer;

/**
 * Treats the local fixture server as though it were a public site: the resolver is
 * injected and private addresses are permitted, which is the only way to exercise the URL
 * path without depending on a real site being up.
 */
async function pretendPublic(path: string): Promise<AllowedTarget> {
  const port = new URL(server.origin).port;
  const result = await checkUrl(`http://target.test:${port}${path}`, {
    resolve: async () => [{ address: '127.0.0.1', family: 4 }],
    allowPrivateAddresses: true,
  });
  if (!result.ok) throw new Error(result.reason);
  return result;
}

beforeAll(async () => {
  server = await startFixtureServer();
});

afterAll(async () => {
  await server?.close();
});

describe('measuring a URL target', () => {
  it('measures a page reached by hostname, with the address pinned', async () => {
    const validated = await pretendPublic('/slow-menu/');
    const outcome = await measureScenario({
      target: urlTarget(validated, '#menu-toggle'),
      throttling: findThrottling('mobile-cpu-only'),
      origin: server.origin,
      repeats: 2,
      warmups: 1,
    });

    expect(outcome.runs).toHaveLength(2);
    // Chromium only reached the page because the pinned rule mapped the hostname to the
    // validated address; without the pin "target.test" does not exist.
    expect(median(outcome.runs.map((run) => run.latencyMs ?? 16))).toBeGreaterThan(100);

    const blamed = outcome.runs.flatMap((run) => run.scripts).find((s) => s.functionName === 'openMenu');
    expect(blamed?.sourceURL).toContain('target.test');
  }, 120_000);

  it('fails clearly when nothing on the page matches the selector', async () => {
    const validated = await pretendPublic('/fast-menu/');
    await expect(
      measureScenario({
        target: urlTarget(validated, '#no-such-element'),
        throttling: findThrottling('none'),
        origin: server.origin,
        repeats: 1,
        warmups: 0,
      }),
    ).rejects.toThrow(/Nothing on the page matches "#no-such-element"/);
  }, 120_000);
});

describe('assertLandedWhereExpected', () => {
  const validated: AllowedTarget = {
    ok: true,
    url: 'https://example.com/',
    hostname: 'example.com',
    address: '93.184.216.34',
    port: 443,
  };
  const target = urlTarget(validated, '#menu');

  it('accepts a redirect that stays on the same host', () => {
    expect(() => assertLandedWhereExpected(target, 'https://example.com/en/pricing', 200)).not.toThrow();
  });

  it('refuses a redirect onto a different host, whose address was never checked', () => {
    expect(() => assertLandedWhereExpected(target, 'https://elsewhere.example/', 200)).toThrow(
      /redirected from example\.com to elsewhere\.example/,
    );
  });

  it('reports an error status rather than measuring an error page', () => {
    expect(() => assertLandedWhereExpected(target, 'https://example.com/', 404)).toThrow(/HTTP 404/);
    expect(() => assertLandedWhereExpected(target, 'https://example.com/', 503)).toThrow(/HTTP 503/);
  });
});

describe('scanning a page instead of naming an element', () => {
  it('finds the slow element on its own and measures that one', async () => {
    const validated = await pretendPublic('/mixed-page/');
    const outcome = await measureScenario({
      target: urlTarget(validated, null),
      throttling: findThrottling('mobile-cpu-only'),
      origin: server.origin,
      repeats: 2,
      warmups: 0,
    });

    // The expensive button is the whole point: nobody told the run about it.
    expect(outcome.measuredSelector).toBe('#expensive');
    expect(outcome.elements?.[0]?.selector).toBe('#expensive');
    expect(outcome.elements?.[0]?.chosen).toBe(true);
    expect(median(outcome.runs.map((run) => run.latencyMs ?? 16))).toBeGreaterThan(100);
  }, 180_000);

  it('reports every element it tried, with a readable label', async () => {
    const validated = await pretendPublic('/mixed-page/');
    const outcome = await measureScenario({
      target: urlTarget(validated, null),
      throttling: findThrottling('none'),
      origin: server.origin,
      repeats: 1,
      warmups: 0,
    });

    const selectors = outcome.elements?.map((element) => element.selector) ?? [];
    expect(selectors).toContain('#cheap-one');
    expect(selectors).toContain('#cheap-two');
    expect(selectors).toContain('#expensive');

    const labels = outcome.elements?.map((element) => element.label) ?? [];
    expect(labels).toContain('Expensive');

    // A link to another page is not an interaction worth timing, so it is never tried.
    expect(selectors.some((selector) => selector.includes('a['))).toBe(false);
    expect(outcome.elements?.every((element) => element.tag !== 'a' || element.selector.startsWith('#')))
      .toBe(true);
  }, 180_000);

  it('ranks the elements slowest first', async () => {
    const validated = await pretendPublic('/mixed-page/');
    const outcome = await measureScenario({
      target: urlTarget(validated, null),
      throttling: findThrottling('mobile-cpu-only'),
      origin: server.origin,
      repeats: 1,
      warmups: 0,
    });

    const measured = (outcome.elements ?? []).filter((element) => element.skipped === null);
    const latencies = measured.map((element) => element.latencyMs ?? 0);
    expect(latencies).toEqual([...latencies].sort((a, b) => b - a));
  }, 180_000);

  it('refuses a page that offers nothing to tap', async () => {
    const validated = await pretendPublic('/nothing-to-tap/');
    await expect(
      measureScenario({
        target: urlTarget(validated, null),
        throttling: findThrottling('none'),
        origin: server.origin,
        repeats: 1,
        warmups: 0,
      }),
    ).rejects.toThrow(/Nothing on the page could be tapped/);
  }, 120_000);
});

describe('choosing between equally slow elements', () => {
  it('prefers the one that also moves the page', async () => {
    const validated = await pretendPublic('/tie-break/');
    const outcome = await measureScenario({
      target: urlTarget(validated, null),
      throttling: findThrottling('none'),
      origin: server.origin,
      repeats: 1,
      warmups: 0,
    });

    // Both handlers cost the same; only one shifts the layout, and that is the one
    // worth looking at closely.
    expect(outcome.measuredSelector).toBe('#shifts');
  }, 180_000);
});

describe('a single-page app', () => {
  it('measures a route change instead of discarding it as an exit', async () => {
    const validated = await pretendPublic('/spa/');
    const outcome = await measureScenario({
      target: urlTarget(validated, null),
      throttling: findThrottling('none'),
      origin: server.origin,
      repeats: 1,
      warmups: 0,
    });

    const results = outcome.elements?.find((element) => element.selector === '#to-results');
    expect(results, 'the route link should have been tried').toBeDefined();
    expect(results?.skipped).toBeNull();
    // The document survived, so this was an interaction and not a page load.
    expect(results?.routeChangedTo).toBe('/spa/results');
  }, 180_000);

  it('picks the route change when it is the slowest thing on the page', async () => {
    const validated = await pretendPublic('/spa/');
    const outcome = await measureScenario({
      target: urlTarget(validated, null),
      throttling: findThrottling('none'),
      origin: server.origin,
      repeats: 2,
      warmups: 0,
    });

    expect(outcome.measuredSelector).toBe('#to-results');
    expect(outcome.elements?.[0]?.selector).toBe('#to-results');
  }, 180_000);

  it('still refuses a link that leaves the site', async () => {
    const validated = await pretendPublic('/spa/');
    const outcome = await measureScenario({
      target: urlTarget(validated, null),
      throttling: findThrottling('none'),
      repeats: 1,
      warmups: 0,
      origin: server.origin,
    });

    expect(outcome.elements?.some((element) => element.selector === '#offsite')).toBe(false);
  }, 180_000);
});
