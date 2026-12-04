(() => {
  let scrollLockFrame = 0;
  const syncDialogScrollLock = () => {
    const open = document.querySelector('dialog[open], .taj-modal:not([hidden]), .modal.show, .offcanvas.show, .rms-drawer.is-open');
    document.documentElement.classList.toggle('has-open-dialog', Boolean(open));
  };
  new MutationObserver(() => {
    if (!scrollLockFrame) scrollLockFrame = requestAnimationFrame(() => { scrollLockFrame = 0; syncDialogScrollLock(); });
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open', 'hidden', 'class'] });
  syncDialogScrollLock();
  const stopBackgroundScroll = (event) => {
    if (document.documentElement.classList.contains('has-open-dialog') &&
      !event.target.closest('dialog[open], .taj-modal, .modal.show, .offcanvas.show, .rms-drawer.is-open')) event.preventDefault();
  };
  document.addEventListener('wheel', stopBackgroundScroll, { passive: false });
  document.addEventListener('touchmove', stopBackgroundScroll, { passive: false });
  const queue = new URLSearchParams(location.search).get('queue');
  if (['arrivals', 'departures'].includes(queue)) {
    const target = [...document.querySelectorAll('.fd-queue-card')].find((card) => card.querySelector('h2')?.textContent.toLowerCase().includes(queue));
    if (target) { target.classList.add('fd-queue-highlight'); target.scrollIntoView({ block: 'start' }); }
  }
  const reservePanel = document.querySelector('[data-reserve-panel]');
  if (reservePanel) {
    const sizeReservePanel = () => {
      const top = Math.max(92, reservePanel.getBoundingClientRect().top);
      reservePanel.style.setProperty('--reserve-panel-height', `${Math.max(280, innerHeight - top - 16)}px`);
    };
    window.addEventListener('resize', sizeReservePanel);
    window.addEventListener('scroll', sizeReservePanel, { passive: true });
    sizeReservePanel();
  }
  const checkoutActions = document.querySelector('[data-checkout-actions]');
  if (checkoutActions) {
    const reviewForm = checkoutActions.closest('form');
    const main = reviewForm.closest('main');
    const alignActions = () => {
      const rect = main.getBoundingClientRect();
      checkoutActions.style.setProperty('--checkout-left', `${Math.max(0, rect.left)}px`);
      checkoutActions.style.setProperty('--checkout-right', `${Math.max(0, innerWidth - rect.right)}px`);
      reviewForm.style.setProperty('--checkout-actions-height', `${checkoutActions.offsetHeight + 24}px`);
    };
    new ResizeObserver(alignActions).observe(main);
    new ResizeObserver(alignActions).observe(checkoutActions);
    window.addEventListener('resize', alignActions);
    alignActions();
  }
  document.querySelectorAll('form.search-bar[data-hotel-time-zone]').forEach((form) => {
    const checkIn = form.elements.check_in;
    const checkOut = form.elements.check_out;
    let useDefaultDates = form.dataset.defaultDates === 'true';
    function nextDay(value) {
      const date = new Date(`${value}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + 1);
      return date.toISOString().slice(0, 10);
    }
    function refreshDates(adjustCheckout = false) {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: form.dataset.hotelTimeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      }).formatToParts(new Date());
      const date = Object.fromEntries(parts.map((part) => [part.type, part.value]));
      const today = `${date.year}-${date.month}-${date.day}`;
      checkIn.min = today;
      if (useDefaultDates) {
        checkIn.value = today;
        checkOut.value = nextDay(today);
      }
      checkOut.min = nextDay(checkIn.value || today);
      if (adjustCheckout && (!checkOut.value || checkOut.value <= checkIn.value)) {
        checkOut.value = checkOut.min;
      }
    }
    [checkIn, checkOut].forEach((input) => input.addEventListener('input', () => { useDefaultDates = false; }));
    checkIn.addEventListener('change', () => { useDefaultDates = false; refreshDates(true); });
    checkOut.addEventListener('change', () => { useDefaultDates = false; });
    window.addEventListener('pageshow', () => refreshDates());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDates(); });
    window.setInterval(() => { if (!document.hidden) refreshDates(); }, 60000);
    refreshDates();
  });
  const publicMenu = document.querySelector('.hotel-masthead #nav');
  const publicMenuToggle = document.querySelector('.hotel-masthead .navbar-toggler');
  if (publicMenu && publicMenuToggle) {
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && publicMenu.classList.contains('show')) {
        bootstrap.Collapse.getOrCreateInstance(publicMenu, { toggle: false }).hide();
        publicMenuToggle.focus();
      }
    });
    document.addEventListener('click', (event) => {
      if (publicMenu.classList.contains('show') && !event.target.closest('.hotel-masthead')) {
        bootstrap.Collapse.getOrCreateInstance(publicMenu, { toggle: false }).hide();
      }
    });
  }
  document.querySelectorAll('[data-print-report]').forEach((button) => {
    button.addEventListener('click', () => window.print());
  });
  const modal = document.getElementById('taj-confirm-modal');
  const backdrop = document.getElementById('taj-confirm-modal-backdrop');
  const iconEl = document.getElementById('taj-modal-icon');
  const titleEl = document.getElementById('taj-modal-title');
  const descEl = document.getElementById('taj-modal-desc');
  const detailsEl = document.getElementById('taj-modal-details');
  const checksEl = document.getElementById('taj-modal-checks');
  const reasonWrap = document.getElementById('taj-modal-reason-wrap');
  const reasonLabel = document.getElementById('taj-modal-reason-label');
  const reasonInput = document.getElementById('taj-modal-reason');
  const reasonError = document.getElementById('taj-modal-reason-error');
  const warningEl = document.getElementById('taj-modal-warning');
  const cancelBtn = document.getElementById('taj-modal-cancel');
  const confirmBtn = document.getElementById('taj-modal-confirm');
  const closeBtn = document.getElementById('taj-modal-close');

  let activeForm = null;
  let activeKind = '';
  let previousFocus = null;

  const CHECKIN_ITEMS = [
    { name: 'identity_verified', label: 'Guest identity verified' },
    { name: 'room_ready', label: 'Room is clean and ready' },
    { name: 'occupancy_verified', label: 'Guest details and occupancy verified' },
  ];

  const REASON_KINDS = new Set(['reject', 'cancel', 'reassign', 'refund']);
  const DANGER_KINDS = new Set(['reject', 'cancel', 'refund', 'delete', 'destructive']);

  const KIND_DEFAULTS = {
    checkin: { title: 'Confirm Check-In', desc: 'Complete pre-arrival verification before checking the guest in.', confirm: 'Complete Check-In', icon: '✓' },
    checkout: { title: 'Confirm Check-Out', desc: 'Confirm guest departure and finalize the stay.', confirm: 'Confirm Check-Out', icon: '→' },
    reject: { title: 'Reject Request', desc: 'Please provide a reason for rejecting this request.', confirm: 'Reject', icon: '!' },
    cancel: { title: 'Cancel Booking', desc: 'Please provide a reason for cancelling.', confirm: 'Cancel Booking', icon: '!' },
    reassign: { title: 'Reassign Room', desc: 'Provide a reason for reassigning this room.', confirm: 'Reassign', icon: '⇄' },
    refund: { title: 'Process Refund', desc: 'Provide a reason for processing this refund.', confirm: 'Approve & Refund', icon: '₹' },
    payment: { title: 'Confirm Payment', desc: 'Review the payment summary before recording.', confirm: 'Record Payment', icon: '₹' },
  };

  const fmtInr = (val) => {
    const num = Number(val || 0);
    if (Number.isNaN(num)) return '₹0';
    return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  };

  const setHiddenInput = (form, name, value) => {
    let input = form.querySelector(`input[name="${name}"]`);
    if (!input) {
      input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      form.appendChild(input);
    }
    input.value = value;
  };

  const closeModal = () => {
    if (!modal || modal.hidden) return;
    modal.classList.remove('is-open');
    modal.hidden = true;
    if (backdrop) backdrop.hidden = true;
    document.body.classList.remove('taj-modal-open');
    activeForm = null;
    activeKind = '';
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.removeAttribute('aria-busy');
    }
    if (cancelBtn) cancelBtn.disabled = false;
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus();
    }
    previousFocus = null;
  };

  const renderDetails = (pairs) => {
    if (!detailsEl) return;
    detailsEl.innerHTML = '';
    if (!pairs || !pairs.length) {
      detailsEl.hidden = true;
      return;
    }
    pairs.forEach(([dtText, ddText]) => {
      const dt = document.createElement('dt');
      dt.textContent = String(dtText);
      const dd = document.createElement('dd');
      dd.textContent = String(ddText);
      detailsEl.appendChild(dt);
      detailsEl.appendChild(dd);
    });
    detailsEl.hidden = false;
  };

  const openModalForForm = (form) => {
    if (!modal) return;
    activeForm = form;
    activeKind = (form.dataset.confirmKind || '').trim().toLowerCase();
    previousFocus = document.activeElement;

    const defaults = KIND_DEFAULTS[activeKind] || {
      title: 'Confirm Action',
      desc: 'Are you sure you want to proceed?',
      confirm: 'Confirm',
      icon: '!',
    };

    const isDanger = DANGER_KINDS.has(activeKind) || form.dataset.confirmTone === 'danger';
    modal.classList.toggle('is-danger', isDanger);
    confirmBtn.classList.toggle('taj-modal-confirm--danger', isDanger);

    if (iconEl) iconEl.textContent = form.dataset.confirmIcon || defaults.icon;
    if (titleEl) titleEl.textContent = form.dataset.confirmTitle || defaults.title;
    if (descEl) {
      const msg = form.dataset.confirm || defaults.desc;
      descEl.textContent = msg;
      descEl.hidden = !msg;
    }

    confirmBtn.textContent = form.dataset.confirmLabel || defaults.confirm;
    confirmBtn.disabled = false;
    confirmBtn.removeAttribute('aria-busy');
    if (cancelBtn) cancelBtn.disabled = false;

    // Details (<dl>)
    let detailPairs = [];
    const rawDetails = form.dataset.confirmDetails || form.dataset.confirmPayload;
    const prettyKey = (k) => String(k)
      .replace(/([A-Z])/g, ' $1')
      .replace(/[_-]+/g, ' ')
      .replace(/^\w/, (c) => c.toUpperCase())
      .trim();
    if (rawDetails) {
      try {
        const parsed = JSON.parse(rawDetails);
        if (Array.isArray(parsed)) {
          detailPairs = parsed.filter((item) => Array.isArray(item) && item.length >= 2);
        } else if (parsed && typeof parsed === 'object') {
          detailPairs = Object.entries(parsed)
            .filter(([k, v]) => v !== null && v !== undefined && v !== '' && k !== 'requiresReason' && !Array.isArray(v))
            .map(([k, v]) => [prettyKey(k), String(v)]);
        }
      } catch {
        detailPairs = [];
      }
    }

    if (activeKind === 'payment') {
      const amtInput = form.querySelector('input[name="amount"]');
      const noteInput = form.querySelector('input[name="note"], textarea[name="note"]');
      const amountVal = Number(amtInput?.value || 0);
      const rawBalance = form.dataset.currentBalance ?? form.dataset.balance ?? form.querySelector('[data-current-balance]')?.dataset.currentBalance;
      const currentBalance = Number(rawBalance || 0);
      const resultingBalance = Math.max(0, currentBalance - amountVal);
      detailPairs = [
        ['Amount', fmtInr(amountVal)],
        ['Current Balance', fmtInr(currentBalance)],
        ['Resulting Balance', fmtInr(resultingBalance)],
      ];
      if (noteInput && noteInput.value.trim()) {
        detailPairs.push(['Note', noteInput.value.trim()]);
      }
    }
    renderDetails(detailPairs);

    // Check-in 3 verification checkboxes
    if (checksEl) {
      checksEl.innerHTML = '';
      if (activeKind === 'checkin') {
        CHECKIN_ITEMS.forEach((item) => {
          const label = document.createElement('label');
          label.className = 'taj-modal-check';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'form-check-input';
          cb.dataset.checkName = item.name;
          cb.addEventListener('change', () => {
            const allChecked = Array.from(checksEl.querySelectorAll('input[type="checkbox"]')).every((el) => el.checked);
            confirmBtn.disabled = !allChecked;
          });
          const span = document.createElement('span');
          span.textContent = item.label;
          label.appendChild(cb);
          label.appendChild(span);
          checksEl.appendChild(label);
        });
        checksEl.hidden = false;
        confirmBtn.disabled = true;
      } else {
        checksEl.hidden = true;
      }
    }

    // Reason textarea for reject, cancel, reassign, refund
    const needsReason = REASON_KINDS.has(activeKind);
    if (reasonWrap && reasonInput) {
      reasonWrap.hidden = !needsReason;
      reasonInput.value = '';
      reasonInput.removeAttribute('aria-invalid');
      if (reasonError) reasonError.hidden = true;
      if (needsReason) {
        if (reasonLabel) {
          reasonLabel.textContent = form.dataset.confirmReasonLabel || 'Reason';
          const requiredMark = document.createElement('span');
          requiredMark.className = 'text-danger';
          requiredMark.textContent = ' *';
          reasonLabel.appendChild(requiredMark);
        }
        reasonInput.placeholder = form.dataset.confirmReasonPlaceholder || 'Enter reason...';
      }
    }

    // Gold info/warning callout
    if (warningEl) {
      const warnText = form.dataset.confirmWarning || '';
      warningEl.textContent = warnText;
      warningEl.hidden = !warnText;
    }

    if (backdrop) backdrop.hidden = false;
    modal.hidden = false;
    document.body.classList.add('taj-modal-open');
    window.requestAnimationFrame(() => modal.classList.add('is-open'));

    if (needsReason && reasonInput) {
      reasonInput.focus();
    } else if (activeKind === 'checkin' && checksEl) {
      checksEl.querySelector('input[type="checkbox"]')?.focus();
    } else {
      confirmBtn.focus();
    }
  };

  reasonInput?.addEventListener('input', () => {
    if (reasonInput.value.trim()) {
      reasonInput.removeAttribute('aria-invalid');
      if (reasonError) reasonError.hidden = true;
    }
  });

  confirmBtn?.addEventListener('click', () => {
    if (!activeForm) return;

    if (activeKind === 'checkin' && checksEl) {
      const cbs = Array.from(checksEl.querySelectorAll('input[type="checkbox"]'));
      if (!cbs.every((cb) => cb.checked)) {
        confirmBtn.disabled = true;
        return;
      }
      CHECKIN_ITEMS.forEach((item) => setHiddenInput(activeForm, item.name, '1'));
    }

    if (REASON_KINDS.has(activeKind) && reasonInput) {
      const val = reasonInput.value.trim();
      if (!val) {
        reasonInput.setAttribute('aria-invalid', 'true');
        if (reasonError) reasonError.hidden = false;
        reasonInput.focus();
        return;
      }
      setHiddenInput(activeForm, 'reason', val);
    }

    const formToSubmit = activeForm;
    formToSubmit.dispatchEvent(new Event('taj:confirmed-submit'));
    formToSubmit.dataset.confirmed = 'true';
    confirmBtn.disabled = true;
    confirmBtn.setAttribute('aria-busy', 'true');
    confirmBtn.textContent = 'Processing...';
    if (cancelBtn) cancelBtn.disabled = true;
    formToSubmit.submit();
  });

  cancelBtn?.addEventListener('click', closeModal);
  closeBtn?.addEventListener('click', closeModal);
  backdrop?.addEventListener('click', closeModal);

  document.addEventListener('keydown', (event) => {
    if (!modal || modal.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeModal();
      return;
    }
    if (event.key === 'Tab') {
      const focusable = Array.from(
        modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter((el) => !el.disabled && !el.closest('[hidden]') && el.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (event.submitter?.dataset.confirm) form.dataset.confirm = event.submitter.dataset.confirm;
    if (!form.matches('form[data-confirm], form[data-confirm-kind]')) return;
    if (form.dataset.confirmed === 'true') return;
    if (!form.checkValidity()) return;
    event.preventDefault();
    if (event.submitter?.name) setHiddenInput(form, event.submitter.name, event.submitter.value);
    openModalForForm(form);
  });
})();

document.querySelectorAll('form[method="post"], form[method="POST"]').forEach((form) => {
  form.addEventListener('submit', (event) => {
    if (event.defaultPrevented || !form.checkValidity()) return;
    if (form.dataset.confirmed !== 'true' && (form.matches('[data-confirm], [data-confirm-kind]') || event.submitter?.dataset.confirm)) return;
    const submitter = event.submitter || form.querySelector('button[type="submit"], input[type="submit"]');
    if (!submitter) return;
    if (submitter.getAttribute('aria-busy') === 'true') {
      event.preventDefault();
      return;
    }
    submitter.setAttribute('aria-busy', 'true');
  });
});

document.querySelectorAll('.password-field').forEach((field) => {
  const input = field.querySelector('input');
  const toggle = field.querySelector('.password-toggle');
  if (!input || !toggle) return;
  toggle.setAttribute('aria-pressed', String(input.type === 'text'));
  toggle.addEventListener('click', () => {
    const reveal = input.type === 'password';
    input.type = reveal ? 'text' : 'password';
    toggle.textContent = reveal ? 'Hide' : 'Show';
    toggle.setAttribute('aria-pressed', String(reveal));
  });
});

document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
  if (btn.dataset.passwordToggleBound === '1') return;
  btn.dataset.passwordToggleBound = '1';
  btn.addEventListener('click', () => {
    const targetId = btn.getAttribute('data-toggle-password');
    const input = targetId ? document.getElementById(targetId) : null;
    if (!input) return;
    const reveal = input.type === 'password';
    input.type = reveal ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(reveal));
    btn.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
    const eye = btn.querySelector('.icon-eye');
    const eyeOff = btn.querySelector('.icon-eye-off');
    if (eye) eye.hidden = reveal;
    if (eyeOff) eyeOff.hidden = !reveal;
  });
});

(() => {
  // The employee/admin shell is owned by pms.js; keep customer behavior here.
  if (!document.body.classList.contains('pms-body')) {
  const shell = document.getElementById('portal-shell') || document.querySelector('.panel');
  const sidebar = document.getElementById('portal-sidebar')
    || document.getElementById('pms-sidebar')
    || document.querySelector('.app-sidebar, .sidebar');
  const toggle = document.getElementById('sidebar-collapse-btn')
    || document.getElementById('pms-sidebar-toggle')
    || document.querySelector('.mobile-menu-toggle');
  const close = document.getElementById('sidebar-close')
    || document.getElementById('pms-sidebar-close')
    || document.querySelector('.sidebar-close');
  let scrim = document.getElementById('sidebar-scrim')
    || document.getElementById('pms-sidebar-scrim')
    || document.querySelector('.sidebar-backdrop');
  if (sidebar && !scrim) {
    scrim = document.createElement('div');
    scrim.className = 'sidebar-backdrop sidebar-scrim';
    scrim.hidden = true;
    sidebar.parentNode?.insertBefore(scrim, sidebar);
  } else if (scrim) {
    scrim.classList.add('sidebar-backdrop');
  }
  const shortcut = document.getElementById('sidebar-shortcut-input');
  const links = Array.from(document.querySelectorAll('#portal-nav a[data-nav], #pms-nav a[data-pms-nav], #portal-sidebar nav a, #pms-sidebar nav a'));
  const mobile = window.matchMedia('(max-width: 991.98px)');
  let previousFocus;

  function setOpen(open) {
    if (!sidebar) return;
    if (open) previousFocus = document.activeElement;
    shell?.classList.toggle('is-menu-open', open);
    shell?.classList.toggle('pms-menu-open', open);
    sidebar.classList.toggle('is-open', open);
    document.body.classList.toggle('sidebar-open', open);
    toggle?.setAttribute('aria-expanded', String(open));
    if (scrim) {
      scrim.hidden = !open;
      scrim.classList.toggle('is-open', open);
    }
    sidebar.inert = mobile.matches && !open;
    if (open) (shortcut || close)?.focus();
    else if (previousFocus && mobile.matches && typeof previousFocus.focus === 'function') previousFocus.focus();
  }

  if (sidebar) sidebar.inert = mobile.matches;
  toggle?.addEventListener('click', () => {
    if (mobile.matches) {
      setOpen(!sidebar?.classList.contains('is-open'));
    } else if (toggle.id === 'pms-sidebar-toggle') {
      shell?.classList.toggle('pms-collapsed');
    }
  });
  close?.addEventListener('click', () => setOpen(false));
  scrim?.addEventListener('click', () => setOpen(false));
  links.forEach((link) => {
    link.addEventListener('click', () => {
      if (mobile.matches) setOpen(false);
    });
  });
  mobile.addEventListener('change', () => {
    setOpen(false);
    if (sidebar) sidebar.inert = mobile.matches;
  });

  document.addEventListener('keydown', (event) => {
    const isOpen = Boolean(sidebar?.classList.contains('is-open') || shell?.classList.contains('is-menu-open'));
    if (event.key === 'Escape' && isOpen) setOpen(false);
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && shortcut) {
      event.preventDefault();
      if (mobile.matches) setOpen(true);
      shortcut.focus();
    }
    if (event.key === 'Tab' && mobile.matches && isOpen && sidebar) {
      const focusable = [...sidebar.querySelectorAll('a,button,input,summary')].filter((el) => el.getClientRects().length && !el.disabled);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  });

  if (!links.some((l) => l.classList.contains('is-current'))) {
    let active = null;
    for (const link of links) {
      const href = link.getAttribute('href');
      const path = window.location.pathname;
      if (path === href || (href && href.length > 1 && path.startsWith(href))) {
        if (!active || href.length > active.getAttribute('href').length) active = link;
      }
    }
    if (active) {
      active.classList.add('is-current');
      active.setAttribute('aria-current', 'page');
      const group = active.closest('details');
      if (group) group.open = true;
    }
  }

  const groupStates = new Map([...document.querySelectorAll('.nav-group')].map((group) => [group, group.open]));
  shortcut?.addEventListener('input', () => {
    const query = shortcut.value.trim().toLowerCase();
    links.forEach((link) => {
      link.hidden = Boolean(query) && !link.textContent.toLowerCase().includes(query);
    });
    groupStates.forEach((wasOpen, group) => {
      const anyVisible = [...group.querySelectorAll('a')].some((link) => !link.hidden);
      group.hidden = Boolean(query) && !anyVisible;
      group.open = query ? anyVisible : wasOpen;
    });
  });
  }

  const filters = document.querySelectorAll('[data-res-filter]');
  const rows = document.querySelectorAll('[data-res-row]');
  const applyResFilter = (mode) => {
    let shown = 0;
    rows.forEach((row) => {
      const status = row.dataset.resStatus || '';
      const matches =
        mode === 'checkins'
          ? ['PENDING', 'CONFIRMED', 'CHECKED_IN'].includes(status)
          : mode === 'checkouts'
            ? ['CHECKED_IN', 'CHECKED_OUT'].includes(status)
            : mode && mode !== 'ALL' && mode !== 'all'
              ? status === mode
              : true;
      const show = matches && shown < 5;
      row.hidden = !show;
      if (show) shown += 1;
    });
  };

  filters.forEach((button) => {
    button.setAttribute('aria-pressed', String(button.classList.contains('is-active')));
    button.addEventListener('click', () => {
      filters.forEach((item) => {
        item.classList.toggle('is-active', item === button);
        item.setAttribute('aria-pressed', String(item === button));
      });
      applyResFilter(button.dataset.resFilter || 'all');
    });
  });

  if (rows.length && filters.length) {
    const activeFilter = document.querySelector('[data-res-filter].is-active');
    applyResFilter(activeFilter ? activeFilter.dataset.resFilter : 'all');
  }

  document.addEventListener('click', (event) => {
    const row = event.target.closest('tr[data-row-href]');
    if (row && !event.target.closest('a, button, input, select, form')) {
      window.location.href = row.dataset.rowHref;
    }
  });

  const calRoot = document.querySelector('[data-mgr-calendar]');
  if (calRoot) {
    const todayIso = calRoot.getAttribute('data-today-iso') || '';
    const baseHref = calRoot.getAttribute('data-cal-base-href') || '/staff/bookings/';
    const iso = todayIso.split('-').map(Number);
    const now = new Date();
    const todayY = iso[0] || now.getFullYear();
    const todayM = iso[1] ? iso[1] - 1 : now.getMonth();
    const todayD = iso[2] || now.getDate();
    const todayKey = `${todayY}-${String(todayM + 1).padStart(2, '0')}-${String(todayD).padStart(2, '0')}`;
    let selectedIso = todayKey;
    let viewY = todayY;
    let viewM = todayM;

    const gridEl = calRoot.querySelector('[data-cal-grid]');
    const labelEl = calRoot.querySelector('[data-cal-label]');
    const selectedLabelEl = calRoot.querySelector('[data-cal-selected-label]');
    const arrivalsEl = calRoot.querySelector('[data-cal-arrivals]');
    const departuresEl = calRoot.querySelector('[data-cal-departures]');
    const stayOversEl = calRoot.querySelector('[data-cal-stayovers]');
    const viewLinkEl = calRoot.querySelector('[data-cal-view-link]');
    const calDataEl = document.getElementById('mgr-cal-data');
    let calEvents = {};
    if (calDataEl) {
      try {
        calEvents = JSON.parse(calDataEl.textContent || '{}') || {};
      } catch {
        calEvents = {};
      }
    }

    const formatCalSelectedLabel = (dateIso) => {
      if (dateIso === todayKey) return 'Today';
      const parts = dateIso.split('-').map(Number);
      if (parts.length !== 3 || parts.some(Number.isNaN)) return dateIso;
      return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
      });
    };

    const updateCalSide = (dateIso) => {
      selectedIso = dateIso;
      const summary = calEvents[dateIso] || { arrivals: 0, departures: 0, stayOvers: 0 };
      if (selectedLabelEl) selectedLabelEl.textContent = formatCalSelectedLabel(dateIso);
      if (arrivalsEl) arrivalsEl.textContent = String(summary.arrivals ?? 0);
      if (departuresEl) departuresEl.textContent = String(summary.departures ?? 0);
      if (stayOversEl) stayOversEl.textContent = String(summary.stayOvers ?? 0);
      if (viewLinkEl) viewLinkEl.href = `${baseHref}?date=${encodeURIComponent(dateIso)}`;
    };

    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const renderCal = () => {
      if (!gridEl || !labelEl) return;
      const firstDay = new Date(Date.UTC(viewY, viewM, 1)).getUTCDay();
      const daysInMonth = new Date(Date.UTC(viewY, viewM + 1, 0)).getUTCDate();
      labelEl.textContent = new Date(Date.UTC(viewY, viewM, 1)).toLocaleString('en-US', {
        month: 'short', year: 'numeric', timeZone: 'UTC',
      });
      let html = weekdays.map((w) => `<div class="mgr-cal-head">${w}</div>`).join('');
      for (let b = 0; b < firstDay; b++) html += '<div class="mgr-cal-day is-empty"></div>';
      for (let d = 1; d <= daysInMonth; d++) {
        const dateIso = `${viewY}-${String(viewM + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const isToday = dateIso === todayKey;
        const isSelected = dateIso === selectedIso;
        const ev = calEvents[dateIso];
        const hasActivity = Boolean(ev && (ev.arrivals || ev.departures || ev.stayOvers));
        html += `<button type="button" class="mgr-cal-day${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}${hasActivity ? ' has-activity' : ''}" data-cal-date="${dateIso}"><span>${d}</span></button>`;
      }
      gridEl.innerHTML = html;
    };

    if (gridEl) {
      gridEl.addEventListener('click', (event) => {
        const dayBtn = event.target.closest('[data-cal-date]');
        if (!dayBtn) return;
        const dateIso = dayBtn.getAttribute('data-cal-date');
        if (!dateIso) return;
        gridEl.querySelectorAll('[data-cal-date].is-selected').forEach((el) => el.classList.remove('is-selected'));
        dayBtn.classList.add('is-selected');
        updateCalSide(dateIso);
      });
    }

    const prevBtn = calRoot.querySelector('[data-cal-prev]');
    const nextBtn = calRoot.querySelector('[data-cal-next]');
    if (prevBtn) prevBtn.addEventListener('click', () => { viewM -= 1; if (viewM < 0) { viewM = 11; viewY -= 1; } renderCal(); });
    if (nextBtn) nextBtn.addEventListener('click', () => { viewM += 1; if (viewM > 11) { viewM = 0; viewY += 1; } renderCal(); });
  }

  const revSelect = document.querySelector('[data-rev-range]');
  const revDataEl = document.getElementById('mgr-rev-data');
  if (revSelect && revDataEl) {
    let revRanges = {};
    try {
      revRanges = JSON.parse(revDataEl.textContent || '{}') || {};
    } catch {
      revRanges = {};
    }
    const formatInr = (val) => {
      const num = Number(val || 0);
      return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    };
    revSelect.addEventListener('change', () => {
      const range = revRanges[revSelect.value];
      if (!range) return;
      ['room', 'restaurant', 'events', 'other', 'total'].forEach((key) => {
        const el = document.querySelector(`[data-rev-item="${key}"]`);
        if (el && range[key] != null) {
          el.textContent = formatInr(range[key]);
        }
      });
    });
  }

  const ratingsCanvas = document.getElementById('ratings');
  const chartDataEl = document.getElementById('chart-data');
  if (ratingsCanvas && chartDataEl && window.Chart) {
    try {
      const data = JSON.parse(chartDataEl.textContent);
      new window.Chart(ratingsCanvas, {
        type: 'bar',
        data: {
          labels: data.labels,
          datasets: [{ label: 'Reviews', data: data.values, backgroundColor: '#1e3a2f', borderRadius: 3, maxBarThickness: 28 }],
        },
        options: {
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#e9e5db' } },
            x: { grid: { display: false } },
          },
        },
      });
    } catch {
      // Ignore malformed chart payload
    }
  }

  // Staff Room Status filters & slide-over detail drawer
  const roomSearchEl = document.querySelector('[data-room-search]');
  const roomTypeEl = document.querySelector('[data-room-type-filter]');
  const roomFloorEl = document.querySelector('[data-room-floor-filter]');
  const roomStatusEl = document.querySelector('[data-room-status-filter]');
  const roomRefreshBtn = document.querySelector('[data-room-refresh]');
  const roomRows = Array.from(document.querySelectorAll('[data-room-row]'));
  const roomTiles = Array.from(document.querySelectorAll('[data-room-tile]'));
  const roomFloorCards = Array.from(document.querySelectorAll('.rms-floor-card'));
  const roomEmptyRow = document.querySelector('[data-room-empty-filter]');
  const roomGridEmpty = document.querySelector('[data-room-grid-empty]');
  const roomsViewBtns = Array.from(document.querySelectorAll('[data-rooms-view]'));
  const roomsFloorGrid = document.getElementById('rooms-floor-grid');
  const roomsListWrap = document.getElementById('rooms-list-wrap');

  const setRoomsView = (view) => {
    const mode = view === 'list' ? 'list' : 'grid';
    if (roomsFloorGrid) roomsFloorGrid.hidden = mode !== 'grid';
    if (roomsListWrap) roomsListWrap.hidden = mode !== 'list';
    roomsViewBtns.forEach((btn) => {
      const active = (btn.dataset.roomsView || '').toLowerCase() === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  };

  if (roomsViewBtns.length && (roomsFloorGrid || roomsListWrap)) {
    const initialBtn = roomsViewBtns.find((btn) => btn.classList.contains('is-active'));
    if (initialBtn) setRoomsView(initialBtn.dataset.roomsView);
    roomsViewBtns.forEach((btn) => {
      btn.addEventListener('click', () => setRoomsView(btn.dataset.roomsView));
    });
  }

  const matchesRoomCriteria = (el, q, type, floor, status) => {
    const num = (el.dataset.roomNumber || '').toLowerCase();
    const rowType = el.dataset.roomType || '';
    const rowFloor = el.dataset.roomFloor || '';
    const rowStatus = el.dataset.roomStatus || '';
    const guest = (el.dataset.roomGuest || '').toLowerCase();

    const matchesSearch = !q || num.includes(q) || rowType.toLowerCase().includes(q) || guest.includes(q);
    const matchesType = !type || rowType === type;
    const matchesFloor = !floor || rowFloor === floor;
    const matchesStatus = !status || rowStatus === status;
    return matchesSearch && matchesType && matchesFloor && matchesStatus;
  };

  const applyRoomFilters = () => {
    if (!roomRows.length && !roomTiles.length) return;
    const q = (roomSearchEl?.value || '').trim().toLowerCase();
    const type = roomTypeEl?.value || '';
    const floor = roomFloorEl?.value || '';
    const status = roomStatusEl?.value || '';

    let visibleRows = 0;
    roomRows.forEach((row) => {
      const show = matchesRoomCriteria(row, q, type, floor, status);
      row.hidden = !show;
      if (show) visibleRows += 1;
    });

    let visibleTiles = 0;
    roomTiles.forEach((tile) => {
      const show = matchesRoomCriteria(tile, q, type, floor, status);
      tile.hidden = !show;
      if (show) visibleTiles += 1;
    });

    roomFloorCards.forEach((card) => {
      const tilesInCard = Array.from(card.querySelectorAll('[data-room-tile]'));
      if (!tilesInCard.length) return;
      const anyVisible = tilesInCard.some((tile) => !tile.hidden);
      card.hidden = !anyVisible;
    });

    if (roomEmptyRow) roomEmptyRow.hidden = visibleRows > 0;
    if (roomGridEmpty) roomGridEmpty.hidden = visibleTiles > 0;
  };

  roomSearchEl?.addEventListener('input', applyRoomFilters);
  roomTypeEl?.addEventListener('change', applyRoomFilters);
  roomFloorEl?.addEventListener('change', applyRoomFilters);
  const kpiCards = Array.from(document.querySelectorAll('[data-kpi-status]'));
  const syncKpiActive = () => {
    const val = (roomStatusEl?.value || '').trim() || 'ALL';
    kpiCards.forEach((k) => k.classList.toggle('is-active', k.dataset.kpiStatus === val));
  };
  roomStatusEl?.addEventListener('change', () => {
    syncKpiActive();
    applyRoomFilters();
  });
  kpiCards.forEach((card) => {
    card.addEventListener('click', () => {
      const target = card.dataset.kpiStatus || 'ALL';
      if (roomStatusEl) roomStatusEl.value = target === 'ALL' ? '' : target;
      syncKpiActive();
      applyRoomFilters();
    });
  });
  roomRefreshBtn?.addEventListener('click', () => window.location.reload());

  const drawer = document.getElementById('room-detail-drawer');
  const drawerBackdrop = document.getElementById('room-drawer-backdrop');
  const drawerDataEl = document.getElementById('room-drawer-data');

  if (drawer && drawerDataEl) {
    let roomsById = new Map();
    try {
      const parsed = JSON.parse(drawerDataEl.textContent || '[]');
      if (Array.isArray(parsed)) {
        roomsById = new Map(parsed.map((item) => [String(item.id), item]));
      }
    } catch {
      roomsById = new Map();
    }

    const titleEl = drawer.querySelector('[data-drawer-title]');
    const subtitleEl = drawer.querySelector('[data-drawer-subtitle]');
    const statusPillEl = drawer.querySelector('[data-drawer-status-pill]');
    const closeBtn = drawer.querySelector('[data-drawer-close]');
    const tabBtns = Array.from(drawer.querySelectorAll('[data-drawer-tab]'));
    const panels = new Map(
      Array.from(drawer.querySelectorAll('[data-drawer-panel]')).map((el) => [el.dataset.drawerPanel, el])
    );
    let lastDrawerTrigger = null;

    const esc = (val) => String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const fmtLabel = (val) => String(val || '')
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase()) || '—';

    const fmtInr = (val) => {
      if (val === null || val === undefined || val === '') return '—';
      const num = Number(val);
      if (Number.isNaN(num)) return esc(val);
      return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    };

    const fmtDateVal = (val) => {
      if (!val) return '—';
      const s = String(val);
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
        const d = new Date(s);
        if (!Number.isNaN(d.getTime())) {
          return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        }
      }
      return esc(s);
    };

    const setActiveTab = (tabName) => {
      tabBtns.forEach((btn) => {
        const active = btn.dataset.drawerTab === tabName;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      panels.forEach((panel, key) => {
        panel.hidden = key !== tabName;
      });
    };

    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => setActiveTab(btn.dataset.drawerTab));
    });

    const renderStayPanel = (room) => {
      const b = room.activeBooking;
      if (!b) {
        const cap = room.capacity || room.max_guests;
        const rate = room.base_price || room.price_per_night;
        return `
          <div class="rms-drawer-section">
            <h3>Room Overview</h3>
            <div class="rms-detail-grid">
              <div class="rms-detail-item"><span class="rms-detail-label">Room Number</span><span class="rms-detail-val">Room ${esc(room.number)}</span></div>
              <div class="rms-detail-item"><span class="rms-detail-label">Room Type</span><span class="rms-detail-val">${esc(room.room_type_name || '—')}</span></div>
              <div class="rms-detail-item"><span class="rms-detail-label">Floor</span><span class="rms-detail-val">Floor ${esc(room.floor ?? '—')}</span></div>
              <div class="rms-detail-item"><span class="rms-detail-label">Capacity</span><span class="rms-detail-val">${cap ? `${esc(cap)} Guests` : '—'}</span></div>
              <div class="rms-detail-item"><span class="rms-detail-label">Nightly Rate</span><span class="rms-detail-val">${fmtInr(rate)}</span></div>
              <div class="rms-detail-item"><span class="rms-detail-label">Current Status</span><span class="rms-detail-val">${esc(fmtLabel(room.status))}</span></div>
            </div>
          </div>
          <div class="rms-drawer-empty">
            This room is currently vacant. Use the inline status selector in the table to update its readiness.
          </div>
        `;
      }

      const bookingId = esc(b.id);
      const bookingUrl = `/staff/bookings/${bookingId}/`;
      const guestName = b.guest_name || b.guestName || '—';
      const checkIn = b.check_in || b.checkIn;
      const checkOut = b.check_out || b.checkOut;
      const nights = b.nights ?? b.num_nights ?? '—';
      const guests = b.guests ?? b.num_guests ?? b.adults ?? '—';
      const roomCharges = b.room_charges ?? b.roomCharges ?? b.subtotal;
      const taxes = b.taxes ?? b.tax_amount;
      const totalPayable = b.total_payable ?? b.total_amount ?? b.total;
      const paymentStatus = b.payment_status || b.paymentStatus || 'PENDING';
      const amountReceived = b.amount_received ?? b.paid_amount ?? 0;
      const balanceDue = b.balance_due ?? b.balanceDue ?? (totalPayable != null ? Math.max(0, Number(totalPayable) - Number(amountReceived || 0)) : null);

      return `
        <div class="rms-drawer-section">
          <h3>Reservation &amp; Stay Information</h3>
          <div class="rms-detail-grid">
            <div class="rms-detail-item"><span class="rms-detail-label">Booking Reference</span><span class="rms-detail-val">${esc(b.reference || `#${bookingId}`)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Guest Name</span><span class="rms-detail-val">${esc(guestName)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Check-in</span><span class="rms-detail-val">${fmtDateVal(checkIn)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Check-out</span><span class="rms-detail-val">${fmtDateVal(checkOut)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Nights</span><span class="rms-detail-val">${esc(nights)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Guests</span><span class="rms-detail-val">${esc(guests)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Room Charges</span><span class="rms-detail-val">${fmtInr(roomCharges)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Taxes</span><span class="rms-detail-val">${fmtInr(taxes)}</span></div>
            <div class="rms-detail-item is-full"><span class="rms-detail-label">Total Payable</span><span class="rms-detail-val">${fmtInr(totalPayable)}</span></div>
          </div>
        </div>

        <div class="rms-drawer-section">
          <h3>Payment Information</h3>
          <div class="rms-detail-grid">
            <div class="rms-detail-item"><span class="rms-detail-label">Payment Status</span><span class="rms-detail-val">${esc(fmtLabel(paymentStatus))}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Amount Received</span><span class="rms-detail-val">${fmtInr(amountReceived)}</span></div>
            <div class="rms-detail-item is-full"><span class="rms-detail-label">Balance Due</span><span class="rms-detail-val">${fmtInr(balanceDue)}</span></div>
          </div>
        </div>

        <div class="rms-drawer-actions">
          <a href="${bookingUrl}" class="btn btn-sm btn-primary">View Booking</a>
          <a href="${bookingUrl}" class="btn btn-sm btn-outline-dark">Check Out</a>
          <a href="${bookingUrl}" class="btn btn-sm btn-outline-dark">Extend Stay</a>
        </div>
      `;
    };

    const renderGuestPanel = (room) => {
      const b = room.activeBooking;
      if (!b) {
        return '<div class="rms-drawer-empty">No active guest is assigned to this room.</div>';
      }
      const guestName = b.guest_name || b.guestName || '—';
      const email = b.guest_email || b.email || '—';
      const mobile = b.guest_phone || b.mobile || b.phone || '—';
      const requests = b.special_requests || b.specialRequests || b.notes || 'None';

      return `
        <div class="rms-drawer-section">
          <h3>Guest Contact &amp; Preferences</h3>
          <div class="rms-detail-grid">
            <div class="rms-detail-item is-full"><span class="rms-detail-label">Guest Name</span><span class="rms-detail-val">${esc(guestName)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Email</span><span class="rms-detail-val">${esc(email)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Mobile</span><span class="rms-detail-val">${esc(mobile)}</span></div>
            <div class="rms-detail-item is-full"><span class="rms-detail-label">Special Requests</span><span class="rms-detail-val">${esc(requests)}</span></div>
          </div>
        </div>
      `;
    };

    const renderServicesPanel = (room) => {
      const list = Array.isArray(room.services) && room.services.length
        ? room.services
        : (room.activeBooking && Array.isArray(room.activeBooking.services) ? room.activeBooking.services : []);
      if (!list.length) {
        return '<div class="rms-drawer-empty">No service orders recorded for this stay.</div>';
      }
      return `
        <div class="rms-list-stack">
          ${list.map((svc) => `
            <div class="rms-list-card">
              <div class="rms-list-card-top">
                <span class="rms-list-card-title">${esc(svc.name || svc.service_name || svc.title || 'Service Order')}</span>
                <span class="rms-status-pill">${esc(fmtLabel(svc.status || 'REQUESTED'))}</span>
              </div>
              <div class="rms-list-card-meta">
                ${svc.quantity ? `Qty ${esc(svc.quantity)} &middot; ` : ''}${svc.amount != null || svc.price != null ? fmtInr(svc.amount ?? svc.price) : ''}${svc.created_at ? ` &middot; ${fmtDateVal(svc.created_at)}` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      `;
    };

    const renderHistoryPanel = (room) => {
      const history = Array.isArray(room.history) ? room.history : [];
      if (!history.length) {
        return '<div class="rms-drawer-empty">No recent booking history found for this room.</div>';
      }
      return `
        <div class="rms-list-stack">
          ${history.map((item) => `
            <div class="rms-list-card">
              <div class="rms-list-card-top">
                <span class="rms-list-card-title">${esc(item.guest_name || item.guestName || 'Guest')} ${item.reference ? `(${esc(item.reference)})` : ''}</span>
                <span class="rms-status-pill">${esc(fmtLabel(item.status || 'COMPLETED'))}</span>
              </div>
              <div class="rms-list-card-meta">
                ${fmtDateVal(item.check_in || item.checkIn)} &rarr; ${fmtDateVal(item.check_out || item.checkOut)}
              </div>
            </div>
          `).join('')}
        </div>
      `;
    };

    const openDrawer = (roomId, triggerEl) => {
      const room = roomsById.get(String(roomId));
      if (!room) return;
      lastDrawerTrigger = triggerEl || document.activeElement;

      if (titleEl) titleEl.textContent = `Room ${room.number}`;
      if (subtitleEl) subtitleEl.textContent = `${room.room_type_name || 'Room'} · Floor ${room.floor ?? '—'}`;
      if (statusPillEl) {
        const statusKey = String(room.status || '').toLowerCase();
        statusPillEl.className = `rms-status-pill rms-status-pill--${statusKey}`;
        statusPillEl.textContent = fmtLabel(room.status);
      }

      panels.get('stay').innerHTML = renderStayPanel(room);
      panels.get('guest').innerHTML = renderGuestPanel(room);
      panels.get('services').innerHTML = renderServicesPanel(room);
      panels.get('history').innerHTML = renderHistoryPanel(room);
      setActiveTab('stay');

      if (drawerBackdrop) drawerBackdrop.hidden = false;
      drawer.hidden = false;
      window.requestAnimationFrame(() => drawer.classList.add('is-open'));
      closeBtn?.focus();
    };

    const closeDrawer = () => {
      drawer.classList.remove('is-open');
      drawer.hidden = true;
      if (drawerBackdrop) drawerBackdrop.hidden = true;
      if (lastDrawerTrigger && typeof lastDrawerTrigger.focus === 'function') {
        lastDrawerTrigger.focus();
      }
    };

    document.addEventListener('click', (event) => {
      const eyeBtn = event.target.closest('button[data-open-room]');
      if (eyeBtn) {
        event.stopPropagation();
        openDrawer(eyeBtn.dataset.openRoom, eyeBtn);
        return;
      }

      const row = event.target.closest('tr[data-open-room], [data-room-tile][data-open-room]');
      if (row && !event.target.closest('form, button, a, select, input, label')) {
        openDrawer(row.dataset.openRoom, row);
      }
    });

    closeBtn?.addEventListener('click', closeDrawer);
    drawerBackdrop?.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !drawer.hidden) closeDrawer();
    });

    const urlRoom = new URLSearchParams(window.location.search).get('room');
    if (urlRoom && roomsById.has(String(urlRoom))) {
      openDrawer(urlRoom);
    }
  }

  // Room Allocation Grid
  const allocFilters = Array.from(document.querySelectorAll('[data-alloc-filter]'));
  const allocRooms = Array.from(document.querySelectorAll('[data-alloc-room]'));
  const allocSelectedLabel = document.querySelector('[data-alloc-selected-label]');
  const allocRoomInput = document.querySelector('input[name="room_id"]');
  const allocForm = allocRoomInput?.closest('form');
  const allocSubmitBtn = allocForm?.querySelector('[data-alloc-submit], button[type="submit"], input[type="submit"]');

  if (allocSubmitBtn && allocRoomInput && !allocRoomInput.value) {
    allocSubmitBtn.disabled = true;
  }

  const applyAllocFilter = (filterVal) => {
    const mode = (filterVal || 'all').toLowerCase();
    allocRooms.forEach((tile) => {
      if (mode === 'all') {
        tile.hidden = false;
        return;
      }
      const status = (tile.dataset.allocStatus || '').toLowerCase();
      const floor = (tile.dataset.allocFloor || '').toLowerCase();
      const type = (tile.dataset.allocType || '').toLowerCase();
      const matches =
        status === mode ||
        floor === mode ||
        type === mode ||
        (mode === 'available' && tile.classList.contains('is-available'));
      tile.hidden = !matches;
    });
  };

  allocFilters.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.classList.contains('is-active')));
    btn.addEventListener('click', () => {
      allocFilters.forEach((other) => {
        const active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-pressed', String(active));
      });
      applyAllocFilter(btn.dataset.allocFilter || 'all');
    });
  });

  allocRooms.forEach((tile) => {
    tile.addEventListener('click', () => {
      if (
        tile.disabled ||
        tile.getAttribute('aria-disabled') === 'true' ||
        tile.dataset.allocSelectable === 'false' ||
        tile.classList.contains('is-occupied') ||
        tile.classList.contains('is-maintenance') ||
        tile.classList.contains('is-unavailable')
      ) {
        return;
      }
      allocRooms.forEach((other) => {
        const selected = other === tile;
        other.classList.toggle('is-selected', selected);
        other.setAttribute('aria-pressed', String(selected));
      });
      const roomId = tile.dataset.allocRoom || '';
      const roomLabel = tile.dataset.allocLabel || (tile.dataset.allocNumber ? `Room ${tile.dataset.allocNumber}` : tile.textContent.trim());
      if (allocRoomInput) allocRoomInput.value = roomId;
      if (allocSelectedLabel) allocSelectedLabel.textContent = roomLabel;
      if (allocSubmitBtn) allocSubmitBtn.disabled = !roomId;
    });
  });

  // Toast Notification System
  const toastRegion = document.getElementById('taj-toast-region');
  const showToast = (message, tone = 'info') => {
    if (!toastRegion || !message) return;
    const toast = document.createElement('div');
    toast.className = `taj-toast taj-toast--${tone}`;
    toast.setAttribute('role', tone === 'danger' ? 'alert' : 'status');

    const iconMap = { success: '✓', danger: '!', warning: '!', info: 'i' };
    const iconSpan = document.createElement('span');
    iconSpan.className = 'taj-toast-icon';
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.textContent = iconMap[tone] || 'i';

    const textSpan = document.createElement('span');
    textSpan.className = 'taj-toast-text';
    textSpan.textContent = message;

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'taj-toast-close';
    dismissBtn.setAttribute('aria-label', 'Dismiss notification');
    dismissBtn.innerHTML = '&times;';

    const dismiss = () => {
      toast.classList.add('is-leaving');
      window.setTimeout(() => toast.remove(), 220);
    };

    dismissBtn.addEventListener('click', dismiss);
    toast.appendChild(iconSpan);
    toast.appendChild(textSpan);
    toast.appendChild(dismissBtn);
    toastRegion.appendChild(toast);

    window.setTimeout(dismiss, 5000);
  };

  window.tajToast = showToast;

  if (toastRegion) {
    document.querySelectorAll('.alert-success, .alert-danger, .alert-warning').forEach((alertEl) => {
      if (alertEl.closest('#taj-confirm-modal') || alertEl.classList.contains('no-toast')) return;
      const text = alertEl.textContent.trim();
      if (!text) return;
      const tone = alertEl.classList.contains('alert-danger')
        ? 'danger'
        : alertEl.classList.contains('alert-warning')
          ? 'warning'
          : 'success';
      showToast(text, tone);
    });
  }

  // =========================================================
  // Guests Management Split Panel & Live Filters
  // =========================================================
  const guestPanel = document.getElementById('guest-detail-panel');
  const guestDataEl = document.getElementById('guests-panel-data');
  const guestSearchEl = document.querySelector('[data-guest-search]');
  const guestStatusFilterEl = document.querySelector('[data-guest-status-filter]');
  const guestVerifyFilterEl = document.querySelector('[data-guest-verify-filter]');
  const guestRows = Array.from(document.querySelectorAll('[data-guest-row]'));
  const guestEmptyEl = document.querySelector('[data-guest-empty], [data-guest-empty-filter]');

  const applyGuestFilters = () => {
    if (!guestRows.length) return;
    const q = (guestSearchEl?.value || '').trim().toLowerCase();
    const statusVal = (guestStatusFilterEl?.value || '').trim().toLowerCase();
    const verifyVal = (guestVerifyFilterEl?.value || '').trim().toLowerCase();
    let visibleCount = 0;

    guestRows.forEach((row) => {
      const hay = (row.dataset.guestSearch || row.textContent || '').toLowerCase();
      const rowStatus = (row.dataset.guestStatus || '').toLowerCase();
      const rowVerify = (row.dataset.guestVerify || row.dataset.guestVerified || '').toLowerCase();

      const matchesSearch = !q || hay.includes(q);
      const matchesStatus = !statusVal || statusVal === 'all' || rowStatus === statusVal;
      const matchesVerify = !verifyVal || verifyVal === 'all' || rowVerify === verifyVal;
      const show = matchesSearch && matchesStatus && matchesVerify;

      row.hidden = !show;
      if (show) visibleCount += 1;
    });

    if (guestEmptyEl) guestEmptyEl.hidden = visibleCount > 0;
  };

  guestSearchEl?.addEventListener('input', applyGuestFilters);
  guestStatusFilterEl?.addEventListener('change', applyGuestFilters);
  guestVerifyFilterEl?.addEventListener('change', applyGuestFilters);

  if (guestPanel && guestDataEl) {
    let guestsById = new Map();
    try {
      const parsed = JSON.parse(guestDataEl.textContent || '[]');
      if (Array.isArray(parsed)) {
        guestsById = new Map(parsed.map((item) => [String(item.id), item]));
      } else if (parsed && typeof parsed === 'object') {
        guestsById = new Map(Object.entries(parsed).map(([k, v]) => [String(k), v]));
      }
    } catch {
      guestsById = new Map();
    }

    const escGuest = (val) => String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const fmtGuestDate = (val) => {
      if (!val) return '—';
      const s = String(val);
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
        const d = new Date(s);
        if (!Number.isNaN(d.getTime())) {
          return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        }
      }
      return escGuest(s);
    };

    const fmtGuestInr = (val) => {
      if (val === null || val === undefined || val === '') return '—';
      const num = Number(val);
      if (Number.isNaN(num)) return escGuest(val);
      return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    };

    const guestInitials = (name) => {
      const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return 'G';
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    };

    const renderGuestDetail = (guest, activeTab = 'profile') => {
      const name = guest.full_name || guest.name || 'Guest';
      const email = guest.email || '—';
      const mobile = guest.mobile || guest.phone || '—';
      const statusLabel = guest.status || (guest.is_active === false ? 'Disabled' : 'Active');
      const verified = Boolean(guest.is_verified || guest.verified || guest.id_verified);
      const bookings = Array.isArray(guest.bookings) ? guest.bookings : [];
      const history = Array.isArray(guest.history) ? guest.history : bookings;
      const profileUrl = guest.profileUrl || `/panel/customers/${encodeURIComponent(guest.id)}/`;

      const profileHtml = `
        <div class="rms-detail-grid">
          <div class="rms-detail-item"><span class="rms-detail-label">Email</span><span class="rms-detail-val">${escGuest(email)}</span></div>
          <div class="rms-detail-item"><span class="rms-detail-label">Mobile</span><span class="rms-detail-val">${escGuest(mobile)}</span></div>
          <div class="rms-detail-item"><span class="rms-detail-label">Account Status</span><span class="rms-detail-val">${escGuest(statusLabel)}</span></div>
          <div class="rms-detail-item"><span class="rms-detail-label">Verification</span><span class="rms-detail-val">${verified ? 'Verified' : 'Unverified'}</span></div>
          <div class="rms-detail-item"><span class="rms-detail-label">ID / Document</span><span class="rms-detail-val">${escGuest(guest.id_type || guest.document_type || '—')}${guest.id_number ? ` · ${escGuest(guest.id_number)}` : ''}</span></div>
          <div class="rms-detail-item"><span class="rms-detail-label">Total Stays</span><span class="rms-detail-val">${escGuest(guest.booking_count ?? guest.n ?? bookings.length)}</span></div>
          ${guest.address ? `<div class="rms-detail-item is-full"><span class="rms-detail-label">Address</span><span class="rms-detail-val">${escGuest(guest.address)}</span></div>` : ''}
          ${guest.notes ? `<div class="rms-detail-item is-full"><span class="rms-detail-label">Preferences / Notes</span><span class="rms-detail-val">${escGuest(guest.notes)}</span></div>` : ''}
        </div>
        <div class="rms-drawer-actions">
          <a href="${escGuest(profileUrl)}" class="btn btn-sm btn-primary">Open Full Profile</a>
        </div>
      `;

      const renderBookingCards = (list, emptyText) => {
        if (!list.length) return `<div class="rms-drawer-empty">${escGuest(emptyText)}</div>`;
        return `
          <div class="rms-list-stack">
            ${list.map((b) => `
              <div class="rms-list-card">
                <div class="rms-list-card-top">
                  <span class="rms-list-card-title">${escGuest(b.reference || `#${b.id}`)} · ${escGuest(b.room_number ? `Room ${b.room_number}` : (b.room_type_name || 'Room'))}</span>
                  <span class="rms-status-pill">${escGuest(String(b.status || '').replace(/_/g, ' '))}</span>
                </div>
                <div class="rms-list-card-meta">
                  ${fmtGuestDate(b.check_in)} &rarr; ${fmtGuestDate(b.check_out)}${b.total_amount != null ? ` &middot; ${fmtGuestInr(b.total_amount)}` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        `;
      };

      guestPanel.innerHTML = `
        <div class="d-flex align-items-center gap-3 mb-2">
          <span class="guest-avatar-sm" aria-hidden="true">${escGuest(guestInitials(name))}</span>
          <div class="min-w-0">
            <h2 class="h5 mb-0 text-truncate">${escGuest(name)}</h2>
            <div class="text-muted small text-truncate">${escGuest(email)} · ${escGuest(mobile)}</div>
          </div>
        </div>
        <div class="guest-profile-tabs" role="tablist" aria-label="Guest detail sections">
          <button type="button" class="guest-profile-tab${activeTab === 'profile' ? ' is-active' : ''}" role="tab" aria-selected="${activeTab === 'profile'}" data-guest-tab="profile">Profile</button>
          <button type="button" class="guest-profile-tab${activeTab === 'bookings' ? ' is-active' : ''}" role="tab" aria-selected="${activeTab === 'bookings'}" data-guest-tab="bookings">Bookings (${bookings.length})</button>
          <button type="button" class="guest-profile-tab${activeTab === 'history' ? ' is-active' : ''}" role="tab" aria-selected="${activeTab === 'history'}" data-guest-tab="history">History (${history.length})</button>
        </div>
        <div data-guest-panel="profile"${activeTab !== 'profile' ? ' hidden' : ''}>${profileHtml}</div>
        <div data-guest-panel="bookings"${activeTab !== 'bookings' ? ' hidden' : ''}>${renderBookingCards(bookings, 'No bookings found for this guest.')}</div>
        <div data-guest-panel="history"${activeTab !== 'history' ? ' hidden' : ''}>${renderBookingCards(history, 'No past stay history recorded.')}</div>
      `;

      const tabButtons = Array.from(guestPanel.querySelectorAll('[data-guest-tab]'));
      const tabPanels = Array.from(guestPanel.querySelectorAll('[data-guest-panel]'));
      tabButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.dataset.guestTab;
          tabButtons.forEach((other) => {
            const active = other === btn;
            other.classList.toggle('is-active', active);
            other.setAttribute('aria-selected', String(active));
          });
          tabPanels.forEach((panel) => {
            panel.hidden = panel.dataset.guestPanel !== target;
          });
        });
      });
    };

    const openGuest = (guestId, triggerEl) => {
      const guest = guestsById.get(String(guestId));
      if (!guest) return;
      document.querySelectorAll('[data-open-guest].is-selected').forEach((el) => el.classList.remove('is-selected'));
      const row = triggerEl?.closest('[data-open-guest]') || triggerEl;
      row?.classList.add('is-selected');
      renderGuestDetail(guest, 'profile');
    };

    document.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-open-guest]');
      if (!trigger) return;
      if (trigger.tagName === 'TR' && event.target.closest('a, button, form, input, select')) return;
      if (trigger.tagName === 'A') event.preventDefault();
      openGuest(trigger.dataset.openGuest, trigger);
    });
  }

  // =========================================================
  // Front Desk Queue & Detail Panel
  // =========================================================
  const fdFilters = Array.from(document.querySelectorAll('[data-fd-filter]'));
  const fdRows = Array.from(document.querySelectorAll('[data-fd-row]'));
  const fdEmptyEl = document.querySelector('[data-fd-empty], [data-fd-empty-filter]');
  const fdPanel = document.getElementById('fd-detail-panel');
  const fdDataEl = document.getElementById('fd-queue-data');

  const applyFdFilter = (filterVal) => {
    const mode = (filterVal || 'all').trim().toLowerCase();
    let visibleCount = 0;
    fdRows.forEach((row) => {
      if (mode === 'all') {
        row.hidden = false;
        visibleCount += 1;
        return;
      }
      const status = (row.dataset.fdStatus || '').toLowerCase();
      const category = (row.dataset.fdCategory || '').toLowerCase();
      const queue = (row.dataset.fdQueue || '').toLowerCase();
      const show = status === mode || category === mode || queue === mode;
      row.hidden = !show;
      if (show) visibleCount += 1;
    });
    if (fdEmptyEl) fdEmptyEl.hidden = visibleCount > 0;
  };

  fdFilters.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.classList.contains('is-active')));
    btn.addEventListener('click', () => {
      fdFilters.forEach((other) => {
        const active = other === btn;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-pressed', String(active));
      });
      applyFdFilter(btn.dataset.fdFilter || 'all');
    });
  });

  if (fdPanel && fdDataEl) {
    let fdById = new Map();
    try {
      const parsed = JSON.parse(fdDataEl.textContent || '[]');
      if (Array.isArray(parsed)) {
        fdById = new Map(parsed.map((item) => [String(item.id), item]));
      } else if (parsed && typeof parsed === 'object') {
        fdById = new Map(Object.entries(parsed).map(([k, v]) => [String(k), v]));
      }
    } catch {
      fdById = new Map();
    }

    const fmtFdDate = (val) => {
      if (!val) return '—';
      const s = String(val);
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
        const d = new Date(s);
        if (!Number.isNaN(d.getTime())) {
          return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        }
      }
      return s;
    };

    const openFdBooking = (bookingId, triggerEl) => {
      const b = fdById.get(String(bookingId));
      if (!b) return;

      document.querySelectorAll('[data-open-fd-booking].is-selected').forEach((el) => el.classList.remove('is-selected'));
      const row = triggerEl?.closest('[data-open-fd-booking]') || triggerEl;
      row?.classList.add('is-selected');

      const emptyState = fdPanel.querySelector('[data-fd-empty-state]');
      const contentWrap = fdPanel.querySelector('[data-fd-content]');
      if (emptyState) emptyState.hidden = true;
      if (contentWrap) contentWrap.hidden = false;

      const id = encodeURIComponent(String(b.id));
      const ref = b.reference || `#${b.id}`;
      const guestName = b.customer_name || b.guest_name || b.guestName || '—';
      const roomLabel = b.room_number ? `Room ${b.room_number}` : (b.room_type_name || 'Unassigned');
      const datesLabel = `${fmtFdDate(b.check_in)} – ${fmtFdDate(b.check_out)}`;
      const statusLabel = String(b.status || '').replace(/_/g, ' ');

      const fieldMap = {
        reference: ref,
        guest: guestName,
        email: b.customer_email || b.guest_email || b.email || '—',
        mobile: b.customer_mobile || b.guest_phone || b.mobile || '—',
        room: roomLabel,
        room_type: b.room_type_name || '—',
        dates: datesLabel,
        check_in: fmtFdDate(b.check_in),
        check_out: fmtFdDate(b.check_out),
        guests: b.guests ?? b.num_guests ?? '—',
        nights: b.nights ?? '—',
        payment_status: b.payment_status || '—',
        status: statusLabel,
        total: b.total_amount != null ? `₹${Number(b.total_amount).toLocaleString('en-IN')}` : '—',
        requests: b.special_requests || b.notes || 'None',
      };

      Object.entries(fieldMap).forEach(([key, value]) => {
        fdPanel.querySelectorAll(`[data-fd-field="${key}"]`).forEach((el) => {
          el.textContent = String(value);
        });
      });

      const payloadJson = JSON.stringify({
        reference: ref,
        guest: guestName,
        room: roomLabel,
        dates: datesLabel,
        status: statusLabel,
      });

      const allocateForm = fdPanel.querySelector('form[data-fd-action="allocate"], form[data-fd-form="allocate"]');
      if (allocateForm) {
        allocateForm.action = b.allocateAction || `/staff/bookings/${id}/allocate`;
        allocateForm.dataset.confirmPayload = payloadJson;
      }

      const checkinForm = fdPanel.querySelector('form[data-fd-action="checkin"], form[data-fd-form="checkin"]');
      if (checkinForm) {
        checkinForm.action = b.checkinAction || `/staff/bookings/${id}/checkin`;
        checkinForm.dataset.confirmPayload = payloadJson;
      }

      const cancelForm = fdPanel.querySelector('form[data-fd-action="cancel"], form[data-fd-form="cancel"]');
      if (cancelForm) {
        cancelForm.action = b.cancelAction || `/staff/bookings/${id}/cancel`;
        cancelForm.dataset.confirmPayload = payloadJson;
      }

      const viewLink = fdPanel.querySelector('a[data-fd-action="view"], a[data-fd-link="view"]');
      if (viewLink) {
        viewLink.href = b.detailUrl || `/staff/bookings/${id}/`;
      }
    };

    document.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-open-fd-booking]');
      if (!trigger) return;
      if (trigger.tagName === 'TR' && event.target.closest('a, button, form, input, select')) return;
      if (trigger.tagName === 'A') event.preventDefault();
      openFdBooking(trigger.dataset.openFdBooking, trigger);
    });
  }
})();

