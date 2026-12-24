import { expect, test, type APIRequestContext } from '@playwright/test';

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

test('measures an interaction and shows the report', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Measure an interaction' })).toBeVisible();

  const scenario = page.getByLabel('Page and interaction');
  await expect(scenario).toBeVisible();
  await scenario.selectOption('slow-menu');
  await page.getByLabel('Repeats').fill('2');

  await page.getByRole('button', { name: 'Measure it' }).click();

  // The form hands over to the report page for the new run.
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/);

  // Live status arrives over SSE, with no reload and no polling by the page.
  await expect(
    page.getByRole('heading', { name: /Waiting for a worker|Measuring now/ }),
  ).toBeVisible();

  // The checklist walks the stages of the run, driven by real progress events from the
  // worker rather than a timer.
  await expect(page.getByText('Replay the interaction')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(
    /Waiting for a worker|Open Chromium|Warm-up run|Repeat \d of 2|Build the report/,
    { timeout: 90_000 },
  );
  await expect(page.locator('.count')).toHaveText(/to go|Repeat \d of 2|2 of 2 done/);
  await expect(page.getByText(/\d:\d\d elapsed/)).toBeVisible();

  await expect(page.getByRole('heading', { name: 'Lab interaction latency' })).toBeVisible({
    timeout: 120_000,
  });

  await expect(page.getByText(/median over 2 runs/)).toBeVisible();
  await expect(page.getByText('openMenu')).toBeVisible();
  await expect(page.getByText('/slow-menu/menu.js')).toBeVisible();

  // Both layout-shift numbers, with the explanation of why they disagree.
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

  await expect(page.getByRole('heading', { name: 'Lab interaction latency' })).toBeVisible();
  await expect(page.getByText(/median over 2 runs/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Scripts responsible' })).toBeVisible();

  await context.close();
});

test('lists recent runs and links to their reports', async ({ page, request }) => {
  const id = await completedRun(request);

  await page.goto('/runs');
  await expect(page.getByRole('heading', { name: 'Recent runs' })).toBeVisible();

  const row = page.getByRole('row').filter({ hasText: 'slow-menu' }).first();
  await expect(row).toBeVisible();

  await page.getByRole('link', { name: 'slow-menu' }).first().click();
  await expect(page).toHaveURL(new RegExp(`/runs/[0-9a-f-]{36}$`));
  await expect(page.getByRole('heading', { name: 'Lab interaction latency' })).toBeVisible();
  expect(id).toMatch(/[0-9a-f-]{36}/);
});

test('measures a public URL given a selector', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Any public URL' }).click();

  await page.getByLabel('Page address').fill('https://www.wikipedia.org/');
  await page.getByLabel('Element to tap').fill('#searchInput');
  await page.getByLabel('Repeats').fill('2');
  await page.getByRole('button', { name: 'Measure it' }).click();

  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'https://www.wikipedia.org/' })).toBeVisible();
  await expect(page.getByText('#searchInput')).toBeVisible();

  await expect(page.getByRole('heading', { name: 'Lab interaction latency' })).toBeVisible({
    timeout: 150_000,
  });
});

test('scans a page and names the slow element itself', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Any public URL' }).click();

  // No selector: the run has to work out what is worth tapping.
  await page.getByLabel('Page address').fill('https://www.wikipedia.org/');
  await page.getByLabel('Repeats').fill('2');
  await page.getByRole('button', { name: 'Measure it' }).click();

  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'Lab interaction latency' })).toBeVisible({
    timeout: 240_000,
  });

  await expect(page.getByRole('heading', { name: 'What the scan tried' })).toBeVisible();
  // Exactly one element is the one the repeats ran against.
  await expect(page.locator('.chosen-tag')).toHaveCount(1);
  await expect(page.locator('.chosen-row .mono')).not.toBeEmpty();
});

test('refuses a private address from the form, with a reason', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Any public URL' }).click();

  await page.getByLabel('Page address').fill('http://169.254.169.254/latest/meta-data/');
  await page.getByRole('button', { name: 'Measure it' }).click();

  // The page says why, and stays put rather than queueing anything.
  await expect(page.getByRole('alert')).toContainText('cloud metadata');
  await expect(page).toHaveURL(/\/$/);
});

test('shows INP facts while a run is measuring', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Page and interaction').selectOption('slow-menu');
  await page.getByLabel('Repeats').fill('2');
  await page.getByRole('button', { name: 'Measure it' }).click();

  await expect(page.getByRole('heading', { name: 'While you wait: about INP' })).toBeVisible();
  await expect(page.locator('.fact-body')).not.toBeEmpty();
  await expect(page.locator('.fact-foot')).toContainText('not the same number');
});

test('refuses a scenario that is not on the allow-list', async ({ request }) => {
  const response = await request.post('/api/runs', { data: { scenario: 'https://example.com' } });

  expect(response.status()).toBe(400);
  const body = (await response.json()) as { message: string; allowed: string[] };
  expect(body.message).toContain('Unknown scenario');
  expect(body.allowed).toContain('slow-menu');
});
