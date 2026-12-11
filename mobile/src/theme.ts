// Design tokens taken from the LabaHub proposal mockups (blue header, coral call-to-action,
// light grey-blue background, green Paid / red Unpaid / purple Booked badges).
// Every text/background pair below meets WCAG 2.1 AA contrast (≥ 4.5:1 for body text).
import type { OrderStatus, PaymentStatus } from '@labahub/shared';

export const colors = {
  primary: '#1D4ED8', // header + links (white text: 6.7:1)
  primaryDark: '#1E3A8A',
  primarySoft: '#DBEAFE',
  cta: '#CF3F26', // coral CTA; AA-contrast version of the brand coral #FF6B4A (white text: 4.8:1)
  ctaBrand: '#FF6B4A', // decorative accents only, never behind text
  bg: '#F5F7FB',
  card: '#FFFFFF',
  text: '#111827',
  textMuted: '#4B5563', // 7.6:1 on white
  border: '#D1D5DB',
  divider: '#E5E7EB',
  success: '#166534',
  successSoft: '#DCFCE7',
  danger: '#B91C1C',
  dangerSoft: '#FEE2E2',
  warning: '#92400E',
  warningSoft: '#FEF3C7',
  info: '#075985',
  infoSoft: '#E0F2FE',
  white: '#FFFFFF',
  overlay: 'rgba(17, 24, 39, 0.55)',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;
export const font = { xs: 12, sm: 13, md: 15, lg: 17, xl: 20, xxl: 24, hero: 30 } as const;

/** Minimum touch target (Apple HIG 44 pt, Material 48 dp): every pressable uses at least this. */
export const TOUCH = 48;

/** Status badges always show the status TEXT plus a colour, so colour is never the only cue. */
export const statusColors: Record<OrderStatus, { bg: string; fg: string; icon: string }> = {
  Booked: { bg: '#EDE9FE', fg: '#5B21B6', icon: '🗓' },
  Received: { bg: '#E0F2FE', fg: '#075985', icon: '📥' },
  Washing: { bg: '#DBEAFE', fg: '#1E40AF', icon: '🫧' },
  Drying: { bg: '#FEF3C7', fg: '#92400E', icon: '🌀' },
  Folding: { bg: '#FCE7F3', fg: '#9D174D', icon: '👕' },
  'Ready for Pickup': { bg: '#DCFCE7', fg: '#166534', icon: '✅' },
  'Out for Delivery': { bg: '#CCFBF1', fg: '#115E59', icon: '🛵' },
  Completed: { bg: '#E5E7EB', fg: '#374151', icon: '✔' },
  Cancelled: { bg: '#FEE2E2', fg: '#991B1B', icon: '✖' },
};

export const paymentColors: Record<PaymentStatus, { bg: string; fg: string }> = {
  Paid: { bg: colors.successSoft, fg: colors.success },
  Partial: { bg: colors.warningSoft, fg: colors.warning },
  Unpaid: { bg: colors.dangerSoft, fg: colors.danger },
};

export const shadow = {
  shadowColor: '#0F172A',
  shadowOpacity: 0.06,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 2 },
  elevation: 2,
} as const;
