// In-app notifications (always available; push is an extra channel on real devices).
import { useNavigation } from '@react-navigation/native';
import { formatDateTime, type NotificationItem } from '@labahub/shared';
import { useEffect } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SkeletonScreen } from '../../components/motion';
import { Card, EmptyState, ErrorState, Muted } from '../../components/ui';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { useQuery } from '../../lib/hooks';
import { useRealtime } from '../../lib/supabase';
import { colors, font, space } from '../../theme';

export function NotificationsScreen() {
  const nav = useNavigation();
  const me = useMe();
  const q = useQuery(() => api.get<{ unread: number; items: NotificationItem[] }>('/me/notifications'), []);
  useRealtime('notifications', `profile_id=eq.${me.id}`, () => void q.reload({ silent: true }));

  // Opening the list marks everything as read (after the first load, so unread dots still show once).
  const unread = q.data?.unread ?? 0;
  useEffect(() => {
    if (unread > 0) void api.post('/me/notifications/read', { all: true }).catch(() => undefined);
  }, [unread]);

  if (q.loading) return <SkeletonScreen count={4} lines={2} label="Loading notifications" />;
  if (!q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;

  return (
    <FlatList
      style={s.list}
      contentContainerStyle={s.content}
      data={q.data.items}
      keyExtractor={(n) => n.id}
      refreshing={q.refreshing}
      onRefresh={() => void q.reload()}
      ListEmptyComponent={<EmptyState icon="notifications-off-outline" title="No notifications yet" message="Order updates will appear here." />}
      renderItem={({ item }) => (
        <Card onPress={item.order_id ? () => nav.navigate('OrderDetail', { id: item.order_id! }) : undefined} accessibilityLabel={`${item.read_at ? '' : 'New. '}${item.title}. ${item.body}`}>
          <View style={s.row}>
            {!item.read_at ? <View style={s.dot} accessibilityLabel="New" /> : null}
            <Text style={s.title}>{item.title}</Text>
          </View>
          <Text style={s.body}>{item.body}</Text>
          <Muted>{formatDateTime(item.created_at)}</Muted>
        </Card>
      )}
    />
  );
}

const s = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.bg },
  content: { padding: space.lg, gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.cta },
  title: { fontSize: font.md, fontWeight: '700', color: colors.text, flex: 1 },
  body: { fontSize: font.md, color: colors.text },
});
