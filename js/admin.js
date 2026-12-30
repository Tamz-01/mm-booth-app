import { rpc, uuid, store } from './api.js';
import { balance, latest, difference, soldOf, leftOf, money, toSingles, num, dmy, time, h } from './calc.js';
import { makeXlsx, dateCell } from './xlsx.js';

const app = document.getElementById('app');
const TABS = { overview: 'Overview', sales: 'Sales', store: 'Main store', moves: 'Stock movements', closings: 'Closings', items: 'Items and prices', booths: 'Booths and PINs', history: 'History' };
let token = store.get('admin'), d = null, tab = 'overview', day = null, fresh = null, failed = false;
let closeBooth = 'A', editing = null, shownPin = null, filter = { day: '', place: '' };

const item = no => d.items.find(i => i.no === no);
const booths = () => d.places.filter(p => p.kind === 'booth');
const placeName = c => d.places.find(p => p.code === c)?.name || c;
const cur = (b, dd) => latest(d.closings, b, dd);
const splitQty = (i, s) => { const c = Math.trunc(s / i.per_case), r = s % i.per_case; return `${num(c)}${r ? ` + ${num(r)}` : ''}`; };
const singlesOf = m => toSingles(item(m.item_no), m.qty, m.unit);
const table = (head, rows, foot) => h('div.scroll', null, h('table', null,
  h('thead', null, h('tr', null, head.map(x => h('th', null, x)))), h('tbody', null, rows), foot && h('tfoot', null, foot)));

const ERR = { signin: 'Please sign in again.', conflict: 'Someone sent a newer version. The page has been refreshed: check and try again.',
  incomplete: 'Something is missing or not allowed.', place: 'This movement does not fit this place. Receive and Damaged are for the main store; Issue and Return are for booths.',
  wrong_pin: 'Wrong password.', no_pin: 'No password has been set yet. See README, step 2.',
  short: 'Use at least 10 characters.', setup_used: 'This link was already used or is too old. Ask for a new one, or sign in.' };

function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = h('div.toast', { role: 'status' }, text); document.body.append(el); setTimeout(() => el.remove(), 5000);
}

async function load(quiet) {
  try {
    const r = await rpc('mm_admin_state', { p_token: token });
    if (!r.ok) { token = null; store.del('admin'); d = null; return login(ERR.signin); }
    d = r; fresh = new Date(); failed = false;
    day ||= d.days.filter(x => x.open).map(x => x.day)[0] || d.days.at(-1)?.day;
  } catch { failed = true; }
  // never redraw under someone's fingers
  if (!quiet || !(editing || document.activeElement?.matches('input,select,textarea') || ['items', 'booths'].includes(tab))) render();
  else drawFresh();
}
async function save(fn, args, done) {
  let r;
  try { r = await rpc(fn, { p_token: token, ...args }); }
  catch (e) { toast(e.retry ? 'NOT saved: no connection. Try again.' : 'NOT saved: a value is not allowed.'); return null; }
  if (!r.ok) { toast('NOT saved. ' + (ERR[r.error] || r.error)); if (r.error === 'signin' || r.error === 'conflict') await load(); return null; }
  if (done) done(r);
  await load();
  toast('Saved');
  return r;
}
setInterval(() => { if (token && d && !document.hidden) load(true); }, 30000);

// ------------------------------------------------------------ frame
const freshText = () => failed ? `No connection. Data from ${fresh ? time(fresh) : '-'}` : `Updated ${time(fresh)}`;
const drawFresh = () => { const el = document.getElementById('fresh'); if (el) el.textContent = freshText(); };

function login(msg) {
  const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password' });
  const err = h('p.note.bad', { hidden: !msg, role: 'alert' }, msg || '');
  app.replaceChildren(h('header.top', null, h('div.badge.mm', null, 'MM'), h('h1', null, 'Booth overview')),
    h('main', null, h('form.card', { onsubmit: async e => {
      e.preventDefault(); err.hidden = true;
      try {
        const r = await rpc('mm_login', { p_place: 'STORE', p_pin: pw.value });
        if (r.ok) { token = r.token; store.set('admin', token); return load(); }
        err.textContent = r.error === 'locked' ? `Too many wrong tries. Wait ${Math.ceil(r.seconds / 60)} minutes.` : ERR[r.error] || r.error;
      } catch { err.textContent = 'No connection to the database.'; }
      err.hidden = false;
    } }, h('label.f', { for: 'pw' }, 'Password', pw), err, h('button.big', null, 'Sign in'))));
}

