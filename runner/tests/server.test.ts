import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFixtureServer, type FixtureServer } from '../src/server.ts';

let server: FixtureServer;

beforeAll(async () => {
  server = await startFixtureServer();
});

afterAll(async () => {
  await server.close();
});

describe('fixture server', () => {
  it('binds to loopback only, so a run exposes nothing to the network', () => {
    expect(server.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('serves a fixture directory as its index page', async () => {
    const response = await fetch(`${server.origin}/slow-menu/`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    await expect(response.text()).resolves.toContain('id="menu-toggle"');
  });

  it('serves scripts with a JavaScript content type', async () => {
    const response = await fetch(`${server.origin}/slow-menu/menu.js`);
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    await expect(response.text()).resolves.toContain('function openMenu');
  });

  it('answers 404 for a missing file', async () => {
    expect((await fetch(`${server.origin}/slow-menu/missing.js`)).status).toBe(404);
  });

  it('does not serve files above the fixtures folder', async () => {
    const response = await fetch(`${server.origin}/%2e%2e%2f%2e%2e%2fpackage.json`);
    expect(response.status).toBeGreaterThanOrEqual(400);
    await expect(response.text()).resolves.not.toContain('@inp-lab/runner');
  });
});
