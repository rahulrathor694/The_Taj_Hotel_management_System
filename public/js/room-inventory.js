(() => {
  const search = document.querySelector('[data-inventory-search]');
  if (!search) return;
  const filters = [...document.querySelectorAll('[data-inventory-filter]')];
  const records = [...document.querySelectorAll('[data-inventory-record]')];
  const apply = () => {
    const term = search.value.trim().toLowerCase();
    for (const record of records) record.hidden = !((!term || record.dataset.search.includes(term)) && filters.every(f => !f.value || record.dataset[f.dataset.inventoryFilter] === f.value));
    document.querySelectorAll('[data-inventory-floor]').forEach(group => { group.hidden = ![...group.querySelectorAll('[data-inventory-record]')].some(r => !r.hidden); });
    document.querySelector('[data-inventory-empty]').hidden = records.some(r => !r.hidden);
  };
  search.addEventListener('input', apply);
  filters.forEach(f => f.addEventListener('change', apply));
  const params = new URLSearchParams(location.search);
  filters.forEach((filter) => {
    const value = params.get(filter.dataset.inventoryFilter);
    if (value && [...filter.options].some((option) => option.value === value)) filter.value = value;
  });
  apply();
  const roomId = params.get('room');
  if (roomId && /^\d+$/.test(roomId)) {
    document.addEventListener('DOMContentLoaded', () => {
      document.querySelector(`[data-pms-drawer-open="room-${roomId}"]`)?.click();
    }, { once: true });
  }
  document.querySelector('[data-inventory-refresh]').addEventListener('click', () => location.reload());
  document.querySelectorAll('[data-inventory-view]').forEach(button => button.addEventListener('click', () => {
    const grid = button.dataset.inventoryView === 'grid';
    document.querySelector('[data-inventory-grid]').hidden = !grid;
    document.querySelector('[data-inventory-list]').hidden = grid;
    document.querySelectorAll('[data-inventory-view]').forEach(b => { const active = b === button; b.classList.toggle('btn-primary', active); b.classList.toggle('btn-outline-secondary', !active); b.setAttribute('aria-pressed', String(active)); });
  }));
})();
