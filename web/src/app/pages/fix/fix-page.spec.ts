import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { FixPage } from './fix-page';

describe('FixPage', () => {
  it('has a heading for every entry in its contents, in the same order', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(FixPage);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;

    const contents = [...host.querySelectorAll('.contents a')].map((link) => [
      link.getAttribute('href')?.split('#')[1],
      link.textContent?.trim(),
    ]);
    const headings = [...host.querySelectorAll('article h2')].map((each) => [each.id, each.textContent?.trim()]);
    expect(contents).toHaveLength(6);
    expect(headings).toEqual(contents);
  });
});
