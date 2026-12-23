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
