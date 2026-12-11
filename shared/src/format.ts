import type { ServiceUnit } from './constants';

/** 1234.5 → "₱1,234.50" */
export function peso(amount: number | string | null | undefined): string {
  const n = typeof amount === 'string' ? Number(amount) : (amount ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  const sign = safe < 0 ? '-' : '';
  const [whole = '0', cents = '00'] = Math.abs(safe).toFixed(2).split('.');
  return `${sign}₱${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`;
}

/** "09171234567" → "0917 123 4567" (readable, still dialable) */
export function formatMobile(mobile: string | null | undefined): string {
  if (!mobile) return '';
  const d = mobile.replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : mobile;
}

/** 7.5,'kg' → "7.5 kg"; 2,'pc' → "2 pcs"; 1,'pair' → "1 pair" */
export function formatQty(qty: number | string, unit: ServiceUnit): string {
  const n = Number(qty);
  const text = Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
  if (unit === 'kg') return `${text} kg`;
  if (unit === 'order') return n === 1 ? 'add-on' : `${text}× add-on`;
  if (unit === 'pair') return `${text} ${n === 1 ? 'pair' : 'pairs'}`;
  return `${text} ${n === 1 ? 'pc' : 'pcs'}`;
}

/** Postgres NUMERIC arrives as a string from node-postgres; this makes it a number once. */
export const num = (v: number | string | null | undefined): number => (v == null ? 0 : Number(v));

export function formatDateTime(iso: string, timeZone = 'Asia/Manila'): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(new Date(iso));
}
