import { get, type IncomingMessage } from 'node:http';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { PROFILES, throttlingLabel } from '../src/app/api/throttling-labels';

/** The report's headline, whatever the verdict. */
const VERDICT = /is quick|could be quicker|is slow to react/;

/** Queues a run through the API and waits for it to finish, for tests that need a report. */
async function completedRun(request: APIRequestContext): Promise<string> {
  const created = await request.post('/api/runs', {
    data: { scenario: 'slow-menu', repeats: 2 },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };

  await expect
    .poll(
      async () => {
        const response = await request.get(`/api/runs/${id}`);
        return ((await response.json()) as { status: string }).status;
      },
      { timeout: 120_000, intervals: [2000] },
    )
    .toBe('COMPLETED');

  return id;
}

/** Turns the default five taps down to two, then starts the run. */
async function startWithTwoTaps(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Fewer taps' }).click();
  await page.getByRole('button', { name: 'Start the test' }).click();
}

test('measures an interaction and shows the report', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Which page should we test?' })).toBeVisible();

  await page.getByRole('button', { name: 'Try a sample page' }).click();
  await expect(page.getByRole('heading', { name: 'Ready to tap?' })).toBeFocused();
  await page.getByLabel('Sample page').selectOption('slow-menu');
  await startWithTwoTaps(page);

  // The form hands over to the report page for the new run.
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/);

  // Live status arrives over SSE, with no reload and no polling by the page. The taps are
  // counted by real progress events from the worker rather than a timer.
  await expect(page.getByRole('heading', { name: /Tap \d of 2/ })).toBeVisible({ timeout: 90_000 });
  // Two taps and the practice one.
  await expect(page.locator('.piece')).toHaveCount(3);
  await expect(page.getByText(/\d:\d\d of about a minute/)).toBeVisible();
  await expect(page.getByText(/Loading a fresh copy|Tapped the element/)).toBeVisible();

  await expect(page.getByRole('heading', { name: VERDICT })).toBeVisible({
    timeout: 120_000,
  });

  await expect(page.getByText('middle of 2 taps')).toBeVisible();

  // The findings walk from the time to the script to what moved.
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.locator('.scripts')).toContainText('menu.js');
  await expect(page.locator('.scripts')).toContainText('openMenu');
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page.getByRole('heading', { name: 'Something moved' })).toBeFocused();

  // Both layout-shift numbers, with the explanation of why they disagree.
  await page.getByText('Technical details').click();
  await expect(page.getByText('/slow-menu/menu.js')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Layout shift' })).toBeVisible();
  await expect(page.getByText(/These disagree on purpose/)).toBeVisible();

  // The number is never presented as INP, and the page says so outright.
  await expect(page.getByRole('heading', { name: /INP/ })).toHaveCount(0);
  await expect(page.getByRole('contentinfo')).toContainText('not INP');
});

test('renders a finished report on the server, without JavaScript', async ({ browser, request }) => {
  const id = await completedRun(request);

  // Proves the report route really is server-rendered: a shared link has to be readable
  // before any JavaScript runs.
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`/runs/${id}`);

  await expect(page.getByRole('heading', { name: VERDICT })).toBeVisible();
  await expect(page.getByText('middle of 2 taps')).toBeVisible();
  await page.getByText('Technical details').click();
  await expect(page.getByRole('heading', { name: 'Scripts responsible' })).toBeVisible();

  await context.close();
});

test('lists recent runs and links to their reports', async ({ page }) => {
  const id = await completedRun(page.request);

  await page.goto('/runs');
  await expect(page.getByRole('heading', { name: 'Recent runs' })).toBeVisible();

  const row = page.getByRole('row').filter({ hasText: 'slow menu' }).first();
  await expect(row).toBeVisible();

  await page.getByRole('link', { name: 'Sample: slow menu' }).first().click();
  await expect(page).toHaveURL(new RegExp(`/runs/[0-9a-f-]{36}$`));
  await expect(page.getByRole('heading', { name: VERDICT })).toBeVisible();
  expect(id).toMatch(/[0-9a-f-]{36}/);
});

test('measures a public URL given a selector', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Page address').fill('https://www.wikipedia.org/');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByText('Something specific').click();
  await page.getByLabel('CSS selector').fill('#searchInput');
  await page.getByRole('button', { name: 'Next' }).click();
  await startWithTwoTaps(page);

  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/);
  await expect(page.locator('.target')).toHaveText('wikipedia.org');

  await expect(page.getByRole('heading', { name: VERDICT })).toBeVisible({
    timeout: 150_000,
  });
  await expect(page.locator('.where')).toContainText('wikipedia.org');
});

