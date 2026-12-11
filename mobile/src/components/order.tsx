// Order building blocks: board/list card, Estimated vs Confirmed Final Bill (lines animate in
// and out as kilos, add-ons, fees, promos and points change), the animated status timeline,
// and the claim code with its QR label.
import {
  formatDateTime, formatQty, peso, statusTimeline, type Fulfillment, type OrderDetail, type OrderStatus, type OrderSummary,
  type ServiceKind, type ServiceUnit,
} from '@labahub/shared';
import { useEffect, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Animated, {
  cancelAnimation, Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import QRCode from 'react-native-qrcode-svg';
import { colors, font, motion, numeric, radius, space, statusColors } from '../theme';
import { EASE_OUT, layout, PressableScale, ProgressBar } from './motion';
import { Badge, Card, Divider, Icon, PaymentBadge, Row, StatusBadge, styles as ui } from './ui';

/** "Poblacion" or "Brgy. Poblacion" → "Brgy. Poblacion" (people type it both ways). */
export const barangayLabel = (barangay: string) => `Brgy. ${barangay.replace(/^(brgy\.?|barangay)\s*/i, '')}`;

/** One-line delivery address for cards and details. */
export const addressLine = (a: { house_street: string | null; barangay: string | null; city: string | null; landmark?: string | null }) =>
  [a.house_street, a.barangay ? barangayLabel(a.barangay) : null, a.city].filter(Boolean).join(', ') + (a.landmark ? ` (${a.landmark})` : '');

// ---------- Card used by the customer lists and the staff order board ----------
export function OrderCard({ order, onPress, children, forStaff }: {
  order: OrderSummary; onPress: () => void; children?: ReactNode; forStaff?: boolean;
}) {
  const where = [order.addr_barangay ? barangayLabel(order.addr_barangay) : null, order.machine_code ? `on ${order.machine_code}` : null]
    .filter(Boolean).join(' · ');
  // The tappable summary and the action buttons are siblings (never a button inside a button).
  return (
    <Animated.View entering={FadeIn.duration(motion.base)} layout={layout} style={[ui.card, s.cardOuter]}>
      <PressableScale
        onPress={onPress}
        scaleTo={0.98}
        accessibilityRole="button"
        accessibilityLabel={`Order ${order.claim_code}, ${order.status}, ${order.customer_name}, ${peso(order.total_amount)}, ${order.payment_status}`}
        style={s.cardPress}
      >
        <View style={s.cardTop}>
          <Text style={s.code}>{order.claim_code}</Text>
          <StatusBadge status={order.status} />
        </View>
        {!forStaff && order.status !== 'Cancelled' && order.status !== 'Completed' ? (
          <MiniProgress status={order.status} fulfillment={order.fulfillment} />
        ) : null}
        <Text style={s.name} numberOfLines={1}>
          {forStaff ? `${order.customer_name} · ${order.fulfillment}` : order.fulfillment}
        </Text>
        {where ? <Text style={s.meta} numberOfLines={1}>{where}</Text> : null}
        <Text style={s.meta} numberOfLines={2}>{order.summary}</Text>
        <View style={s.cardBottom}>
          <Text style={s.total}>
            {peso(order.total_amount)}
            <Text style={s.meta}>{order.bill_is_final ? '' : '  (estimate)'}</Text>
          </Text>
          <PaymentBadge status={order.payment_status} />
        </View>
        {order.pending_payments > 0 ? (
          <Badge
            text={forStaff ? `${order.pending_payments} e-wallet payment to verify` : 'Payment being verified'}
            bg={colors.warningSoft} fg={colors.warning} icon="⏳"
          />
        ) : null}
      </PressableScale>
      {children ? <View style={s.cardActions}>{children}</View> : null}
    </Animated.View>
  );
}

/** Compact "Step 3 of 7" bar on the customer's active order cards. */
function MiniProgress({ status, fulfillment }: { status: OrderStatus; fulfillment: Fulfillment }) {
  const steps = statusTimeline(fulfillment);
  const i = Math.max(steps.indexOf(status), 0);
  const next = steps[i + 1];
  return (
    <View style={s.mini}>
      <ProgressBar value={(i + 1) / steps.length} color={colors.primary} label={`Step ${i + 1} of ${steps.length}: ${status}`} />
      <Text style={s.meta}>Step {i + 1} of {steps.length}{next ? ` · next: ${next}` : ''}</Text>
    </View>
  );
}

// ---------- Bill ----------
export interface BillLineView {
  name: string;
  kind: ServiceKind;
  unit: ServiceUnit;
  unitPrice: number;
  qty: number;
  billableQty: number;
  minQty: number;
  lineTotal: number;
}
export interface BillView {
  final: boolean;
  fulfillment: Fulfillment;
  lines: BillLineView[];
  itemsSubtotal: number;
  promoCode: string | null;
  promoDiscount: number;
  pointsRedeemed: number;
  pointsDiscount: number;
  deliveryFee: number;
  total: number;
  amountPaid?: number;
  balance?: number;
  refundDue?: number;
}

export function billFromOrder(o: OrderDetail): BillView {
  return {
    final: o.bill_is_final,
    fulfillment: o.fulfillment,
    lines: o.items.map((i) => ({
      name: i.service_name, kind: i.kind, unit: i.unit, unitPrice: i.unit_price, qty: i.actual_qty ?? i.estimated_qty,
      billableQty: i.billable_qty, minQty: i.min_qty, lineTotal: i.line_total,
    })),
    itemsSubtotal: o.items_subtotal,
    promoCode: o.promo_code,
    promoDiscount: o.promo_discount,
    pointsRedeemed: o.points_redeemed,
    pointsDiscount: o.points_discount,
    deliveryFee: o.delivery_fee,
    total: o.total_amount,
    amountPaid: o.amount_paid,
    balance: o.balance,
    refundDue: o.refund_due,
  };
}

/** A peso amount that gives a short "bump" whenever it changes (live bill totals). */
export function AnimatedAmount({ value, style }: { value: number; style?: StyleProp<TextStyle> }) {
  const bump = useSharedValue(0);
  useEffect(() => {
    bump.value = withSequence(withTiming(1, { duration: 90 }), withTiming(0, { duration: motion.base, easing: EASE_OUT }));
  }, [value, bump]);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: 1 + bump.value * 0.06 }] }));
  return (
    <Animated.View style={a} accessibilityLiveRegion="polite">
      <Text style={[s.totalValue, style]}>{peso(value)}</Text>
    </Animated.View>
  );
}

