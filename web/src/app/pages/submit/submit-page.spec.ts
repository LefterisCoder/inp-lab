import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { SubmitPage } from './submit-page';

let fixture: ComponentFixture<SubmitPage>;
let http: HttpTestingController;
let host: HTMLElement;

beforeEach(async () => {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  });
  http = TestBed.inject(HttpTestingController);
  fixture = TestBed.createComponent(SubmitPage);
  host = fixture.nativeElement as HTMLElement;
  fixture.detectChanges();
  http.expectOne((request) => request.url.endsWith('/api/scenarios')).flush({
    scenarios: [{ name: 'slow-menu', title: 'Slow menu', expectation: 'High latency.' }],
    throttling: [{ name: 'mobile-slow-4g', description: '4x CPU' }],
    defaultThrottling: 'mobile-slow-4g',
    defaultRepeats: 5,
  });
  await fixture.whenStable();
});

async function press(name: string): Promise<void> {
  const button = [...host.querySelectorAll('button')].find(
    (each) => (each.getAttribute('aria-label') ?? each.textContent?.trim()) === name,
  );
  if (!button) throw new Error(`no "${name}" button`);
  button.click();
  await fixture.whenStable();
}

async function type(selector: string, value: string): Promise<void> {
  const input = host.querySelector(selector) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await fixture.whenStable();
}

const heading = () => host.querySelector('h1')?.textContent;
const alert = () => host.querySelector('[role=alert]')?.textContent;
const sent = () => http.expectOne({ method: 'POST' }).request.body;

describe('SubmitPage', () => {
  it('stays on the first question until the address looks right', async () => {
    await type('#url', 'example.com');
    await press('Next');
    expect(heading()).toBe('Which page should we test?');
    expect(alert()).toContain('Start with https://');
  });

  it('scans the page when no element is named', async () => {
    await type('#url', 'https://example.com/shop');
    await press('Next');
    await press('Next');
    await press('Start the test');
    expect(sent()).toEqual({
      url: 'https://example.com/shop',
      throttling: 'mobile-slow-4g',
      repeats: 5,
    });
  });

  it('asks for the selector it was promised, then sends it', async () => {
    await type('#url', 'https://example.com/shop');
    await press('Next');
    (host.querySelectorAll('input[type=radio]')[1] as HTMLInputElement).click();
    await fixture.whenStable();
    await press('Next');
    expect(heading()).toBe('What should we tap?');
    expect(alert()).toContain('selector');

    await type('#selector', '#menu');
    await press('Next');
    await press('Start the test');
    expect(sent()).toMatchObject({ url: 'https://example.com/shop', selector: '#menu' });
  });

  it('goes straight to the last step for a sample page, and back to the first', async () => {
    await press('Try a sample page');
    expect(heading()).toBe('Ready to tap?');
    await press('Back');
    expect(heading()).toBe('Which page should we test?');

    await press('Try a sample page');
    await press('Start the test');
    expect(sent()).toMatchObject({ scenario: 'slow-menu' });
  });

  it('never asks for fewer than one tap', async () => {
    await press('Try a sample page');
    for (let i = 0; i < 7; i++) await press('Fewer taps');
    expect(host.querySelector('output')?.textContent).toBe('1');
  });
});
