// Owner's Manage hub, customers & loyalty directory, feedback, activity (audit) log, user roles.
import { useNavigation } from '@react-navigation/native';
import {
  formatDateTime, formatMobile, peso, ROLES, type ActivityLog, type CustomerRow, type FeedbackRow, type Profile, type Role,
} from '@labahub/shared';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DEMO_PASSWORD, DemoRolePicker } from '../../components/DemoRolePicker';
import { useDialog } from '../../components/dialogs';
import { SkeletonList } from '../../components/motion';
import {
  Badge, Banner, Button, Card, Chip, EmptyState, ErrorState, MenuCard, MenuRow, Muted, Row, Screen, SectionTitle, TextField,
} from '../../components/ui';
import { api, newId, toApiError, type ApiError } from '../../lib/api';
import { useAuth, useMe } from '../../lib/auth';
import { useAction, useQuery } from '../../lib/hooks';
import { colors, font, numeric, space } from '../../theme';

function useDebounced(value: string, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value.trim()), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ---------- Manage (owner tab) ----------
export function ManageScreen() {
  const nav = useNavigation();
  const me = useMe();
  const { switchAccount } = useAuth();
  const { toast } = useDialog();
  const switchTo = useAction(async (email: string, name: string) => {
    await switchAccount(email, DEMO_PASSWORD);
    toast(`Signed in as ${name}`, 'info');
  });
  return (
    <Screen>
      <SectionTitle>Shop setup</SectionTitle>
      <MenuCard>
        <MenuRow icon="pricetags-outline" title="Services, prices & promos" sub="Rates, minimums, add-ons, promo codes" onPress={() => nav.navigate('Pricing')} />
        <MenuRow icon="cube-outline" title="Inventory & machines" sub="Supplies, restocking, washer/dryer maintenance" onPress={() => nav.navigate('Inventory')} />
      </MenuCard>

      <SectionTitle>Counter & payments</SectionTitle>
      <MenuCard>
        <MenuRow icon="add-circle-outline" title="New counter order" sub="Walk-in weighing and final bill" onPress={() => nav.navigate('Counter')} />
        <MenuRow icon="phone-portrait-outline" title="Verify e-wallet payments" sub="GCash and Maya references" onPress={() => nav.navigate('Payments')} />
      </MenuCard>

      <SectionTitle>People & records</SectionTitle>
      <MenuCard>
        <MenuRow icon="people-outline" title="Customers & loyalty" sub="Orders, spending and points" onPress={() => nav.navigate('Customers')} />
        <MenuRow icon="star-outline" title="Feedback & ratings" sub="With the staff who handled each order" onPress={() => nav.navigate('FeedbackList')} />
        <MenuRow icon="key-outline" title="Users & roles" sub="Give or remove staff access" onPress={() => nav.navigate('Users')} />
        <MenuRow icon="document-text-outline" title="Activity log" sub="Audit trail of every change" onPress={() => nav.navigate('ActivityLog')} />
      </MenuCard>

      <SectionTitle>You</SectionTitle>
      <MenuCard>
        <MenuRow icon="person-circle-outline" title="My account" sub="Profile, notifications, sign out" onPress={() => nav.navigate('Profile')} />
      </MenuCard>
      <DemoRolePicker title="Demo: switch role" currentEmail={me.email} busy={switchTo.busy} onPick={(a) => void switchTo.run(a.email, a.full_name)} />
      {switchTo.error ? <Banner tone="danger" icon="alert-circle" text={switchTo.error.message} /> : null}
    </Screen>
  );
}