(() => {
  const escHtml = (val) => String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const fmtInr = (val) => {
    if (val === null || val === undefined || val === '') return '—';
    const num = Number(val);
    if (Number.isNaN(num)) return String(val);
    return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  };

  const fmtDate = (val) => {
    if (!val) return '—';
    const s = String(val);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
      const d = new Date(s);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      }
    }
    return s;
  };

  // =========================================================
  // 1. Generic Modal Open / Close ([data-open-modal], [data-close-modal])
  // =========================================================
  const openGenericModal = (modal) => {
    if (!modal) return;
    modal.hidden = false;
    modal.classList.add('is-open');
    if (modal.classList.contains('pms-modal') || modal.dataset.modalDisplay === 'flex') {
      modal.style.display = 'flex';
    }
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('taj-modal-open');
    const firstFocusable = modal.querySelector('input:not([type="hidden"]), select, textarea, button:not([disabled]), [href]');
    firstFocusable?.focus();
  };

  const closeGenericModal = (modal) => {
    if (!modal || modal.id === 'taj-confirm-modal') return;
    modal.classList.remove('is-open');
    modal.hidden = true;
    modal.style.display = '';
    modal.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.pms-modal.is-open, [data-modal].is-open')) {
      document.body.classList.remove('taj-modal-open');
    }
  };

  document.addEventListener('click', (event) => {
    const openTrigger = event.target.closest('[data-open-modal]');
    if (openTrigger) {
      const modalId = openTrigger.getAttribute('data-open-modal');
      if (modalId) {
        const targetModal = document.getElementById(modalId);
        if (targetModal) {
          event.preventDefault();
          openGenericModal(targetModal);
        }
      }
      return;
    }

    const closeTrigger = event.target.closest('[data-close-modal]');
    if (closeTrigger) {
      const targetId = closeTrigger.getAttribute('data-close-modal');
      const modal = targetId
        ? document.getElementById(targetId)
        : closeTrigger.closest('.pms-modal, [data-modal], [role="dialog"], .modal');
      if (modal) {
        event.preventDefault();
        closeGenericModal(modal);
      }
      return;
    }

    const openBackdropModal = event.target.classList?.contains('is-open')
      && (event.target.classList.contains('pms-modal') || event.target.hasAttribute('data-modal'))
      ? event.target
      : null;
    if (openBackdropModal) {
      closeGenericModal(openBackdropModal);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    document.querySelectorAll('.pms-modal.is-open, [data-modal].is-open').forEach((modal) => {
      closeGenericModal(modal);
    });
  });

  // =========================================================
  // 2. Staff Management (/panel/staff/manage/)
  // =========================================================
  const smSearch = document.getElementById('sm-search');
  const smDept = document.getElementById('sm-dept');
  const smRole = document.getElementById('sm-role');
  const smStatus = document.getElementById('sm-status');
  const smRows = Array.from(document.querySelectorAll('[data-sm-row]'));
  const smEmpty = document.querySelector('[data-sm-empty]');
  const smCount = document.querySelector('[data-sm-count]');

  if (smRows.length && (smSearch || smDept || smRole || smStatus)) {
    const filterStaffRows = () => {
      const q = (smSearch?.value || '').trim().toLowerCase();
      const dept = (smDept?.value || '').trim().toLowerCase();
      const role = (smRole?.value || '').trim().toLowerCase();
      const status = (smStatus?.value || '').trim().toLowerCase();
      let visible = 0;

      smRows.forEach((row) => {
        const hay = (row.dataset.smSearch || `${row.dataset.smName || ''} ${row.dataset.smEmail || ''} ${row.textContent || ''}`).toLowerCase();
        const rDept = (row.dataset.smDept || row.dataset.dept || '').trim().toLowerCase();
        const rRole = (row.dataset.smRole || row.dataset.role || '').trim().toLowerCase();
        const rStatus = (row.dataset.smStatus || row.dataset.status || '').trim().toLowerCase();

        const show = (!q || hay.includes(q))
          && (!dept || rDept === dept)
          && (!role || rRole === role)
          && (!status || rStatus === status);
        row.hidden = !show;
        if (show) visible += 1;
      });

      if (smEmpty) smEmpty.hidden = visible > 0;
      if (smCount) smCount.textContent = `${visible} of ${smRows.length} staff`;
    };

    smSearch?.addEventListener('input', filterStaffRows);
    smDept?.addEventListener('change', filterStaffRows);
    smRole?.addEventListener('change', filterStaffRows);
    smStatus?.addEventListener('change', filterStaffRows);
  }

  const viewStaffModal = document.getElementById('view-staff-modal');
  if (viewStaffModal) {
    const staffDataEl = document.getElementById('sm-staff-data');
    let staffMap = new Map();
    if (staffDataEl) {
      try {
        const parsed = JSON.parse(staffDataEl.textContent || '[]');
        if (Array.isArray(parsed)) {
          staffMap = new Map(parsed.map((item) => [String(item.id), item]));
        }
      } catch {
        staffMap = new Map();
      }
    }

    document.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-view-staff]');
      if (!btn) return;
      const raw = (btn.dataset.viewStaff || '').trim();
      let staff = null;
      if (raw.startsWith('{')) {
        try { staff = JSON.parse(raw); } catch { staff = null; }
      } else if (raw && staffMap.has(raw)) {
        staff = staffMap.get(raw);
      }
      if (!staff) return;

      const fields = {
        full_name: staff.full_name || staff.name || '—',
        name: staff.full_name || staff.name || '—',
        email: staff.email || '—',
        mobile: staff.mobile || staff.phone || '—',
        department: (staff.department || '—').replace(/_/g, ' '),
        role: (staff.assigned_role || staff.role || '—').replace(/_/g, ' '),
        status: staff.employment_status || (staff.is_active === false ? 'Disabled' : 'Active'),
        employee_code: staff.employee_code || '—',
        salary: staff.salary != null ? fmtInr(staff.salary) : '—',
        joined: fmtDate(staff.created_at || staff.joined_at),
      };

      Object.entries(fields).forEach(([key, val]) => {
        viewStaffModal.querySelectorAll(`[data-sm-field="${key}"], [data-staff-field="${key}"]`).forEach((el) => {
          el.textContent = String(val);
        });
      });

      openGenericModal(viewStaffModal);
    });
  }

  // =========================================================
  // 3. Workforce (/operations/workforce/)
  // =========================================================
  const wfTabs = Array.from(document.querySelectorAll('[data-wf-tab]'));
  const wfPanels = Array.from(document.querySelectorAll('[data-wf-panel]'));
  if (wfTabs.length && wfPanels.length) {
    const activateWfTab = (tabName) => {
      wfTabs.forEach((tab) => {
        const active = tab.dataset.wfTab === tabName;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
      });
      wfPanels.forEach((panel) => {
        panel.hidden = panel.dataset.wfPanel !== tabName;
      });
    };

    wfTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        activateWfTab(tab.dataset.wfTab || '');
      });
    });
  }

  const wfDateFilter = document.getElementById('wf-shift-date') || document.querySelector('[data-wf-date-filter]');
  const wfDeptFilter = document.getElementById('wf-shift-dept') || document.querySelector('[data-wf-dept-filter]');
  const wfShiftRows = Array.from(document.querySelectorAll('[data-wf-shift-row]'));
  if (wfShiftRows.length && (wfDateFilter || wfDeptFilter)) {
    const filterShifts = () => {
      const dateVal = (wfDateFilter?.value || '').trim();
      const deptVal = (wfDeptFilter?.value || '').trim().toLowerCase();
      wfShiftRows.forEach((row) => {
        const rDate = (row.dataset.wfDate || row.dataset.date || '').trim();
        const rDept = (row.dataset.wfDept || row.dataset.dept || '').trim().toLowerCase();
        const matchDate = !dateVal || rDate.startsWith(dateVal);
        const matchDept = !deptVal || rDept === deptVal;
        row.hidden = !(matchDate && matchDept);
      });
    };
    wfDateFilter?.addEventListener('change', filterShifts);
    wfDeptFilter?.addEventListener('change', filterShifts);
  }

  // =========================================================
  // 4. Housekeeping / Maintenance KPI Filtering (/staff/tasks/)
  // =========================================================
  const taskKpiBar = document.querySelector('[data-task-kpi-bar]');
  const taskCards = Array.from(document.querySelectorAll('[data-task-kpi]'));
  const taskRows = Array.from(document.querySelectorAll('tr[data-task-row], [data-task-row]'));
  if (taskCards.length && !taskKpiBar?.dataset.kpiWired) {
    if (taskKpiBar) taskKpiBar.dataset.kpiWired = '1';
    const emptyRow = document.querySelector('[data-task-empty-filter]');
    const clearBtn = document.querySelector('[data-task-clear-kpi]');
    const countEl = document.querySelector('[data-task-count]');
    let activeKpi = '';

    const matchesTaskKpi = (row, kpi) => {
      if (!kpi) return true;
      if (kpi === 'housekeeping') return row.dataset.taskKind === 'HOUSEKEEPING';
      if (kpi === 'maintenance') return row.dataset.taskKind === 'MAINTENANCE';
      if (kpi === 'assigned') return true;
      if (kpi === 'completed') return ['DONE', 'INSPECTED'].includes(row.dataset.taskStatus);
      if (kpi === 'open') return row.dataset.taskStatus === 'OPEN';
      if (kpi === 'in_progress') return row.dataset.taskStatus === 'IN_PROGRESS';
      if (kpi === 'completed_today') return row.dataset.taskCompletedToday === 'true';
      if (kpi === 'due_today') return row.dataset.taskDueToday === 'true';
      if (kpi === 'overdue') return row.dataset.taskOverdue === 'true';
      return true;
    };

    const applyTaskFilter = (kpi) => {
      activeKpi = activeKpi === kpi ? '' : kpi;
      taskCards.forEach((card) => {
        const isSelected = card.dataset.taskKpi === activeKpi;
        card.classList.toggle('is-active', isSelected);
        card.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      });

      let visibleCount = 0;
      taskRows.forEach((row) => {
        const show = matchesTaskKpi(row, activeKpi);
        row.hidden = !show;
        if (show) visibleCount += 1;
      });

      if (emptyRow) emptyRow.hidden = !(activeKpi && taskRows.length > 0 && visibleCount === 0);
      if (countEl) {
        const total = Number(countEl.dataset.totalCount || taskRows.length);
        countEl.textContent = activeKpi
          ? `${visibleCount} of ${total} task${total === 1 ? '' : 's'} shown`
          : `${total} task${total === 1 ? '' : 's'} in this view`;
      }
    };

    taskCards.forEach((card) => {
      card.addEventListener('click', () => applyTaskFilter(card.dataset.taskKpi || ''));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          applyTaskFilter(card.dataset.taskKpi || '');
        }
      });
    });

    clearBtn?.addEventListener('click', () => applyTaskFilter(activeKpi));
  }

  // =========================================================
  // 5. Guests Slide-Over Drawer ([data-guest-view], #guest-detail-drawer)
  // =========================================================
  const guestDrawer = document.getElementById('guest-detail-drawer');
  if (guestDrawer) {
    const guestDrawerBackdrop = document.getElementById('guest-drawer-backdrop')
      || document.querySelector('[data-guest-drawer-backdrop]');

    const setGuestDrawerTab = (tabName) => {
      const target = String(tabName || 'overview').toLowerCase();
      guestDrawer.querySelectorAll('[data-guest-drawer-tab], [data-guest-tab]').forEach((btn) => {
        const key = (btn.dataset.guestDrawerTab || btn.dataset.guestTab || '').toLowerCase();
        const active = key === target;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      guestDrawer.querySelectorAll('[data-guest-drawer-panel], [data-guest-panel]').forEach((panel) => {
        const key = (panel.dataset.guestDrawerPanel || panel.dataset.guestPanel || '').toLowerCase();
        panel.hidden = key !== target;
      });
    };

    const closeGuestDrawer = () => {
      guestDrawer.classList.remove('is-open');
      guestDrawer.hidden = true;
      guestDrawer.setAttribute('aria-hidden', 'true');
      if (guestDrawerBackdrop) guestDrawerBackdrop.hidden = true;
      document.body.classList.remove('taj-drawer-open');
    };

    const openGuestDrawer = (guest) => {
      if (!guest) return;
      const name = guest.full_name || guest.name || 'Guest';
      const fieldValues = {
        name,
        full_name: name,
        email: guest.email || '—',
        mobile: guest.mobile || guest.phone || '—',
        status: guest.status || guest.guest_status || (guest.is_active === false ? 'Disabled' : 'Active'),
        verification: (guest.verified || guest.is_verified || (guest.id_type && guest.id_last4)) ? 'Verified' : 'Unverified',
        id_document: guest.id_type ? `${guest.id_type}${guest.id_last4 ? ` · ${guest.id_last4}` : ''}` : '—',
        address: [guest.address, guest.city, guest.state, guest.pin_code].filter(Boolean).join(', ') || '—',
        total_stays: String(guest.total_stays ?? guest.booking_count ?? (Array.isArray(guest.recent_bookings) ? guest.recent_bookings.length : 0)),
      };

      Object.entries(fieldValues).forEach(([key, val]) => {
        guestDrawer.querySelectorAll(`[data-guest-field="${key}"]`).forEach((el) => {
          el.textContent = val;
        });
      });

      const resPanel = guestDrawer.querySelector('[data-guest-drawer-panel="reservation"], [data-guest-panel="reservation"]');
      if (resPanel && guest.current_stay) {
        const s = guest.current_stay;
        resPanel.innerHTML = `
          <div class="rms-detail-grid">
            <div class="rms-detail-item"><span class="rms-detail-label">Reference</span><span class="rms-detail-val">${escHtml(s.reference || `#${s.id || ''}`)}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Room</span><span class="rms-detail-val">${escHtml(s.room_number ? `Room ${s.room_number}` : (s.room_type_name || '—'))}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Check-In</span><span class="rms-detail-val">${escHtml(fmtDate(s.check_in))}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Check-Out</span><span class="rms-detail-val">${escHtml(fmtDate(s.check_out))}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Status</span><span class="rms-detail-val">${escHtml(String(s.status || '—').replace(/_/g, ' '))}</span></div>
          </div>`;
      }

      const payPanel = guestDrawer.querySelector('[data-guest-drawer-panel="payment"], [data-guest-panel="payment"]');
      if (payPanel && (guest.payment || guest.current_stay)) {
        const p = guest.payment || guest.current_stay || {};
        payPanel.innerHTML = `
          <div class="rms-detail-grid">
            <div class="rms-detail-item"><span class="rms-detail-label">Total Amount</span><span class="rms-detail-val">${escHtml(fmtInr(p.total_amount))}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Paid Amount</span><span class="rms-detail-val">${escHtml(fmtInr(p.paid_amount))}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Balance</span><span class="rms-detail-val">${escHtml(fmtInr(p.balance_amount ?? p.balance))}</span></div>
            <div class="rms-detail-item"><span class="rms-detail-label">Payment Status</span><span class="rms-detail-val">${escHtml(p.payment_status || '—')}</span></div>
          </div>`;
      }

      const histPanel = guestDrawer.querySelector('[data-guest-drawer-panel="history"], [data-guest-drawer-panel="stay_history"], [data-guest-panel="history"], [data-guest-panel="stay_history"]');
      const stays = Array.isArray(guest.recent_bookings) ? guest.recent_bookings : (Array.isArray(guest.history) ? guest.history : []);
      if (histPanel) {
        histPanel.innerHTML = stays.length
          ? stays.map((b) => `
              <div class="gst-booking-card">
                <div class="d-flex justify-content-between align-items-center gap-2">
                  <strong>${escHtml(b.reference || `#${b.id || ''}`)}</strong>
                  <span class="badge text-bg-light border">${escHtml(String(b.status || '').replace(/_/g, ' '))}</span>
                </div>
                <div class="small text-muted mt-1">${escHtml(fmtDate(b.check_in))} &rarr; ${escHtml(fmtDate(b.check_out))} · ${escHtml(fmtInr(b.total_amount))}</div>
              </div>`).join('')
          : '<div class="rms-drawer-empty">No past stays recorded.</div>';
      }

      setGuestDrawerTab('overview');
      guestDrawer.hidden = false;
      guestDrawer.setAttribute('aria-hidden', 'false');
      if (guestDrawerBackdrop) guestDrawerBackdrop.hidden = false;
      document.body.classList.add('taj-drawer-open');
      window.requestAnimationFrame(() => guestDrawer.classList.add('is-open'));
    };

    document.addEventListener('click', (event) => {
      const viewTrigger = event.target.closest('[data-guest-view]');
      if (viewTrigger) {
        event.preventDefault();
        const raw = (viewTrigger.dataset.guestView || '').trim();
        let guest = null;
        if (raw.startsWith('{')) {
          try { guest = JSON.parse(raw); } catch { guest = null; }
        } else {
          const dataScript = document.getElementById('guest-drawer-data') || document.getElementById('guests-data');
          if (dataScript) {
            try {
              const list = JSON.parse(dataScript.textContent || '[]');
              if (Array.isArray(list)) guest = list.find((g) => String(g.id) === raw) || null;
            } catch {
              guest = null;
            }
          }
        }
        if (guest) openGuestDrawer(guest);
        return;
      }

      const tabBtn = event.target.closest('#guest-detail-drawer [data-guest-drawer-tab], #guest-detail-drawer [data-guest-tab]');
      if (tabBtn) {
        setGuestDrawerTab(tabBtn.dataset.guestDrawerTab || tabBtn.dataset.guestTab || 'overview');
        return;
      }

      if (event.target.closest('[data-close-guest-drawer]')) {
        closeGuestDrawer();
      }
    });

    guestDrawerBackdrop?.addEventListener('click', closeGuestDrawer);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && guestDrawer.classList.contains('is-open')) {
        closeGuestDrawer();
      }
    });
  }
})();

(() => {
  // PMS sidebar active highlight: exact URL + query match first, then longest matching pathname.
  const pmsLinks = Array.from(document.querySelectorAll('#pms-nav a[data-pms-nav]'));
  if (!pmsLinks.length) return;

  const normalizePath = (p) => {
    if (!p) return '/';
    return p.length > 1 && !p.endsWith('/') ? `${p}/` : p;
  };

  const currentUrl = new URL(window.location.href);
  const currentPath = normalizePath(currentUrl.pathname);
  const currentSearch = currentUrl.search;

  let exactMatch = null;
  let queryMatch = null;
  let queryMatchScore = 0;
  let longestPathMatch = null;
  let longestPathLen = -1;

  for (const link of pmsLinks) {
    const rawHref = link.getAttribute('href');
    if (!rawHref) continue;
    let linkUrl;
    try {
      linkUrl = new URL(rawHref, window.location.origin);
    } catch {
      continue;
    }
    const linkPath = normalizePath(linkUrl.pathname);

    if (linkPath === currentPath && linkUrl.search === currentSearch) {
      exactMatch = link;
      break;
    }

    if (linkPath === currentPath && linkUrl.search) {
      const entries = Array.from(linkUrl.searchParams.entries());
      if (entries.length && entries.every(([k, v]) => currentUrl.searchParams.get(k) === v)) {
        if (entries.length > queryMatchScore) {
          queryMatch = link;
          queryMatchScore = entries.length;
        }
      }
    }

    if (!linkUrl.search && (currentPath === linkPath || (linkPath.length > 1 && currentPath.startsWith(linkPath)))) {
      if (linkPath.length > longestPathLen) {
        longestPathMatch = link;
        longestPathLen = linkPath.length;
      }
    }
  }

  const hasCurrent = pmsLinks.some((l) => l.classList.contains('is-current'));
  const chosen = exactMatch
    || queryMatch
    || (longestPathLen > 7 ? longestPathMatch : null)
    || (!hasCurrent ? longestPathMatch : null);

  if (chosen) {
    pmsLinks.forEach((l) => {
      const isActive = l === chosen;
      l.classList.toggle('is-current', isActive);
      if (isActive) l.setAttribute('aria-current', 'page');
      else l.removeAttribute('aria-current');
    });
  }
})();

(() => {
  // Global Search dropdown in portal utility bar
  const form = document.getElementById('global-search-form');
  const input = document.getElementById('global-search-input');
  const dropdown = document.getElementById('global-search-dropdown');
  if (!form || !input || !dropdown) return;

  let debounceTimer = null;
  let activeController = null;
  let activeIndex = -1;

  const getItems = () => Array.from(dropdown.querySelectorAll('.global-search-item'));

  const setActiveIndex = (nextIndex) => {
    const items = getItems();
    items.forEach((el, idx) => {
      const isSelected = idx === nextIndex;
      el.classList.toggle('is-active', isSelected);
      el.setAttribute('aria-selected', String(isSelected));
      if (isSelected) el.scrollIntoView({ block: 'nearest' });
    });
    activeIndex = nextIndex;
  };

  const closeDropdown = () => {
    dropdown.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    setActiveIndex(-1);
  };

  const openDropdown = () => {
    dropdown.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  const renderStatus = (text, isError = false) => {
    dropdown.replaceChildren();
    const statusEl = document.createElement('div');
    statusEl.className = isError ? 'global-search-status is-error' : 'global-search-status';
    statusEl.textContent = text;
    dropdown.appendChild(statusEl);
    activeIndex = -1;
    openDropdown();
  };

  const normalizeGroups = (payload) => {
    const raw = Array.isArray(payload)
      ? payload
      : (payload?.groups || payload?.results || payload?.items || payload?.data || []);
    if (!Array.isArray(raw) || !raw.length) return [];

    if (raw.some((entry) => entry && Array.isArray(entry.items))) {
      return raw
        .map((group) => ({
          module: String(group.module || group.label || group.title || 'Results'),
          items: Array.isArray(group.items) ? group.items : [],
        }))
        .filter((group) => group.items.length > 0);
    }

    const grouped = new Map();
    raw.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const mod = String(item.module || item.category || item.group || 'Results');
      if (!grouped.has(mod)) grouped.set(mod, []);
      grouped.get(mod).push(item);
    });
    return Array.from(grouped.entries()).map(([module, items]) => ({ module, items }));
  };

  const renderResults = (payload) => {
    const groups = normalizeGroups(payload);
    if (!groups.length) {
      renderStatus('No matching records found');
      return;
    }

    dropdown.replaceChildren();
    groups.forEach((group) => {
      const groupEl = document.createElement('div');
      groupEl.className = 'global-search-group';

      const heading = document.createElement('div');
      heading.className = 'global-search-group-title';
      heading.textContent = group.module;
      groupEl.appendChild(heading);

      group.items.forEach((item) => {
        const href = item.href || item.url || item.link || '#';
        const link = document.createElement('a');
        link.className = 'global-search-item';
        link.href = href;
        link.setAttribute('role', 'option');
        link.setAttribute('aria-selected', 'false');

        const main = document.createElement('div');
        main.className = 'global-search-item-main';

        const title = document.createElement('span');
        title.className = 'global-search-item-title';
        title.textContent = String(item.title || item.name || item.label || item.reference || 'Record');
        main.appendChild(title);

        const subText = item.subtitle || item.description || item.meta || '';
        if (subText) {
          const subtitle = document.createElement('span');
          subtitle.className = 'global-search-item-subtitle';
          subtitle.textContent = String(subText);
          main.appendChild(subtitle);
        }

        link.appendChild(main);

        const badgeText = item.badge || item.status || '';
        if (badgeText) {
          const badge = document.createElement('span');
          badge.className = 'global-search-item-badge';
          badge.textContent = String(badgeText);
          link.appendChild(badge);
        }

        groupEl.appendChild(link);
      });

      dropdown.appendChild(groupEl);
    });

    activeIndex = -1;
    openDropdown();
  };

  const runSearch = async (query) => {
    if (activeController) activeController.abort();
    activeController = new AbortController();
    renderStatus('Searching…');

    try {
      const response = await fetch(`/api/search/?q=${encodeURIComponent(query)}`, {
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        signal: activeController.signal,
      });
      if (!response.ok) throw new Error(`Search failed (${response.status})`);
      const data = await response.json();
      renderResults(data);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      renderStatus('Unable to load search results.', true);
    }
  };

  input.addEventListener('input', () => {
    const query = input.value.trim();
    if (debounceTimer) window.clearTimeout(debounceTimer);
    if (!query) {
      if (activeController) activeController.abort();
      dropdown.replaceChildren();
      closeDropdown();
      return;
    }
    debounceTimer = window.setTimeout(() => runSearch(query), 250);
  });

  input.addEventListener('keydown', (event) => {
    const items = getItems();
    if (event.key === 'ArrowDown') {
      if (!items.length) return;
      event.preventDefault();
      if (dropdown.hidden) openDropdown();
      const next = activeIndex < items.length - 1 ? activeIndex + 1 : 0;
      setActiveIndex(next);
    } else if (event.key === 'ArrowUp') {
      if (!items.length) return;
      event.preventDefault();
      if (dropdown.hidden) openDropdown();
      const prev = activeIndex > 0 ? activeIndex - 1 : items.length - 1;
      setActiveIndex(prev);
    } else if (event.key === 'Enter') {
      if (!dropdown.hidden && activeIndex >= 0 && items[activeIndex]) {
        event.preventDefault();
        const href = items[activeIndex].getAttribute('href');
        if (href && href !== '#') window.location.assign(href);
        else items[activeIndex].click();
      }
    } else if (event.key === 'Escape') {
      if (!dropdown.hidden) {
        event.preventDefault();
        closeDropdown();
      }
    }
  });

  input.addEventListener('focus', () => {
    if (input.value.trim() && dropdown.childElementCount > 0) {
      openDropdown();
    }
  });

  document.addEventListener('click', (event) => {
    if (!form.contains(event.target)) {
      closeDropdown();
    }
  });
})();

(() => {
  // Website Management tab switching + URL ?tab= sync
  const wmRoots = Array.from(document.querySelectorAll('[data-wm-root]'));
  const roots = wmRoots.length ? wmRoots : (document.querySelector('[data-wm-tab]') ? [document] : []);

  const syncTabQueryParam = (tabId) => {
    if (!tabId || !window.history || typeof window.history.replaceState !== 'function') return;
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tabId);
    window.history.replaceState(null, '', url.toString());
  };

  roots.forEach((root) => {
    const tabs = Array.from(root.querySelectorAll('[data-wm-tab]'));
    if (!tabs.length) return;
    const panels = Array.from(root.querySelectorAll('[data-wm-panel], [data-tab-panel]'));

    const activateTab = (tabId, { syncUrl = true } = {}) => {
      if (!tabId) return;
      tabs.forEach((tab) => {
        const isMatch = (tab.dataset.wmTab || '') === tabId;
        tab.classList.toggle('is-active', isMatch);
        tab.setAttribute('aria-selected', isMatch ? 'true' : 'false');
        if (tab.getAttribute('role') === 'tab') {
          tab.tabIndex = isMatch ? 0 : -1;
        }
      });

      panels.forEach((panel) => {
        const panelId = panel.dataset.wmPanel || panel.dataset.tabPanel || '';
        const isMatch = panelId === tabId;
        panel.hidden = !isMatch;
        panel.classList.toggle('is-active', isMatch);
      });

      if (syncUrl) {
        syncTabQueryParam(tabId);
      }
    };

    const urlTab = new URLSearchParams(window.location.search).get('tab');
    const matchingUrlTab = urlTab && tabs.find((t) => (t.dataset.wmTab || '') === urlTab);
    const defaultTab = matchingUrlTab
      || tabs.find((t) => t.classList.contains('is-active') || t.getAttribute('aria-selected') === 'true')
      || tabs[0];

    if (defaultTab && defaultTab.dataset.wmTab) {
      activateTab(defaultTab.dataset.wmTab, { syncUrl: Boolean(matchingUrlTab) });
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', (event) => {
        const tabId = tab.dataset.wmTab;
        if (!tabId) return;
        event.preventDefault();
        activateTab(tabId, { syncUrl: true });
      });

      tab.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const delta = event.key === 'ArrowRight' ? 1 : -1;
        const nextTab = tabs[(index + delta + tabs.length) % tabs.length];
        if (nextTab && nextTab.dataset.wmTab) {
          activateTab(nextTab.dataset.wmTab, { syncUrl: true });
          nextTab.focus();
        }
      });
    });
  });

  // Unsaved changes guard for [data-unsaved-watch] forms
  const dirtyForms = new Set();
  const watchedForms = Array.from(document.querySelectorAll('form[data-unsaved-watch], [data-unsaved-watch] form'));

  watchedForms.forEach((form) => {
    const markDirty = (event) => {
      const target = event.target;
      if (target && target.hasAttribute && target.hasAttribute('data-unsaved-ignore')) return;
      dirtyForms.add(form);
      form.dataset.unsavedDirty = 'true';
    };

    const clearDirty = () => {
      dirtyForms.delete(form);
      delete form.dataset.unsavedDirty;
    };

    form.addEventListener('input', markDirty);
    form.addEventListener('change', markDirty);
    form.addEventListener('submit', clearDirty);
    form.addEventListener('taj:confirmed-submit', clearDirty);
    form.addEventListener('reset', clearDirty);
  });

  window.addEventListener('beforeunload', (event) => {
    const hasDirtyForm = Array.from(dirtyForms).some((form) => form.isConnected);
    if (!hasDirtyForm) return;
    event.preventDefault();
    event.returnValue = '';
  });

  // Live thumbnail preview for [data-image-preview-input]
  const resolvePreviewTarget = (input) => {
    const explicitSelector = input.dataset.imagePreviewTarget || input.dataset.imagePreviewInput || '';
    if (explicitSelector) {
      const direct = document.getElementById(explicitSelector) || document.querySelector(explicitSelector);
      if (direct) return direct;
    }
    const container = input.closest('.wm-media-field, .form-group, .mb-3, label, form') || input.parentElement;
    if (!container) return null;
    return container.querySelector('[data-image-preview], img[data-image-preview-target], .wm-image-preview img, img');
  };

  document.addEventListener('change', (event) => {
    const input = event.target;
    if (!input || !input.matches || !input.matches('input[type="file"][data-image-preview-input]')) return;
    const file = input.files && input.files[0];
    if (!file || (file.type && !file.type.startsWith('image/'))) return;

    const previewEl = resolvePreviewTarget(input);
    if (!previewEl) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      if (previewEl.tagName === 'IMG') {
        previewEl.src = reader.result;
        previewEl.hidden = false;
        previewEl.removeAttribute('hidden');
      } else {
        const img = previewEl.querySelector('img');
        if (img) {
          img.src = reader.result;
          img.hidden = false;
          img.removeAttribute('hidden');
        }
        previewEl.hidden = false;
        previewEl.removeAttribute('hidden');
      }
      const wrap = previewEl.closest('[data-image-preview-wrap]');
      if (wrap) {
        wrap.hidden = false;
        wrap.removeAttribute('hidden');
      }
    };
    reader.readAsDataURL(file);
  });
})();
