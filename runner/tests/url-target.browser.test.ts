import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertLandedWhereExpected, measureScenario, type MeasureProgress } from '../src/measure.ts';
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
async function pretendPublic(
  path: string,
  port: string | number = new URL(server.origin).port,
): Promise<AllowedTarget> {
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
    expect(median(outcome.runs.map((run) => run.latencyMs ?? 16))).toBeGreaterThan(70);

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
    expect(median(outcome.runs.map((run) => run.latencyMs ?? 16))).toBeGreaterThan(70);
  }, 180_000);

  it('photographs every element it tried, and the one it measured', async () => {
    const validated = await pretendPublic('/mixed-page/');
    const outcome = await measureScenario({
      target: urlTarget(validated, null),
      throttling: findThrottling('none'),
      origin: server.origin,
      repeats: 1,
      warmups: 0,
    });

    const isJpeg = (value: string | null | undefined) =>
      value?.startsWith('data:image/jpeg;base64,') === true;

    expect(isJpeg(outcome.elementScreenshot)).toBe(true);
    const tapped = outcome.elements?.filter((element) => element.skipped === null) ?? [];
    expect(tapped.length).toBeGreaterThan(1);
    expect(tapped.every((element) => isJpeg(element.screenshot))).toBe(true);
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

describe('stopping a run', () => {
  it('gives up at once, in the middle of whatever it was doing', async () => {
    const abort = new AbortController();
    let stoppedAt = 0;
    const run = measureScenario({
      target: urlTarget(await pretendPublic('/mixed-page/'), null),
      throttling: findThrottling('none'),
      origin: server.origin,
      repeats: 5,
      warmups: 1,
      signal: abort.signal,
      onProgress: ({ completed }) => {
        if (completed === 1 && stoppedAt === 0) {
          stoppedAt = performance.now();
          abort.abort();
        }
      },
    });

    await expect(run).rejects.toThrow();
    expect(stoppedAt).toBeGreaterThan(0);
    // One tap alone takes longer than this.
    expect(performance.now() - stoppedAt).toBeLessThan(3_000);
  }, 60_000);
});

describe('telling whoever is waiting', () => {
  it('says what it is doing at every stage, and how the last tap went', async () => {
    const notes: string[] = [];
    await measureScenario({
      target: urlTarget(await pretendPublic('/mixed-page/'), null),
      throttling: findThrottling('none'),
      origin: server.origin,
      repeats: 1,
      warmups: 0,
      onProgress: ({ total, note }) => notes.push(`${total} ${note}`),
    });

    // Nothing is counted until the page has been searched.
    expect(notes[0]).toBe('0 Loading the page for the first time.');
    const all = notes.join('\n');
    expect(all).toMatch(/Found \d+ things to tap/);
    expect(all).toContain('Tapped “Expensive”. Watching how the page reacts.');
    expect(all).toMatch(/“Expensive” took \d+ ms/);
    expect(all).toMatch(/“Expensive” was the slowest at \d+ ms/);
  }, 120_000);
});

describe('a page whose taps do not always land the same way', () => {
  /** Serves a page that can change from one load to the next, which a fixture cannot. */
  async function scanPage(
    html: (load: number) => string,
    onProgress?: (progress: MeasureProgress) => void,
    script: (load: number) => { type: string; body: string } = () => ({ type: 'text/javascript', body: '' }),
  ) {
    let loads = 0;
    const site = createServer((request, response) => {
      if (request.url === '/app.js') {
        const { type, body } = script(loads);
        response.setHeader('content-type', type);
        response.end(body);
        return;
      }
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(request.url === '/' ? html(++loads) : '<h1>Elsewhere</h1>');
    });
    await new Promise<void>((ready) => site.listen(0, '127.0.0.1', ready));
    try {
      const { port } = site.address() as AddressInfo;
      return await measureScenario({
        target: urlTarget(await pretendPublic('/', port), null),
        throttling: findThrottling('none'),
        origin: server.origin,
        repeats: 2,
        warmups: 0,
        ...(onProgress ? { onProgress } : {}),
      });
    } finally {
      site.close();
    }
  }

  it('repeats a tap that loaded another page only once', async () => {
    // Load 1 is the discovery and load 2 the probe; the first repeat is the unlucky one.
    const outcome = await scanPage(
      (load) => `<button id="slow">Slow</button><script>
        document.querySelector('#slow').onclick = () => {
          if (${load} === 3) { location.href = '/next'; return; }
          const until = performance.now() + 200;
          while (performance.now() < until);
        };
      </script>`,
    );

    expect(outcome.measuredSelector).toBe('#slow');
    expect(outcome.runs).toHaveLength(2);
  }, 60_000);

  it('measures the next slowest when the slowest fails a repeat', async () => {
    // Loads 1 to 3 are the discovery and one probe each. After that the slow one leaves.
    const outcome = await scanPage(
      (load) => `<button id="slow">Slow</button><button id="quick">Quick</button><script>
        document.querySelector('#slow').onclick = () => {
          if (${load} > 3) { location.href = '/next'; return; }
          const until = performance.now() + 200;
          while (performance.now() < until);
        };
      </script>`,
    );

    expect(outcome.measuredSelector).toBe('#quick');
    expect(outcome.runs).toHaveLength(2);
    const slow = outcome.elements?.find((element) => element.selector === '#slow');
    expect(slow?.skipped).toBe('tapping it loaded another page');
    expect(slow?.chosen).toBe(false);
  }, 60_000);

  const SLOW = `document.querySelector('#slow').onclick = () => {
    const until = performance.now() + 200;
    while (performance.now() < until);
  };`;

  it('gets past a cookie dialog that covers the page, without answering it', async () => {
    const outcome = await scanPage(
      () => `<body style="overflow: hidden">
        <button id="slow" style="margin-top: 3000px">Slow</button>
        <div style="position: fixed; inset: 0; background: #0008"></div>
        <div style="position: fixed; inset: 0"><p>Χρησιμοποιούμε cookies.</p>
          <button id="accept" onclick="location.href = '/accepted'">OK</button></div>
        <script>${SLOW}</script>`,
    );

    expect(outcome.measuredSelector).toBe('#slow');
    expect(outcome.consentHidden).toBe(true);
  }, 60_000);

  it('leaves an overlay of the page itself alone, and does not try what it covers', async () => {
    const outcome = await scanPage(
      () => `<button id="covered">Covered</button>
        <div style="position: fixed; inset: 0; background: white">
          <button id="slow" style="margin-top: 200px">Slow</button></div>
        <script>${SLOW}</script>`,
    );

    expect(outcome.consentHidden).toBe(false);
    expect(outcome.elements?.map((element) => element.selector)).toEqual(['#slow']);
  }, 60_000);

  it('does not list what the page only loads once it is scrolled', async () => {
    const outcome = await scanPage(
      () => `<button id="slow">Slow</button><button id="far" style="margin-top: 3000px">Far</button>
        <script>${SLOW}
          addEventListener('scroll', () => {
            document.body.insertAdjacentHTML('afterbegin', '<button id="lazy">Lazy</button>');
          }, { once: true });
        </script>`,
    );
    expect(outcome.elements?.map((element) => element.selector).sort()).toEqual(['#far', '#slow']);
  }, 60_000);

  it('finds an element again when its generated id has changed', async () => {
    const outcome = await scanPage(
      (load) => `<section><button id="panel-${load}">Slow</button></section>
        <script>${SLOW.replace('#slow', 'section button')}</script>`,
    );
    expect(outcome.measuredSelector).toBe('body > section > button');
    expect(outcome.runs).toHaveLength(2);
  }, 60_000);

  it('taps again when a cookie dialog arrives just before the tap', async () => {
    // It arrives as soon as the check has looked, so the check itself sees nothing wrong.
    const outcome = await scanPage(
      () => `<button id="slow">Slow</button><script>${SLOW}
        const look = document.elementFromPoint.bind(document);
        document.elementFromPoint = (x, y) => {
          document.elementFromPoint = look;
          const hit = look(x, y);
          document.body.insertAdjacentHTML('beforeend',
            '<div id="cookie-banner" style="position: fixed; inset: 0">Cookies</div>');
          return hit;
        };
      </script>`,
    );
    expect(outcome.measuredSelector).toBe('#slow');
    expect(outcome.consentHidden).toBe(true);
  }, 90_000);

  it('goes into the routes a tap opens, and measures what is slow there', async () => {
    const told: string[][] = [];
    const outcome = await scanPage(
      () => `<header><button id="menu">Menu</button></header>
        <main><a id="to-results" href="/car/results">See results</a></main><script>
        document.querySelector('#to-results').onclick = (event) => {
          event.preventDefault();
          history.pushState({}, '', '/car/results?page=1');
          document.querySelector('main').innerHTML = '<button id="slow">Compare</button>';
          ${SLOW}
        };
      </script>`,
      ({ routes }) => told.push([...(routes ?? [])]),
    );

    // Nothing is claimed until a tap has proved it, and it is not forgotten after.
    expect(told[0]).toEqual([]);
    expect(told.at(-1)).toEqual(['/car/results']);

    // Loading that address would show another page: only a tap leads to this button.
    expect(outcome.measuredSelector).toBe('#slow');
    expect(outcome.runs).toHaveLength(2);
    const chosen = outcome.elements?.find((element) => element.chosen);
    expect(chosen).toMatchObject({ label: 'Compare', route: '/car/results?page=1' });
    expect(chosen?.screenshot).toContain('data:image/jpeg');
    // The header is on both, and is tried once.
    expect(outcome.elements?.map((element) => element.label).sort()).toEqual([
      'Compare',
      'Menu',
      'See results',
    ]);
  }, 90_000);

  it('does not fall for an element that was slow only once', async () => {
    // Load 1 is the discovery. The hiccup hits the first tap on the first button, load 2.
    const outcome = await scanPage(
      (load) => `<button id="hiccup">Hiccup</button><button id="slow">Slow</button><script>
        ${SLOW}
        document.querySelector('#hiccup').onclick = () => {
          const until = performance.now() + (${load} === 2 ? 600 : 5);
          while (performance.now() < until);
        };
      </script>`,
    );

    expect(outcome.measuredSelector).toBe('#slow');
    const hiccup = outcome.elements?.find((element) => element.selector === '#hiccup');
    expect(hiccup?.latencyMs ?? 0).toBeLessThan(150);
  }, 60_000);

  it('gives no result when a site sends a bot check instead of its scripts', async () => {
    // From the second load on, as when a protection makes up its mind halfway through a scan.
    const scan = scanPage(
      () => '<button id="buy">Buy</button><script src="/app.js"></script>',
      undefined,
      (load) =>
        load === 1
          ? { type: 'text/javascript', body: '' }
          : { type: 'text/html', body: '<html><script src="/check"></script></html>' },
    );
    await expect(scan).rejects.toThrow(/check for bots instead of its own scripts/);
  }, 60_000);

  it('waits for an app that draws itself after load', async () => {
    const outcome = await scanPage(
      () => `<script>setTimeout(() => {
        document.body.innerHTML = '<button id="slow">Slow</button>';
        ${SLOW}
      }, 3000);</script>`,
    );
    expect(outcome.measuredSelector).toBe('#slow');
  }, 90_000);
});