// One-time page for choosing the password: admin.html#setup=<code>
function setup(code) {
  const pw = h('input', { id: 'pw', type: 'text', autocomplete: 'new-password', autocapitalize: 'off', spellcheck: 'false', maxlength: 72, oninput: () => count() });
  const info = h('p.note.warn', { role: 'status' }), err = h('p.note.bad', { hidden: true, role: 'alert' });
  const btn = h('button.big', null, 'Use this password');
  const count = () => {
    const n = pw.value.length;
    info.className = n >= 10 ? 'note ok' : 'note warn';
    info.textContent = n >= 10 ? `\u2713 ${n} characters. Good.` : `${n} of 10 characters. ${10 - n} more needed.`;
    btn.disabled = n < 10;
  };
  app.replaceChildren(h('header.top', null, h('div.badge.mm', null, 'MM'), h('h1', null, 'Choose your password')),
    h('main', null, h('form.card', { onsubmit: async e => {
      e.preventDefault();
      if (pw.value.length < 10) return;
      btn.disabled = true; err.hidden = true;
      try {
        const r = await rpc('mm_setup_password', { p_code: code, p_password: pw.value });
        if (r.ok) {
          history.replaceState(null, '', location.pathname);
          const s = await rpc('mm_login', { p_place: 'STORE', p_pin: pw.value });
          if (!s.ok) return login('Your password is saved. Please sign in with it.');
          token = s.token; store.set('admin', token); tab = 'booths';
          await load(); return toast('Password saved. You are signed in.');
        }
        err.textContent = ERR[r.error] || r.error;
      } catch (x) { err.textContent = x.retry ? 'No connection. Please try again.' : 'The app has a fault and could not save the password. Please tell Claude.'; }
      err.hidden = false; btn.disabled = false;
    } }, h('label.f', { for: 'pw' }, 'New password (10 characters or more)', pw), info,
    h('p.soft', null, 'Write it down before you press the button. You can see what you type, so check nobody is looking.'), err, btn)));
  count(); pw.focus();
}
const setupCode = () => /^#setup=([0-9a-f]{32})$/.exec(location.hash)?.[1];

function render() {
  if (!token) return login();
  if (!d) { app.replaceChildren(h('main', null, h('p', null, failed ? 'No connection to the database.' : 'Loading...'), failed && h('button.big', { onclick: () => load() }, 'Try again'))); return; }
  app.replaceChildren(
    h('header.top', null, h('div.badge.mm', null, 'MM'), h('h1', null, 'Booth overview', h('small', { id: 'fresh' }, freshText())), h('span.gap'),
      h('button', { onclick: () => load() }, 'Refresh'), h('button', { onclick: exportXlsx }, 'Excel'),
      h('button', { onclick: () => { rpc('mm_logout', { p_token: token }).catch(() => {}); token = null; d = null; store.del('admin'); login(); } }, 'Sign out')),
    h('nav.tabs', null, Object.entries(TABS).map(([k, v]) => h('button', { 'aria-pressed': String(k === tab), onclick: () => { tab = k; editing = null; shownPin = null; render(); scrollTo(0, 0); } }, v))),
    h('main', null, VIEWS[tab]()));
}
const dayPicker = () => h('div.picks', null, d.days.map(x => h('button', { 'aria-pressed': String(x.day === day), onclick: () => { day = x.day; editing = null; render(); } }, dmy(x.day).slice(0, 5))));

// ------------------------------------------------------------ overview
function problems(b, dd) {
  const c = cur(b, dd), out = [];
  const bal = balance(d, b, dd);
  for (const i of d.items) {
    const x = bal.get(i.no), l = c?.lines.find(y => y.item_no === i.no);
    if (!x.held && !l) continue;
    if (x.opening === null) out.push([i, 'Opening stock not known', l]);
    if (!c) continue;
    if (soldOf(l, i) === null || leftOf(l, i) === null) { out.push([i, 'Not filled in', l]); continue; }
    const df = difference(x, l, i);
    if (df) out.push([i, `${df > 0 ? 'Missing' : 'Too many:'} ${num(Math.abs(df))} ${i.single_en.toLowerCase()}`, l]);
  }
  return out;
}
const sales = (b, dd) => (cur(b, dd)?.lines || []).reduce((s, l) => s + money(l, item(l.item_no)), 0);

function overview() {
  const list = booths();
  const sent = list.filter(b => cur(b.code, day)).length;
  return [dayPicker(),
    h('section.card', null, h('div.row.wrap', null, h('h2', null, `${sent} of ${list.length} booths have sent the closing for ${dmy(day)}`),
      h('span.sum', null, `${num(list.reduce((s, b) => s + sales(b.code, day), 0))} Kip`))),
    h('div.grid', null, list.map(b => {
      const c = cur(b.code, day), p = problems(b.code, day);
      const rounds = new Set(d.movements.filter(m => m.place === b.code && m.day === day && m.movement === 'Issue' && !m.voided).map(m => m.round)).size;
      return h('section.card', null, h('div.row', null, h('h2', null, `${b.name}${b.person ? ` · ${b.person}` : ''}`),
        c ? h('span.tag.ok', null, '✓ Sent') : h('span.tag', null, 'Not sent')),
      h('p.sum', null, c ? `${num(sales(b.code, day))} Kip` : '–'),
      h('p.soft', null, c ? `By ${c.person || c.by}, ${time(c.at)}${c.version > 1 ? `, version ${c.version}` : ''}${c.by === 'Import' ? ' (from report v7)' : ''}` : `${rounds} stock round${rounds === 1 ? '' : 's'} received`),
      c?.lines.some(l => l.sold_calc) && h('p.soft', null, `Sold calculated by the app: ${c.lines.filter(l => l.sold_calc).map(l => item(l.item_no).no).join(', ')} (item no.)`),
      p.length ? p.map(([i, why, l]) => h('p.note.bad', null, `${i.no} ${i.name_en}: ${why}${l?.note ? ` – ${l.note}` : ''}`)) : c && h('p.note.ok', null, 'Every item balances'),
      c?.note && h('p.soft', null, `Note: ${c.note}`),
      h('button.plain', { onclick: () => { tab = 'closings'; closeBooth = b.code; render(); scrollTo(0, 0); } }, 'Open closing'));
    }))];
}

