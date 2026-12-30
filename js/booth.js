import { rpc, uuid, store } from './api.js';
import { balance, latest, difference, soldOf, leftOf, money, toSingles, lastClosingBefore, num, dmy, time, h } from './calc.js';
import { t } from './lo.js';

const app = document.getElementById('app');
const BOOTHS = ['A', 'B', 'C', 'D', 'E', 'F'];
const linkBooth = (new URLSearchParams(location.search).get('b') || '').toUpperCase();

let me = store.get('me');           // {booth, token}
let server = null;                  // last data received from the database
let queue = [];                     // entries typed on this phone and not yet saved online
let day = null;                     // chosen each time the app opens, never taken from the clock
let page = 'home', arg = null;
let online = true, sending = false, kept = true;

const key = k => `${me.booth}.${k}`;
const saveQueue = () => { kept = store.set(key('queue'), queue); };
const draft = {
  get: k => store.get(key('draft.' + k)),
  set: (k, v) => { kept = store.set(key('draft.' + k), v); },
  del: k => store.del(key('draft.' + k)),
};
const waiting = () => queue.filter(q => q.status === 'wait');

// ------------------------------------------------------------ data = server + not yet sent
function data() {
  const d = structuredClone(server);
  for (const q of waiting()) {
    const a = q.args;
    if (q.fn === 'mm_booth_stock_in') {
      for (const l of a.p_lines) if (!d.movements.some(m => m.id === l.id)) {
        d.movements.push({ ...l, day: a.p_day, movement: 'Issue', place: me.booth, round: a.p_round,
          person: a.p_person, voided: false, created_at: q.at, pending: true });
      }
    } else if (q.fn === 'mm_booth_stock_edit') {
      const m = d.movements.find(x => x.id === a.p_id);
      if (m) Object.assign(m, { qty: a.p_qty, unit: a.p_unit, voided: a.p_voided, pending: true });
    } else {
      const list = q.fn === 'mm_booth_close' ? d.closings : d.openings;
      if (list.some(x => x.id === a.p_id)) continue;
      const old = latest(list, me.booth, a.p_day);
      list.push({ id: a.p_id, booth: me.booth, day: a.p_day, version: (old?.version || 0) + 1,
        person: a.p_person, by: me.booth, at: q.at, lines: a.p_lines, pending: true });
    }
  }
  return d;
}
const itemOf = (d, no) => d.items.find(i => i.no === no);

// ------------------------------------------------------------ sending
async function refresh() {
  if (!me) return;
  const who = me.token;
  try {
    const r = await rpc('mm_booth_state', { p_token: who });
    if (me?.token !== who) return;
    online = true;
    if (!r.ok) return signedOut();
    server = r;
    store.set(key('state'), r);
  } catch { online = false; }
}

function enqueue(fn, args) {
  queue.push({ fn, args, at: new Date().toISOString(), status: 'wait' });
  saveQueue();
  if (!online) toast(t('send_later'));
  flush();
}

async function flush() {
  if (sending || !me || !waiting().length) return;
  sending = true;
  let sent = false;
  try {
    for (let q; me && (q = waiting()[0]);) {
      const booth = me.booth;
      let r;
      try { r = await rpc(q.fn, { p_token: me.token, ...q.args }); online = true; }
      catch (e) {
        if (e.retry) { if (online) toast(t('send_later')); online = false; break; }
        r = { ok: false, error: 'other' };
      }
      if (me?.booth !== booth) break;
      if (r.error === 'signin') { signedOut(); break; }
      if (r.ok) { applySent(q); queue = queue.filter(x => x !== q); sent = true; }
      else { q.status = 'error'; q.error = r.error; q.items = r.items; }
      saveQueue();
    }
  } finally { sending = false; }
  if (sent) { await refresh(); if (!queue.length) toast(t('saved')); }
  if (!me) return;
  if (page === 'home') render(); else drawSync();
}

// Keep the phone's copy right even if the refresh after sending fails.
function applySent(q) {
  if (!server) return;
  const all = queue;
  queue = [q];
  server = data();
  for (const l of [server.movements, server.closings, server.openings]) l.forEach(x => delete x.pending);
  queue = all;
  store.set(key('state'), server);
}

function signedOut() {
  store.del('me');
  const b = me.booth;
  me = null; server = null; queue = []; day = null; page = 'home';
  viewLogin(b, t('signin_again'));
}

