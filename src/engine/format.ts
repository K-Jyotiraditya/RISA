// Indian-locale currency formatting. Compact form uses lakh (L) and crore (Cr).

export function inr(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const sign = n < 0 ? '−' : '';
  return `${sign}₹${Math.round(Math.abs(n)).toLocaleString('en-IN')}`;
}

export function inrC(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) {
    const v = a / 1e5;
    // keep a meaningful second decimal for small lakh values (₹3.25L, not ₹3.3L)
    const d = v < 10 && Math.abs(Math.round(v * 100) - Math.round(v * 10) * 10) >= 1 ? 2 : digits;
    // whole lakhs read cleaner without a trailing .0 (₹33L, ₹20L)
    const txt = v.toFixed(d);
    return `${sign}₹${Number(txt) === Math.round(v) && v >= 10 ? Math.round(v) : txt}L`;
  }
  if (a >= 1e3) return `${sign}₹${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
  return `${sign}₹${Math.round(a)}`;
}

export function pct(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${(n * 100).toFixed(digits)}%`;
}

export function num(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function ratio(a: number, b: number): number | null {
  return b > 0 ? a / b : null;
}

export function signed(n: number, f: (x: number) => string): string {
  if (n === 0) return f(0);
  return n > 0 ? `+${f(n)}` : `−${f(-n)}`;
}

export function mean(xs: number[]): number | null {
  const v = xs.filter((x) => Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function median(xs: number[]): number | null {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function sum(xs: number[]): number {
  return xs.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
}

export const STAGE_LABEL: Record<string, string> = {
  prospecting: 'Prospecting',
  contacted: 'Contacted',
  proposal_sent: 'Proposal sent',
  negotiating: 'Negotiating',
  partner_confirmed: 'Confirmed',
  lost: 'Lost',
  withdrawn: 'Withdrawn',
};

export const QUAL_LABEL: Record<string, string> = {
  unreviewed: 'Unreviewed',
  engaged: 'Engaged',
  qualified: 'Qualified',
  unqualified: 'Unqualified',
  dormant: 'Dormant',
};
