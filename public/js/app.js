document.querySelectorAll('form[data-confirm]').forEach(form => form.addEventListener('submit', e => {
  if (!window.confirm(form.dataset.confirm)) e.preventDefault();
}));

// Portal sidebar active link & collapse
(() => {
  const shell = document.getElementById('portal-shell');
  const collapseBtn = document.getElementById('sidebar-collapse-btn');
  const shortcutInput = document.getElementById('sidebar-shortcut-input');
  const navLinks = Array.from(document.querySelectorAll('#portal-nav a[data-nav]'));

  const path = window.location.pathname;
  let best = null;
  for (const a of navLinks) {
    const href = a.getAttribute('href');
    if (!href) continue;
    if (path === href || (href !== '/' && href.length > 1 && path.startsWith(href))) {
      if (!best || href.length > best.getAttribute('href').length) best = a;
    }
  }
  if (best) best.classList.add('is-current');

  if (collapseBtn && shell) {
    collapseBtn.addEventListener('click', () => {
      shell.classList.toggle('is-collapsed');
      collapseBtn.innerHTML = shell.classList.contains('is-collapsed') ? '&raquo;' : '&laquo;';
    });
  }

  if (shortcutInput) {
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        shortcutInput.focus();
      }
    });
    shortcutInput.addEventListener('input', () => {
      const q = shortcutInput.value.trim().toLowerCase();
      navLinks.forEach((a) => {
        const text = a.textContent.toLowerCase();
        a.style.display = !q || text.includes(q) ? '' : 'none';
      });
    });
  }

  // Reservations tab filter (All / Check-Ins / Check-Outs)
  const filterTabs = document.querySelectorAll('[data-res-filter]');
  const resRows = document.querySelectorAll('[data-res-row]');
  if (filterTabs.length && resRows.length) {
    filterTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        filterTabs.forEach((t) => t.classList.remove('is-active'));
        tab.classList.add('is-active');
        const mode = tab.dataset.resFilter;
        resRows.forEach((row) => {
          const st = row.dataset.resStatus || '';
          if (mode === 'all') row.style.display = '';
          else if (mode === 'checkins') row.style.display = ['PENDING', 'CONFIRMED', 'CHECKED_IN'].includes(st) ? '' : 'none';
          else if (mode === 'checkouts') row.style.display = ['CHECKED_IN', 'CHECKED_OUT'].includes(st) ? '' : 'none';
        });
      });
    });
  }
})();