setInterval(() => { if (waiting().length) flush(); }, 15000);
setInterval(async () => {
  if (!me || document.hidden || waiting().length) return;
  await refresh();
  if (!me) return;
  if (page === 'home') render(); else drawSync();
}, 45000);
addEventListener('online', () => flush());
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !me) return;
  if (waiting().length) return flush();
  await refresh();
  if (me && page === 'home') render();
});
addEventListener('beforeunload', e => { if (!kept && queue.length) e.preventDefault(); });

// ------------------------------------------------------------ frame
function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = h('div.toast', { role: 'status' }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}

function syncBar() {
  const n = waiting().length;
  if (!kept) return h('div.sync.wait', { id: 'sync', role: 'status' }, t('not_kept'));
  if (page !== 'home') return h('div.sync.wait', { id: 'sync', role: 'status' }, t('draft') + (online ? '' : ` · ${t('offline')}`));
  if (n) return h('div.sync.wait', { id: 'sync', role: 'status' }, `${t('not_sent', { n })}${online ? '' : ' · ' + t('offline')}`,
    h('button', { onclick: flush }, t('retry')));
  return h(online ? 'div.sync.ok' : 'div.sync.wait', { id: 'sync', role: 'status' }, online ? `✓ ${t('saved')}` : t('offline'));
}
const drawSync = () => document.getElementById('sync')?.replaceWith(syncBar());

function frame(title, body, bar) {
  app.replaceChildren(
    h('header.top', null,
      page === 'home' ? h('div.badge', null, me.booth) : h('button', { onclick: () => history.back() }, t('back')),
      h('h1', null, title, h('small', null, `${t('booth')} ${me.booth}${day ? ` · ${t('date')} ${dmy(day)}` : ''}`)),
      page === 'home' && h('button', { onclick: signOut }, t('sign_out'))),
    syncBar(),
    h('main', null, body),
    bar ? h('div.bar', null, h('div', null, bar)) : '');
}

function go(p, a = null) {
  if (p === 'home') { history.back(); return; }
  history.pushState({ p, a }, '');
  page = p; arg = a; render(); scrollTo(0, 0);
}
addEventListener('popstate', e => {
  if (!me) return;
  page = e.state?.p || 'home'; arg = e.state?.a ?? null;
  if (page !== 'home' && !day) page = 'home';
  render(); scrollTo(0, 0);
});
// Leave a form for good: the back button must not reopen what was already sent.
function finish() {
  page = 'home'; arg = null;
  history.replaceState(null, '');
  render(); scrollTo(0, 0);
}

function render() {
  if (!me) return viewLogin(linkBooth);
  if (!server) return frame(`${t('booth')} ${me.booth}`, h('p', null, online ? t('loading') : t('offline')),
    online ? null : h('button.big', { onclick: start }, t('retry')));
  ({ home: viewHome, stock: viewStock, stockEdit: viewStockEdit, opening: viewOpening, close: viewClose, closeReview: viewCloseReview }[page])();
}

// ------------------------------------------------------------ sign-in
function viewLogin(booth, message) {
  let pick = BOOTHS.includes(booth) ? booth : null;
  const err = h('p.note.bad', { hidden: !message, role: 'alert' }, message || '');
  const say = m => { err.textContent = m; err.hidden = !m; };
  const pin = h('input.pin', { id: 'pin', inputmode: 'numeric', autocomplete: 'off', maxlength: 6, type: 'password' });
  const picks = h('div.picks', null, BOOTHS.map(b => h('button', {
    type: 'button', 'aria-pressed': String(b === pick), onclick: e => {
      pick = b;
      picks.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === e.currentTarget)));
      pin.focus();
    } }, b)));
  const btn = h('button.big', { type: 'submit' }, t('enter'));
  const submit = async e => {
    e.preventDefault();
    if (!pick) return say(t('pick_booth'));
    btn.disabled = true; say('');
    try {
      const r = await rpc('mm_login', { p_place: pick, p_pin: pin.value });
      if (r.ok) { me = { booth: r.place, token: r.token }; store.set('me', me); return start(); }
      say(r.error === 'locked' ? t('locked', { n: Math.ceil(r.seconds / 60) }) : t(r.error));
      pin.value = '';
    } catch { say(t('offline')); }
    btn.disabled = false;
  };
  app.replaceChildren(
    h('header.top', null, h('div.badge.mm', null, 'MM'), h('h1', null, 'MM Sale Countdown')),
    h('main', null, h('form.card', { onsubmit: submit },
      h('h2', null, t('pick_booth')), picks,
      h('label.f', { for: 'pin' }, t('pin'), pin), err, btn)));
}

