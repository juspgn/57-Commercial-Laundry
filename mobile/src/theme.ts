// Design tokens. Palette from the 57 Commercial Laundry UI spec: slate canvas #F8FAFC, white cards with
// #E2E8F0 borders, primary blue #2563EB, warm accent #F97316 / #D97706, emerald #16A34A for
// Paid / Available / Completed and red #DC2626 for Unpaid / Maintenance / Low Stock.
//
// Contrast rule: every text/background pair meets WCAG 2.1 AA (≥ 4.5:1). Where a spec colour is
// too light for text (orange, amber, emerald; red on a pink badge), text uses a darker shade
// of the same hue and the spec colour is used for fills, borders, dots and icons
// (the "…Accent" tokens). Ratios are checked by docs/TESTING.md § palette.
import type { OrderStatus, PaymentStatus } from '@labahub/shared';

export const colors = {
  primary: '#2563EB', // header, links, selected states (white text 5.2:1)
  primaryDark: '#1E40AF',
  primarySoft: '#DBEAFE',
  primaryTint: '#EFF6FF', // also secondary text on the blue header (4.8:1)
  cta: '#C2410C', // main call to action: AA shade of the warm accent (white text 5.2:1)
  accent: '#F97316', // warm accent: progress bars, chart highlights, scanner frame (never behind text)
  accentAmber: '#D97706',
  accentSoft: '#FFEDD5',
  accentText: '#9A3412', // text on accentSoft (6.4:1)
  bg: '#F8FAFC',
  card: '#FFFFFF',
  text: '#0F172A', // 17:1 on the canvas
  textMuted: '#475569', // 7.2:1 on the canvas
  placeholder: '#64748B', // 4.8:1 on white
  border: '#E2E8F0', // card borders and dividers (decorative)
  inputBorder: '#7C8BA1', // input and control outlines (3.5:1, WCAG 1.4.11)
  divider: '#E2E8F0',
  success: '#15803D', // text (5.0:1 on white)
  successAccent: '#16A34A', // emerald fills, dots, icons
  successSoft: '#DCFCE7',
  danger: '#B91C1C', // text and outlines (6.5:1 on white)
  dangerAccent: '#DC2626', // red fills, borders, dots (white text 4.8:1)
  dangerSoft: '#FEE2E2',
  warning: '#B45309', // text (5.0:1 on white)
  warningSoft: '#FEF3C7',
  info: '#0369A1',
  infoSoft: '#E0F2FE',
  white: '#FFFFFF',
  overlay: 'rgba(15, 23, 42, 0.55)',
} as const;

/** ≥ 12 px between blocks (md), 16 px screen padding (lg). */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 } as const;
export const font = { xs: 12, sm: 13, md: 15, lg: 17, xl: 20, xxl: 24, hero: 30 } as const;

/** Minimum touch target (Apple HIG 44 pt, Material 48 dp): every pressable uses at least this. */
export const TOUCH = 48;

/** Motion: 180–320 ms, ease-out. Reanimated skips these when the OS "Reduce motion" setting is on. */
export const motion = { fast: 180, base: 240, slow: 320, pressScale: 0.97 } as const;

/** Money, kilos and claim codes line up in columns. */
export const numeric = { fontVariant: ['tabular-nums'] as ('tabular-nums')[] };

/** Status badges always show the status TEXT plus a colour, so colour is never the only cue. */
export const statusColors: Record<OrderStatus, { bg: string; fg: string; icon: string }> = {
  Booked: { bg: '#EDE9FE', fg: '#5B21B6', icon: '🗓' },
  Received: { bg: '#E2E8F0', fg: '#334155', icon: '📥' },
  Washing: { bg: '#DBEAFE', fg: '#1E40AF', icon: '🫧' },
  Drying: { bg: '#CFFAFE', fg: '#155E75', icon: '🌀' },
  Folding: { bg: '#FCE7F3', fg: '#9D174D', icon: '👕' },
  'Ready for Pickup': { bg: '#FFEDD5', fg: '#9A3412', icon: '🛍' },
  'Out for Delivery': { bg: '#CCFBF1', fg: '#115E59', icon: '🛵' },
  Completed: { bg: '#DCFCE7', fg: '#166534', icon: '✔' },
  Cancelled: { bg: '#FEE2E2', fg: '#991B1B', icon: '✖' },
};

export const paymentColors: Record<PaymentStatus, { bg: string; fg: string }> = {
  Paid: { bg: colors.successSoft, fg: '#166534' },
  Partial: { bg: colors.warningSoft, fg: '#92400E' },
  Unpaid: { bg: colors.dangerSoft, fg: '#991B1B' },
};

export const shadow = {
  shadowColor: '#0F172A',
  shadowOpacity: 0.05,
  shadowRadius: 6,
  shadowOffset: { width: 0, height: 2 },
  elevation: 1,
} as const;
