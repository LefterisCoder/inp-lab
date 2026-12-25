import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** The page's parts, in order; each id is also the anchor other pages link to. */
const SECTIONS = [
  { id: 'what', title: 'What INP is' },
  { id: 'score', title: 'What a good score is' },
  { id: 'parts', title: 'What happens in one tap' },
  { id: 'visit', title: 'From many taps to one score' },
  { id: 'why', title: 'Why it matters' },
  { id: 'measure', title: 'How to find your INP' },
  { id: 'improve', title: 'How to make it better' },
  { id: 'spa', title: 'Single-page apps' },
  { id: 'myths', title: 'Common mistakes' },
  { id: 'words', title: 'Words you will meet' },
  { id: 'sources', title: 'Where this comes from' },
] as const;

const SHOW_FIRST = `button.addEventListener('click', () => {
  showMenu();                      // what the visitor is waiting for

  requestAnimationFrame(() => {    // everything else, after the next paint
    setTimeout(() => {
      saveChoice();
      sendAnalytics();
    });
  });
});`;

const BREAK_UP = `async function updateAll(items) {
  for (const item of items) {
    update(item);
    await pause();                 // lets a waiting tap go first
  }
}

// Not every browser has scheduler.yield() yet.
const pause = () =>
  globalThis.scheduler?.yield?.() ?? new Promise((go) => setTimeout(go));`;

/**
 * Everything a visitor may want to know about INP, the field metric. It is dated and names its
 * sources because parts of it change: see `sources` in the template before editing a figure.
 */
@Component({
  selector: 'app-inp-page',
  imports: [RouterLink],
  templateUrl: './inp-page.html',
  styleUrl: './inp-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InpPage {
  protected readonly sections = SECTIONS;
  // Kept out of the template, where braces would be read as Angular syntax.
  protected readonly showFirst = SHOW_FIRST;
  protected readonly breakUp = BREAK_UP;
}