function signOut() {
  if (waiting().length) return toast(t('signout_wait'));
  rpc('mm_logout', { p_token: me.token }).catch(() => {});
  store.del(key('state')); store.del('me');
  const b = me.booth;
  me = null; server = null; queue = []; day = null;
  viewLogin(b);
}

async function start() {
  queue = store.get(key('queue'), []);
  server = store.get(key('state'));
  page = 'home'; online = true;
  history.replaceState(null, '');
  render();
  await flush();
  await refresh();
  if (me && page === 'home') render();
}

// ------------------------------------------------------------ home
const unitName = (item, u) => u === 'Case' ? item.case_lo : u === 'Big' ? item.big_lo : item.single_lo;
const parts = (item, n) => {     // 245 -> "10 ແກັດ 5 ກະປ໋ອງ"
  const c = Math.floor(n / item.per_case), s = n % item.per_case;
  return [c && `${num(c)} ${item.case_lo}`, (s || !c) && `${num(s)} ${item.single_lo}`].filter(Boolean).join(' ');
};
const itemName = i => i.name_lo === i.name_en ? i.name_en : `${i.name_lo}`;

const openingNeeded = d => !latest(d.openings, me.booth, day) && lastClosingBefore(d, me.booth, day)?.by === 'Import';

// An earlier selling day without a closing makes today's opening stock wrong.
function missingDay(d) {
  const last = lastClosingBefore(d, me.booth, day)?.day || '';
  if (latest(d.openings, me.booth, day)) return null;
  return d.days.map(x => x.day).filter(x => x < day && x > last
    && d.movements.some(m => m.day === x && !m.voided)).at(-1) || null;
}

function rejectedCard(q) {
  const drop = () => { if (confirm(t('discard_sure'))) { queue = queue.filter(x => x !== q); saveQueue(); render(); } };
  const reopen = () => {
    day = q.args.p_day;
    queue = queue.filter(x => x !== q); saveQueue();
    if (q.fn === 'mm_booth_close') {
      const cur = latest(data().closings, me.booth, day);
      draft.set('close.' + day, { base: cur?.version || 0, person: q.args.p_person, note: q.args.p_note, lines: toDraft(q.args.p_lines) });
      go('close');
    } else if (q.fn === 'mm_booth_stock_in') {
      draft.set('stock.' + day, { round: q.args.p_round, person: q.args.p_person,
        lines: Object.fromEntries(q.args.p_lines.map(l => [l.item_no, { qty: String(l.qty), unit: l.unit, note: l.note, id: l.id }])) });
      go('stock');
    } else render();
  };
  const what = { mm_booth_close: 'closing', mm_booth_stock_in: 'stock_in', mm_booth_stock_edit: 'edit', mm_booth_opening: 'opening' }[q.fn];
  const why = ['day_closed', 'conflict', 'missing', 'note_needed'].includes(q.error) ? 'e_' + q.error : 'e_other';
  const names = (q.items || []).map(n => itemOf(server, n)).filter(Boolean).map(itemName).join(', ');
  return h('section.card.bad', null, h('h3', null, `${t(what)}${q.args.p_day ? ' · ' + dmy(q.args.p_day) : ''}`),
    h('p.note.bad', null, `${t('rejected')}: ${t(why)}${names ? ` (${names})` : ''}`),
    h('div.row', null, ['closing', 'stock_in'].includes(what) && h('button.plain', { onclick: reopen }, t('fix')),
      h('button.plain.danger', { onclick: drop }, t('discard'))));
}

