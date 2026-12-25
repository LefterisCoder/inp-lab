import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { InpPage } from './inp-page';

describe('InpPage', () => {
  it('has a heading for every entry in its contents, in the same order', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(InpPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;

    const read = (selector: string, id: (element: Element) => string | undefined) =>
      [...host.querySelectorAll(selector)].map((each) => [id(each), each.textContent?.trim()]);
    const contents = read('.contents a', (link) => link.getAttribute('href')?.split('#')[1]);
    expect(contents.length).toBeGreaterThan(5);
    expect(read('article h2', (heading) => heading.id)).toEqual(contents);
  });

  it('never passes this app\'s number off as INP', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(InpPage);
    expect(fixture.nativeElement.textContent).toContain('Our number is not your INP');
  });
});
