// Staff enter the actual weight/count. The preview recomputes the bill with the SAME promo
// and points snapshot the order was booked with; the server does the real recalculation in
// record_weight() and moves a Booked order to Received.
import { computeBill, formatQty, hasAtMostDecimals, peso, type OrderDetail } from '@labahub/shared';
import { useState } from 'react';
import { useDialog } from '../../components/dialogs';
import { BillCard, billFromOrder, type BillView } from '../../components/order';
import { parseQty } from '../../components/ServicePicker';
import { Banner, Button, Card, ErrorState, LoadingState, Muted, Screen, TextField } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useAction, useIdempotentKey, useQuery } from '../../lib/hooks';

export function WeighScreen({ route, navigation }: RootScreenProps<'Weigh'>) {
  const { orderId } = route.params;
  const { toast } = useDialog();
  const idem = useIdempotentKey();
  const q = useQuery(() => api.get<OrderDetail>(`/orders/${orderId}`), [orderId]);
  const [qty, setQty] = useState<Record<string, string>>({});

  const submit = useAction(async (items: { item_id: string; actual_qty: number }[]) => {
    const updated = await api.post<OrderDetail>(`/orders/${orderId}/weigh`, { items }, { idempotencyKey: idem.keyFor({ orderId, items }) });
    idem.reset();
    toast(`${updated.claim_code}: final bill ${peso(updated.total_amount)}`);
    navigation.goBack();
  });

  if (q.loading) return <LoadingState />;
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

  return (
    <Screen>
      <Card>
        <Muted>{o.claim_code} · {o.customer_name}</Muted>
        {parsed.map(({ item, text }) => (
          <TextField
            key={item.id}
            label={`${item.service_name} (${item.unit === 'kg' ? 'kg' : item.unit === 'pair' ? 'pairs' : 'pcs'})`}
            value={text}
            onChangeText={(v) => setQty((prev) => ({ ...prev, [item.id]: v.replace(/[^\d.,]/g, '') }))}
            keyboardType={item.unit === 'kg' ? 'decimal-pad' : 'number-pad'}
            hint={`Customer estimate: ${formatQty(item.estimated_qty, item.unit)}${item.min_qty > 0 ? ` · minimum ${formatQty(item.min_qty, item.unit)}` : ''}`}
            error={text ? errors[item.id] : null}
            maxLength={6}
          />
        ))}
      </Card>
      {o.estimated_total !== bill.total ? (
        <Banner tone="info" icon="swap-vertical" text={`Estimate was ${peso(o.estimated_total)} → final ${peso(bill.total)}`} />
      ) : null}
      <BillCard bill={preview} preview />
      {submit.error ? <Banner tone="danger" icon="alert-circle" text={submit.error.message} /> : null}
      <Button
        title="Confirm final bill"
        variant="cta"
        disabled={!valid}
        loading={submit.busy}
        onPress={() => void submit.run(parsed.map((p) => ({ item_id: p.item.id, actual_qty: p.n ?? 0 })))}
      />
    </Screen>
  );
}
