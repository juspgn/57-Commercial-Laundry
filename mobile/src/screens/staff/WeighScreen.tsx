// Staff enter the actual weight/count. The preview recomputes the bill with the SAME promo
// and points snapshot the order was booked with; the server does the real recalculation in
// record_weight() and moves a Booked order to Received. The bill animates as weights change,
// and the Confirm button stays above the keyboard.
import { computeBill, formatQty, hasAtMostDecimals, peso, type OrderDetail } from '@labahub/shared';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useDialog } from '../../components/dialogs';
import { enter, leave, SkeletonList } from '../../components/motion';
import { AnimatedAmount, BillCard, billFromOrder, type BillView } from '../../components/order';
import { parseQty } from '../../components/ServicePicker';
import { Banner, Card, ErrorState, FormScreen, InputField, Muted, PrimaryButton, Screen, useInputChain } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useAction, useIdempotentKey, useQuery } from '../../lib/hooks';
import { colors, font, space } from '../../theme';

export function WeighScreen({ route, navigation }: RootScreenProps<'Weigh'>) {
  const { orderId } = route.params;
  const { confirm, toast } = useDialog();
  const idem = useIdempotentKey();
  const q = useQuery(() => api.get<OrderDetail>(`/orders/${orderId}`), [orderId]);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);

  const submit = useAction(async (items: { item_id: string; actual_qty: number }[], total: number, estimate: number) => {
    if (total !== estimate) {
      const ok = await confirm({
        title: `Confirm final bill ${peso(total)}?`,
        message: `The estimate was ${peso(estimate)}. The customer is notified of the new total.`,
        confirmText: 'Confirm bill',
      });
      if (!ok) return;
    }
    const updated = await api.post<OrderDetail>(`/orders/${orderId}/weigh`, { items }, { idempotencyKey: idem.keyFor({ orderId, items }) });
    idem.reset();
    toast(`${updated.claim_code}: final bill ${peso(updated.total_amount)}`);
    navigation.goBack();
  });
  const chain = useInputChain();

  if (q.loading) return <Screen><SkeletonList count={2} lines={4} label="Loading order" /></Screen>;
  const o = q.data;
  if (!o) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;

  const services = o.items.filter((i) => i.kind === 'service');
  const errors: Record<string, string> = {};
  const parsed = services.map((i) => {
    const text = qty[i.id] ?? (i.actual_qty !== null ? String(i.actual_qty) : '');
    const n = parseQty(text);
    if (n === null) errors[i.id] = 'Required';
    else if (n <= 0 || n > 500) errors[i.id] = 'Enter a value from 0.01 to 500';
    else if (!hasAtMostDecimals(n, 2)) errors[i.id] = 'Use at most 2 decimal places';
    else if (i.unit !== 'kg' && !Number.isInteger(n)) errors[i.id] = 'Use a whole number';
    return { item: i, text, n };
  });
  const valid = Object.keys(errors).length === 0;

  const lines = o.items.map((i) => {
    const p = parsed.find((x) => x.item.id === i.id);
    return { kind: i.kind, unitPrice: i.unit_price, minQty: i.min_qty, qty: i.kind === 'addon' ? i.estimated_qty : (p?.n && !errors[i.id] ? p.n : i.estimated_qty) };
  });
  const bill = computeBill({
    lines, deliveryFee: o.delivery_fee, points: o.points_redeemed,
    promo: o.promo_kind && o.promo_value !== null ? { kind: o.promo_kind, value: o.promo_value } : null,
  });
  const preview: BillView = {
    ...billFromOrder(o), final: true,
    lines: o.items.map((i, idx) => ({
      name: i.service_name, kind: i.kind, unit: i.unit, unitPrice: i.unit_price, minQty: i.min_qty, qty: lines[idx]!.qty,
      billableQty: bill.lines[idx]?.billableQty ?? 0, lineTotal: bill.lines[idx]?.lineTotal ?? 0,
    })),
    itemsSubtotal: bill.itemsSubtotal, promoDiscount: bill.promoDiscount, pointsDiscount: bill.pointsDiscount, total: bill.total,
    balance: Math.max(bill.total - o.amount_paid, 0), refundDue: Math.max(o.amount_paid - bill.total, 0),
  };
  const diff = bill.total - o.estimated_total;
  const confirmBill = () => {
    setTouched(true);
    if (valid) void submit.run(parsed.map((p) => ({ item_id: p.item.id, actual_qty: p.n ?? 0 })), bill.total, o.estimated_total);
  };

  return (
    <FormScreen
      footer={<PrimaryButton title={`Confirm final bill · ${peso(bill.total)}`} icon="checkmark-circle-outline" loading={submit.busy} onPress={confirmBill} style={s.flex} />}
    >
      <Card>
        <Text style={s.title}>{o.claim_code} · {o.customer_name}</Text>
        <Muted>Enter what the scale shows. Minimums are applied automatically.</Muted>
        {parsed.map(({ item, text }, idx) => (
          <InputField
            key={item.id}
            {...chain(idx, idx === parsed.length - 1 ? 'done' : undefined)}
            label={`${item.service_name} (${item.unit === 'kg' ? 'kg' : item.unit === 'pair' ? 'pairs' : 'pcs'})`}
            value={text}
            onChangeText={(v) => setQty((prev) => ({ ...prev, [item.id]: v.replace(/[^\d.,]/g, '') }))}
            keyboardType={item.unit === 'kg' ? 'decimal-pad' : 'number-pad'}
            hint={`Customer estimate: ${formatQty(item.estimated_qty, item.unit)}${item.min_qty > 0 ? ` · minimum ${formatQty(item.min_qty, item.unit)}` : ''}`}
            error={text || touched ? errors[item.id] : null}
            maxLength={6}
            selectTextOnFocus
          />
        ))}
      </Card>
      {diff !== 0 ? (
        <Animated.View entering={enter} exiting={leave}>
          <View style={[s.diff, { backgroundColor: diff > 0 ? colors.warningSoft : colors.successSoft }]}
            accessible accessibilityLabel={`Estimate was ${peso(o.estimated_total)}, final ${peso(bill.total)}, ${diff > 0 ? 'up' : 'down'} by ${peso(Math.abs(diff))}`}>
            <Text style={[s.diffText, { color: diff > 0 ? colors.warning : colors.success }]}>
              Estimate {peso(o.estimated_total)} → final
            </Text>
            <AnimatedAmount value={bill.total} style={[s.diffAmount, { color: diff > 0 ? colors.warning : colors.success }]} />
          </View>
        </Animated.View>
      ) : null}
      <BillCard bill={preview} preview />
      {submit.error ? <Banner tone="danger" icon="alert-circle" text={submit.error.message} /> : null}
    </FormScreen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  title: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  diff: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: space.md, borderRadius: 12 },
  diffText: { fontSize: font.md, fontWeight: '700' },
  diffAmount: { fontSize: font.lg },
});
