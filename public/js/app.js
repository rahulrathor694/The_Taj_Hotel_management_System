document.querySelectorAll('form[data-confirm]').forEach(form => form.addEventListener('submit', e => {
  if (!window.confirm(form.dataset.confirm)) e.preventDefault();
}));

// Chatbot widget
const box = document.getElementById('chat-box');
const log = document.getElementById('chat-log');
const chatForm = document.getElementById('chat-form');
const say = (text, mine) => {
  const p = document.createElement('p');
  p.textContent = text;
  if (mine) p.className = 'me';
  log.appendChild(p);
  log.scrollTop = log.scrollHeight;
};
document.getElementById('chat-toggle')?.addEventListener('click', () => {
  box.classList.toggle('d-none');
  if (!log.children.length) say('Namaste! Ask about rooms, prices, timings or cancellation.');
});
chatForm?.addEventListener('submit', async e => {
  e.preventDefault();
  const input = document.getElementById('chat-input');
  const message = input.value.trim();
  if (!message) return;
  say(message, true);
  input.value = '';
  try {
    const res = await fetch(chatForm.dataset.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': document.querySelector('[name=_csrf]').value
      },
      body: JSON.stringify({ message })
    });
    if (!res.ok) throw new Error();
    say((await res.json()).reply);
  } catch {
    say('Sorry, the assistant is unavailable right now.');
  }
});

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
