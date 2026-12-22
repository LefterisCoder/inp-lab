import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../src/cli.ts';

function captureStdout() {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    chunks.push(String(chunk));
    return true;
  });
  return { chunks, spy };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('cli argument handling', () => {
  it('rejects an unknown scenario without launching a browser', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(main(['--scenario', 'example.com'])).resolves.toBe(2);
  });

  it('rejects a missing scenario', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(main([])).resolves.toBe(2);
  });

  it('rejects an unknown throttling profile', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(main(['--scenario', 'slow-menu', '--throttling', 'turbo'])).resolves.toBe(2);
  });

  it('rejects a repeat count outside the allowed range', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(main(['--scenario', 'slow-menu', '--repeats', '0'])).resolves.toBe(2);
    await expect(main(['--scenario', 'slow-menu', '--repeats', 'many'])).resolves.toBe(2);
  });

  it('lists the scenarios it will accept', async () => {
    const { chunks } = captureStdout();
    await expect(main(['--list'])).resolves.toBe(0);
    const output = chunks.join('');
    expect(output).toContain('slow-menu');
    expect(output).toContain('fast-menu');
    expect(output).toContain('late-shift');
    expect(output).toContain('mobile-slow-4g');
  });

  it('prints usage on --help', async () => {
    const { chunks } = captureStdout();
    await expect(main(['--help'])).resolves.toBe(0);
    expect(chunks.join('')).toContain('--scenario');
  });
});
