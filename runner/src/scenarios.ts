/**
 * The runner accepts scenario names, never URLs. Milestone 1 only replays pages this
 * project hosts itself, so there is no user-supplied address to validate yet; accepting
 * arbitrary URLs needs SSRF protection that is deliberately out of scope here.
 */
export interface Scenario {
  readonly name: string;
  readonly title: string;
  readonly expectation: string;
  /** Path served by the fixture server. */
  readonly path: string;
  readonly interaction: {
    readonly kind: 'tap';
    readonly selector: string;
    readonly label: string;
  };
  /** Settle time after load before interacting. */
  readonly settleMs: number;
  /** Quiet time after interacting, long enough for late shifts to land. */
  readonly quietMs: number;
}

export const SCENARIOS: readonly Scenario[] = [
  {
    name: 'slow-menu',
    title: 'Menu with an expensive click handler',
    expectation: 'High latency blamed on menu.js, plus a shift the metric excludes.',
    path: '/slow-menu/',
    interaction: { kind: 'tap', selector: '#menu-toggle', label: 'tap the menu button' },
    settleMs: 400,
    quietMs: 1500,
  },
  {
    name: 'fast-menu',
    title: 'The same menu done well',
    expectation: 'Control: low latency, no layout shift.',
    path: '/fast-menu/',
    interaction: { kind: 'tap', selector: '#menu-toggle', label: 'tap the menu button' },
    settleMs: 400,
    quietMs: 1500,
  },
  {
    name: 'late-shift',
    title: 'Menu followed by a late advert',
    expectation: 'Low latency, but a banner lands after the input window and counts as CLS.',
    path: '/late-shift/',
    interaction: { kind: 'tap', selector: '#menu-toggle', label: 'tap the menu button' },
    settleMs: 400,
    quietMs: 1800,
  },
];

export const SCENARIO_NAMES = SCENARIOS.map((scenario) => scenario.name);

export function findScenario(name: string): Scenario {
  const scenario = SCENARIOS.find((candidate) => candidate.name === name);
  if (!scenario) {
    throw new Error(`Unknown scenario "${name}". Available: ${SCENARIO_NAMES.join(', ')}`);
  }
  return scenario;
}
