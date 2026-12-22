// Fast handler, but a late-arriving banner. The insertion lands well after the 500ms
// window in which layout shifts are attributed to recent input, so it counts toward CLS.
const LATE_BANNER_DELAY_MS = 800;

function showLateBanner() {
  if (document.getElementById('promo')) return;
  const promo = document.createElement('div');
  promo.id = 'promo';
  promo.className = 'banner';
  promo.textContent = 'Late advert loaded and pushed the article down';
  document.querySelector('article').before(promo);
}

function openMenu() {
  const button = document.getElementById('menu-toggle');
  const menu = document.getElementById('menu');
  const expanded = button.getAttribute('aria-expanded') === 'true';
  button.setAttribute('aria-expanded', String(!expanded));
  menu.hidden = expanded;
  setTimeout(showLateBanner, LATE_BANNER_DELAY_MS);
}

document.getElementById('menu-toggle').addEventListener('click', openMenu);
