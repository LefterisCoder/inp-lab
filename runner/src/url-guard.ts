import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/**
 * Decides whether a user-supplied URL may be loaded.
 *
 * The checks are ordered so that the address the browser will actually connect to is the
 * address that was validated. `new URL()` normalises every IPv4 spelling the browser
 * accepts — `http://2130706433/` and `http://127.1/` both become `127.0.0.1` — so the
 * parser here and Chromium's agree on what the host is, with no gap to exploit.
 *
 * The validated address is then pinned into Chromium's resolver, which is what defeats DNS
 * rebinding: a name that resolves public now and private at connect time never gets a
 * second resolution.
 */

/** Ranges that must never be reachable from a user-supplied URL. */
const BLOCKED_IPV4: ReadonlyArray<readonly [string, number, string]> = [
  ['0.0.0.0', 8, 'this network'],
  ['10.0.0.0', 8, 'private'],
  ['100.64.0.0', 10, 'carrier-grade NAT'],
  ['127.0.0.0', 8, 'loopback'],
  ['169.254.0.0', 16, 'link-local, including cloud metadata'],
  ['172.16.0.0', 12, 'private'],
  ['192.0.0.0', 24, 'IETF protocol assignments'],
  ['192.0.2.0', 24, 'documentation (TEST-NET-1)'],
  ['192.88.99.0', 24, '6to4 relay'],
  ['192.168.0.0', 16, 'private'],
  ['198.18.0.0', 15, 'benchmarking'],
  ['198.51.100.0', 24, 'documentation (TEST-NET-2)'],
  ['203.0.113.0', 24, 'documentation (TEST-NET-3)'],
  ['224.0.0.0', 4, 'multicast'],
  ['240.0.0.0', 4, 'reserved'],
];

const BLOCKED_IPV6: ReadonlyArray<readonly [string, number, string]> = [
  ['::', 128, 'unspecified'],
  ['::1', 128, 'loopback'],
  ['64:ff9b::', 96, 'NAT64'],
  ['100::', 64, 'discard-only'],
  ['2001:db8::', 32, 'documentation'],
  ['fc00::', 7, 'unique local'],
  ['fe80::', 10, 'link-local'],
  ['ff00::', 8, 'multicast'],
];

function buildBlockList(): BlockList {
  const list = new BlockList();
  for (const [address, prefix] of BLOCKED_IPV4) {
    list.addSubnet(address, prefix, 'ipv4');
  }
  for (const [address, prefix] of BLOCKED_IPV6) {
    list.addSubnet(address, prefix, 'ipv6');
  }
  return list;
}

const BLOCKED = buildBlockList();

/**
 * An IPv4-mapped IPv6 address is just an IPv4 address wearing a hat, so it is judged by
 * the IPv4 rules. Blocking the whole ::ffff:0:0/96 range instead would refuse every
 * public IPv4 address, because Node matches plain IPv4 against that subnet too.
 */
export function unwrapMappedIpv4(address: string): string {
  const lower = address.toLowerCase();
  if (!lower.startsWith('::ffff:')) return address;

  const rest = lower.slice('::ffff:'.length);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(rest)) {
    return rest;
  }
  // `new URL()` compresses ::ffff:127.0.0.1 to the hex form ::ffff:7f00:1, so both
  // spellings have to unwrap to the same IPv4 address.
  const groups = rest.split(':');
  if (groups.length === 2 && groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) {
    const high = Number.parseInt(groups[0] as string, 16);
    const low = Number.parseInt(groups[1] as string, 16);
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  }
  return address;
}

/** Describes why an address is refused, for a message the user can act on. */
export function blockedRangeFor(input: string): string | null {
  const address = unwrapMappedIpv4(input);
  const family = isIP(address);
  if (family === 0) return 'not a valid IP address';
  if (!BLOCKED.check(address, family === 4 ? 'ipv4' : 'ipv6')) return null;

  const ranges = family === 4 ? BLOCKED_IPV4 : BLOCKED_IPV6;
  for (const [base, prefix, label] of ranges) {
    const single = new BlockList();
    single.addSubnet(base, prefix, family === 4 ? 'ipv4' : 'ipv6');
    if (single.check(address, family === 4 ? 'ipv4' : 'ipv6')) return label;
  }
  return 'a reserved range';
}

export interface AllowedTarget {
  readonly ok: true;
  /** The normalised URL, which is what should be navigated to. */
  readonly url: string;
  readonly hostname: string;
  /** The single address the browser is pinned to. */
  readonly address: string;
  readonly port: number;
}

export interface RefusedTarget {
  readonly ok: false;
  readonly reason: string;
}