function viewHome() {
  const d = data();
  const open = d.days.filter(x => x.open).map(x => x.day);
  if (day && !open.includes(day)) day = null;
  const bad = queue.filter(q => q.status === 'error').map(rejectedCard);
  const title = d.person || `${t('booth')} ${me.booth}`;
  if (!day) {
    return frame(title, [bad, h('section.card', null, h('h2', null, t('pick_date')),
      h('div.picks', null, open.map(x => h('button', { onclick: () => { day = x; render(); } }, dmy(x).slice(0, 5)))),
      h('p.soft', null, t('pick_date_help')))]);
  }
  const closing = latest(d.closings, me.booth, day);
  const needOpen = openingNeeded(d), gap = missingDay(d);
  const task = (name, help, state, to, disabled) => h('button.task', { onclick: () => go(to), disabled },
    h('span', null, h('b', null, t(name)), h('span.soft', null, t(help))), state);
  const tag = ok => ok ? h('span.tag.ok', null, `✓ ${t('done')}`) : h('span.tag', null, t('todo'));
  const mv = d.movements.filter(m => m.day === day && m.movement === 'Issue');
  const rounds = [...new Set(mv.map(m => m.round))].sort((a, b) => (a || 0) - (b || 0));

  frame(title, [bad,
    h('div.card', null, h('div.row', null, h('div', null, h('span.soft', null, t('date')), h('div.sum', null, dmy(day))),
      h('button.plain', { onclick: () => { day = null; render(); } }, t('change')))),
    gap && h('p.note.bad', null, t('prev_missing', { d: dmy(gap) })),
    (needOpen || latest(d.openings, me.booth, day)) && task('opening', 'opening_help', tag(!needOpen), 'opening'),
    task('stock_in', 'stock_in_help', null, 'stock'),
    needOpen && h('p.note.warn', null, t('opening_first')),
    task('closing', 'closing_help', tag(closing), 'close', needOpen || !!gap),
    closing && h('section.card', null, h('div.row.wrap', null, h('h3', null, t('sales_today')),
      h('span.sum', null, `${num(closing.lines.reduce((s, l) => s + money(l, itemOf(d, l.item_no)), 0))} ${t('kip')}`))),
    h('section.card', null, h('h3', null, t('received_today')),
      !mv.length && h('p.soft', null, t('nothing_yet')),
      rounds.map(r => h('div', null, h('b', null, `${t('round')} ${r ?? '-'}`), h('table', null, h('tbody', null,
        mv.filter(m => m.round === r).map(m => {
          const i = itemOf(d, m.item_no);
          return h('tr', null, h('td', null, itemName(i), m.pending && h('div.soft', null, t('not_sent', { n: '' }))),
            h('td', null, m.voided ? h('span.soft', null, t('cancelled')) : `${num(m.qty)} ${unitName(i, m.unit)}`),
            h('td', null, h('button.plain', { onclick: () => go('stockEdit', m.id) }, t('edit'))));
        })))))),
  ]);
}

// ------------------------------------------------------------ inputs
// Keeps what was typed as text; '' stays empty and is never turned into 0.
function numInput(obj, field, label, onchange) {
  return h('input', { inputmode: 'numeric', autocomplete: 'off', maxlength: 6, 'aria-label': label, value: obj[field] ?? '',
    onfocus: e => e.target.select(),
    oninput: e => {
      const clean = e.target.value.replace(/[\u0ED0-\u0ED9]/g, c => c.charCodeAt(0) - 0x0ED0).replace(/\D/g, '');
      if (clean !== e.target.value) { e.target.value = clean; toast(t('whole_number')); }
      obj[field] = clean; onchange();
    } });
}
const n = v => v === '' || v == null ? null : Number(v);
const personField = (dr, save) => h('label.f', null, t('person'),
  h('input', { value: dr.person || '', maxlength: 60, autocomplete: 'name', oninput: e => { dr.person = e.target.value; save(); } }));
const defaultPerson = () => store.get(key('person')) || server.person || '';
const showFirst = () => document.querySelector('.card.bad')?.scrollIntoView({ behavior: 'smooth', block: 'center' });

