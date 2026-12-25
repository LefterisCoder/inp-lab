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

/** Line drawings on a 24 by 24 grid, in the stroke of the app's other icons. */
const ICONS = {
  tap: 'M9 11V5a2 2 0 0 1 4 0v5l5 1.5a2.5 2.5 0 0 1 1.8 2.9l-.9 4.2A3 3 0 0 1 16 21h-4a4 4 0 0 1-3-1.4L4.6 15a1.8 1.8 0 0 1 2.6-2.5L9 14',
  mouse: 'M12 2a7 7 0 0 1 7 7v6a7 7 0 0 1-14 0V9a7 7 0 0 1 7-7zM12 6v4',
  keyboard:
    'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 15h8',
  video: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM10 9l5 3-5 3z',
  scroll: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4',
  pointer: 'M5 3l14 8-6 2-3 6z',
  zoom: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M16 16l4 4M11 8v6M8 11h6',
  load: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  people:
    'M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 4a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7M22 20v-1a4 4 0 0 0-3-3.8M16 4.2a3.5 3.5 0 0 1 0 6.6',
  flask: 'M9 3h6M10 3v6l-5.5 9a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9V3M7.5 15h9',
  wait: 'M6 3h12M6 21h12M7 3v3.5L12 12l5-5.5V3M7 21v-3.5L12 12l5 5.5V21',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5',
  screen: 'M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 21h8M12 16v5',
};

const COUNTS = [
  { icon: ICONS.tap, text: 'Taps on a touchscreen' },
  { icon: ICONS.mouse, text: 'Mouse clicks' },
  { icon: ICONS.keyboard, text: 'Key presses, on a real or on-screen keyboard' },
  { icon: ICONS.video, text: 'All of these inside embedded frames too, such as a video player' },
];

const DOES_NOT_COUNT = [
  { icon: ICONS.scroll, text: 'Scrolling' },
  { icon: ICONS.pointer, text: 'Moving the mouse over something' },
  { icon: ICONS.zoom, text: 'Zooming' },
  { icon: ICONS.load, text: 'How long the page took to load' },
];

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

  protected readonly icons = ICONS;
  protected readonly counts = COUNTS;
  protected readonly doesNotCount = DOES_NOT_COUNT;
  /** Twenty visits, of which fifteen make the 75 in 100. */
  protected readonly visits = Array.from({ length: 20 }, (_unused, index) => index);
  /** Ten taps in one visit, in milliseconds. */
  protected readonly taps = [50, 60, 45, 55, 50, 700, 40, 60, 50, 55];
}
