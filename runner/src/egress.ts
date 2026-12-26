import { lookup, type LookupAddress } from 'node:dns';
import { createServer, request, type ServerResponse } from 'node:http';
import { connect, isIP, type AddressInfo, type LookupFunction, type Socket } from 'node:net';
import { pipeline } from 'node:stream';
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
 */
export async function startEgress(target: AllowedTarget): Promise<Egress> {
  const guardedLookup: LookupFunction = (hostname, options, callback) => {
    if (hostname === target.hostname) {
      callback(null, [{ address: target.address, family: isIP(target.address) }]);
      return;
    }
    lookup(hostname, { ...options, all: true }, (error, records: LookupAddress[]) => {
      const refused = error ?? (records.some(isPrivate) ? new Error('not a public address') : null);
      callback(refused, records);
    });
  };

  /** Where to connect. An IP address needs no lookup, so it is checked here instead. */
  const destination = (url: URL, defaultPort: number) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) !== 0 && url.hostname !== target.hostname && isPrivate({ address: host })) {
      throw new Error('not a public address');
    }
    // `all` keeps Node trying the next address when one of several does not answer.
    return { host, port: Number(url.port || defaultPort), lookup: guardedLookup, autoSelectFamily: true };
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
          pipeline(response, outgoing, () => {});
        },
      );
      upstream.on('error', () => refuse(outgoing));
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

function isPrivate({ address }: { address: string }): boolean {
  return blockedRangeFor(address) !== null;
}

function refuse(outgoing: ServerResponse): void {
  if (outgoing.headersSent) outgoing.destroy();
  else outgoing.writeHead(502).end();
}