// ---------- Customers ----------
export function CustomersScreen() {
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const list = useQuery(() => api.get<CustomerRow[]>('/admin/customers', { q }), [q]);
  return (
    <FlatList
      style={s.list}
      contentContainerStyle={s.content}
      data={list.data ?? []}
      keyExtractor={(c) => c.id}
      refreshing={list.refreshing}
      onRefresh={() => void list.reload()}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      ListHeaderComponent={
        <TextField label="Search customers" leftIcon="search" value={search} onChangeText={setSearch} placeholder="Name, mobile or email"
          autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
      }
      ListEmptyComponent={list.loading ? <SkeletonList count={3} label="Loading customers" /> : list.error ? <ErrorState error={list.error} onRetry={() => void list.reload()} /> : <EmptyState title="No customers found" />}
      renderItem={({ item: c }) => (
        <Card>
          <View style={s.between}>
            <Text style={s.title}>{c.full_name}</Text>
            <Badge text={`${c.points} pts`} bg={colors.accentSoft} fg={colors.accentText} />
          </View>
          <Muted>{[formatMobile(c.mobile), c.email].filter(Boolean).join(' · ')}</Muted>
          {c.address ? <Muted>{c.address}</Muted> : null}
          <Row label="Orders" value={String(c.total_orders)} />
          <Row label="Total spent" value={peso(c.total_spent)} />
          {c.last_order_at ? <Muted>Last order {formatDateTime(c.last_order_at)}</Muted> : null}
        </Card>
      )}
    />
  );
}

// ---------- Feedback ----------
export function FeedbackListScreen() {
  const nav = useNavigation();
  const list = useQuery(() => api.get<FeedbackRow[]>('/admin/feedback'), []);
  if (list.loading) return <Screen><SkeletonList count={4} lines={2} label="Loading feedback" /></Screen>;
  if (!list.data) return <ErrorState error={list.error} onRetry={() => void list.reload()} />;
  const avg = list.data.length ? list.data.reduce((a, f) => a + f.rating, 0) / list.data.length : 0;
  return (
    <FlatList
      style={s.list}
      contentContainerStyle={s.content}
      data={list.data}
      keyExtractor={(f) => f.id}
      refreshing={list.refreshing}
      onRefresh={() => void list.reload()}
      ListHeaderComponent={list.data.length ? <Banner tone="info" icon="star" text={`Average ${avg.toFixed(1)} ★ from ${list.data.length} ratings`} /> : undefined}
      ListEmptyComponent={<EmptyState icon="star-outline" title="No feedback yet" />}
      renderItem={({ item: f }) => (
        <Card onPress={() => nav.navigate('OrderDetail', { id: f.order_id })} accessibilityLabel={`${f.rating} stars from ${f.customer_name}`}>
          <View style={s.between}>
            <Text style={s.stars}>{'★'.repeat(f.rating)}<Text style={s.starsOff}>{'★'.repeat(5 - f.rating)}</Text></Text>
            <Muted>{f.claim_code}</Muted>
          </View>
          {f.comment ? <Text style={s.body}>“{f.comment}”</Text> : null}
          <Muted>{f.customer_name}{f.staff_name ? ` · handled by ${f.staff_name}` : ''} · {formatDateTime(f.created_at)}</Muted>
        </Card>
      )}
    />
  );
}

// ---------- Activity log (paged, newest first) ----------
const ENTITIES = ['all', 'order', 'payment', 'machine', 'supply', 'service', 'promo', 'profile'] as const;

