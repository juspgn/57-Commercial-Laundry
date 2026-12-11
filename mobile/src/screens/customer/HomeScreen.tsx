import { useNavigation } from '@react-navigation/native';
import { ACTIVE_STATUSES, normalizeClaimCode, type OrderSummary } from '@labahub/shared';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { OrderCard } from '../../components/order';
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, SectionTitle, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth, useMe } from '../../lib/auth';
import { useQuery } from '../../lib/hooks';
import { useRealtime } from '../../lib/supabase';
import { colors, font, radius, space } from '../../theme';

export function HomeScreen() {
  const nav = useNavigation();
  const me = useMe();
  const { refreshMe } = useAuth();
  const [code, setCode] = useState('');
  const orders = useQuery(() => api.page<OrderSummary>('/orders', { limit: 30 }), [], { pollMs: 30_000 });
  useRealtime('orders', `customer_id=eq.${me.id}`, () => void orders.reload({ silent: true }));

  const list = orders.data?.data ?? [];
  const active = list.filter((o) => ACTIVE_STATUSES.includes(o.status));
  const past = list.filter((o) => !ACTIVE_STATUSES.includes(o.status)).slice(0, 5);
  const normalized = normalizeClaimCode(code);
  const firstName = me.full_name.split(' ')[0];

  return (
    <Screen refreshing={orders.refreshing} onRefresh={() => { void orders.reload(); void refreshMe(); }}>
      <View style={s.hello}>
        <View style={{ flex: 1 }}>
          <Text style={s.helloText} accessibilityRole="header">Hi, {firstName}! 👋</Text>
          <Text style={s.helloSub}>What can we wash for you today?</Text>
        </View>
        <View style={s.points} accessibilityLabel={`${me.points_balance} loyalty points`}>
          <Text style={s.pointsValue}>{me.points_balance}</Text>
          <Text style={s.pointsLabel}>points</Text>
        </View>
      </View>

      <Button title="Book a laundry pickup" icon="add-circle" variant="cta" onPress={() => nav.navigate('Main', { screen: 'Book' })} />

      <Card>
        <TextField
          label="Have a claim code?"
          value={code}
          onChangeText={(v) => setCode(v.toUpperCase())}
          placeholder="LND-0142"
          autoCapitalize="characters"
          returnKeyType="search"
          onSubmitEditing={() => normalized && nav.navigate('OrderDetail', { code: normalized })}
        />
        <Button title="Find order" small variant="secondary" disabled={!normalized} onPress={() => normalized && nav.navigate('OrderDetail', { code: normalized })} />
      </Card>

      <SectionTitle>Active orders</SectionTitle>
      {orders.loading ? (
        <LoadingState label="Loading your orders…" />
      ) : orders.error && !orders.data ? (
        <ErrorState error={orders.error} onRetry={() => void orders.reload()} />
      ) : active.length === 0 ? (
        <EmptyState icon="shirt-outline" title="No active orders" message="Book a pickup or drop off your laundry at the shop." />
      ) : (
        active.map((o) => <OrderCard key={o.id} order={o} onPress={() => nav.navigate('OrderDetail', { id: o.id })} />)
      )}

      {past.length > 0 ? (
        <>
          <SectionTitle>Recent</SectionTitle>
          {past.map((o) => <OrderCard key={o.id} order={o} onPress={() => nav.navigate('OrderDetail', { id: o.id })} />)}
        </>
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  hello: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  helloText: { fontSize: font.xxl, fontWeight: '800', color: colors.text },
  helloSub: { fontSize: font.md, color: colors.textMuted },
  points: { backgroundColor: colors.primary, borderRadius: radius.lg, paddingHorizontal: space.lg, paddingVertical: space.sm, alignItems: 'center' },
  pointsValue: { color: colors.white, fontSize: font.xl, fontWeight: '800' },
  pointsLabel: { color: '#DBEAFE', fontSize: font.xs, fontWeight: '600' },
});
