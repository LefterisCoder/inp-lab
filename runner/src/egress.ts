import { lookup, type LookupAddress } from 'node:dns';
import { createServer, request, type ServerResponse } from 'node:http';
import { connect, isIP, type AddressInfo, type LookupFunction, type Socket } from 'node:net';
import { pipeline, type Readable } from 'node:stream';
import type { EgressPolicy } from './egress-policy.ts';
import { blockedRangeFor, type AllowedTarget } from './url-guard.ts';

export interface Egress {
  /** What to give Chromium as its proxy. */
  readonly url: string;
  close(): void;
}

/**
 * The browser's only way out: a proxy on loopback that refuses every private address.
 *
 * Checking the address a run was given is not enough, because the page then decides what else
 * is opened: a script, a frame, a redirect, or the page moving itself somewhere else. All of
 * them end up here. The name is looked up and checked as part of connecting, so it cannot
 * resolve to one address for the check and to another for the connection.
 *
 * It is also where the policy of a public server is kept: its own addresses, the ports a page
 * may use, and how much a run may transfer. `onLimit` is called once, when that is used up.
 */
export async function startEgress(
  target: AllowedTarget,
  policy: EgressPolicy,
  onLimit: () => void,
): Promise<Egress> {
  let transferred = 0;
  const count = (stream: Readable) => {
    stream.on('data', (chunk: Buffer) => {
      const before = transferred;
      transferred += chunk.length;
      if (before <= policy.maxBytes && transferred > policy.maxBytes) onLimit();
    });
  };

  const isRefused = ({ address }: { address: string }) =>
    blockedRangeFor(address) !== null || policy.isOwnAddress(address);

  const guardedLookup: LookupFunction = (hostname, options, callback) => {
    if (hostname === target.hostname) {
      callback(null, [{ address: target.address, family: isIP(target.address) }]);
      return;
    }
    lookup(hostname, { ...options, all: true }, (error, records: LookupAddress[]) => {
      const refused = error ?? (records.some(isRefused) ? new Error('not a public address') : null);
      callback(refused, records);
    });
  };

  /** Where to connect. An IP address needs no lookup, so it is checked here instead. */
  const destination = (url: URL, defaultPort: number) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) !== 0 && url.hostname !== target.hostname && isRefused({ address: host })) {
      throw new Error('not a public address');
    }
    const port = Number(url.port || defaultPort);
    if (policy.ports !== null && !policy.ports.has(port)) throw new Error('not an allowed port');
    // `all` keeps Node trying the next address when one of several does not answer.
    return { host, port, lookup: guardedLookup, autoSelectFamily: true };
  };

  const server = createServer((incoming, outgoing) => {
    try {
      const url = new URL(incoming.url ?? '');
      const upstream = request(
        {
          ...destination(url, 80),
          method: incoming.method,
          path: `${url.pathname}${url.search}`,
          headers: incoming.rawHeaders,
        },
        (response) => {
          outgoing.writeHead(response.statusCode ?? 502, response.rawHeaders);
          count(response);
          pipeline(response, outgoing, () => {});
        },
      );
      upstream.on('error', () => refuse(outgoing));
      count(incoming);
      pipeline(incoming, upstream, () => {});
    } catch {
      refuse(outgoing);
    }
  });

  // https and web sockets ask for a tunnel, which carries them unread.
  server.on('connect', (incoming, client: Socket, head: Buffer) => {
    client.on('error', () => client.destroy());
    try {
      const upstream = connect(destination(new URL(`http://${incoming.url}`), 80));
      upstream.setNoDelay(true);
      const giveUp = () => client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      upstream.once('error', giveUp);
      upstream.once('connect', () => {
        upstream.off('error', giveUp);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        upstream.write(head);
        count(client);
        count(upstream);
        pipeline(client, upstream, client, () => {});
      });
    } catch {
      client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

function refuse(outgoing: ServerResponse): void {
  if (outgoing.headersSent) outgoing.destroy();
  else outgoing.writeHead(502).end();
}