// ------------------------------------------------------------ stock in
function viewStock() {
  const d = data(), k = 'stock.' + day;
  const used = d.movements.filter(m => m.day === day && m.movement === 'Issue' && !m.voided).map(m => m.round || 0);
  const dr = draft.get(k) || { round: Math.max(0, ...used) + 1, person: defaultPerson(), lines: {} };
  const save = () => draft.set(k, dr);
  const items = d.items.filter(i => i.active);
  let review = false, checked = false;

  const problem = (i, l) => n(l.qty) && !l.unit ? t('pick_unit') : null;
  const filled = () => items.filter(i => n(dr.lines[i.no]?.qty));

  const draw = () => {
    if (review) return drawReview();
    const roundNote = h('p.note.warn', null);
    const drawRound = () => { roundNote.hidden = !used.includes(dr.round); roundNote.textContent = t('round_exists', { n: dr.round }); };
    const top = Math.max(6, dr.round, ...used);
    const rounds = h('div.picks', null, Array.from({ length: top }, (_, x) => x + 1).map(r => h('button', {
      'aria-pressed': String(r === dr.round), onclick: e => {
        dr.round = r; save(); drawRound();
        rounds.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
      } }, r)));
    rounds.style.gridTemplateColumns = 'repeat(auto-fit, minmax(48px, 1fr))';
    drawRound();
    frame(t('stock_in'), [
      h('section.card', null, h('h3', null, t('round')), rounds, roundNote),
      items.map(i => {
        const l = dr.lines[i.no] ||= { qty: '', unit: null, note: '' };
        const info = h('p.soft', null), card = h('section.card', null);
        const upd = () => {
          save();
          const q = n(l.qty), p = checked && problem(i, l);
          card.classList.toggle('bad', !!p);
          const huge = q && l.unit && toSingles(i, q, l.unit) > 100 * i.per_case;
          info.className = p ? 'note bad' : huge ? 'note warn' : 'soft';
          info.hidden = !q;
          info.textContent = p || (!l.unit ? t('pick_unit') : `= ${num(toSingles(i, q, l.unit))} ${i.single_lo}${huge ? '. ' + t('big_qty') : ''}`);
        };
        const units = h('div.units', null, ['Case', 'Single', i.big_singles && 'Big'].filter(Boolean).map(u => h('button', {
          'aria-pressed': String(l.unit === u), onclick: e => {
            l.unit = u; units.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); upd();
          } }, unitName(i, u))));
        card.append(h('h3', null, itemName(i)), h('div.row', null, h('div.qty', null, numInput(l, 'qty', `${itemName(i)} ${t('qty')}`, upd)), units), info);
        upd();
        return card;
      }),
    ], h('button.big', { onclick: () => {
      checked = true;
      if (!filled().length) return toast(t('need_qty'));
      if (filled().some(i => problem(i, dr.lines[i.no]))) { draw(); showFirst(); return; }
      review = true; draw(); scrollTo(0, 0);
    } }, t('review')));
  };

  const drawReview = () => {
    const note = h('textarea', { rows: 2, maxlength: 300, oninput: e => { dr.note = e.target.value; save(); } });
    note.value = dr.note || '';
    const btn = h('button.big', { onclick: () => {
      if (!dr.person?.trim()) return toast(t('need_person'));
      btn.disabled = true;
      const lines = filled().map(i => { const l = dr.lines[i.no]; return { id: l.id || uuid(), item_no: i.no, qty: n(l.qty), unit: l.unit, note: dr.note || '' }; });
      store.set(key('person'), dr.person.trim());
      draft.del(k);
      enqueue('mm_booth_stock_in', { p_day: day, p_round: dr.round, p_person: dr.person.trim(), p_lines: lines });
      finish();
    } }, t('send'));
    frame(t('review'), [
      h('p.note.warn', null, t('review_help')),
      h('section.card', null, h('h2', null, `${t('stock_in')} · ${t('round')} ${dr.round}`),
        used.includes(dr.round) && h('p.note.bad', null, t('round_exists', { n: dr.round })),
        h('table', null, h('tbody', null, filled().map(i => { const l = dr.lines[i.no]; return h('tr', null, h('td', null, itemName(i)),
          h('td', null, h('b', null, `${num(n(l.qty))} ${unitName(i, l.unit)}`), h('div.soft', null, `= ${num(toSingles(i, n(l.qty), l.unit))} ${i.single_lo}`))); }))),
        h('label.f', null, t('remark'), note), personField(dr, save)),
      h('button.plain', { onclick: () => { review = false; draw(); } }, t('edit')),
    ], btn);
  };
  draw();
}

function viewStockEdit() {
  const d = data(), m = d.movements.find(x => x.id === arg);
  if (!m) { page = 'home'; return render(); }
  const i = itemOf(d, m.item_no), l = { qty: String(m.qty), unit: m.unit };
  const send = voided => {
    if (!n(l.qty)) return toast(t('need_qty'));
    enqueue('mm_booth_stock_edit', { p_id: m.id, p_qty: n(l.qty), p_unit: l.unit, p_voided: voided, p_person: defaultPerson() });
    finish();
  };
  const units = h('div.units', null, ['Case', 'Single', i.big_singles && 'Big'].filter(Boolean).map(u => h('button', {
    'aria-pressed': String(l.unit === u), onclick: e => {
      l.unit = u; units.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
    } }, unitName(i, u))));
  frame(t('edit'), h('section.card', null, h('h2', null, `${itemName(i)} · ${t('round')} ${m.round ?? '-'}`),
    h('div.row', null, h('div.qty', null, numInput(l, 'qty', t('qty'), () => {})), units),
    !m.voided && h('button.plain.danger', { onclick: () => send(true) }, t('cancel_line'))),
  h('button.big', { onclick: () => send(false) }, t('save')));
}

