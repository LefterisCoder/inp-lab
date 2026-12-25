import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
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
  it('leafs through the facts and around the ends', () => {
    const fixture = TestBed.createComponent(InpFacts);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const press = (name: string) => {
      (host.querySelector(`[aria-label="${name}"]`) as HTMLElement).click();
      fixture.detectChanges();
      return host.querySelector('h3')?.textContent;
    };

    expect(press('Previous tip')).toBe(INP_FACTS.at(-1)?.heading);
    expect(host.textContent).toContain('4 of 4');
    expect(press('Next tip')).toBe(INP_FACTS[0]?.heading);
  });
});
