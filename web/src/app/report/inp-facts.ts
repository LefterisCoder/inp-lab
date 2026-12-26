import { ICONS } from '../icons';

/**
 * Shown while a run is measuring. These are facts about INP, the field metric — not about
 * the number this lab produces, which the footer of every page says is something else.
 */
export interface InpFact {
  readonly icon: string;
  readonly heading: string;
  readonly body: string;
}

export const INP_FACTS: readonly InpFact[] = [
  {
    icon: ICONS.tap,
    heading: 'It starts with a tap',
    body: 'INP times how long you wait from a tap until something changes on the screen.',
  },
  {
    icon: ICONS.clock,
    heading: 'Aim for 200 ms or less',
    body: 'That is a fifth of a second, and counts as good. Over 500 ms counts as poor.',
  },
  {
    icon: ICONS.scroll,
    heading: 'Scrolling is free',
    body: 'Only taps, clicks and key presses count. Scroll as much as you like.',
  },
  {
    icon: ICONS.snail,
    heading: 'One slow tap can spoil it',
    body: 'INP is not an average. A visit is judged by one of its slowest taps.',
  },
  {
    icon: ICONS.parts,
    heading: 'Every tap has three parts',
    body: 'Waiting to start, running the page’s code, then painting the change.',
  },
  {
    icon: ICONS.screen,
    heading: 'Show something right away',
    body: 'Even a small spinner helps. INP stops counting as soon as the screen changes.',
  },
  {
    icon: ICONS.phone,
    heading: 'Old phones feel it most',
    body: 'The same tap can take an old phone ten times as long as a new one.',
  },
  {
    icon: ICONS.load,
    heading: 'Loading fast is not enough',
    body: 'People spend 90% of their time on a page after it has loaded. That is when they tap.',
  },
  {
    icon: ICONS.people,
    heading: 'Real visitors decide the score',
    body: 'For a good score, 75 of every 100 visits have to be quick enough.',
  },
  {
    icon: ICONS.calendar,
    heading: 'Good things take a month',
    body: 'Google looks at the last 28 days, so a fix needs a little time to show.',
  },
];
