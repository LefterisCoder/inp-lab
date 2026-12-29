// Stands in for the web server behind nginx: says what it was told, and streams slowly.
import { createServer } from 'node:http';

createServer((request, response) => {
  if (request.url.endsWith('/events')) {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: first\n\n');
    setTimeout(() => response.end('data: last\n\n'), 5_000);
    return;
  }
  // Enough of the API for check-live.sh. The name of the site says how starting a test ends.
  if (request.url === '/' && request.headers['x-forwarded-for'] === undefined) {
    response.end('<app-root></app-root>');
    return;
  }
  if (request.url === '/api/scenarios') {
    response.end('{"scenarios":[{}]}');
    return;
  }
  if (request.url === '/api/runs' && request.headers['x-forwarded-for'] === undefined) {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const busy = request.headers.host.startsWith('localhost');
      response.statusCode = body.includes('169.254') ? 400 : 503;
      response.end(busy ? '{"message":"The queue is full with 10 tests waiting."}' : 'Service Unavailable');
    });
    return;
  }
  request.resume();
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ host: request.headers.host, forwardedFor: request.headers['x-forwarded-for'] }));
}).listen(4200, '127.0.0.1');
