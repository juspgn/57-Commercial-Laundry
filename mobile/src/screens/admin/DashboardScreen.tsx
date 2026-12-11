// Owner dashboard: today's KPIs, 7-day sales, orders by service, payments by method,
// low stock, ratings and recent activity. Charts are plain Views (no chart library) with
// text values on every bar, so they read well with screen readers too.
import { useNavigation } from '@react-navigation/native';
import { formatDateTime, peso, type DashboardSummary } from '@labahub/shared';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Card, ErrorState, LoadingState, Muted, Screen, SectionTitle } from '../../components/ui';
import { api } from '../../lib/api';
import { useQuery } from '../../lib/hooks';
import { colors, font, radius, space } from '../../theme';

function Kpi({ label, value, tone, onPress }: { label: string; value: string; tone?: 'danger' | 'warning'; onPress?: () => void }) {
  const fg = tone === 'danger' ? colors.danger : tone === 'warning' ? colors.warning : colors.text;
  return (
    <Card style={s.kpi} onPress={onPress} accessibilityLabel={`${label}: ${value}`}>
      <Text style={s.kpiLabel}>{label}</Text>
      <Text style={[s.kpiValue, { color: fg }]} adjustsFontSizeToFit numberOfLines={1}>{value}</Text>
    </Card>
  );
}

function Bars({ rows, format }: { rows: { label: string; value: number }[]; format: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <View style={{ gap: space.sm }}>
      {rows.map((r) => (
        <View key={r.label} accessible accessibilityLabel={`${r.label}: ${format(r.value)}`}>
          <View style={s.barHead}>
            <Text style={s.barLabel} numberOfLines={1}>{r.label}</Text>
            <Text style={s.barValue}>{format(r.value)}</Text>
          </View>
          <View style={s.track}><View style={[s.fill, { width: `${Math.max((r.value / max) * 100, r.value > 0 ? 2 : 0)}%` }]} /></View>
        </View>
      ))}
    </View>
  );
}

export function DashboardScreen() {
  const nav = useNavigation();
  const q = useQuery(() => api.get<DashboardSummary>('/admin/dashboard', { days: 7 }), [], { pollMs: 60_000 });
  if (q.loading) return <LoadingState label="Loading dashboard…" />;
  if (!q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  const d = q.data;
  const day = new Intl.DateTimeFormat('en-PH', { weekday: 'short', timeZone: 'Asia/Manila' });

  return (
    <Screen refreshing={q.refreshing} onRefresh={() => void q.reload()}>
      <Muted>As of {formatDateTime(new Date().toISOString())}</Muted>
      <View style={s.grid}>
        <Kpi label="Sales today" value={peso(d.sales_today)} />
        <Kpi label="Orders in process" value={String(d.orders_in_process)} onPress={() => nav.navigate('Main', { screen: 'Board' })} />
        <Kpi label="Ready, unclaimed" value={String(d.ready_unclaimed)} tone={d.ready_unclaimed ? 'warning' : undefined} />
        <Kpi label="Low stock items" value={String(d.low_stock_count)} tone={d.low_stock_count ? 'danger' : undefined} onPress={() => nav.navigate('Main', { screen: 'Machines' })} />
        <Kpi label="Unpaid balances" value={peso(d.unpaid_total)} tone={d.unpaid_total ? 'danger' : undefined} />
        <Kpi label="Avg rating" value={d.average_rating ? `${d.average_rating.toFixed(1)} ★ (${d.rating_count})` : '—'} onPress={() => nav.navigate('FeedbackList')} />
      </View>
      {d.pending_payments > 0 ? (
        <Button title={`${d.pending_payments} e-wallet payment(s) to verify`} icon="time-outline" variant="secondary" onPress={() => nav.navigate('Main', { screen: 'Payments' })} />
      ) : null}
      {d.refunds_due > 0 ? <Banner tone="warning" icon="return-down-back" text={`${d.refunds_due} order(s) have a refund due to the customer.`} /> : null}

      {d.low_stock.length > 0 ? (
        <Card>
          <Text style={s.cardTitle}>Low stock</Text>
          {d.low_stock.map((x) => (
            <Text key={x.id} style={s.low}>⚠ {x.name}: {x.stock} {x.unit} (reorder at {x.reorder_level})</Text>
          ))}
        </Card>
      ) : null}

      <SectionTitle>Sales, last 7 days</SectionTitle>
      <Card>
        <Bars rows={d.sales_by_day.map((x) => ({ label: day.format(new Date(`${x.date}T12:00:00+08:00`)), value: x.total }))} format={peso} />
      </Card>
      <SectionTitle>Orders by service (30 days)</SectionTitle>
      <Card><Bars rows={d.orders_by_service.map((x) => ({ label: x.service, value: x.orders }))} format={(n) => `${n} ${n === 1 ? 'order' : 'orders'}`} /></Card>
      <SectionTitle>Payments by method (30 days)</SectionTitle>
      <Card><Bars rows={d.payments_by_method.map((x) => ({ label: x.method, value: x.total }))} format={peso} /></Card>

      <SectionTitle action={<Button small variant="ghost" title="See all" onPress={() => nav.navigate('ActivityLog')} />}>Recent activity</SectionTitle>
      <Card>
        {d.recent_activity.map((a) => (
          <View key={a.id} style={s.activity}>
            <Text style={s.activityText}>{a.summary}</Text>
            {/* the summary already starts with the actor's name, so show the role and time here */}
            <Muted>{a.actor_role ?? 'System'} · {formatDateTime(a.created_at)}</Muted>
          </View>
        ))}
      </Card>
    </Screen>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  kpi: { flexBasis: '46%', flexGrow: 1, gap: 2, padding: space.md },
  kpiLabel: { fontSize: font.sm, color: colors.textMuted, fontWeight: '600' },
  kpiValue: { fontSize: font.xl, fontWeight: '800' },
  cardTitle: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  low: { fontSize: font.md, color: colors.danger, fontWeight: '600' },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
  barLabel: { fontSize: font.sm, color: colors.text, flex: 1 },
  barValue: { fontSize: font.sm, color: colors.text, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { height: 12, backgroundColor: colors.divider, borderRadius: radius.sm, overflow: 'hidden', marginTop: 2 },
  fill: { height: 12, backgroundColor: colors.primary, borderRadius: radius.sm },
  activity: { paddingVertical: space.xs, borderBottomWidth: 1, borderBottomColor: colors.divider },
  activityText: { fontSize: font.md, color: colors.text },
});
