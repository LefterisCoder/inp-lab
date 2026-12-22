import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES_ROOT = resolve(fileURLToPath(new URL('../fixtures', import.meta.url)));

const CONTENT_TYPES = new Map<string, string>([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.json', 'application/json; charset=utf-8'],
]);

export interface FixtureServer {
  readonly origin: string;
  close(): Promise<void>;
}

/**
 * Serves the bundled fixtures on a loopback port. Bound to 127.0.0.1 so a run never
 * exposes anything to the network, and every path is confined to the fixtures folder.
 */
export async function startFixtureServer(root: string = FIXTURES_ROOT): Promise<FixtureServer> {
  const server: Server = createServer((request, response) => {
    void serve(root, request.url ?? '/', response);
  });

  await new Promise<void>((resolveListening, rejectListening) => {
    server.once('error', rejectListening);
    server.listen(0, '127.0.0.1', resolveListening);
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('fixture server did not bind to a TCP port');
  }

  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => (error ? rejectClose(error) : resolveClose()));
      }),
  };
}

async function serve(root: string, url: string, response: import('node:http').ServerResponse) {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(url, 'http://127.0.0.1').pathname);
  } catch {
    response.writeHead(400).end('bad request');
    return;
  }

  const relative = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(root, relative);

  // Confine every request to the fixtures folder, even though this is loopback-only.
  if (filePath !== root && !filePath.startsWith(root + sep)) {
    response.writeHead(403).end('forbidden');
    return;
  }

  try {
    const stats = await stat(filePath);
    if (stats.isDirectory()) filePath = join(filePath, 'index.html');
    await stat(filePath);
  } catch {
    response.writeHead(404).end('not found');
    return;
  }

  response.writeHead(200, {
    'content-type': CONTENT_TYPES.get(extname(filePath)) ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(filePath).pipe(response);
}