const LineRow = ({ children }: { children: ReactNode }) => (
  <Animated.View entering={FadeIn.duration(motion.base)} exiting={FadeOut.duration(motion.fast)} layout={layout}>
    {children}
  </Animated.View>
);

/**
 * `preview` marks a final bill that is still being entered (Weigh / counter screens):
 * it is labelled "Final bill preview" until staff save it, so nobody mistakes it for a
 * confirmed bill.
 */
export function BillCard({ bill, note, preview }: { bill: BillView; note?: string; preview?: boolean }) {
  const title = !bill.final ? 'Estimated Bill' : preview ? 'Final Bill Preview' : 'Confirmed Final Bill';
  return (
    <Animated.View layout={layout} style={ui.card}>
      <View style={s.cardTop}>
        <Text style={s.billTitle} accessibilityRole="header">{title}</Text>
        <Badge
          text={!bill.final ? 'Estimate' : preview ? 'Not saved yet' : 'Final'}
          bg={bill.final && !preview ? colors.successSoft : colors.warningSoft}
          fg={bill.final && !preview ? colors.success : colors.warning}
          icon={!bill.final ? '≈' : preview ? '✎' : '✓'}
        />
      </View>
      {!bill.final ? (
        <Text style={s.meta}>{note ?? 'Based on your estimated weight. Staff will weigh your laundry and confirm the final bill.'}</Text>
      ) : null}
      {bill.lines.map((l) => {
        const below = l.kind === 'service' && l.billableQty > l.qty;
        const qtyText = l.kind === 'addon' ? 'add-on' : `${formatQty(l.billableQty, l.unit)} × ${peso(l.unitPrice)}`;
        return (
          <LineRow key={l.name}>
            <Row label={l.name} value={peso(l.lineTotal)} />
            <Text style={s.lineSub}>
              {qtyText}
              {below ? `  (minimum ${formatQty(l.minQty, l.unit)}; ${bill.final ? 'weighed' : 'estimated'} ${formatQty(l.qty, l.unit)})` : ''}
            </Text>
          </LineRow>
        );
      })}
      <Divider />
      <Row label="Laundry subtotal" value={peso(bill.itemsSubtotal)} />
      {bill.promoDiscount > 0 ? (
        <LineRow><Row label={`Promo ${bill.promoCode ?? ''}`} value={`−${peso(bill.promoDiscount)}`} tone="success" /></LineRow>
      ) : null}
      {bill.pointsDiscount > 0 ? (
        <LineRow><Row label={`${bill.pointsRedeemed} points`} value={`−${peso(bill.pointsDiscount)}`} tone="success" /></LineRow>
      ) : null}
      <Row label={`${bill.fulfillment} fee`} value={bill.deliveryFee > 0 ? peso(bill.deliveryFee) : 'Free'} />
      <Divider />
      <View style={s.totalRow}>
        <Text style={s.totalLabel}>{bill.final ? 'Total' : 'Estimated total'}</Text>
        <AnimatedAmount value={bill.total} />
      </View>
      {bill.amountPaid !== undefined && bill.amountPaid > 0 ? <Row label="Paid (verified)" value={peso(bill.amountPaid)} muted /> : null}
      {bill.balance !== undefined && bill.balance > 0 ? <LineRow><Row label="Balance due" value={peso(bill.balance)} strong tone="danger" /></LineRow> : null}
      {bill.refundDue !== undefined && bill.refundDue > 0 ? <LineRow><Row label="Refund due to customer" value={peso(bill.refundDue)} tone="danger" /></LineRow> : null}
    </Animated.View>
  );
}