// ------------------------------------------------------------ sales
function salesView() {
  const list = booths(), days = d.days.map(x => x.day);
  const line = (b, dd, no) => cur(b, dd)?.lines.find(l => l.item_no === no);
  const val = (b, dd, i) => { const l = line(b, dd, i.no); return l ? money(l, i) : 0; };
  const soldItems = days2 => d.items.filter(i => list.some(b => days2.some(x => line(b.code, x, i.no))));
  const total = (x, i) => list.reduce((s, b) => s + val(b.code, x, i), 0);
  return [
    h('section.card', null, h('h2', null, 'By booth and day (Kip)'), table(['Booth', ...days.map(x => dmy(x).slice(0, 5)), 'Total'],
      list.map(b => h('tr', null, h('td', null, b.name), days.map(x => h('td', null, cur(b.code, x) ? num(sales(b.code, x)) : '–')), h('td', null, h('b', null, num(days.reduce((s, x) => s + sales(b.code, x), 0)))))),
      h('tr', null, h('td', null, 'Total'), days.map(x => h('td', null, num(list.reduce((s, b) => s + sales(b.code, x), 0)))), h('td', null, num(days.reduce((s, x) => s + list.reduce((q, b) => q + sales(b.code, x), 0), 0))))),
    h('p.soft', null, '– means no closing has been sent. Chair refunds are already taken off.')),
    dayPicker(),
    h('section.card', null, h('h2', null, `By item on ${dmy(day)} (singles sold, then Kip)`), table(['Item', ...list.map(b => b.code), 'Sold', 'Kip'],
      soldItems([day]).map(i => {
        const ls = list.map(b => line(b.code, day, i.no)), back = ls.reduce((s, l) => s + (l?.back || 0), 0);
        return h('tr', null, h('td', null, `${i.no} ${i.name_en}`, back > 0 && h('div.soft', null, `${back} brought back`)),
          ls.map(l => h('td', null, l ? soldOf(l, i) === null ? h('span.red', null, '?') : num(soldOf(l, i)) : '–')),
          h('td', null, num(ls.reduce((s, l) => s + (soldOf(l, i) || 0), 0))), h('td', null, h('b', null, num(total(day, i)))));
      })), h('p.soft', null, '? means the booth did not fill this in.')),
  ];
}

// ------------------------------------------------------------ main store
function storeRows() {
  const mv = d.movements.filter(m => !m.voided);
  return d.items.map(i => {
    const sum = f => mv.filter(m => m.item_no === i.no && f(m)).reduce((s, m) => s + singlesOf(m), 0);
    const r = { i, received: sum(m => m.movement === 'Receive'), returned: sum(m => m.movement === 'Return'), damaged: sum(m => m.movement === 'Damaged'),
      booth: Object.fromEntries(booths().map(b => [b.code, sum(m => m.movement === 'Issue' && m.place === b.code)])),
      free: sum(m => m.movement === 'Issue' && d.places.find(p => p.code === m.place).kind === 'free') };
    r.left = r.received + r.returned - r.damaged - r.free - Object.values(r.booth).reduce((a, b) => a + b, 0);
    return r;
  }).filter(r => r.i.active || r.received || r.left);
}
const storeView = () => h('section.card', null, h('h2', null, 'Main store balance, all days'),
  table(['Item', 'Case', 'Received', 'Returned', ...booths().map(b => b.code), 'Free', 'Damaged', 'Left'], storeRows().map(r => h('tr', null,
    h('td', null, `${r.i.no} ${r.i.name_en}`), h('td', null, `${r.i.case_en} of ${num(r.i.per_case)}`),
    [r.received, r.returned, ...Object.values(r.booth), r.free, r.damaged].map(x => h('td', null, splitQty(r.i, x))),
    h('td', null, h('b' + (r.left < 0 ? '.red' : ''), null, splitQty(r.i, r.left)))))),
  h('p.soft', null, 'In cases; "+ 5" means 5 singles more. Red means more was sent out than received: a "Receive" entry is probably missing in Stock movements.'));

