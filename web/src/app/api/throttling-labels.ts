/** The phones and connections a run can pretend to have, in words for the person choosing. */
export interface Choice {
  readonly label: string;
  readonly hint: string;
}

export const PHONES = {
  old: {
    label: 'Old phone',
    example: 'Nokia G21',
    hint: 'About 10 times slower than our computer.',
  },
  everyday: {
    label: 'Everyday phone',
    example: 'Galaxy A16',
    hint: 'About 4 times slower than our computer.',
  },
  new: {
    label: 'New phone',
    example: 'iPhone 18 Pro',
    hint: 'About as fast as our computer, so we do not slow it down.',
  },
  desktop: {
    label: 'Desktop computer',
    example: null,
    hint: 'A fast computer with a big screen. We do not slow it down.',
  },
} satisfies Record<string, Choice & { example: string | null }>;

export const CONNECTIONS = {
  slow4g: { label: 'Slow 4G', hint: 'A weak signal, on a train or in a crowd.' },
  good4g: { label: 'Good 4G', hint: 'Outside, with a good signal.' },
  wifi: { label: 'Fast Wi-Fi', hint: 'At home. We do not slow it down.' },
} satisfies Record<string, Choice>;

export type Phone = keyof typeof PHONES;
export type Connection = keyof typeof CONNECTIONS;

/** What the API calls each pair. */
export const PROFILES: Record<Phone, Record<Connection, string>> = {
  old: { slow4g: 'old-phone-slow-4g', good4g: 'old-phone-good-4g', wifi: 'old-phone-wifi' },
  everyday: { slow4g: 'mobile-slow-4g', good4g: 'mobile-good-4g', wifi: 'mobile-cpu-only' },
  new: { slow4g: 'new-phone-slow-4g', good4g: 'new-phone-good-4g', wifi: 'new-phone-wifi' },
  desktop: { slow4g: 'desktop-slow-4g', good4g: 'desktop-good-4g', wifi: 'none' },
};

/** A profile missing above is shown under its own name. */
export function throttlingLabel(name: string): string {
  for (const phone of Object.keys(PHONES) as Phone[]) {
    for (const connection of Object.keys(CONNECTIONS) as Connection[]) {
      if (PROFILES[phone][connection] === name) {
        return `${PHONES[phone].label} on ${CONNECTIONS[connection].label.replace(/^[SGF]/, (c) => c.toLowerCase())}`;
      }
    }
  }
  return name;
}
