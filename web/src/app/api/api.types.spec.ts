import { describe, expect, it } from 'vitest';
import { isTerminal } from './api.types';

describe('isTerminal', () => {
  it('treats completed and failed as finished', () => {
    expect(isTerminal('COMPLETED')).toBe(true);
    expect(isTerminal('FAILED')).toBe(true);
  });

  it('treats queued and running as still in progress', () => {
    expect(isTerminal('QUEUED')).toBe(false);
    expect(isTerminal('RUNNING')).toBe(false);
  });
});
