// Deliberately slow menu handler. The work is iteration-based, not wall-clock based,
// so CPU throttling actually changes the measured latency.
function sortLargeList(size) {
  const values = new Array(size);
  for (let i = 0; i < size; i++) {
    values[i] = Math.sin(i) * 10000;
  }
  values.sort((a, b) => a - b);
  return values[0];
}

function readLayoutRepeatedly(node, times) {
  let total = 0;
  for (let i = 0; i < times; i++) {
    node.style.paddingTop = `${i % 3}px`;
    total += node.getBoundingClientRect().height; // forced synchronous layout
  }
  node.style.paddingTop = '';
  return total;
}

function openMenu() {
  const button = document.getElementById('menu-toggle');
  const menu = document.getElementById('menu');

  sortLargeList(120000);
  readLayoutRepeatedly(document.body, 40);

  const expanded = button.getAttribute('aria-expanded') === 'true';
  button.setAttribute('aria-expanded', String(!expanded));
  menu.hidden = expanded;

  // Unsized banner inserted above the article: shifts content down immediately.
  if (!expanded && !document.getElementById('promo')) {
    const promo = document.createElement('div');
    promo.id = 'promo';
    promo.className = 'banner';
    promo.textContent = 'Free delivery this week';
    document.querySelector('article').before(promo);
  }
}

document.getElementById('menu-toggle').addEventListener('click', openMenu);
