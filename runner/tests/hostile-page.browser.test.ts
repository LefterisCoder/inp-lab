import { createSocket } from 'node:dgram';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { egressPolicy, type EgressPolicy } from '../src/egress-policy.ts';
import { measureScenario } from '../src/measure.ts';
import { urlTarget } from '../src/targets.ts';
import { findThrottling } from '../src/throttling.ts';
import { checkUrl } from '../src/url-guard.ts';

/** Stands in for the message queue, the database or a cloud's metadata address. */
let internal: Server;
let internalPort: number;
const reached: string[] = [];

beforeAll(async () => {
  internal = createServer((request, response) => {
    reached.push(request.url ?? '');
    response.end('<button>secret</button>');
  });
  await new Promise<void>((resolve) => internal.listen(0, '127.0.0.1', resolve));
  internalPort = (internal.address() as AddressInfo).port;
});

afterAll(() => void internal.close());

/** Measures a page of our own as though it were on a public site. */
async function measurePage(body: string, stuckAfterMs?: number, policy?: EgressPolicy) {
  const site = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<!doctype html><button id="b">Buy</button>${body}`);
  });
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
  try {
    const target = await checkUrl(`http://target.test:${(site.address() as AddressInfo).port}/`, {
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      allowPrivateAddresses: true,
    });
    if (!target.ok) throw new Error(target.reason);
    return await measureScenario({
      target: urlTarget(target, 'button'),
      throttling: findThrottling('none'),
      origin: '',
      repeats: 1,
      warmups: 0,
      stuckAfterMs,
      policy,
    });
  } finally {
    site.close();
  }
}

describe('a hostile page', () => {
  it('cannot reach a private address with anything it loads', async () => {
    // By address and by name: the second is only found out when it is looked up.
    const attempts = [`127.0.0.1:${internalPort}`, `localhost:${internalPort}`]
      .map(
        (host) => `<iframe src="http://${host}/frame"></iframe><img src="http://${host}/image">
          <script>fetch('http://${host}/fetch', { mode: 'no-cors' }).catch(() => {});
          new WebSocket('ws://${host}/socket');</script>`,
      )
      .join('');
    const outcome = await measurePage(attempts);
    expect(outcome.runs).toHaveLength(1);
    expect(reached).toEqual([]);
  }, 60_000);

  it.each(['127.0.0.1', 'localhost'])('cannot move itself to %s and have that measured', async (host) => {
    const scan = measurePage(`<script>setTimeout(() => (location = 'http://${host}:${internalPort}/moved'), 200)</script>`);
    await expect(scan).rejects.toThrow(/redirected from target\.test|could not be opened/);
    expect(reached).toEqual([]);
  }, 60_000);

  it('cannot go around the proxy with WebRTC', async () => {
    const packets: number[] = [];
    const stun = createSocket('udp4', (message) => packets.push(message.length));
    await new Promise<void>((resolve) => stun.bind(0, '127.0.0.1', resolve));
    try {
      await measurePage(`<script>
        const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${stun.address().port}' }] });
        peer.createDataChannel('x');
        peer.createOffer().then((offer) => peer.setLocalDescription(offer));
      </script>`);
      expect(packets).toEqual([]);
    } finally {
      stun.close();
    }
  }, 60_000);

  it('cannot hold a worker by never letting go of its thread', async () => {
    const scan = measurePage('<script>setTimeout(() => { while (true) {} }, 200)</script>', 5_000);
    await expect(scan).rejects.toThrow(/stopped responding/);
  }, 30_000);

  it('cannot use up the bandwidth', async () => {
    // Asks its own site for the same page over and over, without ever keeping it.
    const greedy = `<!--${'x'.repeat(200_000)}--><script>
      setInterval(() => fetch('/?' + Math.random(), { cache: 'no-store' }), 20);</script>`;
    const scan = measurePage(greedy, undefined, egressPolicy({ MAX_RUN_TRAFFIC_MB: '1' }));
    await expect(scan).rejects.toThrow(/more than 1 MB/);
  }, 60_000);
});
