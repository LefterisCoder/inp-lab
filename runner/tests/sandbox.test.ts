import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LAUNCH_OPTIONS } from '../src/measure.ts';

const RUNNER_ROOT = fileURLToPath(new URL('..', import.meta.url));

// Only shipped code is scanned. The tests themselves name the forbidden flags in order
// to assert on them, so including this folder would make the guard flag itself.
const SHIPPED = ['src', 'docker', 'fixtures', 'Dockerfile', 'package.json'];

function shippedFiles(): string[] {
  return SHIPPED.flatMap((entry) => {
    const full = join(RUNNER_ROOT, entry);
    if (!existsSync(full)) return [];
    return statSync(full).isDirectory() ? sourceFiles(full) : [full];
  });
}

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, found);
    else if (/\.(ts|mjs|js|json|ya?ml)$/.test(entry) || entry === 'Dockerfile') found.push(full);
  }
  return found;
}

describe('Chromium sandbox', () => {
  it('is requested explicitly, because Playwright disables it by default when false', () => {
    expect(LAUNCH_OPTIONS.chromiumSandbox).toBe(true);
  });

  it('is never disabled anywhere in the runner', () => {
    const offenders = shippedFiles().filter((file) => {
      const text = readFileSync(file, 'utf8');
      return (
        text.includes('--no-sandbox') ||
        text.includes('--disable-setuid-sandbox') ||
        /chromiumSandbox\s*:\s*false/.test(text)
      );
    });
    expect(offenders.map((f) => f.replace(RUNNER_ROOT, ''))).toEqual([]);
  });

  it('never asks Docker for a privileged container', () => {
    const offenders = shippedFiles().filter((file) =>
      /--privileged|seccomp=unconfined|security-opt\s+apparmor=unconfined/.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(offenders.map((f) => f.replace(RUNNER_ROOT, ''))).toEqual([]);
  });
});
