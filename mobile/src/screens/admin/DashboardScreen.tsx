// Owner "Dashboard" tab: what needs attention today. Tap a tile to open the matching list.
// Trends (7-day sales, orders by service, payments by method, ratings) are on the Insights tab.
import { useNavigation } from '@react-navigation/native';
import { formatDateTime, peso, type DashboardSummary } from '@labahub/shared';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SkeletonList } from '../../components/motion';
import { AnimatedAmount } from '../../components/order';
import { Banner, Button, Card, ErrorState, Icon, Muted, Screen, SectionTitle, type IconName } from '../../components/ui';
import { api } from '../../lib/api';
import { useQuery } from '../../lib/hooks';
import { colors, font, motion, numeric, radius, space } from '../../theme';

function Kpi({ label, value, icon, tone, onPress, index }: {
  label: string; value: string; icon: IconName; tone?: 'danger' | 'warning' | 'success'; onPress?: () => void; index: number;
}) {
  const fg = tone === 'danger' ? colors.danger : tone === 'warning' ? colors.warning : tone === 'success' ? colors.success : colors.text;
  const bg = tone === 'danger' ? colors.dangerSoft : tone === 'warning' ? colors.warningSoft : tone === 'success' ? colors.successSoft : colors.primaryTint;
  return (
    <Animated.View entering={FadeIn.duration(motion.base).delay(index * 40)} style={s.kpiBox}>
      <Card style={s.kpi} onPress={onPress} accessibilityLabel={`${label}: ${value}`} accessibilityHint={onPress ? 'Opens the list' : undefined}>
        <View style={[s.kpiIcon, { backgroundColor: bg }]}><Icon name={icon} size={18} color={fg} /></View>
        <Text style={[s.kpiValue, { color: fg }]} adjustsFontSizeToFit numberOfLines={1}>{value}</Text>
        <Text style={s.kpiLabel}>{label}</Text>
      </Card>
    </Animated.View>
  );
}

export function DashboardScreen() {
  const nav = useNavigation();
  const q = useQuery(() => api.get<DashboardSummary>('/admin/dashboard', { days: 7 }), [], { pollMs: 60_000 });
  if (q.loading) return <Screen><SkeletonList count={3} label="Loading dashboard" /></Screen>;
  if (!q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  const d = q.data;
  const board = (status?: string) => nav.navigate('Main', { screen: 'Board', params: status ? { status } : undefined });

  return (
    <Screen refreshing={q.refreshing} onRefresh={() => void q.reload()}>
      <View style={s.hero} accessible accessibilityLabel={`Sales today ${peso(d.sales_today)} from ${d.paid_orders_today} paid orders`}>
        <Text style={s.heroLabel}>Sales today</Text>
        <AnimatedAmount value={d.sales_today} style={s.heroValue} />
        <Text style={s.heroSub}>{d.paid_orders_today} paid {d.paid_orders_today === 1 ? 'order' : 'orders'} · as of {formatDateTime(new Date().toISOString())}</Text>
      </View>

      <View style={s.grid}>
        <Kpi index={0} icon="wallet-outline" label="Unpaid balances" value={peso(d.unpaid_total)} tone={d.unpaid_total ? 'danger' : 'success'} />
        <Kpi index={1} icon="sync-outline" label="In process" value={String(d.orders_in_process)} onPress={() => board('Active')} />
        <Kpi index={2} icon="bag-check-outline" label="Ready, unclaimed" value={String(d.ready_unclaimed)} tone={d.ready_unclaimed ? 'warning' : undefined}
          onPress={() => board('Ready for Pickup')} />
        <Kpi index={3} icon="alert-circle-outline" label="Low stock items" value={String(d.low_stock_count)} tone={d.low_stock_count ? 'danger' : 'success'}
          onPress={() => nav.navigate('Inventory')} />
        <Kpi index={4} icon="calendar-outline" label="New bookings" value={String(d.orders_booked)} onPress={() => board('Booked')} />
        <Kpi index={5} icon="bicycle-outline" label="Out for delivery" value={String(d.out_for_delivery)} onPress={() => board('Out for Delivery')} />
      </View>

      {d.pending_payments > 0 ? (
        <Button title={`${d.pending_payments} e-wallet payment${d.pending_payments === 1 ? '' : 's'} to verify`} icon="time-outline" variant="secondary"
          onPress={() => nav.navigate('Payments')} />
      ) : null}
      {d.refunds_due > 0 ? <Banner tone="warning" icon="return-down-back" text={`${d.refunds_due} order(s) have a refund due to the customer.`} /> : null}

      {d.low_stock.length > 0 ? (
        <Card onPress={() => nav.navigate('Inventory')} accessibilityLabel={`Low stock: ${d.low_stock.map((x) => x.name).join(', ')}. Open inventory`}>
          <Text style={s.cardTitle}>Low stock · restock soon</Text>
          {d.low_stock.map((x) => (
            <View key={x.id} style={s.lowRow}>
              <Icon name="warning-outline" size={18} color={colors.danger} />
              <Text style={s.low}>{x.name}</Text>
              <Text style={s.lowQty}>{x.stock} {x.unit} (reorder at {x.reorder_level})</Text>
            </View>
          ))}
        </Card>
      ) : null}

      <SectionTitle>Quick actions</SectionTitle>
      <View style={s.actions}>
        <Button title="Counter order" icon="add-circle-outline" variant="secondary" onPress={() => nav.navigate('Counter')} style={s.flex} />
        <Button title="Scan code" icon="qr-code-outline" variant="secondary" onPress={() => nav.navigate('Scan')} style={s.flex} />
      </View>
      <Muted>Sales count verified payments only. Pull down to refresh; it also refreshes every minute.</Muted>
    </Screen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  hero: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: space.xl, gap: space.xs },
  heroLabel: { color: colors.primaryTint, fontSize: font.md, fontWeight: '700' },
  heroValue: { color: colors.white, fontSize: 36, fontWeight: '800' },
  heroSub: { color: colors.primaryTint, fontSize: font.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  kpiBox: { flexBasis: '46%', flexGrow: 1 },
  kpi: { gap: 2, padding: space.md, minHeight: 112 },
  kpiIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: space.xs },
  kpiLabel: { fontSize: font.sm, color: colors.textMuted, fontWeight: '600' },
  kpiValue: { fontSize: font.xl, fontWeight: '800', ...numeric },
  cardTitle: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  lowRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  low: { fontSize: font.md, color: colors.danger, fontWeight: '700' },
  lowQty: { fontSize: font.sm, color: colors.textMuted, ...numeric },
  actions: { flexDirection: 'row', gap: space.md },
});
