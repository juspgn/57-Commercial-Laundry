// One order, for every role. Customers: claim code + QR, timeline, bill, pay with GCash/Maya,
// cancel a booking, rate a completed order. Staff/Admin: weigh, move to the next status
// (machine + supplies are handled by the server), record/verify payments, cancel.
import {
  formatDateTime, formatMobile, peso, primaryNextStatus, type OrderDetail, type OrderStatus, type Payment,
} from '@labahub/shared';
import { useLayoutEffect } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useDialog } from '../../components/dialogs';
import { addressLine, BillCard, billFromOrder, ClaimCode, StatusTimeline } from '../../components/order';
import { SkeletonScreen } from '../../components/motion';
import { Badge, Banner, Button, Card, ErrorState, Muted, Row, Screen, SectionTitle, StatusBadge } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { useAction, useIdempotentKey, useQuery } from '../../lib/hooks';
import { useRealtime } from '../../lib/supabase';
import { colors, space } from '../../theme';

export function OrderDetailScreen({ route, navigation }: RootScreenProps<'OrderDetail'>) {
  const me = useMe();
  const isStaff = me.role !== 'Customer';
  const { id, code } = route.params;
  const { confirm, toast } = useDialog();
  const idem = useIdempotentKey();
  const q = useQuery(
    () => (id ? api.get<OrderDetail>(`/orders/${id}`) : api.get<OrderDetail>(`/orders/by-code/${encodeURIComponent(code ?? '')}`)),
    [id, code],
    { pollMs: 20_000 },
  );
  const o = q.data;
  useRealtime('orders', o ? `id=eq.${o.id}` : undefined, () => void q.reload({ silent: true }), !!o);
  useLayoutEffect(() => navigation.setOptions({ title: o?.claim_code ?? 'Order' }), [navigation, o?.claim_code]);

  const advance = useAction(async (next: OrderStatus) => {
    if (!o) return;
    if (next === 'Completed' || next === 'Cancelled') {
      const ok = await confirm({
        title: next === 'Completed' ? `Complete ${o.claim_code}?` : `Cancel ${o.claim_code}?`,
        message: next === 'Completed'
          ? 'Confirm the customer has received the laundry. Loyalty points are credited now.'
          : 'The booking is cancelled and any redeemed points are returned. This cannot be undone.',
        confirmText: next === 'Completed' ? 'Mark completed' : 'Cancel order',
        destructive: next === 'Cancelled',
      });
      if (!ok) return;
    }
    const body = { next_status: next, expected_status: o.status };
    const updated = await api.post<OrderDetail>(`/orders/${o.id}/status`, body, { idempotencyKey: idem.keyFor({ id: o.id, ...body }) });
    idem.reset();
    q.setData(() => updated);
    const t = updated.transition;
    const parts = [`${o.claim_code} → ${next}`];
    if (t?.machine) parts.push(`on ${t.machine}`);
    if (t?.points_awarded) parts.push(`+${t.points_awarded} pts`);
    toast(parts.join(' · '));
  });

  const cancelBooking = useAction(async () => {
    if (!o) return;
    const ok = await confirm({
      title: 'Cancel this booking?', message: 'Redeemed points will be returned to you. This cannot be undone.',
      confirmText: 'Cancel booking', cancelText: 'Keep booking', destructive: true,
    });
    if (!ok) return;
    const updated = await api.post<OrderDetail>(`/orders/${o.id}/cancel`, {}, { idempotencyKey: idem.keyFor({ cancel: o.id }) });
    q.setData(() => updated);
    toast('Booking cancelled', 'info');
  });

  const review = useAction(async (p: Payment, approve: boolean) => {
    if (!o) return;
    if (!approve) {
      const ok = await confirm({
        title: 'Reject this payment?', message: `${p.method} ${peso(p.amount)} · Ref ${p.reference_no ?? ''}. The customer will be told to check their payment.`,
        confirmText: 'Reject', destructive: true,
      });
      if (!ok) return;
    }
    const updated = await api.post<OrderDetail>(`/payments/${p.id}/review`, { approve }, { idempotencyKey: idem.keyFor({ review: p.id, approve }) });
    idem.reset();
    q.setData(() => updated);
    toast(approve ? 'Payment verified' : 'Payment rejected', approve ? 'success' : 'info');
  });

  if (q.loading && !o) return <SkeletonScreen count={3} lines={4} label="Loading order" />;
  if (!o) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;

  const next = primaryNextStatus(o.status, o.fulfillment);
  const pending = o.payments.filter((p) => p.state === 'Pending');
  const closed = o.status === 'Completed' || o.status === 'Cancelled';
  const actionError = advance.error ?? cancelBooking.error ?? review.error;
  const canWeigh = isStaff && (o.status === 'Booked' || o.status === 'Received');

  return (
    <Screen refreshing={q.refreshing} onRefresh={() => void q.reload()}>
      {!isStaff && !closed ? <ClaimCode code={o.claim_code} /> : null}

      <Card>
        <Row label={<StatusBadge status={o.status} />} value={o.bill_is_final ? 'Final bill' : 'Estimated bill'} muted />
        <Text style={s.title}>{o.customer_name}</Text>
        <Muted>{o.fulfillment}{o.schedule_date ? ` · ${o.schedule_date}${o.time_slot ? `, ${o.time_slot}` : ''}` : ''}</Muted>
        {o.addr_house_street ? (
          <Muted>{addressLine({ house_street: o.addr_house_street, barangay: o.addr_barangay, city: o.addr_city, landmark: o.addr_landmark })}</Muted>
        ) : null}
        {isStaff && o.customer_mobile ? (
          <Button small variant="ghost" icon="call" title={`Call ${formatMobile(o.customer_mobile)}`} onPress={() => void Linking.openURL(`tel:${o.customer_mobile}`)} />
        ) : null}
        {o.machine ? <Badge text={`${o.machine.type} ${o.machine.code}`} bg={colors.infoSoft} fg={colors.info} icon="⚙" /> : null}
        {o.notes ? <Muted>Note: {o.notes}</Muted> : null}
        {isStaff && o.handled_by_name ? <Muted>Handled by {o.handled_by_name}</Muted> : null}
      </Card>

      {actionError ? <Banner tone="danger" icon="alert-circle" text={actionError.message} /> : null}
      {o.transition?.low_stock?.length ? (
        <Banner tone="warning" icon="warning" text={`Low stock: ${o.transition.low_stock.map((l) => `${l.supply} (${l.stock} ${l.unit})`).join(', ')}`} />
      ) : null}
      {o.transition?.supply_deductions?.some((d) => d.shortfall > 0) ? (
        <Banner tone="danger" icon="alert-circle" text="Not enough supplies were recorded for this load. Restock and check inventory." />
      ) : null}

      {isStaff && !closed ? (
        <Card>
          {canWeigh ? <Button title="Enter actual weight" icon="scale" variant="secondary" onPress={() => navigation.navigate('Weigh', { orderId: o.id })} /> : null}
          {next ? (
            <Button
              title={`Move to ${next}`}
              icon="arrow-forward-circle"
              variant="cta"
              loading={advance.busy}
              onPress={() => void advance.run(next)}
              accessibilityHint={next === 'Washing' ? 'Assigns a free washer and deducts supplies' : undefined}
            />
          ) : null}
          {o.balance > 0 ? (
            <Button title={`Record payment · ${peso(o.balance)}`} icon="cash" variant="secondary"
              onPress={() => navigation.navigate('RecordPayment', { orderId: o.id, claimCode: o.claim_code, balance: o.balance })} />
          ) : null}
          {o.status === 'Booked' ? <Button title="Cancel order" variant="danger" onPress={() => void advance.run('Cancelled')} /> : null}
        </Card>
      ) : null}

      {!isStaff && !closed ? (
        pending.length > 0 ? (
          <Banner tone="warning" icon="time-outline"
            text={`Your ${pending[0]!.method} payment of ${peso(pending[0]!.amount)} is being verified by the shop. You will get a notification once it is confirmed.`} />
        ) : o.balance > 0 && o.bill_is_final ? (
          <Button title={`Pay ${peso(o.balance)} with GCash or Maya`} icon="phone-portrait" variant="cta"
            onPress={() => navigation.navigate('RecordPayment', { orderId: o.id, claimCode: o.claim_code, balance: o.balance })} />
        ) : !o.bill_is_final ? (
          <Banner tone="info" icon="information-circle" text="You can pay with GCash or Maya once staff weigh your laundry and confirm the final bill." />
        ) : null
      ) : null}

      <StatusTimeline status={o.status} fulfillment={o.fulfillment} times={{ Booked: o.created_at, Received: o.received_at, Completed: o.completed_at }} />
      <BillCard bill={billFromOrder(o)} />

      {o.payments.length > 0 ? (
        <>
          <SectionTitle>Payments</SectionTitle>
          {o.payments.map((p) => (
            <Card key={p.id}>
              <Row label={`${p.kind === 'Refund' ? 'Refund' : 'Payment'} · ${p.method}`} value={peso(p.amount)} strong />
              {p.reference_no ? <Muted>{formatMobile(p.wallet_number)} · Ref {p.reference_no}</Muted> : null}
              <Muted>{formatDateTime(p.created_at)}</Muted>
              <Badge
                text={p.state === 'Pending' ? 'Waiting for verification' : p.state}
                bg={p.state === 'Verified' ? colors.successSoft : p.state === 'Pending' ? colors.warningSoft : colors.dangerSoft}
                fg={p.state === 'Verified' ? colors.success : p.state === 'Pending' ? colors.warning : colors.danger}
                icon={p.state === 'Verified' ? '✓' : p.state === 'Pending' ? '⏳' : '✖'}
              />
              {isStaff && p.state === 'Pending' ? (
                <View style={s.actions}>
                  <Button small title="Reject" variant="danger" onPress={() => void review.run(p, false)} style={s.flex} />
                  <Button small title="Verify" icon="checkmark" onPress={() => void review.run(p, true)} loading={review.busy} style={s.flex} />
                </View>
              ) : null}
            </Card>
          ))}
        </>
      ) : null}

      {!isStaff && o.status === 'Booked' && o.payments.length === 0 ? (
        <Button title="Cancel booking" variant="danger" loading={cancelBooking.busy} onPress={() => void cancelBooking.run()} />
      ) : null}
      {!isStaff && o.status === 'Completed' && !o.feedback ? (
        <Button title="Rate this order" icon="star" variant="cta" onPress={() => navigation.navigate('Feedback', { orderId: o.id, claimCode: o.claim_code })} />
      ) : null}
      {o.feedback ? (
        <Card>
          <Text style={s.title} accessibilityLabel={`Rated ${o.feedback.rating} out of 5`}>{'★'.repeat(o.feedback.rating)}{'☆'.repeat(5 - o.feedback.rating)}</Text>
          {o.feedback.comment ? <Text>“{o.feedback.comment}”</Text> : null}
        </Card>
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  actions: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 },
});
