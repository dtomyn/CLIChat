// Lumen front-end: Modal dialogs.
import { icon } from './icons.js';
import { $, $$, esc, toast } from './utils.js';

let titles = 0;
// Keyboard: the dialog takes focus when it opens (unless onOpen focused something in it) and gives it back when it closes.
function modal({ title, sub, body = '', actions = [], wide = false, className = '', onOpen, head, leftAction, dismissable = true }) {
  const root = $('#modalRoot');
  const prev = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''} ${className}" role="dialog" aria-modal="true" tabindex="-1">
      ${head ?? `<div class="modal-head"><div><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${dismissable ? `<button class="icon-btn" data-x aria-label="Close" title="Close">${icon('x')}</button>` : ''}</div>`}
      ${body ? `<div class="modal-body">${body}</div>` : ''}
      ${actions.length || leftAction ? `<div class="modal-foot">${leftAction ? `<button class="btn ${leftAction.danger ? 'danger' : 'ghost'} left" data-left>${leftAction.icon ? icon(leftAction.icon) : ''}${esc(leftAction.label)}</button>` : ''}${actions.map((a, i) => `<button class="btn ${a.primary ? 'primary' : a.grad ? 'grad' : a.danger ? 'primary' : 'ghost'}" data-a="${i}" ${a.danger ? 'style="background:var(--danger);color:#fff"' : ''}>${a.icon ? icon(a.icon) : ''}${esc(a.label)}</button>`).join('')}</div>` : ''}
    </div>`;
  root.appendChild(wrap);
  const dialog = $('.modal', wrap), h = $('h2', dialog);
  if (h) { h.id ||= `modalTitle${++titles}`; dialog.setAttribute('aria-labelledby', h.id); }
  const close = () => {
    wrap.remove(); document.removeEventListener('keydown', onKey);
    // Back to where the person was, unless that is gone or behind another dialog that is still open.
    if (prev?.isConnected && (!root.children.length || root.lastElementChild.contains(prev))) prev.focus?.({ preventScroll: true });
    // That place went with a dialog that closed first: stay in the dialog still on top rather than drop to the page.
    else if (root.children.length && !root.lastElementChild.contains(document.activeElement)) $('.modal', root.lastElementChild)?.focus({ preventScroll: true });
  };
  const onKey = (e) => { if (e.key === 'Escape' && dismissable && root.lastElementChild === wrap) close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && dismissable) close(); });
  wrap.querySelector('[data-x]')?.addEventListener('click', close);
  wrap.querySelector('[data-left]')?.addEventListener('click', async () => { try { if ((await leftAction.run?.(wrap)) !== false) close(); } catch (e) { toast(e.message, 'alert'); } });
  $$('[data-a]', wrap).forEach((b) => b.addEventListener('click', async () => {
    const a = actions[+b.dataset.a];
    if (!a.run) return close();
    b.disabled = true;
    try { if ((await a.run(wrap)) !== false) close(); } catch (e) { toast(e.message, 'alert'); }
    b.disabled = false;
  }));
  onOpen?.(wrap, close);
  if (!wrap.contains(document.activeElement)) dialog.focus({ preventScroll: true });
  return { el: wrap, close };
}

export { modal };