// ---------- Timeline ----------
type StepState = 'done' | 'current' | 'upcoming';

function TimelineStep({ step, state, last, delay, time }: { step: OrderStatus; state: StepState; last: boolean; delay: number; time?: string | null }) {
  const c = statusColors[step];
  const fill = useSharedValue(0);
  const pop = useSharedValue(state === 'upcoming' ? 1 : 0.6);
  const halo = useSharedValue(0);

  useEffect(() => {
    fill.value = withDelay(delay + 120, withTiming(state === 'done' ? 1 : 0, { duration: motion.slow, easing: EASE_OUT }));
    if (state !== 'upcoming') {
      pop.value = withSequence(
        withTiming(0.6, { duration: 0 }),
        withDelay(delay, withTiming(1.15, { duration: 140, easing: EASE_OUT })),
        withTiming(1, { duration: 120 }),
      );
    }
    cancelAnimation(halo);
    halo.value = 0;
    if (state === 'current') {
      halo.value = withDelay(delay + motion.slow, withRepeat(withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }), -1, false));
    }
    return () => cancelAnimation(halo);
  }, [state, delay, fill, pop, halo]);

  const lineFill = useAnimatedStyle(() => ({ height: `${fill.value * 100}%` as `${number}%` }));
  const dotPop = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  const haloStyle = useAnimatedStyle(() => ({ opacity: 0.45 * (1 - halo.value), transform: [{ scale: 1 + halo.value * 0.9 }] }));
  const active = state !== 'upcoming';

  return (
    <View style={s.step} accessible accessibilityLabel={`${step}: ${state === 'done' ? 'done' : state === 'current' ? 'current step' : 'upcoming'}`}>
      <View style={s.rail}>
        <View style={s.dotBox}>
          {state === 'current' ? <Animated.View style={[s.halo, { backgroundColor: c.fg }, haloStyle]} /> : null}
          <Animated.View style={[s.dot, active && { backgroundColor: c.fg, borderColor: c.fg }, dotPop]}>
            {state === 'done' ? <Icon name="checkmark" size={14} color={colors.white} /> : state === 'current' ? <View style={s.dotCore} /> : null}
          </Animated.View>
        </View>
        {!last ? (
          <View style={s.line}>
            <Animated.View style={[s.lineFill, { backgroundColor: c.fg }, lineFill]} />
          </View>
        ) : null}
      </View>
      <View style={s.stepBody}>
        <Text style={[s.stepText, state === 'current' && s.stepCurrent, state === 'upcoming' && s.stepUpcoming]}>
          {step}{state === 'current' ? '  · now' : ''}
        </Text>
        {time ? <Text style={s.lineSub}>{formatDateTime(time)}</Text> : null}
      </View>
    </View>
  );
}

