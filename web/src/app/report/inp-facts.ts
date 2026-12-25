/**
 * Shown while a run is measuring. These are facts about INP, the field metric — not about
 * the number this lab produces, which the footer of every page says is something else.
 */
export interface InpFact {
  readonly heading: string;
  readonly body: string;
}

export const INP_FACTS: readonly InpFact[] = [
  {
    heading: 'Only taps, clicks and key presses count',
    body: 'Scrolling and hovering are left out of INP.',
  },
  {
    heading: 'Aim for 200 ms or less',
    body: 'That counts as good. Anything over 500 ms counts as poor.',
  },
  {
    heading: 'One slow tap can set the score',
    body: 'INP looks at the whole visit and reports one of its slowest interactions.',
  },
  {
    heading: 'Every tap has three parts',
    body: 'Waiting to start, running your code, then painting the change on screen.',
  },
];
