import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INP_FACTS } from './inp-facts';
import { InpFacts } from './inp-facts.component';

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
});

describe('INP facts content', () => {
  it('has a heading and a body for every fact', () => {
    for (const fact of INP_FACTS) {
      expect(fact.heading.length, fact.heading).toBeGreaterThan(5);
      expect(fact.body.length, fact.heading).toBeGreaterThan(20);
    }
  });

  it('never claims this tool measures INP itself', () => {
    // The whole point of the naming rule: a lab cannot produce a field metric.
    for (const fact of INP_FACTS) {
      expect(`${fact.heading} ${fact.body}`.toLowerCase()).not.toMatch(
        /we measure inp|this measures inp|your inp score is/,
      );
    }
  });

  it('states the thresholds that actually define a good score', () => {
    const all = INP_FACTS.map((fact) => `${fact.heading} ${fact.body}`).join(' ');
    expect(all).toContain('200');
    expect(all).toContain('500');
  });
});

describe('InpFacts', () => {
  const scrollTo = vi.fn();
  let host: HTMLElement;
  let fixture: ComponentFixture<InpFacts>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    // The test DOM lays nothing out, so there is nothing to scroll.
    HTMLElement.prototype.scrollTo = scrollTo;
    fixture = TestBed.createComponent(InpFacts);
    host = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });
  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const position = () => host.querySelector('.foot span')?.textContent;
  const press = async (name: string) => {
    (host.querySelector(`[aria-label="${name}"]`) as HTMLElement).click();
    await fixture.whenStable();
  };
  const wait = async (seconds: number) => {
    vi.advanceTimersByTime(seconds * 1000);
    await fixture.whenStable();
  };

  it('moves on by itself, and from the last back to the first', async () => {
    expect(position()).toBe(`1 of ${INP_FACTS.length}`);
    await wait(7);
    expect(position()).toBe(`2 of ${INP_FACTS.length}`);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'smooth' }));
    await wait(7 * (INP_FACTS.length - 1));
    expect(position()).toBe(`1 of ${INP_FACTS.length}`);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'instant' }));
  });

  it('stays where someone put it, until told to go on', async () => {
    await press('Previous tip');
    expect(position()).toBe(`${INP_FACTS.length} of ${INP_FACTS.length}`);
    await wait(30);
    expect(position()).toBe(`${INP_FACTS.length} of ${INP_FACTS.length}`);
    await press('Play the tips');
    await wait(7);
    expect(position()).toBe(`1 of ${INP_FACTS.length}`);
  });

  it('can be paused, and waits while a mouse rests on it', async () => {
    const track = host.querySelector('.track') as HTMLElement;
    track.dispatchEvent(Object.assign(new Event('pointerenter'), { pointerType: 'mouse' }));
    await wait(20);
    expect(position()).toContain('1 of');
    track.dispatchEvent(new Event('pointerleave'));
    await press('Pause the tips');
    await wait(20);
    expect(position()).toContain('1 of');
  });

  it('starts paused for whoever asked for less motion', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    fixture.destroy();
    fixture = TestBed.createComponent(InpFacts);
    host = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
    await wait(20);
    expect(position()).toContain('1 of');
    expect(host.querySelector('[aria-label="Play the tips"]')).not.toBeNull();
  });
});