// ------------------------------------------------------------ opening stock
function viewOpening() {
  const d = data(), k = 'opening.' + day;
  const own = latest(d.openings, me.booth, day);
  const bal = balance(d, me.booth, day);
  const items = d.items.filter(i => i.active && bal.get(i.no) && (bal.get(i.no).opening !== 0 || own?.lines.some(l => l.item_no === i.no)));
  const dr = draft.get(k) || { person: defaultPerson(), lines: Object.fromEntries(items.map(i => {
    const o = bal.get(i.no).opening;
    return [i.no, o === null ? { c: '', s: '', unknown: !!own } : { c: String(Math.floor(o / i.per_case)), s: String(o % i.per_case) }];
  })) };
  const save = () => draft.set(k, dr);
  let checked = false;
  const blank = l => !l.unknown && n(l.c) === null && n(l.s) === null;
  const draw = () => frame(t('opening'), [
    h('p.note.warn', null, t('opening_text')),
    items.map(i => {
      const l = dr.lines[i.no] ||= { c: '', s: '' }, card = h('section.card', null), info = h('p.soft', null);
      const upd = () => {
        save();
        card.classList.toggle('bad', checked && blank(l));
        const s = (n(l.c) || 0) * i.per_case + (n(l.s) || 0);
        info.className = blank(l) ? 'note warn' : 'soft';
        info.textContent = l.unknown ? t('unknown') : blank(l) ? `${t('not_filled')}. ${t('zero_help')}` : `= ${num(s)} ${i.single_lo}`;
      };
      const c = numInput(l, 'c', `${itemName(i)} ${i.case_lo}`, upd), s = numInput(l, 's', `${itemName(i)} ${i.single_lo}`, upd);
      const lock = () => { c.disabled = s.disabled = !!l.unknown; };
      lock();
      card.append(h('div.row', null, h('h3', null, itemName(i)),
        h('label.row.soft', null, h('input', { type: 'checkbox', checked: !!l.unknown, onchange: e => { l.unknown = e.target.checked; lock(); upd(); } }), t('unknown'))),
      h('div.two', null, h('label.unit', null, c, i.case_lo), h('label.unit', null, s, i.single_lo)), info);
      upd();
      return card;
    }),
    h('section.card', null, personField(dr, save)),
  ], h('button.big', { onclick: e => {
    checked = true;
    if (items.some(i => blank(dr.lines[i.no]))) { draw(); showFirst(); return toast(t('e_missing')); }
    if (!dr.person?.trim()) return toast(t('need_person'));
    e.currentTarget.disabled = true;
    store.set(key('person'), dr.person.trim());
    draft.del(k);
    enqueue('mm_booth_opening', { p_id: uuid(), p_day: day, p_person: dr.person.trim(), p_lines: items.map(i => {
      const l = dr.lines[i.no];
      return l.unknown ? { item_no: i.no, cases: null, singles: null } : { item_no: i.no, cases: n(l.c) || 0, singles: n(l.s) || 0 };
    }) });
    finish();
  } }, t('send')));
  draw();
}

// ------------------------------------------------------------ daily closing
const str = v => v == null ? '' : String(v);
const toDraft = lines => Object.fromEntries(lines.map(l => [l.item_no, {
  sc: str(l.sold_cases), ss: str(l.sold_singles), lc: str(l.left_cases), ls: str(l.left_singles),
  dm: l.damaged ? String(l.damaged) : '', fr: l.free ? String(l.free) : '', bk: str(l.back), calc: l.sold_calc, note: l.note || '' }]));
const toLine = (item, l) => ({ item_no: item.no, sold_cases: n(l.sc), sold_singles: n(l.ss), left_cases: n(l.lc), left_singles: n(l.ls),
  damaged: n(l.dm) || 0, free: n(l.fr) || 0, back: n(l.bk) || 0, sold_calc: !!l.calc, note: (l.note || '').trim() });

