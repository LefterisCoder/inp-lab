import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RunsStore } from '../../state/runs.store';
import { TestFormStore } from '../../state/test-form.store';
import { VisitCounter } from '../../visits/visit-counter';
import { SubmitPage } from './submit-page';

let fixture: ComponentFixture<SubmitPage>;
let http: HttpTestingController;
let host: HTMLElement;
const follow = vi.fn();

beforeEach(async () => {
  sessionStorage.clear();
  await openPage();
});

async function openPage(): Promise<void> {
  TestBed.configureTestingModule({
    providers: [{ provide: RunsStore, useValue: { follow } }, provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'runs/:id', children: [] }])],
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
}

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

const heading = () => host.querySelector('form h2')?.textContent;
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

  it('offers every phone on every connection, with a phone people may know', async () => {
    await press('Try a sample page');
    const phone = host.querySelector('#phone') as HTMLSelectElement;
    const connection = host.querySelector('#connection') as HTMLSelectElement;
    expect(phone.options[0]?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Old phone (like Nokia G21)');

    phone.value = 'new';
    phone.dispatchEvent(new Event('change'));
    connection.value = 'good4g';
    connection.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(host.querySelector('#phone-hint')?.textContent).toContain('as fast as phones get');

    await press('Start the test');
    expect(sent()).toMatchObject({ throttling: 'new-phone-good-4g' });
  });

  it('never asks for fewer than one tap', async () => {
    await press('Try a sample page');
    for (let i = 0; i < 7; i++) await press('Fewer taps');
    expect(host.querySelector('output')?.textContent).toBe('1');
  });

  it('keeps the answers when the page is left, and after a test has started', async () => {
    await type('#url', 'https://example.com/shop');
    await press('Next');

    const visitAgain = async () => {
      fixture.destroy();
      fixture = TestBed.createComponent(SubmitPage);
      host = fixture.nativeElement as HTMLElement;
      await fixture.whenStable();
    };
    await visitAgain();
    expect(heading()).toBe('What should we tap?');

    await press('Next');
    await press('Start the test');
    http.expectOne({ method: 'POST' }).flush({ id: 'run-1' });
    await fixture.whenStable();
    expect(follow).toHaveBeenCalledWith({ id: 'run-1' });
    await visitAgain();
    expect(heading()).toBe('Which page should we test?');
    expect((host.querySelector('#url') as HTMLInputElement).value).toBe('https://example.com/shop');
  });

  it('keeps the answers through a refresh', async () => {
    await type('#url', 'https://example.com/shop');
    await press('Next');
    await press('Next');
    await press('More taps');

    TestBed.resetTestingModule();
    await openPage();
    expect(heading()).toBe('Ready to tap?');
    await press('Start the test');
    expect(sent()).toMatchObject({ url: 'https://example.com/shop', repeats: 6 });
  });

  it('ignores saved answers that no longer make sense', async () => {
    TestBed.resetTestingModule();
    sessionStorage.setItem(
      'inp-lab.test-form',
      JSON.stringify({ step: 9, phone: 'fax', connection: null, repeats: 900, url: 7 }),
    );
    await openPage();
    expect(heading()).toBe('Which page should we test?');
    await press('Try a sample page');
    expect(host.querySelector('output')?.textContent).toBe('25');
    expect((host.querySelector('#phone') as HTMLSelectElement).value).toBe('everyday');
  });

  it('shows why a test was refused, and lets it be tried again', async () => {
    await press('Try a sample page');
    await press('Start the test');
    http
      .expectOne({ method: 'POST' })
      .flush({ message: 'Too many tests today.' }, { status: 429, statusText: 'Too Many Requests' });
    await fixture.whenStable();
    expect(alert()).toBe('Too many tests today.');
    await press('Start the test');
    expect(sent()).toMatchObject({ scenario: 'slow-menu' });
  });

  it('counts a test that started, but not one that was refused', async () => {
    const event = vi.spyOn(TestBed.inject(VisitCounter), 'event').mockImplementation(() => undefined);
    await press('Try a sample page');
    await press('Start the test');
    http.expectOne({ method: 'POST' }).flush({}, { status: 429, statusText: 'Too Many Requests' });
    await fixture.whenStable();
    expect(event).not.toHaveBeenCalled();

    await press('Start the test');
    http.expectOne({ method: 'POST' }).flush({ id: 'run-1' });
    expect(event.mock.calls).toEqual([['test-started-sample']]);
  });

  it('still says what the site does when the API is down', async () => {
    fixture.destroy();
    TestBed.inject(TestFormStore).catalog.reload();
    fixture = TestBed.createComponent(SubmitPage);
    host = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    http
      .expectOne((request) => request.url.endsWith('/api/scenarios'))
      .flush(null, { status: 502, statusText: 'Bad Gateway' });
    await fixture.whenStable();
    expect(alert()).toContain('Tests cannot be started right now');
    expect(host.textContent).toContain('Is your INP bad');
    expect(heading()).toBe('Which page should we test?');

    // Without knowing the samples there is none to start.
    await press('Try a sample page');
    const start = [...host.querySelectorAll('button')].find((each) => each.type === 'submit');
    expect(start?.disabled).toBe(true);
  });

  it('keeps an address typed before the scripts had started, over a saved one', async () => {
    await type('#url', 'https://example.com/saved');
    TestBed.resetTestingModule();
    const served = document.createElement('app-submit-page');
    served.innerHTML = '<input id="url" value="https://example.com/typed">';
    document.body.prepend(served);
    await openPage();
    served.remove();
    expect((host.querySelector('#url') as HTMLInputElement).value).toBe('https://example.com/typed');
  });
});
