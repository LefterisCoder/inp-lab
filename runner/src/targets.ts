import type { Scenario } from './scenarios.ts';
import type { AllowedTarget } from './url-guard.ts';

/** What a run measures: either a page this project hosts, or a user-supplied URL. */
export interface FixtureTarget {
  readonly kind: 'fixture';
  readonly scenario: Scenario;
}

export interface UrlTarget {
  readonly kind: 'url';
  readonly validated: AllowedTarget;
  /** The element to interact with, or null to scan the page and pick the slowest. */
  readonly selector: string | null;
  readonly settleMs: number;
  readonly quietMs: number;
}

export type Target = FixtureTarget | UrlTarget;

/** Defaults for an unknown page: a little longer than the fixtures, which we control. */
export const URL_SETTLE_MS = 1000;
export const URL_QUIET_MS = 2000;

export function urlTarget(validated: AllowedTarget, selector: string | null): UrlTarget {
  return { kind: 'url', validated, selector, settleMs: URL_SETTLE_MS, quietMs: URL_QUIET_MS };
}

export function fixtureTarget(scenario: Scenario): FixtureTarget {
  return { kind: 'fixture', scenario };
}

export function targetName(target: Target): string {
  return target.kind === 'fixture' ? target.scenario.name : target.validated.hostname;
}

export function targetTitle(target: Target): string {
  return target.kind === 'fixture' ? target.scenario.title : target.validated.url;
}

/** Null only for a URL target that is being scanned. */
export function targetSelector(target: Target): string | null {
  return target.kind === 'fixture' ? target.scenario.interaction.selector : target.selector;
}

/** True when the run has to work out for itself what is worth tapping. */
export function isScan(target: Target): boolean {
  return target.kind === 'url' && target.selector === null;
}

export function targetInteraction(target: Target): string {
  if (target.kind === 'fixture') return target.scenario.interaction.label;
  return target.selector === null ? 'the slowest element found on the page' : `tap ${target.selector}`;
}

export function targetSettleMs(target: Target): number {
  return target.kind === 'fixture' ? target.scenario.settleMs : target.settleMs;
}

export function targetQuietMs(target: Target): number {
  return target.kind === 'fixture' ? target.scenario.quietMs : target.quietMs;
}

/** Fixtures are served from the local fixture server; a URL target navigates to itself. */
export function targetHref(target: Target, fixtureOrigin: string): string {
  return target.kind === 'fixture'
    ? new URL(target.scenario.path, fixtureOrigin).href
    : target.validated.url;
}
