export interface NetworkConditions {
  readonly downloadKbps: number;
  readonly uploadKbps: number;
  readonly latencyMs: number;
}

export interface DeviceProfile {
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
  readonly hasTouch: boolean;
  readonly isMobile: boolean;
}

export interface ThrottlingProfile {
  readonly name: string;
  readonly description: string;
  readonly cpuRate: number;
  readonly network: NetworkConditions | null;
  readonly device: DeviceProfile;
}

const MOBILE_DEVICE: DeviceProfile = {
  width: 412,
  height: 823,
  deviceScaleFactor: 1.75,
  hasTouch: true,
  isMobile: true,
};

const DESKTOP_DEVICE: DeviceProfile = {
  width: 1280,
  height: 800,
  deviceScaleFactor: 1,
  hasTouch: true,
  isMobile: false,
};

/** Slow 4G is Lighthouse's mobile preset; good 4G is what Chrome's DevTools call "Fast 4G". */
const SLOW_4G: NetworkConditions = { downloadKbps: 1638.4, uploadKbps: 768, latencyMs: 150 };
const GOOD_4G: NetworkConditions = { downloadKbps: 8100, uploadKbps: 1350, latencyMs: 165 };

/**
 * Every phone on every connection. Three names predate the others and are kept, because
 * stored runs carry them.
 *
 * The example phones compare Geekbench 6 single-core scores with an Apple M4 divided by the
 * slowdown: about 3750, 940 and 375 against 4735, 975 and 378.
 * shortcut: the slowdown is relative to the worker's own CPU, so on a slower host every
 * profile is slower than its example; scale cpuRate by a host benchmark before deploying.
 */
export const THROTTLING_PROFILES: readonly ThrottlingProfile[] = [
  ...onEveryConnection('a Nokia G21 (10x CPU slowdown)', 10, MOBILE_DEVICE, [
    'old-phone-slow-4g',
    'old-phone-good-4g',
    'old-phone-wifi',
  ]),
  ...onEveryConnection('a Samsung Galaxy A16 (4x CPU slowdown)', 4, MOBILE_DEVICE, [
    'mobile-slow-4g',
    'mobile-good-4g',
    'mobile-cpu-only',
  ]),
  ...onEveryConnection('an iPhone 18 Pro (no CPU slowdown)', 1, MOBILE_DEVICE, [
    'new-phone-slow-4g',
    'new-phone-good-4g',
    'new-phone-wifi',
  ]),
  ...onEveryConnection('a fast desktop computer (no CPU slowdown)', 1, DESKTOP_DEVICE, [
    'desktop-slow-4g',
    'desktop-good-4g',
    'none',
  ]),
];

function onEveryConnection(
  like: string,
  cpuRate: number,
  device: DeviceProfile,
  [slow4g, good4g, wifi]: readonly [string, string, string],
): ThrottlingProfile[] {
  const profile = (name: string, connection: string, network: NetworkConditions | null) => ({
    name,
    description: `About as fast as ${like}, on ${connection}.`,
    cpuRate,
    network,
    device,
  });
  return [
    profile(slow4g, 'slow 4G', SLOW_4G),
    profile(good4g, 'good 4G', GOOD_4G),
    profile(wifi, 'fast Wi-Fi', null),
  ];
}

export const THROTTLING_NAMES = THROTTLING_PROFILES.map((profile) => profile.name);

export function findThrottling(name: string): ThrottlingProfile {
  const profile = THROTTLING_PROFILES.find((candidate) => candidate.name === name);
  if (!profile) {
    throw new Error(`Unknown throttling profile "${name}". Available: ${THROTTLING_NAMES.join(', ')}`);
  }
  return profile;
}

/** CDP wants bytes per second; our profiles are stated in kilobits per second. */
export function kbpsToBytesPerSecond(kbps: number): number {
  return (kbps * 1000) / 8;
}
