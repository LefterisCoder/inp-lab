import { BlockList, isIP } from 'node:net';
import { unwrapMappedIpv4 } from './url-guard.ts';

/** What a public server adds to the ban on private addresses, which always applies. */
export interface EgressPolicy {
  /** True for an address of this very server, which pages must not reach from the inside. */
  readonly isOwnAddress: (address: string) => boolean;
  /** The only ports a page may connect to, or null for any. */
  readonly ports: ReadonlySet<number> | null;
  /** What one run may transfer in all, both ways. */
  readonly maxBytes: number;
}

const MEGABYTE = 1_000_000;
/** A scan loads the page dozens of times without a cache, so this is about 10 MB a load. */
const DEFAULT_MAX_MB = 500;

/**
 * Reads OWN_ADDRESSES (addresses or CIDR blocks), ALLOWED_PORTS and MAX_RUN_TRAFFIC_MB.
 * A value that makes no sense stops the worker: ignoring it would quietly drop a protection.
 */
export function egressPolicy(env: Readonly<Record<string, string | undefined>> = {}): EgressPolicy {
  const own = new BlockList();
  for (const entry of listOf(env['OWN_ADDRESSES'])) {
    const [address = '', prefix, ...rest] = entry.split('/');
    const family = isIP(address);
    const bits = family === 4 ? 32 : 128;
    const length = prefix === undefined ? bits : wholeNumber(prefix);
    if (family === 0 || rest.length > 0 || length === null || length > bits) {
      throw new Error(`OWN_ADDRESSES: "${entry}" is not an address or a CIDR block`);
    }
    own.addSubnet(address, length, family === 4 ? 'ipv4' : 'ipv6');
  }

  const ports = listOf(env['ALLOWED_PORTS']).map((entry) => {
    const port = wholeNumber(entry);
    if (port === null || port < 1 || port > 65_535) throw new Error(`ALLOWED_PORTS: "${entry}" is not a port`);
    return port;
  });

  const limit = env['MAX_RUN_TRAFFIC_MB']?.trim();
  const megabytes = limit ? wholeNumber(limit) : DEFAULT_MAX_MB;
  if (megabytes === null || megabytes < 1) throw new Error(`MAX_RUN_TRAFFIC_MB: "${limit}" is not a whole number above 0`);

  return {
    isOwnAddress: (input) => {
      const address = unwrapMappedIpv4(input);
      const family = isIP(address);
      return family !== 0 && own.check(address, family === 4 ? 'ipv4' : 'ipv6');
    },
    ports: ports.length > 0 ? new Set(ports) : null,
    maxBytes: megabytes * MEGABYTE,
  };
}

function listOf(value: string | undefined): string[] {
  return (value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
}

function wholeNumber(text: string): number | null {
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
}
