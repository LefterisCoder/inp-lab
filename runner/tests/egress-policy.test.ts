import { describe, expect, it } from 'vitest';
import { egressPolicy } from '../src/egress-policy.ts';
import { checkUrl } from '../src/url-guard.ts';

// Any public addresses do; nothing connects to them.
const OWN = '93.184.216.34';
const resolvesTo = (address: string) => async () => [{ address, family: address.includes(':') ? 6 : 4 }];

describe('egressPolicy', () => {
  it('restricts nothing beyond the size of a run unless told to', () => {
    const policy = egressPolicy({ OWN_ADDRESSES: '', ALLOWED_PORTS: ' ', MAX_RUN_TRAFFIC_MB: '' });
    expect(policy.ports).toBeNull();
    expect(policy.isOwnAddress(OWN)).toBe(false);
    expect(policy.maxBytes).toBe(500_000_000);
  });

  it('knows its own addresses in every spelling', () => {
    const policy = egressPolicy({ OWN_ADDRESSES: `${OWN}, 2606:4700:1:2::/64` });
    expect(policy.isOwnAddress(OWN)).toBe(true);
    expect(policy.isOwnAddress(`::ffff:${OWN}`)).toBe(true);
    expect(policy.isOwnAddress('2606:4700:1:2::9')).toBe(true);
    expect(policy.isOwnAddress('2606:4700:1:3::9')).toBe(false);
    expect(policy.isOwnAddress('93.184.216.35')).toBe(false);
  });

  it.each([
    { OWN_ADDRESSES: 'inplab.example' },
    { OWN_ADDRESSES: '93.184.216.34/33' },
    { OWN_ADDRESSES: '93.184.216.34/' },
    { ALLOWED_PORTS: '80;443' },
    { ALLOWED_PORTS: '0' },
    { MAX_RUN_TRAFFIC_MB: '-1' },
    { MAX_RUN_TRAFFIC_MB: 'lots' },
  ])('refuses to start on %j rather than ignore it', (env) => {
    expect(() => egressPolicy(env)).toThrow(Object.keys(env)[0]);
  });
});

describe('checkUrl under a policy', () => {
  const policy = egressPolicy({ OWN_ADDRESSES: OWN, ALLOWED_PORTS: '80,443' });

  it('refuses this server, whatever name leads to it', async () => {
    const result = await checkUrl('https://elsewhere.example/', { policy, resolve: resolvesTo(OWN) });
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('cannot measure itself') });
  });

  it('refuses other ports and leaves the usual ones alone', async () => {
    const resolve = resolvesTo('93.184.216.35');
    await expect(checkUrl('https://a.example:8443/', { policy, resolve })).resolves.toMatchObject({
      ok: false,
      reason: 'Port 8443 is not allowed. Use an address on port 80 or 443.',
    });
    await expect(checkUrl('https://a.example/', { policy, resolve })).resolves.toMatchObject({ ok: true });
    await expect(checkUrl('http://a.example:443/', { policy, resolve })).resolves.toMatchObject({ ok: true });
  });
});
