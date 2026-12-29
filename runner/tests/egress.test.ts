import { once } from 'node:events';
import { createServer, request, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startEgress, type Egress } from '../src/egress.ts';
import { egressPolicy } from '../src/egress-policy.ts';

const BODY = 'x'.repeat(600_000);
let site: Server;
let port: number;
let egress: Egress | null = null;

beforeEach(async () => {
  site = createServer((_request, response) => response.end(BODY));
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  port = (site.address() as AddressInfo).port;
});

afterEach(() => {
  egress?.close();
  egress = null;
  site.closeAllConnections();
  site.close();
});

/** Our own site, standing in for a public one that has passed the check. */
async function start(env: Record<string, string>, onLimit = () => {}) {
  const target = { ok: true, url: `http://target.test:${port}/`, hostname: 'target.test', address: '127.0.0.1', port } as const;
  egress = await startEgress(target, egressPolicy(env), onLimit);
  return new URL(egress.url);
}

async function get(proxy: URL, url: string): Promise<number> {
  const outgoing = request({ host: proxy.hostname, port: proxy.port, path: url, headers: { host: new URL(url).host } });
  outgoing.end();
  const [response] = await once(outgoing, 'response');
  response.resume();
  await once(response, 'end');
  return response.statusCode;
}

/** Opens a tunnel, asks for the page through it, and returns the proxy's answer. */
async function tunnel(proxy: URL, host: string): Promise<string> {
  const socket = connect(Number(proxy.port), proxy.hostname);
  socket.write(`CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
  const [answer] = (await once(socket, 'data')) as [Buffer];
  const status = answer.toString().split('\r\n')[0] ?? '';
  if (status.includes('200')) {
    socket.write('GET / HTTP/1.1\r\nHost: target.test\r\nConnection: close\r\n\r\n');
    socket.resume();
    await once(socket, 'close');
  }
  socket.destroy();
  return status;
}

describe('the way out of the browser', () => {
  it('lets a page through on an allowed port, tunnelled or not', async () => {
    const proxy = await start({ ALLOWED_PORTS: String(port) });
    await expect(get(proxy, `http://target.test:${port}/`)).resolves.toBe(200);
    await expect(tunnel(proxy, `target.test:${port}`)).resolves.toContain('200');
  });

  it('refuses every other port, even on the site being measured', async () => {
    const proxy = await start({ ALLOWED_PORTS: '80,443' });
    await expect(get(proxy, `http://target.test:${port}/`)).resolves.toBe(502);
    await expect(tunnel(proxy, `target.test:${port}`)).resolves.toContain('502');
  });

  it("refuses this server's own public address", async () => {
    const proxy = await start({ OWN_ADDRESSES: '93.184.216.34' });
    await expect(get(proxy, 'http://93.184.216.34/')).resolves.toBe(502);
    await expect(tunnel(proxy, '93.184.216.34:443')).resolves.toContain('502');
  });

  it.each(['plain', 'tunnelled'])('says once when a run has transferred too much, %s', async (how) => {
    const onLimit = vi.fn();
    const proxy = await start({ MAX_RUN_TRAFFIC_MB: '1' }, onLimit);
    const load = () => (how === 'plain' ? get(proxy, `http://target.test:${port}/`) : tunnel(proxy, `target.test:${port}`));
    await load();
    expect(onLimit).not.toHaveBeenCalled();
    await load();
    await load();
    expect(onLimit).toHaveBeenCalledTimes(1);
  });
});
