import type { Browser } from 'playwright';

/** The slowdown the benchmark runs under: the one most runs use. */
const BENCHMARK_RATE = 4;

/**
 * How long the work below takes at that slowdown on an Apple M4, inside the worker's
 * container. The example phones in throttling.ts are slowdowns of that machine, so every
 * other host is compared with it.
 */
const REFERENCE_MS = 90;

/** Scores this close are the same machine on a different day; correcting them adds noise. */
const NOISE = 0.2;

/** How fast this host is next to the reference: 0.5 is half as fast. */
export async function hostSpeed(browser: Browser): Promise<number> {
  const page = await browser.newPage();
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: BENCHMARK_RATE });
    const speed = REFERENCE_MS / (await page.evaluate(benchmark));
    return Math.abs(speed - 1) < NOISE ? 1 : speed;
  } finally {
    await page.close();
  }
}

/** The slowdown that makes this host behave like the profile's phone; never a speed-up. */
export function calibratedRate(cpuRate: number, speed: number): number {
  return Math.max(1, Math.round(cpuRate * speed * 10) / 10);
}

/**
 * Times what a heavy tap does: a burst of work after a quiet moment. Runs in the page itself.
 *
 * The pause and the slowdown both matter. Next to real taps on the slow-menu fixture this
 * came within a few percent. Without the slowdown it did not: a processor saving power is
 * slow to speed up after a pause, which the slowdown, by keeping it busy, hides.
 */
async function benchmark(): Promise<number> {
  const work = () => {
    const values = new Array<number>(120_000);
    for (let index = 0; index < values.length; index++) values[index] = Math.sin(index) * 10_000;
    values.sort((a, b) => a - b);
  };
  // Once unmeasured, so the compiler has seen it.
  work();
  const times: number[] = [];
  for (let round = 0; round < 5; round++) {
    await new Promise((resume) => setTimeout(resume, 300));
    const start = performance.now();
    work();
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[2] as number;
}
