/* Shared, progressively enhanced controls for employee and administrator workspaces. */
(() => {
  'use strict';
  if (!document.body.classList.contains('is-portal-body')) return;
  document.querySelectorAll('[data-hr-filter]').forEach((form) => {
    const search = form.querySelector('[data-hr-search]');
    const department = form.querySelector('[data-hr-department]');
    const status = form.querySelector('[data-hr-status]');
    const rows = form.closest('section').querySelectorAll('[data-hr-row]');
    function filterEmployees() {
      const term = search.value.trim().toLowerCase();
      rows.forEach((row) => {
        row.hidden = !row.dataset.search.includes(term) ||
          Boolean(department.value && row.dataset.department !== department.value) ||
          Boolean(status?.value && row.dataset[status.value === 'active' ? 'active' : status.value === 'on_duty' ? 'onDuty' : 'onLeave'] !== 'true');
      });
    }
    form.addEventListener('submit', (event) => event.preventDefault());
    search.addEventListener('input', filterEmployees);
    department.addEventListener('change', filterEmployees);
    status?.addEventListener('change', filterEmployees);
  });
  const shell = document.getElementById('portal-shell');
  const sidebar = document.getElementById('pms-sidebar');
  const toggle = document.getElementById('pms-sidebar-toggle');
  const scrim = document.getElementById('pms-sidebar-scrim');
  const mobile = window.matchMedia('(max-width: 991px)');
  let previousFocus = null;
  function setMenu(open) {
    shell?.classList.toggle('pms-menu-open', open);
    if (scrim) scrim.hidden = !open;
    toggle?.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('pms-menu-lock', open);
    if (mobile.matches) {
      sidebar?.toggleAttribute('inert', !open);
      if (open) {
        previousFocus = document.activeElement;
        sidebar?.querySelector('button, a')?.focus();
      } else if (previousFocus?.isConnected) previousFocus.focus();
    }
  }
  function applyViewport() {
    setMenu(false);
    if (!mobile.matches) {
      sidebar?.removeAttribute('inert');
      let collapsed = false;
      try { collapsed = localStorage.getItem('taj-pms-sidebar') === 'collapsed'; } catch (_) { /* Private browsing. */ }
      shell?.classList.toggle('pms-collapsed', collapsed);
      toggle?.setAttribute('aria-expanded', String(!collapsed));
    }
  }
  toggle?.addEventListener('click', () => {
    if (mobile.matches) setMenu(!shell.classList.contains('pms-menu-open'));
    else {
      const collapsed = shell.classList.toggle('pms-collapsed');
      toggle.setAttribute('aria-expanded', String(!collapsed));
      try { localStorage.setItem('taj-pms-sidebar', collapsed ? 'collapsed' : 'expanded'); } catch (_) { /* Optional preference. */ }
    }
  });
  scrim?.addEventListener('click', () => setMenu(false));
  document.getElementById('pms-sidebar-close')?.addEventListener('click', () => setMenu(false));
  mobile.addEventListener('change', applyViewport);
  // Customer navigation stays owned by app.js. Both portals share drawers/tabs.
  if (sidebar) applyViewport();
  document.querySelector('#pms-nav [aria-current="page"]')?.scrollIntoView({ block: 'nearest' });

  const openers = new WeakMap();
  function openDrawer(dialog, opener) {
    if (!(dialog instanceof HTMLDialogElement)) return;
    if (!dialog.getAttribute('aria-label') && !dialog.getAttribute('aria-labelledby')) {
      const heading = dialog.querySelector('h1,h2,h3');
      if (heading) {
        if (!heading.id) heading.id = `${dialog.id || 'pms-dialog'}-title`;
        dialog.setAttribute('aria-labelledby', heading.id);
      } else dialog.setAttribute('aria-label', 'Record details');
    }
    openers.set(dialog, opener || document.activeElement);
    if (!dialog.open) dialog.showModal();
    document.body.classList.add('pms-dialog-lock');
    const target = dialog.querySelector('[autofocus], [data-drawer-close], [data-pms-drawer-close], button, a, input, select, textarea');
    target?.focus();
  }
  function closed(dialog) {
    if (!document.querySelector('dialog[open]')) document.body.classList.remove('pms-dialog-lock');
    const opener = openers.get(dialog);
    if (opener?.isConnected) opener.focus();
  }
  document.addEventListener('close', (event) => {
    if (event.target instanceof HTMLDialogElement) closed(event.target);
  }, true);
  let remoteDialog;
  let pendingRequest;
  async function fetchDrawer(opener) {
    const raw = opener.dataset.pmsDrawerUrl || opener.dataset.drawerUrl;
    const url = new URL(raw, window.location.href);
    if (url.origin !== window.location.origin) return;
    if (!remoteDialog) {
      remoteDialog = document.createElement('dialog');
      remoteDialog.id = 'pms-record-drawer';
      remoteDialog.className = 'pms-drawer';
      remoteDialog.innerHTML = '<header><h2 id="pms-record-title"></h2><button type="button" class="btn btn-sm btn-outline-secondary" data-pms-drawer-close aria-label="Close details">Close ×</button></header><section class="pms-drawer-body" aria-live="polite"></section>';
      remoteDialog.setAttribute('aria-labelledby', 'pms-record-title');
      document.body.append(remoteDialog);
    }
    remoteDialog.querySelector('h2').textContent = opener.dataset.pmsDrawerTitle || opener.dataset.drawerTitle || 'Record details';
    const content = remoteDialog.querySelector('section');
    content.textContent = 'Loading details…';
    content.setAttribute('aria-busy', 'true');
    pendingRequest?.abort();
    pendingRequest = new AbortController();
    openDrawer(remoteDialog, opener);
    try {
      const response = await fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' }, signal: pendingRequest.signal });
      if (!response.ok) throw new Error(response.status === 403 ? 'You do not have permission to view this record.' : 'The record could not be loaded. Please try again.');
      if (response.redirected && /\/(?:login|staff\/login)/.test(new URL(response.url).pathname)) {
        window.location.assign(response.url);
        return;
      }
      const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
      const source = parsed.querySelector('#main-content') || parsed.body;
      source.querySelectorAll('script').forEach((node) => node.remove());
      content.replaceChildren(...Array.from(source.childNodes));
      initializeTabs(content);
    } catch (error) {
      if (error.name !== 'AbortError') content.textContent = error.message || 'Unable to load details.';
    } finally { content.removeAttribute('aria-busy'); }
  }
  document.addEventListener('click', (event) => {
    const remote = event.target.closest('[data-pms-drawer-url], [data-drawer-url]');
    if (remote) { event.preventDefault(); fetchDrawer(remote); return; }
    const opener = event.target.closest('[data-pms-drawer-open], [data-drawer-open]');
    if (opener) {
      event.preventDefault();
      const id = opener.dataset.pmsDrawerOpen || opener.dataset.drawerOpen;
      openDrawer(document.getElementById(id.replace(/^#/, '')), opener);
      return;
    }
    const closer = event.target.closest('[data-pms-drawer-close], [data-drawer-close]');
    if (closer) { event.preventDefault(); closer.closest('dialog')?.close(); return; }
    if (event.target instanceof HTMLDialogElement && event.target.classList.contains('pms-drawer')) {
      const bounds = event.target.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) event.target.close();
    }
  });

  function tabScope(button) {
    const group = button.closest('[data-tabs], [data-pms-tabs]');
    if (!group) return null;
    return group.querySelector('[data-tab-panel]') ? group : group.parentElement;
  }
  function selectTab(button, focus = false) {
    const scope = tabScope(button);
    const id = button.dataset.tabTarget || button.dataset.tab;
    const panel = id && document.getElementById(id.replace(/^#/, ''));
    if (!scope || !panel || !scope.contains(panel)) return;
    const group = button.closest('[data-tabs], [data-pms-tabs]');
    group.querySelectorAll('[data-tab-target], [data-tab]').forEach((tab) => {
      const selected = tab === button;
      tab.setAttribute('aria-selected', String(selected));
      tab.classList.toggle('active', selected);
      tab.classList.toggle('is-active', selected);
      tab.tabIndex = selected ? 0 : -1;
    });
    scope.querySelectorAll('[data-tab-panel]').forEach((item) => {
      if (item.closest('[data-tabs], [data-pms-tabs]') && item.closest('[data-tabs], [data-pms-tabs]') !== group && group.contains(item)) return;
      item.hidden = item !== panel;
    });
    if (focus) button.focus();
  }
  function initializeTabs(root) {
    root.querySelectorAll('[data-tabs], [data-pms-tabs]').forEach((group) => {
      const buttons = Array.from(group.querySelectorAll('[data-tab-target], [data-tab]'));
      buttons.forEach((tab) => {
        tab.setAttribute('role', 'tab');
        const id = (tab.dataset.tabTarget || tab.dataset.tab || '').replace(/^#/, '');
        if (id) {
          tab.setAttribute('aria-controls', id);
          if (!tab.id) tab.id = `${id}-tab`;
          const panel = document.getElementById(id);
          panel?.setAttribute('role', 'tabpanel');
          panel?.setAttribute('aria-labelledby', tab.id);
        }
      });
      const selected = buttons.find((tab) => tab.getAttribute('aria-selected') === 'true' || tab.classList.contains('active') || tab.classList.contains('is-active')) || buttons[0];
      if (selected) selectTab(selected);
    });
  }
  document.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-tab-target], [data-pms-tabs] [data-tab]');
    if (tab) { event.preventDefault(); selectTab(tab); }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && shell?.classList.contains('pms-menu-open')) setMenu(false);
    if (event.key === 'Tab' && mobile.matches && shell?.classList.contains('pms-menu-open')) {
      const nodes = Array.from(sidebar.querySelectorAll('a, button, input, select')).filter((node) => !node.disabled && node.getClientRects().length);
      if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes[nodes.length - 1]?.focus(); }
      else if (!event.shiftKey && document.activeElement === nodes[nodes.length - 1]) { event.preventDefault(); nodes[0]?.focus(); }
    }
    const tab = event.target.closest('[data-tab-target], [data-pms-tabs] [data-tab]');
    if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      const tabs = Array.from(tab.closest('[data-tabs], [data-pms-tabs]').querySelectorAll('[data-tab-target], [data-tab]'));
      const index = tabs.indexOf(tab);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      event.preventDefault(); selectTab(tabs[next], true);
    }
  });
  initializeTabs(document);
  window.addEventListener('pageshow', () => { if (mobile.matches) setMenu(false); });

  function onReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
      fn();
    }
  }

  // Customer Dining & Room Service (src/views/operations/restaurant.ejs)
  onReady(() => {
    const tabBtns = document.querySelectorAll('[data-cust-dining-tab]');
    const panels = document.querySelectorAll('[data-cust-panel]');
    const diningPills = document.querySelectorAll('[data-dining-cat]');
    const rsPills = document.querySelectorAll('[data-rs-cat]');
    const rsSearch = document.getElementById('cust-rs-search');
    const cartItemsEl = document.getElementById('cust-cart-items');
    const cartHiddenEl = document.getElementById('cust-cart-hidden-inputs');
    const reserveForm = document.getElementById('cust-table-reserve-form');
    const addToCartBtns = document.querySelectorAll('[data-add-to-cart]');

    if (
      !tabBtns.length &&
      !panels.length &&
      !diningPills.length &&
      !rsPills.length &&
      !rsSearch &&
      !cartItemsEl &&
      !reserveForm &&
      !addToCartBtns.length
    ) {
      return;
    }

    function switchView(target) {
      const isRs = target === 'room-service';
      tabBtns.forEach((btn) => {
        const active = btn.getAttribute('data-cust-dining-tab') === target;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      panels.forEach((panel) => {
        panel.hidden = panel.getAttribute('data-cust-panel') !== target;
      });
      if (isRs && window.location.hash !== '#room-service') {
        history.replaceState(null, '', '#room-service');
      } else if (!isRs && window.location.hash === '#room-service') {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    }

    function syncFromLocation() {
      const params = new URLSearchParams(window.location.search);
      if (window.location.hash === '#room-service' || params.get('tab') === 'room-service') {
        switchView('room-service');
      }
    }

    if (tabBtns.length) {
      tabBtns.forEach((btn) => {
        btn.addEventListener('click', () => switchView(btn.getAttribute('data-cust-dining-tab')));
      });
      window.addEventListener('hashchange', syncFromLocation);
      syncFromLocation();
    }

    // Dining category filter
    const diningCards = document.querySelectorAll('#cust-dining-menu-grid .cust-dish-card');
    const diningEmpty = document.getElementById('cust-dining-empty');
    diningPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        const cat = (pill.getAttribute('data-dining-cat') || '').toLowerCase();
        diningPills.forEach((p) => p.classList.toggle('is-active', p === pill));
        let shown = 0;
        diningCards.forEach((card) => {
          const cardCat = card.getAttribute('data-dish-cat') || '';
          const match = cat === 'recommended' || cardCat.includes(cat);
          card.hidden = !match;
          if (match) shown += 1;
        });
        if (diningEmpty) diningEmpty.hidden = shown > 0;
      });
    });

    // Room service search + category filter
    const rsCards = document.querySelectorAll('[data-rs-dish]');
    const rsEmpty = document.getElementById('cust-rs-empty');
    let activeRsCat = 'all';

    function filterRsMenu() {
      const q = (rsSearch ? rsSearch.value : '').trim().toLowerCase();
      let shown = 0;
      rsCards.forEach((card) => {
        const cat = card.getAttribute('data-dish-cat') || '';
        const name = card.getAttribute('data-dish-name') || '';
        const matchCat = activeRsCat === 'all' || cat.includes(activeRsCat);
        const matchSearch = !q || name.includes(q) || cat.includes(q);
        const visible = matchCat && matchSearch;
        card.hidden = !visible;
        if (visible) shown += 1;
      });
      if (rsEmpty) rsEmpty.hidden = shown > 0;
    }

    rsPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        activeRsCat = (pill.getAttribute('data-rs-cat') || '').toLowerCase();
        rsPills.forEach((p) => p.classList.toggle('is-active', p === pill));
        filterRsMenu();
      });
    });
    if (rsSearch) rsSearch.addEventListener('input', filterRsMenu);

    // Cart state
    const cart = new Map();
    const cartSubtotalEl = document.getElementById('cust-cart-subtotal');
    const cartCountEl = document.getElementById('cust-cart-count');
    const placeOrderBtn = document.getElementById('cust-place-order-btn');
    const canSubmitOrder = Boolean(document.getElementById('cust_rs_stay') || document.getElementById('cust_rs_table'));

    function formatInr(val) {
      return '₹' + Number(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function renderCart() {
      if (!cartItemsEl || !cartHiddenEl) return;
      cartItemsEl.innerHTML = '';
      cartHiddenEl.innerHTML = '';
      let total = 0;
      let count = 0;

      if (cart.size === 0) {
        const emptyP = document.createElement('p');
        emptyP.className = 'text-muted small mb-0';
        emptyP.textContent = 'Your cart is empty. Add dishes from the menu.';
        cartItemsEl.appendChild(emptyP);
      } else {
        cart.forEach((entry, id) => {
          total += entry.price * entry.qty;
          count += entry.qty;

          const row = document.createElement('div');
          row.className = 'cust-cart-row';

          const info = document.createElement('div');
          info.innerHTML = '<strong></strong><div class="small text-muted"></div>';
          info.querySelector('strong').textContent = entry.name;
          info.querySelector('.small').textContent = formatInr(entry.price * entry.qty);

          const controls = document.createElement('div');
          controls.className = 'cust-cart-qty';

          const minus = document.createElement('button');
          minus.type = 'button';
          minus.textContent = '−';
          minus.setAttribute('aria-label', 'Decrease quantity of ' + entry.name);
          minus.addEventListener('click', () => {
            if (entry.qty <= 1) cart.delete(id);
            else entry.qty -= 1;
            renderCart();
          });

          const qtySpan = document.createElement('span');
          qtySpan.textContent = String(entry.qty);

          const plus = document.createElement('button');
          plus.type = 'button';
          plus.textContent = '+';
          plus.setAttribute('aria-label', 'Increase quantity of ' + entry.name);
          plus.addEventListener('click', () => {
            if (entry.qty < 50) entry.qty += 1;
            renderCart();
          });

          controls.append(minus, qtySpan, plus);
          row.append(info, controls);
          cartItemsEl.appendChild(row);

          const hidden = document.createElement('input');
          hidden.type = 'hidden';
          hidden.name = 'qty_' + id;
          hidden.value = String(entry.qty);
          cartHiddenEl.appendChild(hidden);
        });
      }

      if (cartSubtotalEl) cartSubtotalEl.textContent = formatInr(total);
      if (cartCountEl) cartCountEl.textContent = count + (count === 1 ? ' item' : ' items');
      if (placeOrderBtn) placeOrderBtn.disabled = cart.size === 0 || !canSubmitOrder;
    }

    addToCartBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-item-id');
        const name = btn.getAttribute('data-item-name');
        const price = Number(btn.getAttribute('data-item-price') || 0);
        const existing = cart.get(id);
        if (existing) {
          if (existing.qty < 50) existing.qty += 1;
        } else {
          cart.set(id, { name, price, qty: 1 });
        }
        renderCart();
        if (btn.getAttribute('data-switch-rs') === 'true') {
          switchView('room-service');
          const cartCard = document.getElementById('cust-cart-card');
          if (cartCard) cartCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    });

    // Table reservation Date + Time -> starts_at & ends_at (+2 hours)
    if (reserveForm) {
      reserveForm.addEventListener('submit', () => {
        const dateVal = document.getElementById('cust_res_date')?.value;
        const timeVal = document.getElementById('cust_res_time')?.value;
        if (!dateVal || !timeVal) return;
        const start = new Date(dateVal + 'T' + timeVal + ':00');
        const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
        const pad = (n) => String(n).padStart(2, '0');
        const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        const startsAtInput = document.getElementById('cust_res_starts_at');
        const endsAtInput = document.getElementById('cust_res_ends_at');
        if (startsAtInput) startsAtInput.value = dateVal + 'T' + timeVal;
        if (endsAtInput) endsAtInput.value = fmt(end);
      });
    }
  });

  // Staff Reservations List (src/views/staff/bookings.ejs)
  onReady(() => {
    const resTable = document.querySelector('[data-staff-res-table]');
    const statusSel = document.querySelector('[data-staff-res-status]');
    const typeSel = document.querySelector('[data-staff-res-type]');
    const fromInp = document.querySelector('[data-staff-res-from]');
    const toInp = document.querySelector('[data-staff-res-to]');
    const exportBtn = document.querySelector('[data-staff-res-export]');

    if (!resTable && !statusSel && !exportBtn) return;

    const params = new URLSearchParams(window.location.search);
    if (statusSel && params.get('status')) statusSel.value = params.get('status');
    if (typeSel && params.get('room_type')) typeSel.value = params.get('room_type');
    if (fromInp && params.get('from')) fromInp.value = params.get('from');
    if (toInp && params.get('to')) toInp.value = params.get('to');

    const rows = Array.from(document.querySelectorAll('[data-staff-res-table] tbody tr[data-res-row]'));
    const applyFilters = () => {
      const st = statusSel ? statusSel.value : '';
      const rt = typeSel ? typeSel.value : '';
      const fr = fromInp ? fromInp.value : '';
      const to = toInp ? toInp.value : '';
      rows.forEach((row) => {
        const okStatus = !st || row.dataset.resStatus === st;
        const okType = !rt || row.dataset.resType === rt;
        const ci = row.dataset.resCheckin || '';
        const okFrom = !fr || (ci && ci >= fr);
        const okTo = !to || (ci && ci <= to);
        row.hidden = !(okStatus && okType && okFrom && okTo);
      });
    };
    applyFilters();

    if (exportBtn) {
      exportBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const visible = rows.filter((r) => !r.hidden);
        const headers = ['Reference', 'Guest Name', 'Room', 'Room Type', 'Check-in', 'Check-out', 'Guests', 'Amount', 'Status'];
        const esc = (v) => {
          const s = String(v || '').trim();
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const lines = [headers.join(',')];
        visible.forEach((r) => {
          const cells = Array.from(r.querySelectorAll('td')).slice(0, 9).map((td) => esc(td.textContent));
          lines.push(cells.join(','));
        });
        const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'reservations.csv';
        a.click();
        URL.revokeObjectURL(url);
      });
    }
  });

  // Staff Booking Room Allocation (src/views/staff/booking_detail.ejs)
  onReady(() => {
    const root = document.querySelector('[data-alloc-root]');
    if (!root || root.dataset.allocInit === '1') return;
    root.dataset.allocInit = '1';

    const filterBtns = Array.from(root.querySelectorAll('[data-alloc-filter]'));
    const roomBtns = Array.from(root.querySelectorAll('[data-alloc-room]'));
    const refreshBtn = root.querySelector('[data-alloc-refresh]');
    const form = root.querySelector('[data-alloc-form]');
    const hiddenInput = root.querySelector('[data-alloc-input]');
    const submitBtn = root.querySelector('[data-alloc-submit]');
    const sumRoom = root.querySelector('[data-alloc-summary="room"]');
    const sumCat = root.querySelector('[data-alloc-summary="category"]');
    const sumCap = root.querySelector('[data-alloc-summary="capacity"]');

    filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-alloc-filter') || 'ALL';
        filterBtns.forEach((b) => {
          const active = b === btn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        roomBtns.forEach((card) => {
          const status = card.getAttribute('data-alloc-status') || '';
          card.hidden = mode !== 'ALL' && status !== mode;
        });
      });
    });

    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => window.location.reload());
    }

    roomBtns.forEach((card) => {
      card.addEventListener('click', () => {
        if (card.disabled || card.getAttribute('aria-disabled') === 'true') return;
        const roomId = card.getAttribute('data-room-id') || '';
        const roomNum = card.getAttribute('data-room-number') || '';
        const roomType = card.getAttribute('data-room-type') || '';
        const roomCap = card.getAttribute('data-room-cap') || '';

        roomBtns.forEach((c) => {
          const selected = c === card;
          c.classList.toggle('is-selected', selected);
          c.setAttribute('aria-pressed', String(selected));
          const ind = c.querySelector('.alloc-select-indicator');
          if (ind && !c.disabled) ind.textContent = selected ? 'Selected' : 'Select';
        });

        if (hiddenInput) hiddenInput.value = roomId;
        if (submitBtn) submitBtn.disabled = !roomId;
        if (sumRoom) sumRoom.textContent = roomNum ? `Room ${roomNum}` : 'None selected';
        if (sumCat) sumCat.textContent = roomType || '—';
        if (sumCap) sumCap.textContent = roomCap ? `${roomCap} guests` : '—';

        if (form) {
          try {
            const payload = JSON.parse(form.getAttribute('data-confirm-payload') || '{}');
            payload.roomNumber = roomNum;
            payload.roomType = roomType;
            payload.capacity = roomCap;
            form.setAttribute('data-confirm-payload', JSON.stringify(payload));
          } catch {
            // Ignore malformed payload
          }
        }
      });
    });
  });
})();
