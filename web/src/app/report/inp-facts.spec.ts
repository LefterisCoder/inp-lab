import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { INP_FACTS } from './inp-facts';
import { InpFacts } from './inp-facts.component';

beforeEach(() => {
  TestBed.configureTestingModule({ imports: [InpFacts] });
});

describe('INP facts content', () => {
  it('has a heading and a body for every fact', () => {
    for (const fact of INP_FACTS) {
      expect(fact.heading.length, fact.heading).toBeGreaterThan(5);
      expect(fact.body.length, fact.heading).toBeGreaterThan(40);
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
    const all = INP_FACTS.map((fact) => fact.body).join(' ');
    expect(all).toContain('200');
    expect(all).toContain('500');
    expect(all).toContain('75th percentile');
  });
});

describe('InpFacts', () => {
  it('shows one fact from the list', () => {
    const fixture = TestBed.createComponent(InpFacts);
    fixture.detectChanges();

    const heading = fixture.nativeElement.querySelector('.fact-heading') as HTMLElement;
    const headings = INP_FACTS.map((fact) => fact.heading);
    expect(headings).toContain(heading.textContent?.trim());
  });

  it('repeats that the lab number is not INP', () => {
    const fixture = TestBed.createComponent(InpFacts);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('lab interaction latency');
  });

  it('is not a live region, so it cannot talk over the run’s progress', () => {
    const fixture = TestBed.createComponent(InpFacts);
    fixture.detectChanges();
    const aside = fixture.nativeElement.querySelector('aside') as HTMLElement;
    expect(aside.getAttribute('role')).toBeNull();
    expect(aside.getAttribute('aria-live')).toBeNull();
  });
});
