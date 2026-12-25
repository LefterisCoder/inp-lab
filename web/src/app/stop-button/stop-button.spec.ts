import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { Run } from '../api/api.types';
import { RunsStore } from '../state/runs.store';
import { StopButton } from './stop-button';

describe('StopButton', () => {
  it('asks once, and says so when it did not work', async () => {
    const reply = new Subject<Run>();
    const stop = vi.fn(() => reply);
    TestBed.configureTestingModule({ providers: [{ provide: RunsStore, useValue: { stop } }] });
    const fixture = TestBed.createComponent(StopButton);
    fixture.componentRef.setInput('runId', 'run-1');
    fixture.componentRef.setInput('name', 'example.com');
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Stop testing example.com');

    button.click();
    await fixture.whenStable();
    expect(stop).toHaveBeenCalledWith('run-1');
    expect(button.disabled).toBe(true);

    reply.error(new Error('offline'));
    await fixture.whenStable();
    expect(button.disabled).toBe(false);
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('Try again');
  });
});
