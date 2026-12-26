import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { INP_FACTS } from './inp-facts';

/** Long enough to read the longest fact twice. */
const SHOW_MS = 7_000;

/**
 * Short facts about INP that slide past while a run is measuring.
 *
 * The track is an ordinary scroller that snaps to its cards, so swiping is the browser's own.
 * It holds still while someone points at it or reads it by keyboard, and stops for good once
 * they move it themselves. Whoever asked for less motion starts with it paused.
 */
@Component({
  selector: 'app-inp-facts',
  imports: [RouterLink],
  templateUrl: './inp-facts.component.html',
  styleUrl: './inp-facts.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InpFacts {
  private readonly track = viewChild.required<ElementRef<HTMLElement>>('track');

  protected readonly facts = INP_FACTS;
  protected readonly index = signal(0);
  protected readonly playing = signal(true);
  /** Someone is reading, so it waits without having been told to stop. */
  protected readonly held = signal(false);

  private settling: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) this.playing.set(false);
      const timer = setInterval(() => {
        if (this.playing() && !this.held() && !document.hidden) this.show(this.index() + 1);
      }, SHOW_MS);
      destroyed.onDestroy(() => {
        clearInterval(timer);
        clearTimeout(this.settling);
      });
    });
  }

  protected move(by: number): void {
    this.playing.set(false);
    this.show(this.index() + by);
  }

  /** A finger reports entering and never leaves, so only a mouse can hold it by pointing. */
  protected pointAt(event: PointerEvent): void {
    if (event.pointerType === 'mouse') this.held.set(true);
  }

  /** Catches up with a swipe once it has come to rest, not with every card it passes. */
  protected scrolled(): void {
    clearTimeout(this.settling);
    this.settling = setTimeout(() => {
      const { scrollLeft, clientWidth } = this.track().nativeElement;
      if (clientWidth > 0) this.index.set(Math.round(scrollLeft / clientWidth));
    }, 120);
  }

  private show(index: number): void {
    const next = (index + this.facts.length) % this.facts.length;
    const track = this.track().nativeElement;
    // From the last to the first it jumps, rather than racing back past all the others.
    const near = Math.abs(next - this.index()) === 1;
    this.index.set(next);
    track.scrollTo({ left: next * track.clientWidth, behavior: near ? 'smooth' : 'instant' });
  }
}