export function ActivityLogScreen() {
  const [entity, setEntity] = useState<(typeof ENTITIES)[number]>('all');
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const [rows, setRows] = useState<ActivityLog[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);

  const load = useCallback(async (from: string | null) => {
    setLoading(true);
    try {
      const page = await api.page<ActivityLog>('/admin/activity-logs', { entity: entity === 'all' ? undefined : entity, q, cursor: from, limit: 40 });
      setRows((prev) => (from ? [...prev, ...page.data] : page.data));
      setCursor(page.next_cursor);
      setError(null);
    } catch (e) {
      setError(toApiError(e));
    } finally {
      setLoading(false);
    }
  }, [entity, q]);
  useEffect(() => { void load(null); }, [load]);

  return (
    <FlatList
      style={s.list}
      contentContainerStyle={s.content}
      data={rows}
      keyExtractor={(a) => String(a.id)}
      onEndReachedThreshold={0.4}
      onEndReached={() => { if (cursor && !loading) void load(cursor); }}
      refreshing={false}
      onRefresh={() => void load(null)}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      ListHeaderComponent={
        <View style={{ gap: space.sm }}>
          <TextField label="Search the log" leftIcon="search" value={search} onChangeText={setSearch} placeholder="LND-0142, Ramon, price…"
            autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {ENTITIES.map((e) => <Chip key={e} label={e === 'all' ? 'All' : e} selected={entity === e} onPress={() => setEntity(e)} />)}
          </ScrollView>
          {error ? <Banner tone="danger" text={error.message} /> : null}
        </View>
      }
      ListEmptyComponent={loading ? <SkeletonList count={4} lines={2} label="Loading activity" /> : <EmptyState icon="document-text-outline" title="No activity found" />}
      ListFooterComponent={loading && rows.length > 0 ? <ActivityIndicator color={colors.primary} style={{ margin: space.lg }} /> : undefined}
      renderItem={({ item: a }) => (
        <Card>
          <View style={s.between}>
            <Badge text={a.action} bg={colors.primarySoft} fg={colors.primaryDark} />
            <Muted>{formatDateTime(a.created_at)}</Muted>
          </View>
          <Text style={s.body}>{a.summary}</Text>
          <Muted>{a.actor_name ?? 'System'}{a.actor_role ? ` (${a.actor_role})` : ''}</Muted>
        </Card>
      )}
    />
  );
}

// ---------- Users & roles ----------
export function UsersScreen() {
  const me = useMe();
  const { confirm, toast } = useDialog();
  const [role, setRole] = useState<Role | 'All'>('All');
  const list = useQuery(() => api.get<Profile[]>('/admin/users', { role: role === 'All' ? undefined : role }), [role]);
  const change = useAction(async (u: Profile, next: Role) => {
    const ok = await confirm({
      title: `Make ${u.full_name} ${next === 'Admin' ? 'an' : 'a'} ${next}?`,
      message: next === 'Admin' ? 'Admins can change prices, inventory and other users’ roles.' : next === 'Staff' ? 'Staff can manage orders, payments and inventory.' : 'They will only see their own orders.',
      confirmText: `Make ${next}`,
      destructive: u.role === 'Admin',
    });
    if (!ok) return;
    await api.patch(`/admin/users/${u.id}/role`, { role: next }, { idempotencyKey: newId() });
    toast(`${u.full_name} is now ${next}`);
    void list.reload({ silent: true });
  });
  return (
    <FlatList
      style={s.list}
      contentContainerStyle={s.content}
      data={list.data ?? []}
      keyExtractor={(u) => u.id}
      refreshing={list.refreshing}
      onRefresh={() => void list.reload()}
      ListHeaderComponent={
        <View style={{ gap: space.sm }}>
          <View style={s.wrap}>
            {(['All', ...ROLES] as const).map((r) => <Chip key={r} label={r} selected={role === r} onPress={() => setRole(r)} />)}
          </View>
          {change.error ? <Banner tone="danger" icon="alert-circle" text={change.error.message} /> : null}
        </View>
      }
      ListEmptyComponent={list.loading ? <SkeletonList count={3} lines={2} label="Loading users" /> : <EmptyState title="No users" />}
      renderItem={({ item: u }) => (
        <Card>
          <View style={s.between}>
            <Text style={s.title}>{u.full_name}{u.id === me.id ? ' (you)' : ''}</Text>
            <Badge text={u.role} bg={colors.primarySoft} fg={colors.primaryDark} />
          </View>
          <Muted>{[u.email, formatMobile(u.mobile)].filter(Boolean).join(' · ')}</Muted>
          {u.id !== me.id ? (
            <View style={s.wrap}>
              {ROLES.filter((r) => r !== u.role).map((r) => (
                <Button key={r} small variant="secondary" title={`Make ${r}`} onPress={() => void change.run(u, r)} />
              ))}
            </View>
          ) : <Muted>You cannot change your own role.</Muted>}
        </Card>
      )}
    />
  );
}

const s = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.bg },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl * 2 },
  title: { fontSize: font.md, fontWeight: '700', color: colors.text, flexShrink: 1 },
  body: { fontSize: font.md, color: colors.text },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  stars: { fontSize: font.lg, color: colors.warning, ...numeric },
  starsOff: { color: colors.border },
});