function closeForm() {
  const d = data(), k = 'close.' + day, cur = latest(d.closings, me.booth, day), bal = balance(d, me.booth, day);
  const items = d.items.filter(i => bal.get(i.no).held);
  let dr = draft.get(k), stale = false;
  if (dr && dr.base !== (cur?.version || 0)) { dr = null; stale = true; }
  dr ||= { base: cur?.version || 0, person: defaultPerson(), note: cur?.note || '', lines: cur ? toDraft(cur.lines) : {} };
  for (const i of items) dr.lines[i.no] ||= { sc: '', ss: '', lc: '', ls: '', dm: '', fr: '', bk: '', note: '' };
  const save = () => draft.set(k, dr);
  const state = i => {
    const l = dr.lines[i.no], line = toLine(i, l), b = bal.get(i.no);
    const diff = difference(b, line, i);
    const missing = soldOf(line, i) === null || leftOf(line, i) === null || (i.returnable && n(l.bk) === null);
    const needNote = !missing && (diff !== 0 || line.damaged + line.free > 0) && !line.note;
    return { line, b, diff, missing, needNote };
  };
  return { d, k, cur, items, dr, save, state, stale };
}

function diffNote(i, s) {
  if (s.missing) return ['soft', `${t('not_filled')}. ${t('zero_help')}`];
  if (s.diff === null) return ['note warn', t('no_check')];
  if (s.diff === 0) return ['note ok', `✓ ${t('balanced')}`];
  const cases = Math.abs(s.diff) / i.per_case;
  return ['note bad', `${t(s.diff > 0 ? 'short' : 'over', { n: `${num(Math.abs(s.diff))} ${i.single_lo}` })}`
    + (Number.isInteger(cases) && !i.returnable ? `. ${t('full_case', { n: cases, u: i.case_lo })}` : '')];
}

let markMissing = false;
function viewClose() {
  const f = closeForm(), { items, dr, save, state, cur } = f;
  if (f.stale) toast(t('newer'));
  const count = h('b', null);
  const drawCount = () => { count.textContent = t('filled', { a: items.filter(i => !state(i).missing).length, b: items.length }); };
  const ok = i => { const s = state(i); return !s.missing && !s.needNote; };

  frame(t('closing'), [
    cur && h('p.note.warn', null, t('already_sent', { p: cur.person || '-', t: time(cur.at) })),
    items.map(i => {
      const l = dr.lines[i.no], b = state(i).b, card = h('section.card', null);
      const info = h('p', { role: 'status' }), soldSum = h('span.soft', null), leftSum = h('span.soft', null), calcNote = h('p.note.warn', null, t('calc_done'));
      const note = h('input', { value: l.note, maxlength: 300, oninput: e => { l.note = e.target.value; upd(); } });
      const noteBox = h('label.f', null, t('why'), note);
      const upd = () => {
        save();
        const s = state(i);
        [info.className, info.textContent] = diffNote(i, s);
        const sold = soldOf(s.line, i), left = leftOf(s.line, i);
        soldSum.textContent = sold === null ? '' : `= ${num(sold)} ${i.single_lo}`;
        leftSum.textContent = left === null ? '' : `= ${num(left)} ${i.single_lo}`;
        calcNote.hidden = !l.calc;
        noteBox.hidden = !(l.note || (!s.missing && (s.diff !== 0 || s.line.damaged + s.line.free > 0)));
        card.classList.toggle('bad', markMissing && !ok(i));
        drawCount();
      };
      const typedSold = () => { l.calc = false; upd(); };
      const recalc = () => { if (l.calc) fillSold(); else upd(); };   // left changed after "calculate"
      const sc = numInput(l, 'sc', `${itemName(i)} ${t('sold')} ${i.case_lo}`, typedSold), ss = numInput(l, 'ss', `${itemName(i)} ${t('sold')} ${i.single_lo}`, typedSold);
      const fillSold = () => {
        const line = toLine(i, l), left = leftOf(line, i);
        if (left === null) return upd();
        const v = b.opening + b.received - b.returned + line.back - left - line.damaged - line.free;
        if (v < 0) { l.sc = l.ss = ''; l.calc = false; }
        else { l.sc = i.returnable ? '' : String(Math.floor(v / i.per_case)); l.ss = String(i.returnable ? v : v % i.per_case); l.calc = true; }
        sc.value = l.sc; ss.value = l.ss; upd();
      };
      const two = (label, sum, a, c, extra) => h('div', null, h('div.row', null, h('b', null, label), sum, extra),
        h('div.two', null, h('label.unit', null, a, i.case_lo), h('label.unit', null, c, i.single_lo)));
      const one = (label, input) => h('label.row', null, h('b', null, label), h('div.qty', null, input));

      const head = h('div', null, h('h3', null, itemName(i)), h('p.soft', null,
        `${t('opening_short')} ${b.opening === null ? t('not_counted') : num(b.opening)} + ${t('received_short')} ${num(b.received)}`
        + (b.returned ? ` − ${t('returned_short')} ${num(b.returned)}` : '')
        + (b.opening === null ? '' : ` = ${parts(i, Math.max(0, b.opening + b.received - b.returned))}`)));
      if (i.returnable) {
        card.append(head, one(t('chair_out'), ss), one(t('chair_back'), numInput(l, 'bk', t('chair_back'), recalc)),
          one(t('chair_left'), numInput(l, 'ls', t('chair_left'), recalc)));
      } else {
        card.append(head, two(t('left'), leftSum, numInput(l, 'lc', `${itemName(i)} ${t('left')} ${i.case_lo}`, recalc),
          numInput(l, 'ls', `${itemName(i)} ${t('left')} ${i.single_lo}`, recalc)),
        two(t('sold'), soldSum, sc, ss, b.opening !== null && h('button.plain', { onclick: () => {
          if (leftOf(toLine(i, l), i) === null) return toast(`${t('left')}: ${t('not_filled')}`);
          fillSold();
        } }, t('calc_sold'))), calcNote);
      }
      card.append(h('details', { open: !!(n(l.dm) || n(l.fr)) }, h('summary', null, `${t('damaged_free')} (${i.single_lo})`),
        h('div.two', null, h('label.f', null, t('damaged'), numInput(l, 'dm', `${itemName(i)} ${t('damaged')}`, recalc)),
          h('label.f', null, t('free'), numInput(l, 'fr', `${itemName(i)} ${t('free')}`, recalc)))), info, noteBox);
      upd();
      return card;
    }),
  ], [count, h('button.big', { onclick: () => {
    if (!items.every(ok)) {
      markMissing = true; render(); showFirst();
      return toast(t(items.some(i => state(i).missing) ? 'e_missing' : 'e_note_needed'));
    }
    markMissing = false; go('closeReview');
  } }, t('review'))]);
}