// ------------------------------------------------------------ movements
function moveForm(m) {
  const v = m ? { ...m } : { id: uuid(), day, movement: 'Receive', place: 'STORE', round: null, item_no: d.items.find(i => i.active).no, qty: '', unit: 'Case', person: '', note: '' };
  const f = (label, el) => h('label.f', null, label, el);
  const sel = (k, opts, num2) => h('select', { onchange: e => { v[k] = num2 ? Number(e.target.value) : e.target.value; if (k === 'movement') { v.place = ['Receive', 'Damaged'].includes(v.movement) ? 'STORE' : v.place === 'STORE' ? 'A' : v.place; place.value = v.place; } } },
    opts.map(([a, b]) => h('option', { value: a, selected: a === v[k] }, b)));
  const place = sel('place', d.places.map(p => [p.code, p.name]));
  const inp = (k, number) => h('input', { value: v[k] ?? '', inputmode: number ? 'decimal' : 'text', maxlength: 300, oninput: e => { v[k] = e.target.value; } });
  const int = (x, min) => /^\d+$/.test(String(x).trim()) && Number(x) >= min ? Number(x) : null;
  return h('section.card', null, h('h2', null, m ? 'Correct a movement' : 'New movement'), h('div.form', null,
    f('Date', sel('day', d.days.map(x => [x.day, dmy(x.day)]))),
    f('Movement', sel('movement', [['Receive', 'Receive (into main store)'], ['Issue', 'Issue (sent out)'], ['Return', 'Return (back to store)'], ['Damaged', 'Damaged (at main store)']])),
    f('Place', place), f('Round', inp('round', true)),
    f('Item', sel('item_no', d.items.map(i => [i.no, `${i.no} ${i.name_en}`]), true)), f('Quantity', inp('qty', true)),
    f('Unit', sel('unit', [['Case', 'Case'], ['Single', 'Single'], ['Big', 'ຖັງ (ice only)']])), f('Person', inp('person')), f('Note', inp('note'))),
  h('div.row.wrap', null, h('button.plain', { onclick: e => {
    const qty = int(v.qty, 0), round = v.round == null || v.round === '' ? null : int(v.round, 1);
    if (qty === null || (v.round && round === null)) return toast('Quantity and round must be whole numbers.');
    const btn = e.currentTarget; btn.disabled = true;
    save('mm_admin_movement', { p: { id: v.id, day: v.day, movement: v.movement, place: v.place, round, item_no: v.item_no, qty, unit: v.unit, person: v.person, note: v.note, voided: !!v.voided } }, () => { editing = null; }).then(r => { if (!r) btn.disabled = false; });
  } }, 'Save'), h('button.plain', { onclick: () => { editing = null; render(); } }, 'Close without saving')));
}
function movesView() {
  if (editing?.move) return moveForm(editing.move === 'new' ? null : editing.move);
  const rows = d.movements.filter(m => (!filter.day || m.day === filter.day) && (!filter.place || m.place === filter.place)).reverse();
  const pick = (k, opts, all) => h('select', { 'aria-label': all, onchange: e => { filter[k] = e.target.value; e.target.blur(); render(); } }, h('option', { value: '' }, all), opts.map(([a, b]) => h('option', { value: a, selected: filter[k] === a }, b)));
  return [h('section.card', null, h('div.form', null, pick('day', d.days.map(x => [x.day, dmy(x.day)]), 'All days'), pick('place', d.places.map(p => [p.code, p.name]), 'All places'),
    h('button.plain', { onclick: () => { editing = { move: 'new' }; render(); } }, 'Add a movement'))),
  h('section.card', null, h('h2', null, `${rows.length} movements`), table(['Date', 'Movement', 'Place', 'Round', 'Item', 'Quantity', 'Singles', 'By', 'Note', ''], rows.map(m => {
    const i = item(m.item_no);
    return h('tr' + (m.voided ? '.off' : ''), null, h('td', null, dmy(m.day).slice(0, 5)), h('td.l', null, m.movement), h('td.l', null, placeName(m.place)), h('td', null, m.round ?? '–'), h('td.l', null, `${i.no} ${i.name_en}`),
      h('td', null, `${num(m.qty)} ${m.unit === 'Case' ? i.case_en : m.unit === 'Big' ? i.big_lo || 'Big' : i.single_en}`), h('td', null, num(singlesOf(m))), h('td.l', null, m.person || m.created_by), h('td.l.w', null, m.note),
      h('td', null, h('button.plain', { onclick: () => { editing = { move: m }; render(); scrollTo(0, 0); } }, 'Edit'), ' ',
        h('button.plain.danger', { onclick: () => save('mm_admin_movement', { p: { ...m, voided: !m.voided } }) }, m.voided ? 'Restore' : 'Cancel')));
  })))];
}