test('scans a page and names the slow element itself', async ({ page }) => {
  await page.goto('/');
  // No selector: the run has to work out what is worth tapping.
  await page.getByLabel('Page address').fill('https://www.wikipedia.org/');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('radio', { name: 'Find the slowest for me' })).toBeChecked();
  await page.getByRole('button', { name: 'Next' }).click();
  await startWithTwoTaps(page);

  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: VERDICT })).toBeVisible({
    timeout: 240_000,
  });

  await expect(page.getByRole('heading', { name: 'What the scan tried' })).toBeVisible();
  // Exactly one element is the one the repeats ran against.
  await expect(page.locator('.chosen-tag')).toHaveCount(1);
  await expect(page.locator('.chosen-row td.mono')).not.toBeEmpty();

  // On a phone the selector moves under the name, and nothing makes the page wider than the screen.
  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByText('Technical details').click();
  await expect(page.locator('.chosen-row td.mono')).toBeHidden();
  await expect(page.locator('.chosen-row .small-only .mono')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test('refuses a private address from the form, with a reason', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Page address').fill('http://169.254.169.254/latest/meta-data/');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Start the test' }).click();

  // The page says why, and stays put rather than queueing anything.
  await expect(page.getByRole('alert')).toContainText('cloud metadata');
  await expect(page).toHaveURL(/\/$/);
});

test('shows INP facts while a run is measuring', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try a sample page' }).click();
  await startWithTwoTaps(page);

  await expect(page.getByRole('heading', { name: 'While you wait: INP in short' })).toBeVisible();
  await page.getByRole('button', { name: 'Next tip' }).click();
  await expect(page.getByText('Aim for 200 ms or less')).toBeInViewport();
});

test('refuses a scenario that is not on the allow-list', async ({ request }) => {
  const response = await request.post('/api/runs', { data: { scenario: 'https://example.com' } });

  expect(response.status()).toBe(400);
  const body = (await response.json()) as { message: string; allowed: string[] };
  expect(body.message).toContain('Unknown scenario');
  expect(body.allowed).toContain('slow-menu');
});

test('offers exactly the phones and connections the API accepts', async ({ request }) => {
  const { throttling } = (await (await request.get('/api/scenarios')).json()) as {
    throttling: { name: string }[];
  };
  const offered = Object.values(PROFILES).flatMap((byConnection) => Object.values(byConnection));
  expect(offered).toEqual(throttling.map((profile) => profile.name));
  expect(throttlingLabel('old-phone-wifi')).toBe('Old phone on fast Wi-Fi');
});

test('keeps the answers and the running test while looking elsewhere', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Page address').fill('https://www.wikipedia.org/');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('link', { name: 'Recent runs' }).click();
  await expect(page.getByRole('heading', { name: 'Recent runs' })).toBeVisible();
  await page.getByRole('link', { name: 'Measure' }).click();
  await expect(page.getByRole('heading', { name: 'What should we tap?' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByLabel('Page address')).toHaveValue('https://www.wikipedia.org/');
  await page.reload();
  await expect(page.getByLabel('Page address')).toHaveValue('https://www.wikipedia.org/');

  await page.getByRole('button', { name: 'Try a sample page' }).click();
  await startWithTwoTaps(page);
  await expect(page.getByRole('heading', { name: /Practice tap|Tap 1 of 2/ })).toBeVisible();

  // The list follows the run it was left with, with no reload.
  await page.getByRole('link', { name: 'Recent runs' }).click();
  const row = page.getByRole('row').nth(1);
  await expect(row).toContainText('Running');
  await expect(row).toContainText(/\d+ ms\s*, quick/, { timeout: 60_000 });
});

test('explains INP, without JavaScript too, and links to its parts', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'About INP', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'INP, explained' })).toBeVisible();
  await page.getByRole('navigation', { name: 'On this page' }).getByText('Single-page apps').click();
  await expect(page).toHaveURL(/\/inp#spa$/);
  await expect(page.getByRole('heading', { name: 'Single-page apps' })).toBeInViewport();

  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  await plain.goto('/inp');
  await expect(plain.getByRole('heading', { name: 'What a good score is' })).toBeVisible();
  await context.close();
});

test('leads back to the running test from any page, and says when it is done', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try a sample page' }).click();
  await startWithTwoTaps(page);
  await expect(page.getByRole('heading', { name: /Practice tap|Tap 1 of 2/ })).toBeVisible();
  const run = page.url();
  const bar = page.getByRole('complementary', { name: 'Your test' });
  await expect(bar).toBeHidden();

  await page.getByRole('link', { name: 'About INP', exact: true }).click();
  await expect(bar).toContainText('Testing Sample: slow menu');
  // Still in view far down a long page, and still there after a refresh.
  await page.getByRole('heading', { name: 'Common mistakes' }).scrollIntoViewIfNeeded();
  await expect(bar).toBeInViewport();
  await page.reload();
  await expect(bar).toContainText(/Your test is done|Testing/);

  await expect(bar).toContainText('Your test is done', { timeout: 60_000 });
  await bar.getByRole('link', { name: 'See the results' }).click();
  await expect(page).toHaveURL(run);
  await expect(page.getByRole('heading', { name: VERDICT })).toBeVisible();
  await page.getByRole('link', { name: 'About INP', exact: true }).click();
  await expect(bar).toBeHidden();
});

