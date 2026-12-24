// Two cheap handlers and one expensive one, so a scan has something to tell apart.
function toggleMenu() {
  const menu = document.getElementById('menu');
  menu.hidden = !menu.hidden;
}

function sortLargeList(size) {
  const values = new Array(size);
  for (let i = 0; i < size; i++) {
    values[i] = Math.sin(i) * 10000;
  }
  values.sort((a, b) => a - b);
  return values[0];
}

function expensiveHandler() {
  sortLargeList(140000);
  toggleMenu();
}

document.getElementById('cheap-one').addEventListener('click', toggleMenu);
document.getElementById('cheap-two').addEventListener('click', toggleMenu);
document.getElementById('expensive').addEventListener('click', expensiveHandler);
