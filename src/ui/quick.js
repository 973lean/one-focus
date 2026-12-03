// Typing bar: start typing anywhere (or Ctrl+K) and it opens with what you
// typed; Enter adds it as a line to Settings → Notes; Escape closes.
// The ui/*.js files share one global scope (plain scripts, loaded in order by index.html).

let quick = null; // { box, input }

// Closing keeps what you typed: it goes to Notes (only Escape throws it away).
function closeQuick(keep = true) {
  if (!quick) return;
  const text = quick.input.value.trim();
  quick.box.remove();
  quick = null;
  if (keep && text) api.addNote(text).then((s) => (S = s));
}

function openQuick(seed) {
  if (quick || !S) return;
  const box = el('div', 'quick');
  const input = el('input', 'quick__in');
  input.type = 'text';
  input.maxLength = 2000;
  input.placeholder = 'Note';
  box.append(input);
  appEl.append(box);
  quick = { box, input };
  input.value = seed || '';
  input.addEventListener('keydown', async (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') return closeQuick(false);
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return closeQuick(false);
    box.classList.add('is-saved');
    input.value = '';
    input.disabled = true;
    S = await api.addNote(text);
    setTimeout(() => closeQuick(false), 220);
  });
  input.addEventListener('blur', () => setTimeout(closeQuick, 120));
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

document.addEventListener('keydown', (e) => {
  if (quick || e.defaultPrevented) return;
  const t = e.target;
  if (t && t.matches && t.matches('input, textarea, select, [contenteditable]')) return;
  if (document.querySelector('.su-modal')) return;
  // In Settings, typing (or Ctrl+F) searches the settings instead.
  if (view === 'settings') {
    const typed = e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && /\S/.test(e.key);
    if (typed || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f')) {
      e.preventDefault();
      const s = $('st-search');
      if (typed) s.value += e.key;
      s.focus();
      settingsFilter();
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    return openQuick('');
  }
  // Just start typing: a printable key with no Ctrl/Alt/Win opens it with that letter.
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && /\S/.test(e.key)) {
    e.preventDefault();
    openQuick(e.key);
  }
});
