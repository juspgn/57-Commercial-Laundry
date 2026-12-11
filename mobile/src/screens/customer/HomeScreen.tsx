// Customer "Track" tab: active orders with their progress, find an order by claim code or QR,
// new notifications, and the latest finished orders. Updates live (realtime + 30 s polling).
import { useNavigation } from '@react-navigation/native';
import { ACTIVE_STATUSES, normalizeClaimCode, type OrderSummary } from '@labahub/shared';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { enter, leave, PressableScale, SkeletonList } from '../../components/motion';
import { OrderCard } from '../../components/order';
import { Button, Card, EmptyState, ErrorState, Icon, InputField, Screen, SectionTitle } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth, useMe } from '../../lib/auth';
import { useQuery } from '../../lib/hooks';
import { useRealtime } from '../../lib/supabase';
import { colors, font, numeric, radius, space } from '../../theme';

export function HomeScreen() {
  const nav = useNavigation();
  const me = useMe();
  const { refreshMe } = useAuth();
  const [code, setCode] = useState('');
  const orders = useQuery(() => api.page<OrderSummary>('/orders', { limit: 30 }), [], { pollMs: 30_000 });
  const unread = useQuery(() => api.get<{ unread: number }>('/me/notifications'), [], { pollMs: 60_000 });
  useRealtime('orders', `customer_id=eq.${me.id}`, () => {
    void orders.reload({ silent: true });
    void unread.reload({ silent: true });
  });

  const list = orders.data?.data ?? [];
  const active = list.filter((o) => ACTIVE_STATUSES.includes(o.status));
  const recent = list.filter((o) => !ACTIVE_STATUSES.includes(o.status)).slice(0, 3);
  const normalized = normalizeClaimCode(code);
  const firstName = me.full_name.split(' ')[0];
  const newCount = unread.data?.unread ?? 0;
  const find = () => {
    if (!normalized) return;
    nav.navigate('OrderDetail', { code: normalized });
    setCode('');
  };

  return (
    <Screen
      refreshing={orders.refreshing}
      onRefresh={() => {
        void orders.reload();
        void unread.reload({ silent: true });
        void refreshMe();
      }}
    >
      <View style={s.hello}>
        <View style={s.flex}>
          <Text style={s.helloText} accessibilityRole="header">Hi, {firstName}! 👋</Text>
          <Text style={s.helloSub}>Here is where your laundry is.</Text>
        </View>
        <PressableScale
          onPress={() => nav.navigate('Rewards')}
          accessibilityRole="button"
          accessibilityLabel={`${me.points_balance} loyalty points. Open rewards`}
          style={s.points}
        >
          <Text style={s.pointsValue}>{me.points_balance}</Text>
          <Text style={s.pointsLabel}>points</Text>
        </PressableScale>
      </View>

      {newCount > 0 ? (
        <Animated.View entering={enter} exiting={leave}>
          <Card onPress={() => nav.navigate('Notifications')} accessibilityLabel={`${newCount} new updates. Open notifications`} style={s.notice}>
            <View style={s.noticeIcon}><Icon name="notifications" color={colors.white} /></View>
            <Text style={s.noticeText}>{newCount} new {newCount === 1 ? 'update' : 'updates'} on your orders</Text>
            <Icon name="chevron-forward" color={colors.textMuted} />
          </Card>
        </Animated.View>
      ) : null}

      <Card>
        <InputField
          label="Track by claim code"
          leftIcon="pricetag-outline"
          value={code}
          onChangeText={(v) => setCode(v.toUpperCase())}
          placeholder="LND-0142"
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="search"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={find}
        />
        <View style={s.row}>
          <Button title="Find order" small variant="secondary" icon="search" disabled={!normalized} onPress={find} style={s.flex} />
          <Button title="Scan QR" small variant="secondary" icon="qr-code-outline" onPress={() => nav.navigate('Scan')} style={s.flex} />
        </View>
      </Card>

      <SectionTitle>{active.length ? `Active orders · ${active.length}` : 'Active orders'}</SectionTitle>
      {orders.loading ? (
        <SkeletonList count={2} label="Loading your orders" />
      ) : orders.error && !orders.data ? (
        <ErrorState error={orders.error} onRetry={() => void orders.reload()} />
      ) : active.length === 0 ? (
        <EmptyState
          icon="shirt-outline"
          title="No active orders"
          message="Book a pickup or drop off your laundry at the shop."
          action={<Button title="Book laundry" icon="add-circle" variant="cta" onPress={() => nav.navigate('Main', { screen: 'Book' })} />}
        />
      ) : (
        active.map((o) => <OrderCard key={o.id} order={o} onPress={() => nav.navigate('OrderDetail', { id: o.id })} />)
      )}

      {recent.length > 0 ? (
        <>
          <SectionTitle action={<Button small variant="ghost" title="See all" onPress={() => nav.navigate('OrderHistory')} />}>Recent</SectionTitle>
          {recent.map((o) => <OrderCard key={o.id} order={o} onPress={() => nav.navigate('OrderDetail', { id: o.id })} />)}
        </>
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: space.sm },
  hello: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  helloText: { fontSize: font.xxl, fontWeight: '800', color: colors.text },
  helloSub: { fontSize: font.md, color: colors.textMuted },
  points: { backgroundColor: colors.primary, borderRadius: radius.lg, paddingHorizontal: space.lg, paddingVertical: space.sm, alignItems: 'center', minWidth: 72 },
  pointsValue: { color: colors.white, fontSize: font.xl, fontWeight: '800', ...numeric },
  pointsLabel: { color: colors.primaryTint, fontSize: font.xs, fontWeight: '600' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderColor: colors.primarySoft, backgroundColor: colors.primaryTint },
  noticeIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  noticeText: { flex: 1, fontSize: font.md, fontWeight: '700', color: colors.primaryDark },
});
