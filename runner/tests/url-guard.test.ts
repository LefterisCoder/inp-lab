import { describe, expect, it } from 'vitest';
import { blockedRangeFor, checkUrl, resolverRulesFor, unwrapMappedIpv4 } from '../src/url-guard.ts';

/** Pretends every name resolves to one chosen address, so no network is needed. */
const resolvingTo = (...addresses: string[]) =>
  async () => addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

const PUBLIC = resolvingTo('93.184.216.34');

describe('blockedRangeFor', () => {
  it.each([
    ['127.0.0.1', 'loopback'],
    ['10.1.2.3', 'private'],
    ['172.16.0.1', 'private'],
    ['192.168.1.1', 'private'],
    ['169.254.169.254', 'link-local, including cloud metadata'],
    ['100.64.0.1', 'carrier-grade NAT'],
    ['0.0.0.0', 'this network'],
    ['224.0.0.1', 'multicast'],
    ['255.255.255.255', 'reserved'],
    ['::1', 'loopback'],
    ['fd00::1', 'unique local'],
    ['fe80::1', 'link-local'],
    ['::ffff:127.0.0.1', 'loopback'],
    ['::ffff:7f00:1', 'loopback'],
  ])('names why %s is refused', (address, label) => {
    expect(blockedRangeFor(address)).toBe(label);
  });

  it.each([
    ['93.184.216.34'],
    ['8.8.8.8'],
    ['2606:4700:4700::1111'],
    // A public IPv4 wearing an IPv6 hat is still public; blocking the whole mapped range
    // would refuse every IPv4 address there is.
    ['::ffff:93.184.216.34'],
  ])('allows the public address %s', (address) => {
    expect(blockedRangeFor(address)).toBeNull();
  });
});

describe('unwrapMappedIpv4', () => {
  it.each([
    ['::ffff:127.0.0.1', '127.0.0.1'],
    // The spelling `new URL()` actually produces.
    ['::ffff:7f00:1', '127.0.0.1'],
    ['::ffff:a00:5', '10.0.0.5'],
    ['2606:4700:4700::1111', '2606:4700:4700::1111'],
    ['8.8.8.8', '8.8.8.8'],
  ])('unwraps %s to %s', (input, expected) => {
    expect(unwrapMappedIpv4(input)).toBe(expected);
  });
});

