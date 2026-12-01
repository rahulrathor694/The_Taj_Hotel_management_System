document.querySelectorAll('form[data-confirm]').forEach(form => form.addEventListener('submit', e => {
  if (!window.confirm(form.dataset.confirm)) e.preventDefault();
}));

const currentPath = window.location.pathname.replace(/\/$/, '') || '/';
const navigation = [...document.querySelectorAll('.sidebar nav a[href], .navbar .nav-link[href]')];
const currentLink = navigation
  .filter(link => {
    const path = new URL(link.href, window.location.origin).pathname.replace(/\/$/, '') || '/';
    return currentPath === path || (path !== '/' && currentPath.startsWith(`${path}/`));
  })
  .sort((a, b) => b.pathname.length - a.pathname.length)[0];
if (currentLink) {
  currentLink.classList.add('is-current');
  currentLink.setAttribute('aria-current', 'page');
}

const box = document.getElementById('chat-box');
const log = document.getElementById('chat-log');
const chatForm = document.getElementById('chat-form');
const say = (text, mine) => {
  const p = document.createElement('p');
  p.textContent = text; // textContent: never render chat text as HTML
  if (mine) p.className = 'me';
  log.appendChild(p);
  log.scrollTop = log.scrollHeight;
};
document.getElementById('chat-toggle').addEventListener('click', () => {
  box.classList.toggle('d-none');
  if (!log.children.length) say('Namaste! Ask about rooms, prices, timings or cancellation.');
});
chatForm.addEventListener('submit', async e => {
  e.preventDefault();
  const input = document.getElementById('chat-input');
  const message = input.value.trim();
  if (!message) return;
  say(message, true);
  input.value = '';
  try {
    const res = await fetch(chatForm.dataset.url, {
      method: 'POST',
      headers: {'Content-Type': 'application/json',
                'X-CSRFToken': document.querySelector('[name=_csrf]').value},
      body: JSON.stringify({message})
    });
    if (!res.ok) throw new Error();
    say((await res.json()).reply);
  } catch {
    say('Sorry, the assistant is unavailable right now.');
  }
});
