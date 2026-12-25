/**
 * Whether a tap at the middle of this element would land on it, running in the page itself.
 * Scrolls only when the element is off screen, which the tap would do as well.
 */
export function isReachable(element: Element): boolean {
  const middle = () => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  };
  const { x, y } = middle();
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  }
  const point = middle();
  return element.contains(document.elementFromPoint(point.x, point.y));
}

/**
 * Hides cookie and consent dialogs, running in the page itself. Returns whether it hid any.
 *
 * Hidden rather than answered: pressing "accept" would give consent nobody gave. Only what
 * says it is about cookies or consent goes, so a page's own overlays stay as a visitor
 * would meet them.
 */
export function hideConsentDialogs(): boolean {
  const NAMED = /cookie|consent|gdpr|onetrust|usercentrics|didomi|sp_message|cmp-?(box|container|ui)/i;
  const hide = (element: Element) =>
    (element as HTMLElement).style.setProperty('display', 'none', 'important');
  const isShown = (element: Element) => element.getClientRects().length > 0;
  const isFixed = (element: Element) => getComputedStyle(element).position === 'fixed';
  const name = (element: Element) =>
    ['id', 'class', 'title', 'aria-label', 'src'].map((key) => element.getAttribute(key) ?? '').join(' ');

  // A menu that merely links to the cookie policy has plenty else to say.
  const readsLikeConsent = (element: Element) => {
    const text = (element as HTMLElement).innerText ?? '';
    return /cookie/i.test(text) && element.querySelector('button, [role=button]') !== null
      && element.querySelector('nav') === null && text.length < 5000;
  };

  let hidden = false;
  for (const element of document.querySelectorAll('body *')) {
    const isDialog = element.tagName === 'DIALOG' && element.hasAttribute('open');
    // A widget may keep its fixed box inside a shadow root, leaving only its host to see.
    const isWidget = element.parentElement === document.body && element.matches('div, aside, :not(:defined)');
    const floats = isDialog || isFixed(element);
    if (!floats && !(isWidget && NAMED.test(name(element)) && element.querySelector('main') === null)) continue;
    if (floats && !isShown(element)) continue;

    const frame = element.tagName === 'IFRAME' ? element : element.querySelector('iframe');
    const isConsent =
      NAMED.test(name(element)) || (frame !== null && NAMED.test(name(frame))) || readsLikeConsent(element);
    if (!isConsent) continue;

    // An open modal makes the rest of the page inert even when it is not displayed.
    if (isDialog) (element as HTMLDialogElement).close();
    hide(element);
    hidden = true;
  }
  if (!hidden) return false;

  // What such a dialog leaves behind: a bare backdrop, and a page that will not scroll.
  for (const element of document.querySelectorAll('body *')) {
    const rect = element.getBoundingClientRect();
    const fillsScreen = rect.width >= innerWidth && rect.height >= innerHeight;
    if (fillsScreen && element.childElementCount === 0 && !element.textContent?.trim() && isFixed(element)) {
      hide(element);
    }
  }
  for (const root of [document.documentElement, document.body]) {
    const style = getComputedStyle(root);
    if (style.overflowY === 'hidden') root.style.setProperty('overflow', 'visible', 'important');
    if (style.position === 'fixed') root.style.setProperty('position', 'static', 'important');
    if (style.pointerEvents === 'none') root.style.setProperty('pointer-events', 'auto', 'important');
  }
  return true;
}
