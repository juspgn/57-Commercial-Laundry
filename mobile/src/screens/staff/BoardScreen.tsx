// Staff order board: search (name, claim code, mobile), status filter chips, and one-tap
// "Move to …" / "Record payment" on each card. Updates arrive by Realtime or 15 s polling.
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import { ACTIVE_STATUSES, peso, primaryNextStatus, type OrderDetail, type OrderStatus, type OrderSummary } from '@labahub/shared';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { useDialog } from '../../components/dialogs';
import { SkeletonList } from '../../components/motion';
import { OrderCard } from '../../components/order';
import { Banner, Button, Chip, EmptyState, ErrorState, TextField } from '../../components/ui';
import type { TabParamList } from '../../navigation/types';
import { api, newId } from '../../lib/api';
import { useAction, useQuery } from '../../lib/hooks';
import { useRealtime } from '../../lib/supabase';
import { colors, space } from '../../theme';

type Filter = 'Active' | OrderStatus | 'Completed';
const FILTERS: Filter[] = ['Active', 'Booked', 'Received', 'Washing', 'Drying', 'Folding', 'Ready for Pickup', 'Out for Delivery', 'Completed'];
const isFilter = (v: string | undefined): v is Filter => !!v && (FILTERS as string[]).includes(v);

export function BoardScreen({ route }: BottomTabScreenProps<TabParamList, 'Board'>) {
  const nav = useNavigation();
  const { confirm, toast } = useDialog();
  const [filter, setFilter] = useState<Filter>(isFilter(route.params?.status) ? route.params.status : 'Active');
  // Dashboard tiles open the board on a status ("Ready, unclaimed" → Ready for Pickup).
  useEffect(() => {
    const wanted = route.params?.status;
    if (isFilter(wanted)) setFilter(wanted);
  }, [route.params?.status]);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 350); // debounce typing
    return () => clearTimeout(t);
  }, [search]);

  const statusParam = filter === 'Active' ? ACTIVE_STATUSES.join(',') : filter;
  const orders = useQuery(
    () => api.page<OrderSummary>('/orders', { status: statusParam, q, sort: filter === 'Completed' ? 'newest' : 'oldest', limit: 50 }),
    [statusParam, q],
    { pollMs: 15_000 },
  );
  const pending = useQuery(() => api.get<unknown[]>('/payments/pending'), [], { pollMs: 30_000 });
  useRealtime('orders', undefined, () => void orders.reload({ silent: true }));

  const counts = useMemo(() => {
    const c: Partial<Record<OrderStatus, number>> = {};
    if (filter === 'Active') for (const o of orders.data?.data ?? []) c[o.status] = (c[o.status] ?? 0) + 1;
    return c;
  }, [orders.data, filter]);

  const move = useAction(async (o: OrderSummary, next: OrderStatus) => {
    if (next === 'Completed') {
      const ok = await confirm({ title: `Complete ${o.claim_code}?`, message: 'Confirm the customer received the laundry.', confirmText: 'Mark completed' });
      if (!ok) return;
    }
    const updated = await api.post<OrderDetail>(`/orders/${o.id}/status`, { next_status: next, expected_status: o.status }, { idempotencyKey: newId() });
    const t = updated.transition;
    toast([`${o.claim_code} → ${next}`, t?.machine ? `on ${t.machine}` : '', t?.low_stock?.length ? `⚠ low stock: ${t.low_stock.map((l) => l.supply).join(', ')}` : '']
      .filter(Boolean).join(' · '), t?.low_stock?.length ? 'warning' : 'success');
    void orders.reload({ silent: true });
  });

  const list = orders.data?.data ?? [];
  return (
    <View style={s.root}>
      <View style={s.top}>
        <TextField label="Search orders" leftIcon="search" value={search} onChangeText={setSearch} placeholder="Name, LND-0142 or 0917…"
          returnKeyType="search" autoCapitalize="none" autoCorrect={false} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {FILTERS.map((f) => (
            <Chip key={f} label={f === 'Ready for Pickup' ? 'Ready' : f === 'Out for Delivery' ? 'Out' : f}
              count={filter === 'Active' && f !== 'Active' && f !== 'Completed' ? counts[f as OrderStatus] ?? 0 : undefined}
              selected={filter === f} onPress={() => setFilter(f)} />
          ))}
        </ScrollView>
        {(pending.data?.length ?? 0) > 0 ? (
          <Button small icon="time-outline" variant="secondary" title={`${pending.data!.length} e-wallet payment(s) to verify`}
            onPress={() => nav.navigate('Payments')} />
        ) : null}
        {move.error ? <Banner tone="danger" icon="alert-circle" text={move.error.message} /> : null}
      </View>
      {orders.loading ? <View style={s.content}><SkeletonList count={3} label="Loading orders" /></View> : orders.error && !orders.data ? (
        <ErrorState error={orders.error} onRetry={() => void orders.reload()} />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(o) => o.id}
          contentContainerStyle={s.content}
          refreshing={orders.refreshing}
          onRefresh={() => void orders.reload()}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={<EmptyState icon="checkmark-done-outline" title={q ? 'No matching orders' : 'Nothing here'} message={q ? 'Try another name, code or number.' : 'Orders in this status will show up here.'} />}
          renderItem={({ item: o }) => {
            const next = primaryNextStatus(o.status, o.fulfillment);
            const needsWeight = o.status === 'Booked' || (o.status === 'Received' && !o.bill_is_final);
            return (
              <OrderCard order={o} forStaff onPress={() => nav.navigate('OrderDetail', { id: o.id })}>
                <View style={s.actions}>
                  {needsWeight ? (
                    <Button small title="Weigh" icon="scale-outline" variant="secondary" onPress={() => nav.navigate('Weigh', { orderId: o.id })} style={s.flex} />
                  ) : next ? (
                    <Button small title={`Move to ${next === 'Ready for Pickup' ? 'Ready' : next}`} variant="cta"
                      loading={move.busy} onPress={() => void move.run(o, next)} style={s.flex} />
                  ) : null}
                  {o.balance > 0 && o.status !== 'Booked' ? (
                    <Button small title={`Pay ${peso(o.balance)}`} icon="cash-outline" variant="secondary"
                      onPress={() => nav.navigate('RecordPayment', { orderId: o.id, claimCode: o.claim_code, balance: o.balance })} style={s.flex} />
                  ) : null}
                </View>
              </OrderCard>
            );
          }}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  top: { padding: space.lg, paddingBottom: space.sm, gap: space.sm },
  chips: { gap: space.sm, paddingVertical: space.xs },
  content: { paddingHorizontal: space.lg, paddingBottom: space.xxl + space.lg, gap: space.md },
  actions: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 },
});
