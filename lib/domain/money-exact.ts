// Money for the connector: rupees in and out as exact decimals. Amounts are read as text into whole paise (integers),
// added as integers, and written back as "450.50"; a floating-point number is never added or rounded.

/** "450", "450.5", "₹1,20,000.25", 450.5 -> paise (45050), or null if it is not a money amount with at most 2 decimals. */
export function toPaise(input: string | number): number | null {
  const text = typeof input === 'number' ? (Number.isFinite(input) ? String(input) : '') : input;
  const t = text.replace(/[₹,\s]|rs\.?|inr/gi, '');
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}

/** 45050 -> "450.50" */
export const fromPaise = (p: number): string => `${p < 0 ? '-' : ''}${Math.floor(Math.abs(p) / 100)}.${String(Math.abs(p) % 100).padStart(2, '0')}`;

/** What a database numeric column gave us (a number or a string) to whole paise. */
export const paiseOf = (v: unknown): number => Math.round(Number(v ?? 0) * 100);

/** "₹4,50,000.50" in the Indian grouping. */
export function inr(p: number): string {
  const [whole, frac] = fromPaise(Math.abs(p)).split('.');
  const last3 = whole.slice(-3), rest = whole.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${p < 0 ? '-' : ''}₹${grouped}${frac === '00' ? '' : `.${frac}`}`;
}

/** "spent 450 on lunch", "paid ₹1,200 for auto to office", "coffee 120" -> amount and what it was for. */
export function parseQuickEntry(text: string): { amount: string; description: string | null } | null {
  const t = text.trim();
  const m = /(?:^|\b)(?:spent|paid|bought|gave|pay)?\s*(?:rs\.?|inr|₹)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:rs\.?|rupees|inr|₹)?\s*(?:on|for|at|to)?\s*(.*)$/i.exec(t);
  if (!m || toPaise(m[1]) === null) return null;
  const leading = t.slice(0, t.indexOf(m[1])).replace(/\b(spent|paid|bought|gave|pay|rs\.?|inr|₹)\b|₹/gi, '').trim();
  const desc = (m[2] || leading).trim().replace(/^(on|for|at|to)\s+/i, '');
  return { amount: m[1].replace(/,/g, ''), description: desc || null };
}