// ------------------------------------------------------------ closings
function closingsView() {
  const b = closeBooth, c = cur(b, day), bal = balance(d, b, day);
  const items = d.items.filter(i => bal.get(i.no).held || c?.lines.some(l => l.item_no === i.no));
  const pickB = h('div.picks', null, booths().map(x => h('button', { 'aria-pressed': String(x.code === b), onclick: () => { closeBooth = x.code; editing = null; render(); } }, x.code)));
  const line = no => c?.lines.find(l => l.item_no === no);
  const show = v => v === null || v === undefined ? h('span.red', null, '?') : num(v);
  const versions = d.closings.filter(x => x.booth === b && x.day === day).sort((x, y) => y.version - x.version);

  if (editing?.close || editing?.opening) {
    const isOpen = !!editing.opening, v = editing.v;
    const cell = (no, k, cls = '') => h('td', null, h('input' + cls, { value: v[no][k] ?? '', 'aria-label': `${item(no).name_en} ${k}`, inputmode: k === 'note' ? 'text' : 'numeric', oninput: e => { v[no][k] = e.target.value; } }));
    const reason = h('input', { maxlength: 300, value: editing.reason || '', oninput: e => { editing.reason = e.target.value; } });
    return [h('section.card', null, h('h2', null, `${isOpen ? 'Opening stock' : 'Correct closing'}: ${placeName(b)}, ${dmy(day)}`), h('p.soft', null, isOpen ? 'In singles. Leave empty when nobody knows the number.' : 'In singles. Leave empty for "not filled in"; type 0 when it is 0. The old version is kept.'),
      table(isOpen ? ['Item', 'Opening'] : ['Item', 'Sold', 'Left', 'Damaged', 'Free', 'Brought back', 'Note'], Object.keys(v).map(Number).map(no => h('tr', null, h('td', null, `${no} ${item(no).name_en}`),
        isOpen ? cell(no, 'open') : [cell(no, 'sold'), cell(no, 'left'), cell(no, 'damaged'), cell(no, 'free'), item(no).returnable ? cell(no, 'back') : h('td', null, ''), cell(no, 'note', '.wide')]))),
      !isOpen && h('label.f', null, 'Reason for the correction', reason),
      h('div.row.wrap', null, h('button.plain', { onclick: e => {
        const n = x => String(x ?? '').trim() === '' ? null : /^\d+$/.test(String(x).trim()) ? Number(x) : NaN;
        const nums = Object.values(v).flatMap(r => Object.entries(r).filter(([k]) => k !== 'note').map(([, x]) => n(x)));
        if (nums.some(Number.isNaN)) return toast('Use whole numbers only.');
        if (!isOpen && !editing.reason?.trim()) return toast('Please write the reason for the correction.');
        const btn = e.currentTarget; btn.disabled = true;
        const args = isOpen ? { p_lines: Object.entries(v).map(([no, r]) => ({ item_no: +no, cases: null, singles: n(r.open) })) }
          : { p_base: editing.base, p_note: editing.reason.trim(), p_lines: Object.entries(v).map(([no, r]) => ({ item_no: +no, sold_cases: null, sold_singles: n(r.sold), left_cases: null, left_singles: n(r.left),
            damaged: n(r.damaged) || 0, free: n(r.free) || 0, back: n(r.back) || 0, note: r.note || '' })) };
        save(isOpen ? 'mm_admin_opening' : 'mm_admin_close', { p_id: editing.id, p_booth: b, p_day: day, ...args }, () => { editing = null; }).then(r => { if (!r) btn.disabled = false; });
      } }, 'Save'), h('button.plain', { onclick: () => { editing = null; render(); } }, 'Close without saving')))];
  }
  return [dayPicker(), pickB, h('section.card', null, h('div.row.wrap', null, h('h2', null, `${placeName(b)}, ${dmy(day)}`), c ? h('span.sum', null, `${num(sales(b, day))} Kip`) : h('span.tag', null, 'Closing not sent')),
    table(['Item', 'Opening', 'Received', 'Sent back', 'Brought back', 'Sold', 'Left', 'Damaged', 'Free', 'Difference', 'Note'], items.map(i => {
      const x = bal.get(i.no), l = line(i.no), df = c ? difference(x, l, i) : null;
      return h('tr', null, h('td', null, `${i.no} ${i.name_en}`), h('td', null, show(x.opening)), h('td', null, num(x.received)), h('td', null, num(x.returned)), h('td', null, i.returnable && l ? num(l.back) : ''),
        c ? [h('td', null, show(soldOf(l, i)), l?.sold_calc && ' *'), h('td', null, show(leftOf(l, i))), h('td', null, num(l?.damaged || 0)), h('td', null, num(l?.free || 0)),
          h('td', null, df === null ? h('span.red', null, '?') : df === 0 ? '0' : h('span.red', null, df > 0 ? `${num(df)} missing` : `${num(-df)} too many`))] : [1, 2, 3, 4, 5].map(() => h('td', null, '–')), h('td.l.w', null, l?.note || ''));
    })), h('p.soft', null, '? = not filled in.  * = sold was calculated by the app as opening + received − left.'),
    c?.note && h('p.soft', null, `Note: ${c.note}`),
    h('div.row.wrap', null, h('button.plain', { onclick: () => {
      editing = { close: true, id: uuid(), base: c?.version || 0, v: Object.fromEntries(items.map(i => { const l = line(i.no); return [i.no, { sold: soldOf(l, i), left: leftOf(l, i), damaged: l?.damaged || 0, free: l?.free || 0, back: l?.back || 0, note: l?.note || '' }]; })) };
      render();
    } }, c ? 'Correct this closing' : 'Enter this closing for the booth'),
    h('button.plain', { onclick: () => {
      editing = { opening: true, id: uuid(), v: Object.fromEntries(d.items.filter(i => i.active).map(i => [i.no, { open: bal.get(i.no).opening }])) }; render();
    } }, 'Correct opening stock'))),
  versions.length > 1 && h('section.card', null, h('h2', null, 'Earlier versions'), versions.slice(1).map(o => h('details', null, h('summary', null, `Version ${o.version}: ${o.person || o.by}, ${time(o.at)}`),
    table(['Item', 'Sold', 'Left', 'Damaged', 'Free', 'Brought back', 'Note'], o.lines.map(l => { const i = item(l.item_no); return h('tr', null, h('td', null, `${i.no} ${i.name_en}`), h('td', null, show(soldOf(l, i))), h('td', null, show(leftOf(l, i))), h('td', null, l.damaged), h('td', null, l.free), h('td', null, l.back), h('td.l.w', null, l.note)); })))))];
}

