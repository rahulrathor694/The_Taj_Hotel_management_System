(() => {
  'use strict';
  document.querySelectorAll('.wm-section-tabs').forEach((tabs) => {
    tabs.addEventListener('wheel', (event) => {
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const before = tabs.scrollLeft;
      tabs.scrollLeft += event.deltaY;
      if (tabs.scrollLeft !== before) event.preventDefault();
    }, { passive: false });
    tabs.addEventListener('focusin', (event) => {
      event.target.closest('[role="tab"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  });
  document.querySelectorAll('template[data-wm-public-records]').forEach((template) => {
    document.getElementById(template.dataset.wmPublicRecords)?.append(template.content.cloneNode(true));
  });
  document.querySelectorAll('[id^="wm-panel-"] form[method="post"]').forEach((form) => {
    form.dataset.confirm ||= 'Confirm this website content change?';
  });
  const sectionForms = document.querySelectorAll('[id^="wm-panel-"] form[action="/panel/website/save/"]');
  const button = (label, className = 'btn-outline-dark') => {
    const element = document.createElement('button');
    element.type = 'button'; element.className = `btn btn-sm ${className}`; element.textContent = label;
    return element;
  };
  const table = (labels) => {
    const wrap = document.createElement('div'); wrap.className = 'table-responsive';
    const node = document.createElement('table'); node.className = 'table align-middle wm-content-table';
    const head = node.createTHead().insertRow();
    labels.forEach((label) => { const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; head.append(th); });
    wrap.append(node); return { wrap, body: node.createTBody() };
  };
  sectionForms.forEach((form) => {
    const originalFields = form.querySelector(':scope > .row');
    if (!originalFields) return;
    form.dataset.confirm = 'Save these website content changes?';
    const { wrap, body } = table(['Field', 'Current value', 'Actions']);
    originalFields.querySelectorAll('input:not([type="hidden"]), textarea, select').forEach((control) => {
      const label = control.id ? form.querySelector(`label[for="${control.id}"]`)?.textContent.trim() : control.name;
      const row = body.insertRow(); row.insertCell().textContent = label || control.name;
      const value = row.insertCell(); const display = document.createElement('div'); display.className = 'wm-value';
      display.textContent = control.type === 'checkbox' ? (control.checked ? 'Enabled' : 'Disabled') : (control.value || 'Not set');
      const editor = document.createElement('div'); editor.hidden = true;
      form.querySelectorAll(`input[type="hidden"][name="${control.name}"]`).forEach((hidden) => editor.append(hidden));
      control.setAttribute('aria-label', label || control.name); editor.append(control); value.append(display, editor);
      const actions = row.insertCell(); const group = document.createElement('div'); group.className = 'd-flex gap-2 flex-wrap';
      const edit = button(control.type === 'checkbox' ? 'Change' : 'Edit');
      edit.setAttribute('aria-expanded', 'false');
      const save = button('Save Draft'); save.type = 'submit'; save.name = 'intent'; save.value = 'draft'; save.hidden = true;
      const publish = button('Publish', 'btn-primary'); publish.type = 'submit'; publish.name = 'intent'; publish.value = 'publish'; publish.hidden = true;
      save.dataset.confirm = `Save the change to ${label || control.name} as a draft?`;
      publish.dataset.confirm = `Publish the change to ${label || control.name} on the live website?`;
      edit.addEventListener('click', () => {
        const open = editor.hidden; editor.hidden = !open; display.hidden = open; save.hidden = !open; publish.hidden = !open;
        edit.textContent = open ? 'Close' : (control.type === 'checkbox' ? 'Change' : 'Edit');
        edit.setAttribute('aria-expanded', String(open)); if (open) control.focus();
      });
      group.append(edit, save, publish); actions.append(group);
    });
    originalFields.replaceWith(wrap);
  });
  for (const key of ['media', 'faqs', 'announcements']) {
    const panel = document.getElementById(`wm-panel-${key}`);
    if (!panel) continue;
    const forms = [...panel.querySelectorAll('form[data-unsaved-watch]')].filter((form) => form.querySelector('input[name="id"]'));
    if (!forms.length) continue;
    const { wrap, body } = table(['Record', 'Category / Schedule', 'Status', 'Actions']);
    const firstWrapper = forms[0].closest(key === 'media' ? '.col-xl-4' : '.border.rounded.p-3');
    if (!firstWrapper) continue;
    firstWrapper.parentElement.before(wrap);
    forms.forEach((form) => {
      const container = form.closest(key === 'media' ? '.col-xl-4' : '.border.rounded.p-3');
      if (!container) return;
      form.dataset.confirm = 'Save these record changes?';
      const row = body.insertRow();
      row.insertCell().textContent = form.elements.title?.value || form.elements.question?.value || 'Record';
      row.insertCell().textContent = form.elements.category?.value || form.elements.start_date?.value || 'No schedule';
      const visible = form.querySelector('input[type="checkbox"]'); row.insertCell().textContent = visible?.checked ? 'Visible' : 'Hidden';
      const actions = row.insertCell(); const edit = button('Edit / Change'); edit.setAttribute('aria-expanded', 'false'); actions.append(edit);
      const detail = body.insertRow(); detail.hidden = true; const cell = detail.insertCell(); cell.colSpan = 4;
      container.className = 'wm-record-editor'; cell.append(container);
      edit.addEventListener('click', () => { detail.hidden = !detail.hidden; edit.setAttribute('aria-expanded', String(!detail.hidden)); });
    });
  }
})();