/**
 * Booked → Received → Washing → Drying → Folding → Ready for Pickup / Out for Delivery → Completed.
 * Finished steps fill in one after another, the current step pulses gently.
 */
export function StatusTimeline({ status, fulfillment, times }: {
  status: OrderStatus; fulfillment: Fulfillment; times?: Partial<Record<OrderStatus, string | null>>;
}) {
  if (status === 'Cancelled') {
    return (
      <Card>
        <StatusBadge status="Cancelled" />
        <Text style={s.meta}>This order was cancelled.</Text>
      </Card>
    );
  }
  const steps = statusTimeline(fulfillment);
  const current = steps.indexOf(status);
  return (
    <Card>
      <Text style={s.billTitle} accessibilityRole="header">Order progress</Text>
      <View>
        {steps.map((step, i) => {
          const state: StepState = i < current || status === 'Completed' ? 'done' : i === current ? 'current' : 'upcoming';
          return <TimelineStep key={step} step={step} state={state} last={i === steps.length - 1} delay={Math.min(i, current) * 70} time={times?.[step]} />;
        })}
      </View>
    </Card>
  );
}

// ---------- Claim code + QR ----------
export function ClaimCode({ code, caption }: { code: string; caption?: string }) {
  return (
    <Card style={s.claim}>
      <Text style={s.meta}>Claim code</Text>
      <Text style={s.claimCode} accessibilityLabel={`Claim code ${code.split('').join(' ')}`} selectable>{code}</Text>
      <View style={s.qr} accessible accessibilityLabel={`QR code for ${code}`}>
        <QRCode value={code} size={168} color={colors.text} backgroundColor={colors.white} />
      </View>
      <Text style={[s.meta, s.center]}>{caption ?? 'Show this code or QR when you claim your laundry.'}</Text>
    </Card>
  );
}

const s = StyleSheet.create({
  cardOuter: { padding: 0, gap: 0 },
  cardPress: { padding: space.lg, gap: space.sm },
  cardActions: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  mini: { gap: space.xs },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.xs },
  code: { fontSize: font.lg, fontWeight: '800', color: colors.text, letterSpacing: 0.5, ...numeric },
  name: { fontSize: font.md, fontWeight: '600', color: colors.text },
  meta: { fontSize: font.sm, color: colors.textMuted },
  total: { fontSize: font.lg, fontWeight: '700', color: colors.text, ...numeric },
  billTitle: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  lineSub: { fontSize: font.sm, color: colors.textMuted, marginBottom: space.xs, ...numeric },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.md },
  totalLabel: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  totalValue: { fontSize: font.xl, fontWeight: '800', color: colors.text, ...numeric },
  step: { flexDirection: 'row', gap: space.md, minHeight: 46 },
  rail: { alignItems: 'center', width: 26 },
  dotBox: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 26, height: 26, borderRadius: 13 },
  dot: {
    width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.inputBorder, backgroundColor: colors.white,
    alignItems: 'center', justifyContent: 'center',
  },
  dotCore: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.white },
  line: { flex: 1, width: 3, borderRadius: 2, backgroundColor: colors.border, marginVertical: 2, overflow: 'hidden' },
  lineFill: { width: 3 },
  stepBody: { flex: 1, paddingBottom: space.sm, paddingTop: 2 },
  stepText: { fontSize: font.md, fontWeight: '600', color: colors.text },
  stepCurrent: { color: colors.primary, fontWeight: '800' },
  stepUpcoming: { color: colors.textMuted, fontWeight: '400' },
  claim: { alignItems: 'center' },
  claimCode: { fontSize: font.hero, fontWeight: '800', letterSpacing: 2, color: colors.text, ...numeric },
  qr: { padding: space.md, backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  center: { textAlign: 'center' },
});