// ------------------------------------------------------------ items
function itemsView() {
  const row = i => {
    const v = { ...i };
    const inp = (k, wide) => h('td', null, h('input' + (wide ? '.wide' : ''), { value: v[k] ?? '', 'aria-label': `${i.name_en} ${k}`, oninput: e => { v[k] = e.target.value; btn.disabled = false; } }));
    const btn = h('button.plain', { disabled: true, onclick: () => {
      const per = Number(v.per_case), price = Number(v.price), refund = Number(v.refund);
      if (!Number.isInteger(per) || per < 1 || !(price >= 0) || !(refund >= 0) || String(v.price).trim() === '') return toast('Check the numbers in this line.');
      save('mm_admin_item', { p: { ...v, per_case: per, price, refund } });
    } }, 'Save');
    return h('tr', null, h('td', null, i.no), inp('name_en', true), inp('name_lo', true), inp('case_lo'), inp('single_lo'), inp('per_case'), inp('price'), i.returnable ? inp('refund') : h('td', null, ''),
      h('td', null, h('input', { type: 'checkbox', checked: v.active, 'aria-label': `${i.name_en} on`, onchange: e => { v.active = e.target.checked; btn.disabled = false; } })), h('td', null, btn));
  };
  const nw = { no: '', name_en: '', name_lo: '', per_case: '', price: '' };
  const f = (k, label) => h('label.f', null, label, h('input', { oninput: e => { nw[k] = e.target.value.trim(); } }));
  return [h('section.card', null, h('h2', null, 'Items and prices'), h('p.soft', null, 'A new price or case size applies to every day, including days already closed, the same as in your Excel report.'),
    table(['No.', 'Name', 'Lao name', 'Case (Lao)', 'Single (Lao)', 'Singles per case', 'Price (Kip)', 'Refund (Kip)', 'On', ''], d.items.map(row))),
  h('section.card', null, h('h2', null, 'Add an item'), h('div.form', null, f('no', 'No.'), f('name_en', 'Name'), f('name_lo', 'Lao name'), f('per_case', 'Singles per case'), f('price', 'Price (Kip)'),
    h('button.plain', { onclick: () => {
      if (!/^[1-9]\d*$/.test(nw.no) || !/^[1-9]\d*$/.test(nw.per_case) || !nw.name_en || !/^\d+$/.test(nw.price)) return toast('Fill in the number, name, singles per case and price.');
      if (item(+nw.no)) return toast('This number is already used.');
      save('mm_admin_item', { p: { no: +nw.no, name_en: nw.name_en, name_lo: nw.name_lo || nw.name_en, per_case: +nw.per_case, price: +nw.price } });
    } }, 'Add')))];
}

