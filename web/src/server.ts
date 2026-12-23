import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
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
 * Forwards /api and /actuator to the API so the browser sees one origin, which keeps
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

app.use(['/api', '/actuator'], async (req, res) => {
  const target = new URL(req.originalUrl, apiOrigin);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers: requestHeaders(req),
      body: hasBody ? (Readable.toWeb(req) as ReadableStream<Uint8Array>) : undefined,
      // Required by Node's fetch when streaming a request body.
      ...(hasBody ? { duplex: 'half' } : {}),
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
    if (!res.headersSent) {
      res.status(502).json({ error: 'the API is not reachable', detail: String(error) });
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
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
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
