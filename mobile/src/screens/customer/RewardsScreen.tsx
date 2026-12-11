// Loyalty: balance, how points work, and the ledger (earned on completed orders, redeemed
// at booking, returned when a booking is cancelled).
import { formatDateTime, peso, type LoyaltyEntry } from '@labahub/shared';
import { StyleSheet, Text, View } from 'react-native';
import { ProgressBar, SkeletonList } from '../../components/motion';
import { Card, EmptyState, ErrorState, Muted, Row, Screen, SectionTitle } from '../../components/ui';
import { api } from '../../lib/api';
import { useCatalog } from '../../lib/catalog';
import { useQuery } from '../../lib/hooks';
import { colors, font, radius, space } from '../../theme';

const KIND_LABEL: Record<LoyaltyEntry['kind'], string> = {
  earn: 'Earned', redeem: 'Redeemed', reversal: 'Returned', adjustment: 'Adjustment',
};

export function RewardsScreen() {
  const q = useQuery(() => api.get<{ balance: number; entries: LoyaltyEntry[] }>('/me/points'), []);
  const settings = useCatalog().data?.settings;
  const block = settings?.redeem_block_points ?? 100;
  const value = settings?.redeem_block_value ?? 50;
  const per = settings?.peso_per_point ?? 50;

  if (q.loading) return <Screen><SkeletonList count={2} label="Loading your points" /></Screen>;
  if (!q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  const { balance, entries } = q.data;
  const progress = Math.min((balance % block) / block, 1);
  const worth = Math.floor(balance / block) * value;

  return (
    <Screen refreshing={q.refreshing} onRefresh={() => void q.reload()}>
      <View style={s.hero} accessible accessibilityLabel={`${balance} points, worth ${peso(worth)} off`}>
        <Text style={s.heroLabel}>Your points</Text>
        <Text style={s.heroValue}>{balance}</Text>
        <Text style={s.heroSub}>{worth > 0 ? `Worth ${peso(worth)} off your next order` : `${block - (balance % block)} more points to get ${peso(value)} off`}</Text>
        <ProgressBar value={progress} height={10} color={colors.accent} track="rgba(255, 255, 255, 0.3)" label="Progress to your next reward" />
      </View>
      <Card>
        <Row label="Earn" value={`1 pt per ${peso(per)} spent`} />
        <Row label="Redeem" value={`${block} pts = ${peso(value)} off`} />
        <Muted>Points are credited once an order is completed and paid. Redeem them when you book.</Muted>
      </Card>
      <SectionTitle>History</SectionTitle>
      {entries.length === 0 ? (
        <EmptyState icon="gift-outline" title="No points yet" message="Complete your first order to start earning." />
      ) : (
        <Card>
          {entries.map((e) => (
            <View key={e.id} style={s.entry}>
              <View style={{ flex: 1 }}>
                <Text style={s.entryTitle}>{KIND_LABEL[e.kind]}{e.note ? ` · ${e.note}` : ''}</Text>
                <Muted>{formatDateTime(e.created_at)}</Muted>
              </View>
              <Text style={[s.pts, { color: e.points >= 0 ? colors.success : colors.danger }]}>{e.points > 0 ? `+${e.points}` : e.points}</Text>
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  hero: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: space.xl, gap: space.xs },
  heroLabel: { color: colors.primaryTint, fontSize: font.md, fontWeight: '600' },
  heroValue: { color: colors.white, fontSize: 44, fontWeight: '800', fontVariant: ['tabular-nums'] },
  heroSub: { color: colors.white, fontSize: font.md, marginBottom: space.sm },
  entry: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.divider },
  entryTitle: { fontSize: font.md, color: colors.text, fontWeight: '600' },
  pts: { fontSize: font.lg, fontWeight: '800' },
});
