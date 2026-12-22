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

export const THROTTLING_PROFILES: readonly ThrottlingProfile[] = [
  {
    name: 'mobile-slow-4g',
    description: "Lighthouse's mobile preset: 4x CPU slowdown and slow 4G.",
    cpuRate: 4,
    network: { downloadKbps: 1638.4, uploadKbps: 768, latencyMs: 150 },
    device: MOBILE_DEVICE,
  },
  {
    name: 'mobile-cpu-only',
    description: '4x CPU slowdown with no network shaping, for comparing handler cost.',
    cpuRate: 4,
    network: null,
    device: MOBILE_DEVICE,
  },
  {
    name: 'none',
    description: 'No throttling: a desktop baseline, far faster than real phones.',
    cpuRate: 1,
    network: null,
    device: {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      hasTouch: true,
      isMobile: false,
    },
  },
];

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
