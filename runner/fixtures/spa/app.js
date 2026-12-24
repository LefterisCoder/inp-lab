// A small router. Changing route is the heaviest thing this app does, which is exactly
// what a scan should notice.
function work(iterations) {
  let total = 0;
  for (let i = 0; i < iterations; i++) total += Math.sqrt(i);
  return total;
}

function render(route) {
  work(route === '/spa/results' ? 9000000 : 2000000);
  const view = document.getElementById('view');
  view.innerHTML = '<p>Route: ' + route + '</p><p>Some content for this route.</p>';

  if (route === '/spa/results') {
    const banner = document.createElement('div');
    banner.className = 'banner';
    banner.textContent = 'Results loaded, pushing the list down';
    view.prepend(banner);
  }
}

for (const link of document.querySelectorAll('nav a[href^="/spa/"]')) {
  link.addEventListener('click', (event) => {
    event.preventDefault();
    history.pushState({}, '', link.getAttribute('href'));
    render(link.getAttribute('href'));
  });
}

document.getElementById('filter').addEventListener('click', () => work(2000000));
