import { describe, expect, it } from 'vitest';
import { describeError, runJobSchema } from '../src/messages.ts';

const validJob = {
  runId: '2e566119-7753-4c2c-ad09-152abb96dfed',
  scenario: 'slow-menu',
  throttling: 'mobile-slow-4g',
  repeats: 3,
};

describe('runJobSchema', () => {
  it('accepts a well-formed job from the API', () => {
    expect(runJobSchema.parse(validJob)).toEqual(validJob);
  });

  it('rejects a run id that is not a UUID', () => {
    expect(runJobSchema.safeParse({ ...validJob, runId: 'not-a-uuid' }).success).toBe(false);
  });

  it.each([
    ['zero repeats', { repeats: 0 }],
    ['too many repeats', { repeats: 99 }],
    ['fractional repeats', { repeats: 2.5 }],
    ['missing scenario', { scenario: undefined }],
    ['empty throttling', { throttling: '' }],
  ])('rejects %s', (_label, override) => {
    expect(runJobSchema.safeParse({ ...validJob, ...override }).success).toBe(false);
  });

  it('accepts an unknown scenario name so the worker can report it as a failed run', () => {
    // Shape validation must not reject this: dead-lettering would hide the drift,
    // whereas resolving it later reports a clear reason back to the API.
    expect(runJobSchema.safeParse({ ...validJob, scenario: 'does-not-exist' }).success).toBe(true);
  });
});

describe('describeError', () => {
  it('keeps only the first line of an Error message', () => {
    expect(describeError(new Error('Chromium sandboxing failed!\nstack line\nmore'))).toBe(
      'Chromium sandboxing failed!',
    );
  });

  it('stringifies a non-Error', () => {
    expect(describeError('plain failure')).toBe('plain failure');
  });

  it('truncates very long messages so they stay readable in the API', () => {
    expect(describeError(new Error('x'.repeat(2000)))).toHaveLength(500);
  });
});