describe('checkUrl', () => {
  it('accepts a plain https URL on a public address', async () => {
    const result = await checkUrl('https://example.com/pricing', { resolve: PUBLIC });
    expect(result).toMatchObject({
      ok: true,
      hostname: 'example.com',
      address: '93.184.216.34',
      port: 443,
    });
  });

  it('defaults the port from the scheme and keeps an explicit one', async () => {
    await expect(checkUrl('http://example.com/', { resolve: PUBLIC })).resolves.toMatchObject({ port: 80 });
    await expect(checkUrl('https://example.com:8443/', { resolve: PUBLIC })).resolves.toMatchObject({ port: 8443 });
  });

  it.each([
    ['file:///etc/passwd', /Only http and https/],
    ['ftp://example.com/', /Only http and https/],
    ['javascript:alert(1)', /Only http and https/],
    ['not a url', /not a valid URL/],
    ['', /No URL was given/],
  ])('refuses %s', async (input, expected) => {
    const result = await checkUrl(input, { resolve: PUBLIC });
    expect(result.ok).toBe(false);
    expect((result as { reason: string }).reason).toMatch(expected);
  });

  it('refuses credentials embedded in the URL', async () => {
    const result = await checkUrl('https://user:secret@example.com/', { resolve: PUBLIC });
    expect(result.ok).toBe(false);
    expect((result as { reason: string }).reason).toMatch(/Remove the username and password/);
  });

  // The spellings a browser accepts but a naive string check misses.
  it.each([
    ['http://127.0.0.1/', 'loopback'],
    ['http://2130706433/', 'loopback'],
    ['http://127.1/', 'loopback'],
    ['http://0x7f.0.0.1/', 'loopback'],
    ['http://[::1]/', 'loopback'],
    ['http://169.254.169.254/latest/meta-data/', 'link-local'],
    ['http://192.168.0.1/', 'private'],
    ['http://[::ffff:127.0.0.1]/', 'loopback'],
  ])('refuses %s as %s however it is spelled', async (input, label) => {
    const result = await checkUrl(input, { resolve: PUBLIC });
    expect(result.ok).toBe(false);
    expect((result as { reason: string }).reason).toContain(label);
  });

  it('refuses a single-label hostname, which is how internal services are addressed', async () => {
    for (const host of ['http://db:5432/', 'http://rabbitmq:15672/', 'http://localhost:8080/']) {
      const result = await checkUrl(host, { resolve: PUBLIC });
      expect(result.ok, host).toBe(false);
      expect((result as { reason: string }).reason).toMatch(/not a public hostname/);
    }
  });

  it('refuses a name that resolves to a private address', async () => {
    const result = await checkUrl('https://evil.example/', { resolve: resolvingTo('10.0.0.5') });
    expect(result.ok).toBe(false);
    expect((result as { reason: string }).reason).toMatch(/resolves to 10\.0\.0\.5, which is private/);
  });

  it('refuses a name with any private answer, not just an all-private one', async () => {
    // A host with mixed records would otherwise be a way in.
    const result = await checkUrl('https://mixed.example/', {
      resolve: resolvingTo('93.184.216.34', '127.0.0.1'),
    });
    expect(result.ok).toBe(false);
    expect((result as { reason: string }).reason).toContain('loopback');
  });

  it('refuses a host that resolves to nothing', async () => {
    const result = await checkUrl('https://nowhere.example/', { resolve: async () => [] });
    expect(result.ok).toBe(false);
    expect((result as { reason: string }).reason).toMatch(/could not be resolved/);
  });

  it('refuses an absurdly long URL instead of working on it', async () => {
    const result = await checkUrl(`https://example.com/${'a'.repeat(2100)}`, { resolve: PUBLIC });
    expect(result.ok).toBe(false);
    expect((result as { reason: string }).reason).toMatch(/too long/);
  });
});

describe('resolverRulesFor', () => {
  it('pins the validated name to the validated address, so it cannot be rebound', async () => {
    const target = await checkUrl('https://example.com/', { resolve: PUBLIC });
    expect(target.ok).toBe(true);
    if (!target.ok) return;

    expect(resolverRulesFor(target, 'pin-target-only')).toBe('MAP example.com 93.184.216.34:443');
  });

  it('can also make every other name unresolvable, for self-contained pages', async () => {
    const target = await checkUrl('https://example.com/', { resolve: PUBLIC });
    expect(target.ok).toBe(true);
    if (!target.ok) return;

    const rules = resolverRulesFor(target, 'isolate');
    expect(rules).toBe('MAP example.com 93.184.216.34:443,MAP * ~NOTFOUND');
  });

  it('leaves other names resolvable in pin-target-only mode, so real pages still load', async () => {
    const target = await checkUrl('https://example.com/', { resolve: PUBLIC });
    expect(target.ok).toBe(true);
    if (!target.ok) return;

    // A site whose framework comes from a CDN must still get it, or the interaction we
    // are measuring never exists.
    expect(resolverRulesFor(target, 'pin-target-only')).not.toContain('NOTFOUND');
  });

  it('brackets an IPv6 address so the rule parses', async () => {
    const target = await checkUrl('https://example.com/', { resolve: resolvingTo('2606:4700:4700::1111') });
    expect(target.ok).toBe(true);
    if (!target.ok) return;
    expect(resolverRulesFor(target, 'pin-target-only')).toContain('[2606:4700:4700::1111]:443');
  });
});
