// Customer's past orders (completed and cancelled), newest first, loaded page by page.
// Completed orders without a rating get a "Rate" button (1–5 stars + comment).
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { OrderSummary } from '@labahub/shared';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SkeletonList } from '../../components/motion';
import { OrderCard } from '../../components/order';
import { Banner, Button, EmptyState } from '../../components/ui';
import { api, toApiError, type ApiError } from '../../lib/api';
import { colors, font, space } from '../../theme';

export function Stars({ rating }: { rating: number }) {
  return (
    <Text style={s.stars} accessibilityLabel={`You rated ${rating} out of 5 stars`}>
      {'★'.repeat(rating)}<Text style={s.starsOff}>{'★'.repeat(5 - rating)}</Text>
    </Text>
  );
}

export function OrderHistoryScreen() {
  const nav = useNavigation();
  const [rows, setRows] = useState<OrderSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const loadingRef = useRef(false);

  const load = useCallback(async (from: string | null, mode: 'first' | 'more' | 'refresh' = 'first') => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    try {
      const page = await api.page<OrderSummary>('/orders', { status: 'Completed,Cancelled', limit: 20, cursor: from });
      setRows((prev) => (from ? [...prev, ...page.data] : page.data));
      setCursor(page.next_cursor);
      setError(null);
    } catch (e) {
      setError(toApiError(e));
    } finally {
      loadingRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);
  // Reload when coming back from the rating screen so the new stars show.
  useFocusEffect(useCallback(() => { void load(null, rows.length ? 'refresh' : 'first'); }, [load])); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && rows.length === 0) {
    return <View style={s.list}><View style={s.content}><SkeletonList count={4} label="Loading past orders" /></View></View>;
  }

  return (
    <FlatList
      style={s.list}
      contentContainerStyle={s.content}
      data={rows}
      keyExtractor={(o) => o.id}
      refreshing={refreshing}
      onRefresh={() => void load(null, 'refresh')}
      onEndReachedThreshold={0.4}
      onEndReached={() => { if (cursor) void load(cursor, 'more'); }}
      ListHeaderComponent={error ? <Banner tone="danger" icon="alert-circle" text={error.message} /> : undefined}
      ListEmptyComponent={<EmptyState icon="time-outline" title="No past orders yet" message="Finished and cancelled orders show up here." />}
      ListFooterComponent={loading && rows.length > 0 ? <ActivityIndicator color={colors.primary} style={s.more} /> : undefined}
      renderItem={({ item: o }) => (
        <OrderCard order={o} onPress={() => nav.navigate('OrderDetail', { id: o.id })}>
          {o.status === 'Completed' ? (
            o.rating ? (
              <View style={s.rated}><Stars rating={o.rating} /><Text style={s.ratedText}>Thanks for rating!</Text></View>
            ) : (
              <Button small variant="secondary" icon="star-outline" title="Rate this order"
                onPress={() => nav.navigate('Feedback', { orderId: o.id, claimCode: o.claim_code })} />
            )
          ) : null}
        </OrderCard>
      )}
    />
  );
}

const s = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.bg },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl + space.lg },
  more: { margin: space.lg },
  stars: { fontSize: font.lg, color: colors.warning, letterSpacing: 1 },
  starsOff: { color: colors.border },
  rated: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  ratedText: { fontSize: font.sm, color: colors.textMuted },
});
