// Shop settings + active services, cached for a minute (they change rarely; prices are
// snapshotted into each order on the server anyway, so a stale cache can never mis-bill).
import type { Fulfillment, Service, ShopSettings } from '@labahub/shared';
import { api } from './api';
import { useQuery } from './hooks';

export interface Catalog {
  settings: ShopSettings;
  services: Service[];
}

let cache: { value: Catalog; at: number } | null = null;

export async function loadCatalog(force = false): Promise<Catalog> {
  if (!force && cache && Date.now() - cache.at < 60_000) return cache.value;
  const [settings, services] = await Promise.all([api.get<ShopSettings>('/settings'), api.get<Service[]>('/services')]);
  cache = { value: { settings, services }, at: Date.now() };
  return cache.value;
}

export const invalidateCatalog = () => {
  cache = null;
};

export function useCatalog() {
  return useQuery(() => loadCatalog(), []);
}

export function feeFor(settings: ShopSettings, fulfillment: Fulfillment): number {
  if (fulfillment === 'Pickup & Delivery') return settings.fee_pickup_delivery;
  if (fulfillment === 'Delivery Only') return settings.fee_delivery_only;
  return settings.fee_walk_in;
}

/** "Today", "Tomorrow", "Fri, Dec 12" for the next `days` days in the shop's time zone, as YYYY-MM-DD values. */
export function upcomingDates(days: number, timeZone = 'Asia/Manila'): { value: string; label: string }[] {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const pretty = new Intl.DateTimeFormat('en-PH', { timeZone, weekday: 'short', month: 'short', day: 'numeric' });
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(Date.now() + i * 86_400_000);
    return { value: ymd.format(d), label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : pretty.format(d) };
  });
}
