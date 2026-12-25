import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Run } from '../api/api.types';
import { reportWith } from '../report/report.fixtures';
import { RunsStore } from '../state/runs.store';
import { TestBar } from './test-bar';

@Component({ template: '' })
class Blank {}

const run = (overrides: Partial<Run> = {}): Run => ({
  id: 'run-1',
  scenario: null,
  url: 'https://www.example.com/shop',
  selector: null,
  throttling: 'mobile-slow-4g',
  repeats: 5,
  status: 'RUNNING',
  report: null,
  error: null,
  createdAt: '2026-12-22T20:00:00Z',
  startedAt: null,
  finishedAt: null,
  progress: { phase: 'measuring', completed: 2, total: 6, warmups: 1 },
  ...overrides,
});

const mine = signal<Run | undefined>(undefined);
let fixture: ComponentFixture<TestBar>;

beforeEach(async () => {
  mine.set(undefined);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: '**', component: Blank }]),
      { provide: RunsStore, useValue: { mine, forgetMine: () => mine.set(undefined) } },
    ],
  });
  await TestBed.inject(Router).navigateByUrl('/inp');
  fixture = TestBed.createComponent(TestBar);
  await fixture.whenStable();
});

const show = async (value: Run) => {
  mine.set(value);
  await fixture.whenStable();
  return (fixture.nativeElement as HTMLElement).querySelector('.bar');
};
const link = () => (fixture.nativeElement as HTMLElement).querySelector('a');

describe('TestBar', () => {
  it('is not there without a test', () => {
    expect(fixture.nativeElement.querySelector('.bar')).toBeNull();
  });

  it('says where the test is and leads back to it', async () => {
    const text = (await show(run()))?.textContent;
    expect(text).toContain('Testing example.com/shop');
    expect(text).toContain('Tap 2 of 5');
    expect(link()?.textContent).toContain('Back to your test');
    expect(link()?.getAttribute('href')).toBe('/runs/run-1');
  });

  it('says when it is done, and can be put away', async () => {
    const bar = await show(run({ status: 'COMPLETED', report: reportWith() }));
    expect(bar?.textContent).toContain('Your test is done');
    expect(bar?.textContent).toContain('208 ms');
    expect(fixture.nativeElement.querySelector('[role=status]').textContent).toContain('is done');
    (bar?.querySelector('button') as HTMLElement).click();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.bar')).toBeNull();
  });

  it('steps aside on the page of the test itself, and goes once the results are seen', async () => {
    await show(run());
    await TestBed.inject(Router).navigateByUrl('/runs/run-1');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.bar')).toBeNull();
    expect(mine()).toBeDefined();

    await show(run({ status: 'COMPLETED', report: reportWith() }));
    expect(mine()).toBeUndefined();
  });
});
