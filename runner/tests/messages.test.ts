import { describe, expect, it } from 'vitest';
import { describeError, encodeEvent, runJobSchema } from '../src/messages.ts';

const validJob = {
  runId: '2e566119-7753-4c2c-ad09-152abb96dfed',
  scenario: 'slow-menu',
  throttling: 'mobile-slow-4g',
  repeats: 3,
};

const urlJob = {
  runId: '2e566119-7753-4c2c-ad09-152abb96dfed',
  url: 'https://example.com/pricing',
  selector: '#menu-toggle',
  throttling: 'mobile-slow-4g',
  repeats: 3,
};

describe('runJobSchema', () => {
  it('accepts a well-formed scenario job from the API', () => {
    expect(runJobSchema.parse(validJob)).toEqual(validJob);
  });

  it('accepts a URL job carrying the element to interact with', () => {
    expect(runJobSchema.parse(urlJob)).toMatchObject({ url: urlJob.url, selector: '#menu-toggle' });
  });

  it('accepts the explicit nulls Jackson sends for the unused half', () => {
    expect(runJobSchema.safeParse({ ...validJob, url: null, selector: null }).success).toBe(true);
    expect(runJobSchema.safeParse({ ...urlJob, scenario: null }).success).toBe(true);
  });

  it('refuses a job naming both a scenario and a URL', () => {
    expect(runJobSchema.safeParse({ ...validJob, url: 'https://example.com/' }).success).toBe(false);
  });

  it('refuses a job naming neither', () => {
    const { scenario: _dropped, ...rest } = validJob;
    expect(runJobSchema.safeParse(rest).success).toBe(false);
  });

  it('accepts a URL job with no selector, which asks for a page scan', () => {
    const { selector: _dropped, ...rest } = urlJob;
    expect(runJobSchema.safeParse(rest).success).toBe(true);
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

describe('encodeEvent', () => {
  const runId = validJob.runId;
  const decoded = (report: unknown) =>
    JSON.parse(encodeEvent({ runId, status: 'completed', report }).toString('utf8'));

  it('drops what the database cannot store', () => {
    expect(decoded({ label: 'a\0b' }).report.label).toBe('ab');
    expect(encodeEvent({ runId, status: 'failed', error: 'no\0pe' }).toString()).toContain('"nope"');
  });

  it('caps names and lists a page made absurdly long, and leaves pictures whole', () => {
    const picture = `data:image/jpeg;base64,${'A'.repeat(50_000)}`;
    const { report } = decoded({ name: 'x'.repeat(2e7), scripts: Array(5000).fill(1), picture });
    expect(report.name).toHaveLength(4000);
    expect(report.scripts).toHaveLength(200);
    expect(report.picture).toBe(picture);
  });

  it('fails a run whose result the broker would refuse', () => {
    const event = decoded({ picture: `data:image/jpeg;base64,${'A'.repeat(2e7)}` });
    expect(event).toEqual({ runId, status: 'failed', error: 'The result was too large to keep.' });
  });
});