export type GuardResult = AllowedTarget | RefusedTarget;

export type Resolver = (hostname: string) => Promise<ReadonlyArray<{ address: string; family: number }>>;

export interface GuardOptions {
  /** Injected so tests can simulate a public address without a public server. */
  readonly resolve?: Resolver;
  /**
   * Strictly for tests that serve a fixture on loopback. Production callers must leave
   * this false; a test asserts that nothing in the shipped paths passes true.
   */
  readonly allowPrivateAddresses?: boolean;
}

const DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'https:': 443 };

const refuse = (reason: string): RefusedTarget => ({ ok: false, reason });

export async function checkUrl(input: string, options: GuardOptions = {}): Promise<GuardResult> {
  const trimmed = input.trim();
  if (trimmed.length === 0) return refuse('No URL was given.');
  if (trimmed.length > 2048) return refuse('That URL is too long.');

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return refuse('That is not a valid URL. It must start with http:// or https://');
  }

  if (!(url.protocol in DEFAULT_PORTS)) {
    return refuse(`Only http and https are supported, not "${url.protocol.replace(':', '')}".`);
  }
  // Credentials in a URL would be sent to the target and logged in the report.
  if (url.username !== '' || url.password !== '') {
    return refuse('Remove the username and password from the URL.');
  }
  if (url.hostname === '') {
    return refuse('That URL has no hostname.');
  }

  const addresses = await resolveHost(url.hostname, options.resolve);
  if (!addresses.ok) return addresses;

  if (!options.allowPrivateAddresses) {
    for (const { address } of addresses.records) {
      const blocked = blockedRangeFor(address);
      if (blocked !== null) {
        // Every resolved address must be public: one private answer is enough to refuse,
        // otherwise a host with mixed records could be used to reach the inside.
        return refuse(
          `${url.hostname} resolves to ${address}, which is ${blocked}. Only public addresses can be measured.`,
        );
      }
    }
  }

  const first = addresses.records[0];
  if (first === undefined) {
    return refuse(`${url.hostname} could not be resolved.`);
  }

  return {
    ok: true,
    url: url.toString(),
    hostname: url.hostname,
    address: first.address,
    port: url.port === '' ? (DEFAULT_PORTS[url.protocol] as number) : Number(url.port),
  };
}

type Resolved = { ok: true; records: ReadonlyArray<{ address: string; family: number }> } | RefusedTarget;

async function resolveHost(hostname: string, resolver?: Resolver): Promise<Resolved> {
  // An IP literal needs no lookup; `new URL` has already normalised its spelling.
  const literal = isIP(hostname);
  if (literal !== 0) {
    return { ok: true, records: [{ address: hostname, family: literal }] };
  }
  // Bracketed IPv6 arrives with the brackets stripped by `new URL`, but be explicit.
  const unbracketed = hostname.replace(/^\[|\]$/g, '');
  if (isIP(unbracketed) !== 0) {
    return { ok: true, records: [{ address: unbracketed, family: isIP(unbracketed) }] };
  }

  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(hostname)) {
    // Rejects single-label names like "db" or "rabbitmq", which is what an internal
    // service is reachable as from inside the container network.
    return refuse(`"${hostname}" is not a public hostname.`);
  }

  try {
    const records = await (resolver ?? ((host: string) => lookup(host, { all: true })))(hostname);
    if (records.length === 0) return refuse(`${hostname} could not be resolved.`);
    return { ok: true, records };
  } catch {
    return refuse(`${hostname} could not be resolved.`);
  }
}

/**
 * How much of Chromium's name resolution to lock down.
 *
 * - `pin-target-only` pins the validated host to its validated address, so the main
 *   document cannot be rebound to another address mid-flight, while leaving other names
 *   resolvable. Real pages need this: a site whose framework comes from a CDN would
 *   otherwise load without the very handler we are trying to measure, and the report
 *   would look fine while being wrong.
 * - `isolate` additionally makes every other name unresolvable. Safest, but only suitable
 *   for self-contained pages such as the bundled fixtures.
 *
 * With `pin-target-only`, keeping the browser away from internal services is the network's
 * job, not DNS's: the worker runs on a Compose network with no route to the database, the
 * API or the web service.
 */
export type ResolverMode = 'pin-target-only' | 'isolate';

export function resolverRulesFor(target: AllowedTarget, mode: ResolverMode): string {
  const mapped = target.address.includes(':') ? `[${target.address}]` : target.address;
  const pin = `MAP ${target.hostname} ${mapped}:${target.port}`;
  return mode === 'isolate' ? `${pin},MAP * ~NOTFOUND` : pin;
}