// ------------------------------------------------------------ booths, PINs, days
function boothsView() {
  const link = b => new URL(`./?b=${b}`, location.href).href;
  const nd = h('input', { type: 'date' });
  return [shownPin && h('section.card', null, h('h2', null, `New PIN for ${placeName(shownPin.b)}`), h('p.pinshow', null, shownPin.pin), h('p', null, link(shownPin.b)), h('p.note.warn', null, 'Write it down or send it now. It is not shown again.')),
    h('section.card', null, h('h2', null, 'Booth links and PINs'), h('p.soft', null, 'Making a new PIN signs that booth out on every phone. Entries still waiting on a phone are kept and sent after signing in again.'),
      table(['Booth', 'Name', 'Link', 'PIN', ''], booths().map(b => h('tr', null, h('td', null, b.name), h('td.l', null, b.person), h('td.l', null, link(b.code)), h('td', null, b.has_pin ? 'Set' : h('span.red', null, 'Not set')),
        h('td', null, h('button.plain', { onclick: async () => {
          if (b.has_pin && !confirm(`Replace the PIN of ${b.name}? The old PIN stops working.`)) return;
          await save('mm_admin_new_pin', { p_booth: b.code }, r => { shownPin = { b: b.code, pin: r.pin }; });
          scrollTo(0, 0);
        } }, 'New PIN')))))),
    h('section.card', null, h('h2', null, 'Days'), h('p.soft', null, 'Booths can only write on days that are open. Close a day when its figures are final.'),
      table(['Day', 'Status', ''], d.days.map(x => h('tr', null, h('td', null, dmy(x.day)), h('td', null, x.open ? h('span.tag.ok', null, 'Open') : h('span.tag.none', null, 'Closed')),
        h('td', null, h('button.plain', { onclick: () => save('mm_admin_day', { p_day: x.day, p_open: !x.open }) }, x.open ? 'Close day' : 'Open day'))))),
      h('div.form', null, h('label.f', null, 'Add a day', nd), h('button.plain', { onclick: () => nd.value ? save('mm_admin_day', { p_day: nd.value, p_open: true }) : toast('Choose a date.') }, 'Add')))];
}

// ------------------------------------------------------------ history
function changes(a) {
  if (!a.old || !a.new) return a.new && a.what === 'day' ? (a.new.open ? 'opened' : 'closed') : a.what === 'item' ? 'added' : '';
  return Object.keys(a.new).filter(k => JSON.stringify(a.old[k]) !== JSON.stringify(a.new[k])).map(k => `${k}: ${a.old[k] ?? '–'} → ${a.new[k] ?? '–'}`).join(', ');
}
function historyRows() {
  const what = a => a.what === 'stock' ? `Stock, ${placeName(a.new.place)}, ${dmy(a.new.day)}, ${item(a.new.item_no)?.name_en}` : a.what === 'item' ? `Item ${a.ref} ${a.new.name_en}` : a.what === 'day' ? `Day ${dmy(a.ref)}` : `${a.what} ${a.ref}`;
  return [...d.audit.map(a => ({ at: a.at, who: a.who, what: what(a), how: changes(a) })),
    ...d.closings.map(c => {
      const o = d.closings.find(x => x.booth === c.booth && x.day === c.day && x.version === c.version - 1);
      const how = o ? c.lines.flatMap(l => { const i = item(l.item_no), p = o.lines.find(x => x.item_no === l.item_no);
        return [['sold', soldOf(p, i), soldOf(l, i)], ['left', leftOf(p, i), leftOf(l, i)], ['damaged', p?.damaged ?? 0, l.damaged], ['free', p?.free ?? 0, l.free], ['brought back', p?.back ?? 0, l.back]]
          .filter(([, a, b]) => a !== b).map(([k, a, b]) => `${i.name_en} ${k}: ${a ?? '?'} → ${b ?? '?'}`); }).join('; ') || 'no number changed' : 'first version';
      return { at: c.at, who: c.by === 'Import' ? 'Report v7' : c.by === c.person ? c.by : `${c.by} ${c.person}`, what: `Closing ${placeName(c.booth)}, ${dmy(c.day)}, version ${c.version}`, how: how + (c.version > 1 && c.note ? ` (${c.note})` : '') };
    }),
    ...d.openings.map(o => ({ at: o.at, who: o.by === o.person ? o.by : `${o.by} ${o.person}`, what: `Opening stock ${placeName(o.booth)}, ${dmy(o.day)}, version ${o.version}`, how: 'counted or confirmed' })),
  ].sort((a, b) => a.at < b.at ? 1 : -1);
}
const historyView = () => h('section.card', null, h('h2', null, 'Who changed what, and when'), table(['When', 'Who', 'What', 'Change'], historyRows().slice(0, 300).map(r => h('tr', null, h('td', null, time(r.at)), h('td.l', null, r.who), h('td.l.w', null, r.what), h('td.l.w', null, r.how)))));

