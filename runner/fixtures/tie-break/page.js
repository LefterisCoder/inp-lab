// Identical cost on both handlers, so latency alone cannot separate them.
function work() {
  let total = 0;
  for (let i = 0; i < 200000; i++) total += Math.sqrt(i);
  return total;
}

document.getElementById('quiet').addEventListener('click', work);

document.getElementById('shifts').addEventListener('click', () => {
  work();
  if (document.getElementById('promo')) return;
  const promo = document.createElement('div');
  promo.id = 'promo';
  promo.className = 'banner';
  promo.textContent = 'Inserted above the article, pushing it down';
  document.getElementById('body').before(promo);
});