test('stops a running test and moves on to the next one', async ({ page }) => {
  // The page's own cookies, so that these are its visitor's tests.
  const { request } = page;
  const queue = async (repeats: number) => {
    const created = await request.post('/api/runs', { data: { scenario: 'fast-menu', repeats } });
    return ((await created.json()) as { id: string }).id;
  };
  // Left alone, these would keep both workers busy for a minute.
  const longs = [await queue(25), await queue(25)];
  const next = await queue(1);

  await page.goto('/runs');
  const rowOf = (id: string) => page.getByRole('row').filter({ has: page.locator(`a[href="/runs/${id}"]`) });
  for (const long of longs) {
    await rowOf(long).getByRole('button', { name: 'Stop testing Sample: fast menu' }).click();
    await expect(rowOf(long)).toContainText('Stopped');
    await expect(rowOf(long).getByRole('button')).toHaveCount(0);
  }
  // The list notices the next one by itself.
  const nextRow = rowOf(next);
  await expect(nextRow).toContainText(/\d+ ms/, { timeout: 30_000 });

  await expect
    .poll(async () => ((await (await request.get(`/api/runs/${next}`)).json()) as { status: string }).status, {
      timeout: 30_000,
    })
    .toBe('COMPLETED');

  await rowOf(longs[0]!).getByRole('link').click();
  await expect(page.getByText('This test was stopped before it finished')).toBeVisible();
});

test('shows visitors only their own tests, and a test to anyone with its link', async ({ page, browser }) => {
  const id = await completedRun(page.request);
  await page.goto('/runs');
  await expect(page.locator(`a[href="/runs/${id}"]`)).toBeVisible();

  const someoneElse = await (await browser.newContext()).newPage();
  await someoneElse.goto('/runs');
  await expect(someoneElse.getByText('Nothing tested yet')).toBeVisible();
  await someoneElse.goto(`/runs/${id}`);
  await expect(someoneElse.getByRole('heading', { name: VERDICT })).toBeVisible();
  await someoneElse.context().close();
});

test('fetches nothing but the API, whatever address a request carries', async ({ baseURL }) => {
  const { hostname, port } = new URL(baseURL!);
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get({ hostname, port, path: 'http://elsewhere.invalid/api/scenarios' }, resolve).on('error', reject);
  });
  response.resume();
  expect(response.statusCode).toBe(200);
});

test('refuses a request far larger than any form', async ({ request }) => {
  const response = await request.post('/api/runs', { data: { scenario: 'x'.repeat(20_000) } });
  expect(response.status()).toBe(413);
  expect(await response.text()).not.toContain('node_modules');
});

test('runs its own scripts under a policy that allows no others', async ({ page }) => {
  const id = await completedRun(page.request);
  const refused: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/.test(message.text())) refused.push(message.text());
  });
  for (const path of ['/', '/inp', '/runs', `/runs/${id}`]) {
    const response = await page.goto(path);
    expect(response?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  expect(refused).toEqual([]);

  const ran = await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.injected = true';
    document.body.append(script);
    return 'injected' in window;
  });
  expect(ran).toBe(false);
});

test('tells search engines what each page is, without JavaScript', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  const listed = [...sitemap.matchAll(/<loc>(.+?)<\/loc>/g)].map(([, address]) => address!);
  expect(listed.map((address) => new URL(address).pathname)).toEqual(['/', '/inp', '/fix-inp']);
  expect(await (await request.get('/robots.txt')).text()).toContain('/sitemap.xml');

  for (const address of listed) {
    const response = await request.get(new URL(address).pathname);
    const html = await response.text();
    expect(response.headers()['x-robots-tag']).toBeUndefined();
    // A page that failed while it was built is a redirect, and has none of these.
    expect(html).toContain(`<link rel="canonical" href="${address}">`);
    expect(html).toMatch(/<meta name="description" content=".{50,}">/);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).not.toMatch(/site-origin\.invalid|CSP_NONCE|VISIT_COUNTER/);
  }
  expect(await (await request.get('/')).text()).toContain('Is your INP bad');
});

test('keeps reports out of search engines, and says when there is no such page', async ({ request }) => {
  for (const path of ['/runs', '/runs/0b8f', '/api/scenarios']) {
    expect((await request.get(path)).headers()['x-robots-tag']).toBe('noindex');
  }
  for (const path of ['/no-such-page', '/index.csr.html']) {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
    expect(await response.text()).toContain('There is no such page');
  }
});

test('keeps an address typed before the scripts have started', async ({ page }) => {
  let start = () => {};
  const held = new Promise<void>((resolve) => (start = resolve));
  await page.route(/\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  await page.getByLabel('Page address').fill('https://www.wikipedia.org/');
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  start();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'What should we tap?' })).toBeFocused();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByLabel('Page address')).toHaveValue('https://www.wikipedia.org/');
});

test('counts a visit to a report without giving its address away', async ({ page }) => {
  const id = await completedRun(page.request);
  const counted: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/count?')) counted.push(request.url());
  });
  await page.goto('/inp');
  const counter = await page.locator('meta[name=visit-counter]').getAttribute('content');
  test.skip(!counter, 'the stack was started without VISIT_COUNTER');

  await page.goto(`/runs/${id}`);
  await expect.poll(() => counted.map((url) => new URL(url).searchParams.get('p'))).toEqual(['/inp', '/runs/:id']);
  expect(counted.join()).not.toContain(id);
});
