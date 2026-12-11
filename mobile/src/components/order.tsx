// Order building blocks: board/list card, Estimated vs Confirmed Final Bill, status timeline,
// and the claim code with its QR label.
import {
  formatDateTime, formatQty, peso, statusTimeline, type Fulfillment, type OrderDetail, type OrderStatus, type OrderSummary,
  type ServiceKind, type ServiceUnit,
} from '@labahub/shared';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { colors, font, radius, space, statusColors } from '../theme';
import { Badge, Card, Divider, Icon, PaymentBadge, Row, StatusBadge } from './ui';

/** "Poblacion" or "Brgy. Poblacion" → "Brgy. Poblacion" (people type it both ways). */
export const barangayLabel = (barangay: string) => `Brgy. ${barangay.replace(/^(brgy\.?|barangay)\s*/i, '')}`;

/** One-line delivery address for cards and details. */
export const addressLine = (a: { house_street: string | null; barangay: string | null; city: string | null; landmark?: string | null }) =>
  [a.house_street, a.barangay ? barangayLabel(a.barangay) : null, a.city].filter(Boolean).join(', ') + (a.landmark ? ` (${a.landmark})` : '');

// ---------- Card used by the customer home list and the staff order board ----------
export function OrderCard({ order, onPress, children, forStaff }: {
  order: OrderSummary; onPress: () => void; children?: ReactNode; forStaff?: boolean;
}) {
  const where = [order.addr_barangay ? barangayLabel(order.addr_barangay) : null, order.machine_code ? `on ${order.machine_code}` : null]
    .filter(Boolean).join(' · ');
  // The tappable summary and the action buttons are siblings (never a button inside a button).
  return (
    <Card style={s.cardOuter}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`Order ${order.claim_code}, ${order.status}, ${order.customer_name}, ${peso(order.total_amount)}, ${order.payment_status}`}
        style={({ pressed }) => [s.cardPress, pressed && { opacity: 0.75 }]}
      >
        <View style={s.cardTop}>
          <Text style={s.code}>{order.claim_code}</Text>
          <StatusBadge status={order.status} />
        </View>
        <Text style={s.name} numberOfLines={1}>
          {order.customer_name} · {order.fulfillment}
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
      </Pressable>
      {children ? <View style={s.cardActions}>{children}</View> : null}
    </Card>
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

/**
 * `preview` marks a final bill that is still being entered (Weigh / counter screens):
 * it is labelled "Final bill preview" until staff save it, so nobody mistakes it for a
 * confirmed bill.
 */
export function BillCard({ bill, note, preview }: { bill: BillView; note?: string; preview?: boolean }) {
  const title = !bill.final ? 'Estimated Bill' : preview ? 'Final Bill Preview' : 'Confirmed Final Bill';
  return (
    <Card>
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
      {bill.lines.map((l, i) => {
        const below = l.kind === 'service' && l.billableQty > l.qty;
        const qtyText = l.kind === 'addon' ? 'add-on' : `${formatQty(l.billableQty, l.unit)} × ${peso(l.unitPrice)}`;
        return (
          <View key={`${l.name}-${i}`}>
            <Row label={l.name} value={peso(l.lineTotal)} />
            <Text style={s.lineSub}>
              {qtyText}
              {below ? `  (minimum ${formatQty(l.minQty, l.unit)}; ${bill.final ? 'weighed' : 'estimated'} ${formatQty(l.qty, l.unit)})` : ''}
            </Text>
          </View>
        );
      })}
      <Divider />
      <Row label="Laundry subtotal" value={peso(bill.itemsSubtotal)} />
      {bill.promoDiscount > 0 ? <Row label={`Promo ${bill.promoCode ?? ''}`} value={`−${peso(bill.promoDiscount)}`} tone="success" /> : null}
      {bill.pointsDiscount > 0 ? <Row label={`${bill.pointsRedeemed} points`} value={`−${peso(bill.pointsDiscount)}`} tone="success" /> : null}
      <Row label={`${bill.fulfillment} fee`} value={bill.deliveryFee > 0 ? peso(bill.deliveryFee) : 'Free'} />
      <Divider />
      <Row label={bill.final ? 'Total' : 'Estimated total'} value={peso(bill.total)} strong />
      {bill.amountPaid !== undefined && bill.amountPaid > 0 ? <Row label="Paid (verified)" value={peso(bill.amountPaid)} muted /> : null}
      {bill.balance !== undefined && bill.balance > 0 ? <Row label="Balance due" value={peso(bill.balance)} strong tone="danger" /> : null}
      {bill.refundDue !== undefined && bill.refundDue > 0 ? <Row label="Refund due to customer" value={peso(bill.refundDue)} tone="danger" /> : null}
    </Card>
  );
}

// ---------- Timeline ----------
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
      {steps.map((step, i) => {
        const done = i < current || status === 'Completed';
        const isCurrent = i === current && status !== 'Completed';
        const c = statusColors[step];
        const label = `${step}: ${done ? 'done' : isCurrent ? 'current step' : 'upcoming'}`;
        return (
          <View key={step} style={s.step} accessibilityLabel={label}>
            <View style={s.rail}>
              <View style={[s.dot, (done || isCurrent) && { backgroundColor: c.fg, borderColor: c.fg }]}>
                {done ? <Icon name="checkmark" size={14} color={colors.white} /> : null}
              </View>
              {i < steps.length - 1 ? <View style={[s.line, done && { backgroundColor: c.fg }]} /> : null}
            </View>
            <View style={s.stepBody}>
              <Text style={[s.stepText, isCurrent && s.stepCurrent, !done && !isCurrent && s.stepUpcoming]}>
                {step}{isCurrent ? '  ← now' : ''}
              </Text>
              {times?.[step] ? <Text style={s.lineSub}>{formatDateTime(times[step]!)}</Text> : null}
            </View>
          </View>
        );
      })}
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
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.xs },
  code: { fontSize: font.lg, fontWeight: '800', color: colors.text, letterSpacing: 0.5 },
  name: { fontSize: font.md, fontWeight: '600', color: colors.text },
  meta: { fontSize: font.sm, color: colors.textMuted },
  total: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  billTitle: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  lineSub: { fontSize: font.sm, color: colors.textMuted, marginBottom: space.xs },
  step: { flexDirection: 'row', gap: space.md, minHeight: 44 },
  rail: { alignItems: 'center', width: 24 },
  dot: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  line: { flex: 1, width: 2, backgroundColor: colors.border, marginVertical: 2 },
  stepBody: { flex: 1, paddingBottom: space.sm },
  stepText: { fontSize: font.md, fontWeight: '600', color: colors.text },
  stepCurrent: { color: colors.primary, fontWeight: '800' },
  stepUpcoming: { color: colors.textMuted, fontWeight: '400' },
  claim: { alignItems: 'center' },
  claimCode: { fontSize: font.hero, fontWeight: '800', letterSpacing: 2, color: colors.text },
  qr: { padding: space.md, backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.divider },
  center: { textAlign: 'center' },
});
