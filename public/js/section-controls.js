(() => {
  'use strict';
  const current = new URL(location.href);
  // Server-rendered filter links retain their real URLs and work without JavaScript.
  document.querySelectorAll('.pms-tabs, .rms-kpi-strip, .gst-kpi-grid').forEach((group) => {
    const links = [...group.querySelectorAll('a[href]')];
    const matches = links.map((link) => {
      const url = new URL(link.href);
      const entries = [...url.searchParams];
      return { link, entries, matches: url.pathname === current.pathname && entries.every(([k, v]) => current.searchParams.get(k) === v) };
    });
    const score = Math.max(-1, ...matches.filter((m) => m.matches).map((m) => m.entries.length));
    matches.forEach(({ link, entries, matches: match }) => {
      const selected = match && entries.length === score;
      link.classList.toggle('is-active', selected);
      if (selected) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
  });

  const reveal = (element) => {
    if (!element) return;
    element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (!element.matches('input,select,button,a')) element.tabIndex = -1;
    element.focus({ preventScroll: true });
  };
  const tab = (id) => {
    document.querySelector(`[data-tab-target="${id}"]`)?.click();
    reveal(document.getElementById(id));
  };
  const setFilter = (selector, value) => {
    const control = document.querySelector(selector);
    if (!control) return false;
    if (control.tagName === 'SELECT' && ![...control.options].some((o) => o.value === value)) control.add(new Option(value, value));
    control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
    reveal(control);
    return true;
  };
  const labelOf = (card) => (card.querySelector('.rms-kpi-label,.mgr-kpi-label,.kpi-label,.text-muted')?.textContent || '').trim();
  document.querySelectorAll('article.rms-kpi-card, article.mgr-kpi-card, .pms-metrics > article:not([data-task-kpi])').forEach((card, index) => {
    if (card.querySelector('a,button') || card.matches('[data-kpi-status],[data-task-kpi]')) return;
    const label = labelOf(card);
    const localCards = [...(card.closest('.rms-kpi-strip,.gst-kpi-grid,.pms-metrics') || card.parentElement).querySelectorAll('article.rms-kpi-card,article.mgr-kpi-card,.pms-metrics > article')];
    index = localCards.indexOf(card) < 0 ? index : localCards.indexOf(card);
    let action;
    if (document.querySelector('[data-guest-status-filter]')) {
      action = () => {
        setFilter('[data-guest-status-filter]', index === 1 ? 'IN_HOUSE' : index === 2 ? 'UPCOMING' : '');
        setFilter('[data-guest-verify-filter]', index === 3 ? 'verified' : '');
      };
    } else if (document.querySelector('[data-inventory-search]')) {
      const statuses = ['', 'AVAILABLE', 'OCCUPIED', 'RESERVED', 'CLEANING', 'MAINTENANCE'];
      action = () => setFilter('[data-inventory-filter="status"]', statuses[index] || '');
    } else if (document.querySelector('#sm-status')) {
      action = () => { setFilter('#sm-status', index === 1 ? 'active' : index === 2 ? 'inactive' : ''); if (index === 3) reveal(document.querySelector('#sm-dept')); };
    } else if (document.getElementById('finance-folios')) {
      action = () => tab(['finance-transactions', 'finance-balances', 'finance-invoices', 'finance-refunds', 'finance-verification', 'finance-transactions'][index]);
    } else if (document.getElementById('hr-directory')) {
      action = () => { tab(index === 4 ? 'hr-departments' : 'hr-directory'); if (index !== 4) setFilter('[data-hr-status]', ['', 'active', 'on_duty', 'on_leave'][index] || ''); };
    } else if (document.getElementById('workforce-shifts')) {
      action = () => tab(['workforce-shifts', 'workforce-attendance', 'workforce-leave', 'workforce-leave', 'workforce-attendance'][index]);
    } else if (document.getElementById('restaurant-orders')) {
      action = () => tab(index > 0 && index < 4 ? 'restaurant-kitchen' : 'restaurant-orders');
    } else if (document.getElementById('events-reservations')) {
      action = () => tab(/hall/i.test(label) ? 'events-halls' : /enquir/i.test(label) ? 'events-enquiries' : 'events-reservations');
    } else if (document.querySelector('.fd-queue-card')) {
      action = () => {
        if (/in.house/i.test(label)) {
          const filter = document.querySelector('[data-fd-filter="inhouse"]');
          filter?.click(); reveal(filter); return;
        }
        const queue = [...document.querySelectorAll('.fd-queue-card')].find((q) => q.querySelector('h2')?.textContent.trim() === label);
        reveal(queue || document.querySelector('[data-fd-filter]'));
      };
    } else if (document.querySelector('main table, .panel-main table')) {
      action = () => reveal(document.querySelector('main .table-responsive, .panel-main .table-responsive'));
    }
    if (!action) return;
    card.setAttribute('role', 'button'); card.tabIndex = 0; card.setAttribute('aria-pressed', 'false');
    card.setAttribute('aria-label', `View ${label || 'summary'} records`);
    const activate = () => {
      const group = card.closest('.rms-kpi-strip,.gst-kpi-grid,.pms-metrics') || card.parentElement.parentElement;
      group.querySelectorAll('[role="button"][aria-pressed]').forEach((other) => { other.classList.toggle('is-active', other === card); other.setAttribute('aria-pressed', String(other === card)); });
      action();
    };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } });
  });
})();
