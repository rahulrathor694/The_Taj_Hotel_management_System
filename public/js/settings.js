(() => {
  const form = document.querySelector('[data-settings-form]');
  if (!form) return;
  const initial = new URLSearchParams(new FormData(form)).toString();
  let dirty = false;
  const state = document.querySelector('[data-settings-state]');
  const update = () => { dirty = initial !== new URLSearchParams(new FormData(form)).toString(); state.textContent = dirty ? 'Unsaved changes' : 'All changes saved'; };
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('reset', () => setTimeout(update, 0));
  form.addEventListener('submit', event => {
    const invalid = [...form.elements].find(input => typeof input.checkValidity === 'function' && !input.checkValidity());
    if (invalid) {
      event.preventDefault();
      const panel = invalid.closest('[data-tab-panel]');
      document.querySelector(`[data-tab-target="${panel?.id}"]`)?.click();
      invalid.focus(); invalid.reportValidity(); return;
    }
    dirty = false;
    const button = form.querySelector('[type=submit]'); button.disabled = true; button.textContent = 'Saving…';
  });
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
})();
