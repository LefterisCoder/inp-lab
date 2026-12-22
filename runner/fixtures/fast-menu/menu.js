// The same interaction done well: one class toggle, no layout thrash, no insertion.
function openMenu() {
  const button = document.getElementById('menu-toggle');
  const menu = document.getElementById('menu');
  const expanded = button.getAttribute('aria-expanded') === 'true';
  button.setAttribute('aria-expanded', String(!expanded));
  menu.classList.toggle('open', !expanded);
}

document.getElementById('menu-toggle').addEventListener('click', openMenu);