function viewCloseReview() {
  const f = closeForm(), { items, dr, save, state } = f;
  if (f.stale || items.some(i => { const s = state(i); return s.missing || s.needNote; })) { page = 'close'; return viewClose(); }
  const note = h('textarea', { rows: 2, maxlength: 500, oninput: e => { dr.note = e.target.value; save(); } });
  note.value = dr.note || '';
  const btn = h('button.big', { onclick: () => {
    if (!dr.person?.trim()) return toast(t('need_person'));
    btn.disabled = true;
    store.set(key('person'), dr.person.trim());
    draft.del(f.k);
    enqueue('mm_booth_close', { p_id: uuid(), p_day: day, p_base: dr.base, p_person: dr.person.trim(), p_note: dr.note || '',
      p_lines: items.map(i => state(i).line) });
    history.go(-2);            // back to home, past the form page
  } }, t('send'));
  frame(t('review'), [
    h('p.note.warn', null, t('review_help')),
    h('section.card', null, h('h2', null, `${t('closing')} · ${dmy(day)}`),
      h('table', null, h('thead', null, h('tr', null, h('th', null, ''), h('th', null, t('sold')), h('th', null, t('left')))),
        h('tbody', null, items.map(i => { const s = state(i), L = s.line; return h('tr', null,
          h('td', null, itemName(i),
            L.back > 0 && h('div.soft', null, `${t('chair_back')}: ${num(L.back)}`),
            L.damaged > 0 && h('div.soft', null, `${t('damaged')}: ${num(L.damaged)}`),
            L.free > 0 && h('div.soft', null, `${t('free')}: ${num(L.free)}`),
            s.diff !== 0 && h('div.red', null, diffNote(i, s)[1]), L.note && h('div.soft', null, L.note)),
          h('td', null, h('b', null, num(soldOf(L, i))), h('div.soft', null, parts(i, soldOf(L, i)))),
          h('td', null, h('b', null, num(leftOf(L, i))), h('div.soft', null, parts(i, leftOf(L, i))))); }))),
      h('div.row.wrap', null, h('b', null, t('sales_today')), h('span.sum', null, `${num(items.reduce((s, i) => s + money(state(i).line, i), 0))} ${t('kip')}`)),
      h('label.f', null, t('remark'), note), personField(dr, save)),
    h('button.plain', { onclick: () => history.back() }, t('edit')),
  ], btn);
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (me && linkBooth && BOOTHS.includes(linkBooth) && linkBooth !== me.booth && !store.get(key('queue'), []).length) {
  me = null; viewLogin(linkBooth);
} else if (me) start(); else viewLogin(linkBooth);
