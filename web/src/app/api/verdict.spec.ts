import { describe, expect, it } from 'vitest';
import { pageName, runName } from './page-name';
import { verdictOf } from './verdict';

describe('verdictOf', () => {
  it('follows the INP limits, which include their own edge', () => {
    expect([null, 200, 201, 500, 501].map(verdictOf)).toEqual([
      'quick',
      'quick',
      'fair',
      'fair',
      'slow',
    ]);
  });
});

describe('naming a run', () => {
  it('drops what nobody says out loud', () => {
    expect(pageName('https://www.example.com/')).toBe('example.com');
    expect(pageName('http://shop.example.com/car?x=1')).toBe('shop.example.com/car?x=1');
    expect(runName({ url: null, scenario: 'slow-menu' })).toBe('Sample: slow menu');
  });
});
