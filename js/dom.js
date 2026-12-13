// Small DOM helpers. All dynamic text goes through esc(); no inline styles (CSP).

export const $ = (id) => document.getElementById(id);

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Tagged template: interpolated values are escaped unless wrapped with raw(). */
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < vals.length) out += show(vals[i]);
  });
  return new Raw(out);
}

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
const show = (v) => {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(show).join('');
  return esc(v);
};

/** Replace the content of an element (only if it changed, to keep focus and scroll). */
export function setHTML(el, markup) {
  if (!el) return;
  const s = String(markup);
  if (el._last === s) return;
  el._last = s;
  el.innerHTML = s;
}

export function cardHead(title, sub) {
  return html`<div class="card-h"><h2>${title}</h2>${sub ? html`<span class="sub">${sub}</span>` : ''}</div>`;
}

let toastTimer = 0;
export function toast(msg, kind = '') {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = `toast ${kind}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'err' ? 6000 : 3200);
}

export function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'sr';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

/**
 * Ask before a write. Shows what changes and the exact bytes. Resolves true/false.
 * opts: {title, what, bytes, note, ok, cancel}
 */
export function confirmDialog(opts) {
  const dlg = $('confirmDlg');
  $('confirmTitle').textContent = opts.title || '';
  $('confirmWhat').textContent = opts.what || '';
  $('confirmBytes').textContent = opts.bytes || '';
  $('confirmBytes').hidden = !opts.bytes;
  $('confirmNote').textContent = opts.note || '';
  $('confirmNote').hidden = !opts.note;
  $('confirmOk').textContent = opts.ok || 'OK';
  $('confirmOk').className = `btn ${opts.danger ? 'danger' : 'primary'}`;
  $('confirmCancel').textContent = opts.cancel || 'Cancel';
  return new Promise((resolve) => {
    if (typeof dlg.showModal !== 'function') { resolve(window.confirm(`${opts.what}\n${opts.bytes || ''}`)); return; }
    const done = () => { dlg.removeEventListener('close', done); resolve(dlg.returnValue === 'ok'); };
    dlg.returnValue = '';
    dlg.addEventListener('close', done);
    dlg.showModal();
    $('confirmCancel').focus();
  });
}