// ------------------------------------------------------------ Excel
export function exportSheets() {
  const H = x => ({ v: x, s: 'head' }), G = x => ({ v: x, s: 'grey' }), N = x => x === null ? null : { v: x, s: 'num' }, B = x => ({ v: x, s: 'bold' });
  const days = d.days.map(x => x.day), list = booths();
  const xl = c => c === 'STORE' ? 'Main store' : placeName(c);
  const logRow = m => {
    const big = m.unit === 'Big';   // the workbook only knows Case and Single
    return [dateCell(m.day), m.movement, xl(m.place), m.round, m.item_no, null, big ? singlesOf(m) : m.qty, big || m.unit === 'Single' ? 'Single' : 'Case', null, null, null, m.form || 'Booth app',
      [m.note, m.person && `by ${m.person}`].filter(Boolean).join(' – ')];
  };
  const mv = d.movements.filter(m => !m.voided);
  const log = (name, rows, text) => ({ name, widths: [12, 11, 13, 7, 8, 10, 9, 14, 10, 13, 8, 16, 40], rows: [[B(name)], [G(text)], [],
    ['Date', 'Movement', 'Place', 'Round', 'Item no.', 'Item', 'Qty', 'Case or Single', 'In cases', 'In sale units', 'Check', 'Photo / form', 'Remark'].map(H), ...rows.map(logRow)] });
  const how = 'Copy from row 5 down, then in your report use Paste Special > Values with "Skip blanks" on, so the formula columns F, I, J and K stay.';
  const top = d.items.filter(i => i.no <= 23), more = d.items.filter(i => i.no > 23), chair = d.items.find(i => i.returnable);
  const L = (b, x, no) => cur(b, x)?.lines.find(l => l.item_no === no);
  const boothSheet = b => ({ name: b.name, widths: [7, 32, 10, ...days.map(() => 12)], rows: [[B(b.name)],
    [G(`Sold in singles, same row order as your report. Copy ${dmy(days[0]).slice(0, 5)} onward into the "Sold" columns, row 6. Empty = not filled in.`)], ['Seller', b.person], [],
    ['No.', 'Item', 'Sale unit', ...days.map(x => `Sold ${dmy(x).slice(0, 5)}`)].map(H),
    ...top.map(i => [i.no, i.name_en, i.single_en, ...days.map(x => N(soldOf(L(b.code, x, i.no), i)))]),
    ['23R', 'Chairs returned by customer (refund)', 'Chair', ...days.map(x => { const l = chair && L(b.code, x, chair.no); return l ? N(l.back) : null; })],
    ...more.map(i => [i.no, i.name_en, i.single_en, ...days.map(x => N(soldOf(L(b.code, x, i.no), i)))]) ] });
  const detail = [];
  for (const b of list) for (const x of days) {
    const c = cur(b.code, x); if (!c) continue;
    const bal = balance(d, b.code, x);
    for (const l of c.lines) { const i = item(l.item_no), z = bal.get(i.no);
      detail.push([dateCell(x), b.name, i.no, i.name_en, N(z.opening), N(z.received), N(z.returned), N(l.back), N(soldOf(l, i)), N(leftOf(l, i)), N(l.damaged), N(l.free), N(difference(z, l, i)), N(money(l, i)), l.sold_calc ? 'yes' : '', l.note, c.person, c.version]); }
  }
  return [
    log('New stock lines', mv.filter(m => m.created_by !== 'Import'), `Only lines that are not in report v7. ${how}`),
    ...list.map(boothSheet),
    { name: 'Sales', widths: [12, ...days.map(() => 16), 16], rows: [[B('Sales in Kip')], [], ['Booth', ...days.map(x => dmy(x)), 'Total'].map(H),
      ...list.map(b => [b.name, ...days.map(x => cur(b.code, x) ? N(sales(b.code, x)) : null), N(days.reduce((s, x) => s + sales(b.code, x), 0))]),
      [B('Total'), ...days.map(x => B(list.reduce((s, b) => s + sales(b.code, x), 0))), B(days.reduce((s, x) => s + list.reduce((q, b) => q + sales(b.code, x), 0), 0))]] },
    { name: 'Closing detail', widths: [12, 10, 6, 32, 10, 10, 10, 13, 10, 10, 10, 8, 11, 14, 14, 36, 14, 8], rows: [[B('Closing detail, in singles')], [G('Difference: positive = missing, negative = too many, empty = cannot be checked.')], [],
      ['Date', 'Booth', 'No.', 'Item', 'Opening', 'Received', 'Sent back', 'Brought back', 'Sold', 'Left', 'Damaged', 'Free', 'Difference', 'Kip', 'Sold calculated', 'Note', 'By', 'Version'].map(H), ...detail] },
    log('All stock lines', mv, `Every line, including those from report v7. ${how}`),
    { name: 'History', widths: [14, 20, 46, 90], rows: [[B('Who changed what, and when')], [], ['When', 'Who', 'What', 'Change'].map(H), ...historyRows().map(r => [time(r.at), r.who, r.what, r.how])] },
  ];
}
function exportXlsx() {
  const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Vientiane' }).slice(0, 16).replace(/:/g, '.');
  const a = h('a', { href: URL.createObjectURL(makeXlsx(exportSheets())), download: `MM booth data ${stamp}.xlsx` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const VIEWS = { overview, sales: salesView, store: storeView, moves: movesView, closings: closingsView, items: itemsView, booths: boothsView, history: historyView };
addEventListener('hashchange', () => { if (setupCode()) setup(setupCode()); });
if (setupCode()) setup(setupCode());
else { render(); if (token) load(); }
