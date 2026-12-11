// E-wallet payments waiting for verification. Staff compare the reference no. with the
// shop's GCash/Maya history, then verify (counts toward the bill) or reject.
import { useNavigation } from '@react-navigation/native';
import { formatDateTime, formatMobile, peso, type OrderStatus, type Payment } from '@labahub/shared';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useDialog } from '../../components/dialogs';
import { SkeletonScreen } from '../../components/motion';
import { Banner, Button, Card, EmptyState, ErrorState, Muted, Row, StatusBadge } from '../../components/ui';
import { api, newId } from '../../lib/api';
import { useAction, useQuery } from '../../lib/hooks';
import { colors, font, space } from '../../theme';

type PendingPayment = Payment & { claim_code: string; customer_name: string; order_total: number; order_status: OrderStatus };

export function PaymentsScreen() {
  const nav = useNavigation();
  const { confirm, toast } = useDialog();
  const q = useQuery(() => api.get<PendingPayment[]>('/payments/pending'), [], { pollMs: 20_000 });
  const review = useAction(async (p: PendingPayment, approve: boolean) => {
    const ok = await confirm(approve
      ? { title: `Verify ${peso(p.amount)} ${p.method}?`, message: `Ref ${p.reference_no} from ${formatMobile(p.wallet_number)}. Only verify after you see it in the shop's ${p.method} history.`, confirmText: 'Verify' }
      : { title: 'Reject this payment?', message: `Ref ${p.reference_no}. The customer will be notified to check their payment.`, confirmText: 'Reject', destructive: true });
    if (!ok) return;
    await api.post(`/payments/${p.id}/review`, { approve }, { idempotencyKey: newId() });
    toast(approve ? `${p.claim_code}: payment verified` : `${p.claim_code}: payment rejected`, approve ? 'success' : 'info');
    void q.reload({ silent: true });
  });

  if (q.loading) return <SkeletonScreen count={3} label="Loading payments" />;
  if (!q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;

  return (
    <FlatList
      style={s.list}
      contentContainerStyle={s.content}
      data={q.data}
      keyExtractor={(p) => p.id}
      refreshing={q.refreshing}
      onRefresh={() => void q.reload()}
      ListHeaderComponent={review.error ? <Banner tone="danger" icon="alert-circle" text={review.error.message} /> : undefined}
      ListEmptyComponent={<EmptyState icon="checkmark-circle-outline" title="All caught up" message="No GCash or Maya payments are waiting for verification." />}
      renderItem={({ item: p }) => (
        <Card>
          <View style={s.row}>
            <Text style={s.code}>{p.claim_code}</Text>
            <StatusBadge status={p.order_status} />
          </View>
          <Button small variant="ghost" icon="open-outline" title="Open order" onPress={() => nav.navigate('OrderDetail', { id: p.order_id })} style={s.open} />
          <Text style={s.name}>{p.customer_name}</Text>
          <Row label={p.method} value={peso(p.amount)} strong />
          <Row label="Wallet number" value={formatMobile(p.wallet_number)} muted />
          <Row label="Reference no." value={p.reference_no ?? ''} muted />
          <Muted>Order total {peso(p.order_total)} · sent {formatDateTime(p.created_at)}</Muted>
          <View style={s.row}>
            <Button small title="Reject" variant="danger" onPress={() => void review.run(p, false)} style={s.flex} />
            <Button small title="Verify" icon="checkmark" loading={review.busy} onPress={() => void review.run(p, true)} style={s.flex} />
          </View>
        </Card>
      )}
    />
  );
}

const s = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.bg },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl * 2 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  code: { fontSize: font.lg, fontWeight: '800', color: colors.text },
  name: { fontSize: font.md, fontWeight: '600', color: colors.text },
  flex: { flex: 1 },
  open: { alignSelf: 'flex-start', paddingHorizontal: 0 },
});
