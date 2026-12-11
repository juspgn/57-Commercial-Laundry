// Staff "New / Weigh" tab: take a walk-in order at the counter, or work through the queue of
// booked/received orders whose bill still needs weighing (oldest first). The walk-in form
// stays mounted while you look at the queue, so nothing typed is lost when switching.
import { useNavigation } from '@react-navigation/native';
import type { OrderSummary } from '@labahub/shared';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { enter, SkeletonList } from '../../components/motion';
import { OrderCard } from '../../components/order';
import { Button, EmptyState, ErrorState, Muted, Screen, Segmented } from '../../components/ui';
import type { TabParamList } from '../../navigation/types';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { api } from '../../lib/api';
import { useQuery } from '../../lib/hooks';
import { useRealtime } from '../../lib/supabase';
import { CounterForm } from './CounterScreen';

type Mode = 'new' | 'weigh';

export function DeskScreen({ route }: BottomTabScreenProps<TabParamList, 'Desk'>) {
  const nav = useNavigation();
  const [mode, setMode] = useState<Mode>(route.params?.mode ?? 'new');
  useEffect(() => {
    if (route.params?.mode) setMode(route.params.mode);
  }, [route.params?.mode]);

  const queue = useQuery(() => api.page<OrderSummary>('/orders', { status: 'Booked,Received', sort: 'oldest', limit: 50 }), [], { pollMs: 30_000 });
  useRealtime('orders', undefined, () => void queue.reload({ silent: true }));
  const toWeigh = (queue.data?.data ?? []).filter((o) => !o.bill_is_final);

  const switcher = (
    <Segmented<Mode>
      label="Counter mode"
      value={mode}
      onChange={setMode}
      options={[
        { value: 'new', label: 'New walk-in' },
        { value: 'weigh', label: queue.data ? `To weigh · ${toWeigh.length}` : 'To weigh' },
      ]}
    />
  );

  return (
    <View style={s.flex}>
      <View style={[s.flex, mode !== 'new' && s.hidden]} importantForAccessibility={mode === 'new' ? 'auto' : 'no-hide-descendants'}>
        <CounterForm header={switcher} />
      </View>
      {mode === 'weigh' ? (
        <Animated.View entering={enter} style={s.flex}>
          <Screen refreshing={queue.refreshing} onRefresh={() => void queue.reload()}>
            {switcher}
            <Muted>Booked pickups and received orders whose final bill is not confirmed yet, oldest first.</Muted>
            {queue.loading ? (
              <SkeletonList count={3} label="Loading orders to weigh" />
            ) : queue.error && !queue.data ? (
              <ErrorState error={queue.error} onRetry={() => void queue.reload()} />
            ) : toWeigh.length === 0 ? (
              <EmptyState icon="scale-outline" title="Nothing to weigh" message="New pickups and drop-offs that need weighing show up here." />
            ) : (
              toWeigh.map((o) => (
                <OrderCard key={o.id} order={o} forStaff onPress={() => nav.navigate('OrderDetail', { id: o.id })}>
                  <Button title="Weigh & confirm bill" icon="scale-outline" small onPress={() => nav.navigate('Weigh', { orderId: o.id })} />
                </OrderCard>
              ))
            )}
          </Screen>
        </Animated.View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: 'none' },
});
