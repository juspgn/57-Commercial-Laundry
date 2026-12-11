// Owner "Insights" tab: sales per day (7/14/30 days), orders by service and payments by
// method (last 30 days), average rating with the latest feedback (and who handled the order),
// and the latest audit-trail entries. Bars grow in; every value is also written as text.
import { useNavigation } from '@react-navigation/native';
import { formatDateTime, peso, type DashboardSummary, type FeedbackRow, type PaymentMethod } from '@labahub/shared';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GrowBar, GrowColumn, SkeletonList } from '../../components/motion';
import { Button, Card, EmptyState, ErrorState, Muted, Screen, SectionTitle, Segmented } from '../../components/ui';
import { api } from '../../lib/api';
import { useQuery } from '../../lib/hooks';
import { colors, font, numeric, space } from '../../theme';

type Range = '7' | '14' | '30';
const METHOD_COLORS: Record<PaymentMethod, string> = { Cash: colors.accent, GCash: colors.primary, Maya: colors.successAccent };
const dayOf = (date: string) => new Date(`${date}T12:00:00+08:00`);

function Bars({ rows, format, color }: { rows: { label: string; value: number; color?: string }[]; format: (n: number) => string; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (rows.length === 0) return <Muted>No data yet.</Muted>;
  return (
    <View style={s.bars}>
      {rows.map((r, i) => (
        <View key={r.label} accessible accessibilityLabel={`${r.label}: ${format(r.value)}`}>
          <View style={s.barHead}>
            <Text style={s.barLabel} numberOfLines={1}>{r.label}</Text>
            <Text style={s.barValue}>{format(r.value)}</Text>
          </View>
          <GrowBar fraction={r.value / max} delay={i * 50} color={r.color ?? color} />
        </View>
      ))}
    </View>
  );
}

function SalesChart({ days }: { days: DashboardSummary['sales_by_day'] }) {
  const max = Math.max(1, ...days.map((d) => d.total));
  const total = days.reduce((a, d) => a + d.total, 0);
  const best = days.reduce<(typeof days)[number] | null>((b, d) => (!b || d.total > b.total ? d : b), null);
  const short = days.length <= 7;
  const fmt = new Intl.DateTimeFormat('en-PH', short ? { weekday: 'short', timeZone: 'Asia/Manila' } : { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });
  const labelEvery = short ? 1 : days.length <= 14 ? 2 : 5;
  const bestLabel = best && best.total > 0 ? `${new Intl.DateTimeFormat('en-PH', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }).format(dayOf(best.date))} · ${peso(best.total)}` : '—';
  return (
    <Card>
      <View style={s.stats}>
        <View style={s.stat}><Text style={s.statValue}>{peso(total)}</Text><Text style={s.statLabel}>Total</Text></View>
        <View style={s.stat}><Text style={s.statValue}>{peso(days.length ? total / days.length : 0)}</Text><Text style={s.statLabel}>Daily average</Text></View>
      </View>
      <View
        style={s.chart}
        accessible
        accessibilityLabel={`Sales per day for the last ${days.length} days. Total ${peso(total)}. Best day ${bestLabel}.`}
      >
        {days.map((d, i) => (
          <GrowColumn key={d.date} fraction={d.total / max} delay={i * (short ? 40 : 15)} color={d === best && d.total > 0 ? colors.accent : colors.primary} />
        ))}
      </View>
      <View style={s.axis} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {days.map((d, i) => (
          <Text key={d.date} style={s.axisLabel} numberOfLines={1}>
            {(days.length - 1 - i) % labelEvery === 0 ? fmt.format(dayOf(d.date)) : ''}
          </Text>
        ))}
      </View>
      <Muted>Best day: {bestLabel} (orange)</Muted>
    </Card>
  );
}

export function InsightsScreen() {
  const nav = useNavigation();
  const [range, setRange] = useState<Range>('7');
  const q = useQuery(() => api.get<DashboardSummary>('/admin/dashboard', { days: Number(range) }), [range], { pollMs: 120_000 });
  const feedback = useQuery(() => api.get<FeedbackRow[]>('/admin/feedback'), []);

  if (q.loading && !q.data) return <Screen><SkeletonList count={3} lines={4} label="Loading insights" /></Screen>;
  if (!q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  const d = q.data;
  const latest = (feedback.data ?? []).slice(0, 3);

  return (
    <Screen refreshing={q.refreshing} onRefresh={() => { void q.reload(); void feedback.reload({ silent: true }); }}>
      <SectionTitle>Sales</SectionTitle>
      <Segmented<Range> label="Sales period" value={range} onChange={setRange}
        options={[{ value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }]} />
      <SalesChart days={d.sales_by_day} />

      <SectionTitle>Orders by service · 30 days</SectionTitle>
      <Card>
        <Bars rows={d.orders_by_service.map((x) => ({ label: x.service, value: x.orders }))} format={(n) => `${n} ${n === 1 ? 'order' : 'orders'}`} />
      </Card>

      <SectionTitle>Payments by method · 30 days</SectionTitle>
      <Card>
        <Bars rows={d.payments_by_method.map((x) => ({ label: x.method, value: x.total, color: METHOD_COLORS[x.method] }))} format={peso} />
      </Card>

      <SectionTitle action={<Button small variant="ghost" title="See all" onPress={() => nav.navigate('FeedbackList')} />}>Ratings</SectionTitle>
      <Card>
        {d.average_rating ? (
          <View style={s.ratingRow} accessible accessibilityLabel={`Average rating ${d.average_rating.toFixed(1)} out of 5 from ${d.rating_count} ratings`}>
            <Text style={s.ratingValue}>{d.average_rating.toFixed(1)}</Text>
            <View style={s.flex}>
              <Text style={s.stars}>{'★'.repeat(Math.round(d.average_rating))}<Text style={s.starsOff}>{'★'.repeat(5 - Math.round(d.average_rating))}</Text></Text>
              <Muted>{d.rating_count} {d.rating_count === 1 ? 'rating' : 'ratings'}</Muted>
            </View>
          </View>
        ) : <Muted>No ratings yet.</Muted>}
        {latest.map((f) => (
          <View key={f.id} style={s.feedback}>
            <Text style={s.feedbackHead}>{'★'.repeat(f.rating)} · {f.claim_code}</Text>
            {f.comment ? <Text style={s.body}>“{f.comment}”</Text> : null}
            <Muted>{f.customer_name}{f.staff_name ? ` · handled by ${f.staff_name}` : ''}</Muted>
          </View>
        ))}
      </Card>

      <SectionTitle action={<Button small variant="ghost" title="See all" onPress={() => nav.navigate('ActivityLog')} />}>Recent activity</SectionTitle>
      {d.recent_activity.length === 0 ? (
        <EmptyState icon="document-text-outline" title="No activity yet" />
      ) : (
        <Card>
          {d.recent_activity.map((a) => (
            <View key={a.id} style={s.activity}>
              <Text style={s.body}>{a.summary}</Text>
              {/* the summary already starts with the actor's name, so show the role and time here */}
              <Muted>{a.actor_role ?? 'System'} · {formatDateTime(a.created_at)}</Muted>
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  bars: { gap: space.md },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
  barLabel: { fontSize: font.sm, color: colors.text, flex: 1 },
  barValue: { fontSize: font.sm, color: colors.text, fontWeight: '700', ...numeric },
  stats: { flexDirection: 'row', gap: space.md },
  stat: { flex: 1, gap: 2 },
  statValue: { fontSize: font.xl, fontWeight: '800', color: colors.text, ...numeric },
  statLabel: { fontSize: font.sm, color: colors.textMuted, fontWeight: '600' },
  chart: { height: 140, flexDirection: 'row', alignItems: 'stretch', gap: 3, borderBottomWidth: 1, borderBottomColor: colors.border, marginTop: space.sm },
  axis: { flexDirection: 'row', gap: 3 },
  axisLabel: { flex: 1, fontSize: 10, color: colors.textMuted, textAlign: 'center', overflow: 'visible' },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  ratingValue: { fontSize: 40, fontWeight: '800', color: colors.text, ...numeric },
  stars: { fontSize: font.xl, color: colors.warning, letterSpacing: 1 },
  starsOff: { color: colors.border },
  feedback: { gap: 2, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: colors.divider },
  feedbackHead: { fontSize: font.sm, fontWeight: '700', color: colors.warning, ...numeric },
  body: { fontSize: font.md, color: colors.text },
  activity: { paddingVertical: space.xs, borderBottomWidth: 1, borderBottomColor: colors.divider, gap: 2 },
});
