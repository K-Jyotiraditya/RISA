// All source timestamps are IST (+05:30). An operating date "YYYY-MM-DD" means
// the END of that day in Asia/Kolkata (per the dataset's source guidance).

export const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;

export function ms(iso: string | null | undefined): number {
  if (!iso) return NaN;
  // Date-only strings are treated as IST midnight.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return Date.parse(`${iso}T00:00:00+05:30`);
  return Date.parse(iso);
}

export function endOfDayMs(date: string): number {
  return Date.parse(`${date}T23:59:59.999+05:30`);
}

/** ISO string in IST for a given epoch ms */
export function toIst(msVal: number): string {
  const d = new Date(msVal + IST_OFFSET_MS);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(
    d.getUTCMinutes(),
  )}:${p(d.getUTCSeconds())}+05:30`;
}

/** YYYY-MM-DD (IST calendar date) for an ISO timestamp or epoch ms */
export function istDate(v: string | number): string {
  const m = typeof v === 'number' ? v : ms(v);
  return toIst(m).slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return istDate(ms(date) + days * DAY_MS);
}

/** Timestamp used for records created by an edit made on the operating date. */
export function stampOnDate(date: string, hhmm = '20:00'): string {
  return `${date}T${hhmm}:00+05:30`;
}

export function daysBetween(aMs: number, bMs: number): number {
  return (bMs - aMs) / DAY_MS;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function fmtDate(v: string | number | null | undefined, withYear = false): string {
  if (v === null || v === undefined || v === '') return '—';
  const d = typeof v === 'number' ? istDate(v) : v.slice(0, 10);
  const [y, m, day] = d.split('-').map(Number);
  return `${day} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
}

export function fmtDateLong(date: string): string {
  const d = new Date(`${date}T12:00:00+05:30`);
  return `${WEEKDAYS[d.getUTCDay()]} ${fmtDate(date, true)}`;
}

export function fmtDateTime(iso: string): string {
  return `${fmtDate(iso)} ${iso.slice(11, 16)}`;
}

export function isIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(ms(s));
}
