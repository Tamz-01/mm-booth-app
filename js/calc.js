// Stock arithmetic shared by the booth page and Tam's page.
// Everything is in singles. null means "nobody filled this in" and is never treated as 0.
// The database repeats the same rules in mm.balance and mm.save_closing.

export const toSingles = (item, qty, unit) =>
  qty * (unit === 'Case' ? item.per_case : unit === 'Big' ? (item.big_singles || item.per_case) : 1);

const pair = (cases, singles, per) => cases == null && singles == null ? null : (cases || 0) * per + (singles || 0);
export const soldOf = (l, item) => l ? pair(l.sold_cases, l.sold_singles, item.per_case) : null;
export const leftOf = (l, item) => l ? pair(l.left_cases, l.left_singles, item.per_case) : null;

export const latest = (list, booth, day) => list
  .filter(x => x.booth === booth && x.day === day)
  .reduce((a, b) => !a || b.version > a.version ? b : a, null);

export function lastClosingBefore(data, booth, day) {
  const days = data.closings.filter(c => c.booth === booth && c.day < day).map(c => c.day).sort();
  return days.length ? latest(data.closings, booth, days.at(-1)) : null;
}

// Map: item no -> {opening, received, returned, held}
export function balance(data, booth, day) {
  const op = latest(data.openings, booth, day);
  const cl = lastClosingBefore(data, booth, day);
  const mv = data.movements.filter(m => m.place === booth && !m.voided && m.day <= day);
  const out = new Map();
  for (const item of data.items) {
    let carried = 0, received = 0, returned = 0, ever = false;
    for (const m of mv) {
      if (m.item_no !== item.no) continue;
      const s = toSingles(item, m.qty, m.unit), issue = m.movement === 'Issue';
      if (issue) ever = true;
      if (m.day === day) { if (issue) received += s; else returned += s; }
      else if (!cl || m.day > cl.day) carried += issue ? s : -s;
    }
    const ol = op?.lines.find(l => l.item_no === item.no);
    const ll = cl?.lines.find(l => l.item_no === item.no);
    let opening = carried;
    if (ol) opening = pair(ol.cases, ol.singles, item.per_case);
    else if (ll) { const left = leftOf(ll, item); opening = left === null ? null : left + carried; }
    out.set(item.no, {
      opening, received, returned,
      held: opening !== 0 || received !== 0 || returned !== 0 || (item.returnable && ever),
    });
  }
  return out;
}

// Positive = goods missing, negative = too many, null = cannot be checked.
export function difference(b, line, item) {
  const sold = soldOf(line, item), left = leftOf(line, item);
  if (!b || b.opening === null || sold === null || left === null) return null;
  return b.opening + b.received - b.returned + (line.back || 0) - sold - left - (line.damaged || 0) - (line.free || 0);
}

export const money = (line, item) => (soldOf(line, item) || 0) * Number(item.price) - (line?.back || 0) * Number(item.refund);

export const num = n => Number(n).toLocaleString('en-US');
export const dmy = d => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
export const time = t => new Date(t).toLocaleString('en-GB', {
  timeZone: 'Asia/Vientiane', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

// Small helper to build page elements. Text is always inserted as text, never as HTML.
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(k => k != null && k !== false).map(k => k instanceof Node ? k : String(k)));
  return el;
}
