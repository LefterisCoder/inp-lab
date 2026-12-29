import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { routes } from './app/app.routes';
import type { PageData } from './app/head/page-head';
import { SITE_ORIGIN_MARKER } from './app/head/site-origin';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
app.disable('x-powered-by');

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // A run's address is what lets someone open it, so it is not told to the sites we link to.
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

/** Where the site lives, for the addresses that search engines and shared links need in full. */
const siteOrigin = new URL(process.env['SITE_URL'] || 'http://localhost:4200').origin;

/** Where visits are counted, such as https://mycode.goatcounter.com/count. Empty for nowhere. */
const visitCounter = process.env['VISIT_COUNTER'] ? new URL(process.env['VISIT_COUNTER']) : undefined;
if (visitCounter && visitCounter.protocol !== 'https:') {
  throw new Error('VISIT_COUNTER has to start with https://');
}

/**
 * Reports are about other people's sites and are gone after 30 days, so search engines are told
 * to leave them out. robots.txt must not forbid them: a crawler that never asks never hears this.
 */
app.use(['/runs', '/api'], (_req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex');
  next();
});

app.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /\n\nSitemap: ${siteOrigin}/sitemap.xml\n`);
});

app.get('/sitemap.xml', (_req, res) => {
  const pages = routes
    .filter((route) => (route.data as PageData | undefined)?.findable)
    .map((route) => `  <url><loc>${siteOrigin}/${route.path}</loc></url>`);
  res
    .type('application/xml')
    .send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.join('\n')}\n</urlset>\n`,
    );
});

/**
 * Angular's SSR engine validates the Host header to prevent server-side request forgery,
 * and refuses any host not on this list. Set ALLOWED_HOSTS to the real domain in
 * production; the defaults cover local Compose and the dev server.
 */
const allowedHosts = (process.env['ALLOWED_HOSTS'] ?? 'localhost,127.0.0.1')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

const angularApp = new AngularNodeAppEngine({ allowedHosts });

/**
 * Forwards /api to the API so the browser sees one origin, which keeps
 * permissive CORS out of the API entirely. In production nginx does this instead
 * (milestone 4); in development the Angular dev server's proxy does it.
 *
 * Responses are streamed rather than buffered, because `/api/runs/{id}/events` is
 * Server-Sent Events and must arrive as it is produced.
 */
const apiOrigin = process.env['API_ORIGIN'] ?? 'http://api:8080';

// Headers that describe one hop and must not be copied onto the next one.
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
]);

// The largest thing anyone sends is an address of 2048 characters and a selector.
const readBody = express.raw({ type: () => true, limit: '16kb' });

app.use('/api', readBody, async (req, res) => {
  // A request line may carry a whole address instead of a path, host included. Only the path
  // is taken from it, or anyone could have this server fetch whatever it can reach.
  const { pathname, search } = new URL(req.originalUrl, apiOrigin);
  const target = new URL(apiOrigin);
  target.pathname = pathname;
  target.search = search;

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers: requestHeaders(req),
      body: Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : undefined,
      redirect: 'manual',
    });

    res.status(upstream.status);
    upstream.headers.forEach((value, name) => {
      if (!HOP_BY_HOP.has(name.toLowerCase())) {
        res.setHeader(name, value);
      }
    });
    // Nothing between here and the client may buffer an event stream.
    res.flushHeaders();

    if (upstream.body) {
      await pipeline(Readable.fromWeb(upstream.body as never), res);
    } else {
      res.end();
    }
  } catch (error) {
    console.error('the API is not reachable', error);
    if (!res.headersSent) {
      res.status(502).json({ error: 'the API is not reachable' });
    } else {
      res.end();
    }
  }
});

function requestHeaders(req: express.Request): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === 'string' && !HOP_BY_HOP.has(name.toLowerCase()) && name.toLowerCase() !== 'host') {
      headers[name] = value;
    }
  }

  // Without this the API sees only this container and every visitor shares one identity,
  // which would make its per-caller limits meaningless. The API only believes the header
  // from proxies it is configured to trust, so appending is safe.
  const peer = req.socket.remoteAddress;
  if (peer) {
    const existing = headers['x-forwarded-for'];
    headers['x-forwarded-for'] = existing ? `${existing}, ${peer}` : peer;
  }
  return headers;
}

/**
 * Serve static files from /browser
 */
const files = express.static(browserDistFolder, {
  maxAge: '1y',
  index: false,
  redirect: false,
});
app.use((req, res, next) => {
  // The pages built ahead of time are in there too, still without their policy and addresses.
  if (req.path.endsWith('.html')) next();
  else files(req, res, next);
});

/**
 * Finishes a page: fills in what is only known here, and sets its content policy. That lets it
 * run its own scripts and nothing else, and talk only to this site and the visit counter. The
 * few inline scripts are marked with a value nobody can guess, new for every response, in place
 * of the marker in index.html.
 */
async function finished(page: Response): Promise<Response> {
  if (!page.headers.get('content-type')?.startsWith('text/html')) return page;
  const nonce = randomBytes(16).toString('base64');
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  // It is for the page as it was built. A copy kept because of it would outlive its nonce, and a
  // change of the settings filled in below.
  headers.delete('etag');
  headers.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}'`,
      // Charts and dials are sized with style attributes, which cannot carry the value.
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      `connect-src 'self' ${visitCounter?.origin ?? ''}`.trim(),
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  const html = (await page.text())
    .replaceAll('CSP_NONCE', nonce)
    .replaceAll(SITE_ORIGIN_MARKER, siteOrigin)
    .replace('VISIT_COUNTER', () => visitCounter?.href ?? '');
  return new Response(html, { status: page.status, statusText: page.statusText, headers });
}

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then(async (response) =>
      response ? writeResponseToNodeResponse(await finished(response), res) : next(),
    )
    .catch(next);
});

/**
 * Start the server if this module is the main entry point, or it is ran via PM2.
 * The server listens on the port defined by the `PORT` environment variable, or defaults to 4000.
 */
if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }

    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

/**
 * Request handler used by the Angular CLI (for dev-server and during build) or Firebase Cloud Functions.
 */
export const reqHandler = createNodeRequestHandler(app);
