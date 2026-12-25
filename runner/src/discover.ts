/** One thing on the page worth tapping. */
export interface Candidate {
  /** A selector that finds this element again on a fresh load. */
  readonly selector: string;
  /** What a person would call it: its accessible name, or its text. */
  readonly label: string;
  readonly tag: string;
  readonly inViewport: boolean;
  /** A same-origin link, which in a single-page app is usually a route change. */
  readonly sameOriginLink: boolean;
}

/** Nothing good comes of tapping more than this; real pages offer about five. */
export const MAX_CANDIDATES = 10;

/**
 * Same-origin links are worth trying, because in a single-page app they are route
 * changes rather than page loads. A content site has dozens of them though, so they are
 * capped to leave room for the buttons.
 */
export const MAX_SAME_ORIGIN_LINKS = 5;

/**
 * Finds the interactive elements on a page, best first, running in the page itself: it is
 * serialised into the browser, so nothing outside it exists there. Which of them are worth
 * a place in the scan is the caller's to decide.
 *
 * Links to another site are skipped: tapping one measures a page load rather than an
 * interaction. Same-origin links are kept, because a single-page app routes them in the
 * browser and the resulting route change is a real interaction — often the slowest one on
 * the page. Whether a link actually reloaded the document is decided after the tap, not
 * guessed from its href.
 */
export function findCandidates(): Candidate[] {
  const SELECTOR = [
    'button',
    '[role=button]',
    '[role=tab]',
    '[role=switch]',
    '[role=menuitem]',
    'summary',
    'select',
    'input:not([type=hidden]):not([type=file])',
    'textarea',
    '[onclick]',
    '[aria-expanded]',
    '[aria-haspopup]',
    'label[for]',
    'a[href]',
  ].join(',');

  const isVisible = (element: Element): boolean => {
    const rect = element.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
  };

  /** Definitely leaves: another origin, another tab, a download, or a non-web scheme. */
  const leavesTheSite = (element: Element): boolean => {
    if (element.tagName !== 'A') return false;
    if (element.hasAttribute('download')) return true;
    if (element.getAttribute('target') === '_blank') return true;

    const href = element.getAttribute('href');
    if (href === null || href === '' || href.startsWith('#')) return false;
    if (/^(mailto|tel|javascript|sms):/i.test(href)) return true;
    try {
      return new URL(href, location.href).origin !== location.origin;
    } catch {
      return true;
    }
  };

  /** A same-origin link to somewhere else, which a router may well handle in the browser. */
  const isSameOriginLink = (element: Element): boolean => {
    if (element.tagName !== 'A') return false;
    const href = element.getAttribute('href');
    if (href === null || href === '' || href.startsWith('#')) return false;
    try {
      const target = new URL(href, location.href);
      return target.origin === location.origin && target.href.split('#')[0] !== location.href.split('#')[0];
    } catch {
      return false;
    }
  };

  const isDisabled = (element: Element): boolean =>
    element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true';

  const labelOf = (element: Element): string => {
    const candidates = [
      element.getAttribute('aria-label'),
      element.getAttribute('title'),
      element.getAttribute('alt'),
      element.getAttribute('placeholder'),
      (element as HTMLElement).innerText,
      element.textContent,
      element.getAttribute('name'),
    ];
    for (const value of candidates) {
      const text = value?.replace(/\s+/g, ' ').trim();
      if (text) return text.slice(0, 60);
    }
    return element.tagName.toLowerCase();
  };

  const matchesOnce = (selector: string): boolean =>
    document.querySelectorAll(selector).length === 1;

  /** Frameworks number the ids they generate, and the next load may count differently. */
  const stableId = (element: Element): string | null => {
    const id = element.getAttribute('id');
    return id && /^[A-Za-z][A-Za-z_-]*$/.test(id) && matchesOnce(`#${id}`) ? `#${id}` : null;
  };

  /** Prefers an id, then a short path, so the element is findable after a reload. */
  const selectorOf = (element: Element): string | null => {
    const parts: string[] = [];
    let node: Element | null = element;
    while (node && node !== document.body) {
      const id = stableId(node);
      if (id !== null) return [id, ...parts].join(' > ');

      const parent: Element | null = node.parentElement;
      if (!parent) return null;
      const siblings = [...parent.children].filter((child) => child.tagName === node!.tagName);
      const tag = CSS.escape(node.tagName.toLowerCase());
      parts.unshift(siblings.length === 1 ? tag : `${tag}:nth-of-type(${siblings.indexOf(node) + 1})`);

      // Longer only when a short path is not enough to tell the element apart.
      if (parts.length >= 5 && matchesOnce(parts.join(' > '))) return parts.join(' > ');
      node = parent;
    }
    const selector = ['body', ...parts].join(' > ');
    return matchesOnce(selector) ? selector : null;
  };

  const found: Candidate[] = [];
  const seen = new Set<string>();

  for (const element of document.querySelectorAll(SELECTOR)) {
    if (!isVisible(element) || isDisabled(element) || leavesTheSite(element)) continue;

    const selector = selectorOf(element);
    if (selector === null || seen.has(selector)) continue;
    seen.add(selector);

    const rect = element.getBoundingClientRect();
    found.push({
      selector,
      label: labelOf(element),
      tag: element.tagName.toLowerCase(),
      inViewport: rect.top < innerHeight && rect.bottom > 0,
      sameOriginLink: isSameOriginLink(element),
    });
  }

  // Buttons and controls first, then route links, and within each what a visitor can see.
  const rank = (candidate: Candidate) =>
    Number(candidate.sameOriginLink) * 2 + Number(!candidate.inViewport);
  found.sort((a, b) => rank(a) - rank(b));

  return found;
}
