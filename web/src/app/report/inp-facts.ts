/**
 * Shown while a run is measuring. These are facts about INP, the field metric — not about
 * the number this lab produces, which is why every screen that shows them also says the
 * two are different.
 */
export interface InpFact {
  readonly heading: string;
  readonly body: string;
}

export const INP_FACTS: readonly InpFact[] = [
  {
    heading: 'INP replaced First Input Delay',
    body: 'It became a Core Web Vital in March 2024. FID only timed the wait before the first handler ran, so a page could score well while every interaction after the first felt slow.',
  },
  {
    heading: 'It times the whole interaction',
    body: 'From the tap until the next frame is painted: the input delay, the handlers, and the rendering afterwards. A fast handler still scores badly if the frame never arrives.',
  },
  {
    heading: '200 ms is the target',
    body: 'At or under 200 ms is good, 200 to 500 ms needs work, and over 500 ms is poor — judged at the 75th percentile of real visits, not the average.',
  },
  {
    heading: 'It reports your worst interaction, roughly',
    body: 'Not the average. INP takes the longest interaction on the page, discounting about one outlier for every fifty interactions, so a single bad menu can define the score.',
  },
  {
    heading: 'Only taps, clicks and key presses count',
    body: 'Scrolling and hovering are excluded. Scrolling has its own smoothness problems, but it never contributes to INP.',
  },
  {
    heading: 'INP comes from real visits',
    body: 'It is a field metric, gathered from real devices over a page’s whole lifetime. A lab cannot produce INP — only an estimate of one scripted interaction, which is what this tool reports.',
  },
  {
    heading: 'Long tasks are the usual culprit',
    body: 'Work that blocks the main thread for more than 50 ms delays every pending interaction. Breaking it up, or moving it off the main thread, is usually what fixes a bad score.',
  },
  {
    heading: 'A slow phone is the honest test',
    body: 'Most real traffic runs on hardware several times slower than a developer laptop, which is why this run throttles the CPU fourfold before timing anything.',
  },
];
