// All "days" are local calendar dates stored as 'YYYY-MM-DD' strings.
const pad = (n) => String(n).padStart(2, '0');

export const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromKey = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const todayKey = () => toKey(new Date());
export const addDays = (k, n) => {
  const d = fromKey(k);
  d.setDate(d.getDate() + n);
  return toKey(d);
};
/** Whole days from a to b (b - a). */
export const diffDays = (a, b) => Math.round((fromKey(b) - fromKey(a)) / 864e5);
/** Monday of the week containing k. */
export const weekStart = (k) => {
  const d = fromKey(k);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toKey(d);
};
export const monthStart = (k) => `${k.slice(0, 8)}01`;

const fmt = (k, o) => fromKey(k).toLocaleDateString(undefined, o);
export const fmtShort = (k) => fmt(k, { weekday: 'short', day: 'numeric', month: 'short' });
export const fmtLong = (k) => fmt(k, { weekday: 'long', day: 'numeric', month: 'long' });
export const fmtDate = (k) => fmt(k, { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtMonth = (k) => fmt(k, { month: 'short' });
export const fmtTime = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function relDay(k, today = todayKey()) {
  const d = diffDays(k, today);
  if (d === 0) return 'Today';
  if (d === 1) return 'Yesterday';
  if (d > 1 && d < 7) return fmt(k, { weekday: 'long' });
  return fmtShort(k);
}
