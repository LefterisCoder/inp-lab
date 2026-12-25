import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RunStatus } from '../api/api.types';
import { StatusBadge } from './status-badge';

beforeEach(() => {
  TestBed.configureTestingModule({ imports: [StatusBadge] });
});

describe('StatusBadge', () => {
  it.each<[RunStatus, string]>([
    ['QUEUED', 'Queued'],
    ['RUNNING', 'Running'],
    ['COMPLETED', 'Completed'],
    ['FAILED', 'Failed'],
    ['STOPPED', 'Stopped'],
  ])('renders %s as "%s"', (status, label) => {
    const fixture = TestBed.createComponent(StatusBadge);
    fixture.componentRef.setInput('status', status);
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.badge') as HTMLElement;
    expect(badge.textContent?.trim()).toBe(label);
    expect(badge.className).toContain(status.toLowerCase());
  });
});
