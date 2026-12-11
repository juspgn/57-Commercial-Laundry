// Account tab (customers) and "My account" (staff/admin): profile, loyalty points, orders to
// rate, past orders, saved addresses, notifications, the demo role switcher and sign out.
import { useNavigation } from '@react-navigation/native';
import { digitsOnly, formatMobile, peso, validateMobile, type Me, type OrderSummary } from '@labahub/shared';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { DEMO_PASSWORD, DemoRolePicker } from '../../components/DemoRolePicker';
import { useDialog } from '../../components/dialogs';
import { enter, layout, leave, PressableScale, ProgressBar } from '../../components/motion';
import { addressLine } from '../../components/order';
import {
  Badge, Banner, Button, Card, FormScreen, Icon, InputField, MenuCard, MenuRow, Muted, PrimaryButton, Row, SectionTitle, useInputChain,
} from '../../components/ui';
import { config } from '../../config';
import { api } from '../../lib/api';
import { useAuth, useMe } from '../../lib/auth';
import { useCatalog } from '../../lib/catalog';
import { useAction, useQuery } from '../../lib/hooks';
import { colors, font, numeric, radius, space } from '../../theme';

export function AccountScreen() {
  const nav = useNavigation();
  const me = useMe();
  const { signOut, refreshMe, switchAccount } = useAuth();
  const { confirm, toast } = useDialog();
  const isCustomer = me.role === 'Customer';
  const settings = useCatalog().data?.settings;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(me.full_name);
  const [mobile, setMobile] = useState(me.mobile ?? '');
  const unread = useQuery(() => api.get<{ unread: number }>('/me/notifications'), [], { pollMs: 60_000 });
  const completed = useQuery(() => api.page<OrderSummary>('/orders', { status: 'Completed', limit: 10 }), [], { enabled: isCustomer });
  const toRate = (completed.data?.data ?? []).filter((o) => o.rating === null).slice(0, 3);

  const save = useAction(async () => {
    await api.patch<Me>('/me', { full_name: name.trim(), mobile: digitsOnly(mobile) || undefined });
    await refreshMe();
    setEditing(false);
    toast('Profile saved');
  });
  const removeAddress = useAction(async (id: string, label: string) => {
    const ok = await confirm({ title: `Delete "${label}"?`, message: 'Past orders keep their delivery address.', confirmText: 'Delete', destructive: true });
    if (!ok) return;
    await api.del(`/me/addresses/${id}`, { retries: 0 });
    await refreshMe();
    toast('Address deleted', 'info');
  });
  const switchTo = useAction(async (email: string, label: string) => {
    await switchAccount(email, DEMO_PASSWORD);
    toast(`Signed in as ${label}`, 'info');
  });

  const mobileError = mobile ? validateMobile(mobile) : null;
  const canSave = name.trim().length >= 2 && !mobileError;
  const cancelEdit = () => { setEditing(false); setName(me.full_name); setMobile(me.mobile ?? ''); save.setError(null); };
  const chain = useInputChain(() => { if (canSave) void save.run(); });

  const block = settings?.redeem_block_points ?? 100;
  const blockValue = settings?.redeem_block_value ?? 50;
  const worth = Math.floor(me.points_balance / block) * blockValue;
  const toNext = block - (me.points_balance % block);

  const footer = editing ? (
    <>
      <Button title="Cancel" variant="secondary" onPress={cancelEdit} style={s.flex} />
      <PrimaryButton title="Save profile" loading={save.busy} disabled={!canSave} onPress={() => void save.run()} style={s.flex} />
    </>
  ) : undefined;

  return (
    <FormScreen footer={footer} refreshing={completed.refreshing} onRefresh={() => { void refreshMe(); void completed.reload(); void unread.reload({ silent: true }); }}>
      <Card>
        <View style={s.headerRow}>
          <View style={s.avatar}><Text style={s.avatarText}>{me.full_name.trim().charAt(0).toUpperCase()}</Text></View>
          <View style={s.flex}>
            <Text style={s.name}>{me.full_name}</Text>
            {me.email ? <Muted>{me.email}</Muted> : null}
          </View>
          <Badge text={me.role === 'Admin' ? 'Owner' : me.role} bg={colors.primarySoft} fg={colors.primaryDark} />
        </View>
        {!editing ? (
          <Animated.View entering={enter} layout={layout} style={s.gap}>
            <Row label="Mobile" value={me.mobile ? formatMobile(me.mobile) : 'Not set'} />
            <Button title="Edit profile" small variant="secondary" icon="create-outline" onPress={() => setEditing(true)} />
          </Animated.View>
        ) : (
          <Animated.View entering={enter} layout={layout} style={s.gap}>
            <InputField {...chain(0)} label="Full name" value={name} onChangeText={setName} autoComplete="name" autoCapitalize="words" />
            <InputField {...chain(1, 'done')} label="Mobile number" value={mobile} onChangeText={(v) => setMobile(v.replace(/[^\d\s-]/g, ''))}
              keyboardType="phone-pad" maxLength={13} error={mobileError} hint="11 digits starting with 09" />
            {save.error ? <Banner tone="danger" text={save.error.message} /> : null}
          </Animated.View>
        )}
      </Card>

      {isCustomer ? (
        <PressableScale onPress={() => nav.navigate('Rewards')} scaleTo={0.98} accessibilityRole="button"
          accessibilityLabel={`${me.points_balance} points, worth ${peso(worth)} off. Open points and rewards`} style={s.points}>
          <View style={s.pointsTop}>
            <View style={s.flex}>
              <Text style={s.pointsLabel}>Loyalty points</Text>
              <Text style={s.pointsValue}>{me.points_balance}</Text>
            </View>
            <Icon name="gift" size={28} color={colors.white} />
          </View>
          <Text style={s.pointsSub}>
            {worth > 0 ? `Worth ${peso(worth)} off your next booking` : `${toNext} more points to get ${peso(blockValue)} off`}
          </Text>
          <ProgressBar value={(me.points_balance % block) / block} color={colors.accent} track="rgba(255, 255, 255, 0.3)" label="Progress to your next reward" />
          <Text style={s.pointsHint}>1 pt per {peso(settings?.peso_per_point ?? 50)} on completed orders · tap for history</Text>
        </PressableScale>
      ) : null}

      {isCustomer && toRate.length > 0 ? (
        <Animated.View entering={enter} exiting={leave} layout={layout} style={s.gap}>
          <SectionTitle>Rate your laundry</SectionTitle>
          {toRate.map((o) => (
            <Card key={o.id} style={s.rateCard}>
              <View style={s.flex}>
                <Text style={s.menuTitle}>{o.claim_code}</Text>
                <Muted>{o.summary}</Muted>
              </View>
              <Button small icon="star" title="Rate" onPress={() => nav.navigate('Feedback', { orderId: o.id, claimCode: o.claim_code })} />
            </Card>
          ))}
        </Animated.View>
      ) : null}

      <MenuCard>
        {isCustomer ? <MenuRow icon="time-outline" title="Past orders" sub="Completed and cancelled orders" onPress={() => nav.navigate('OrderHistory')} /> : null}
        <MenuRow icon="notifications-outline" title="Notifications" sub="Order updates and payment results" badge={unread.data?.unread}
          onPress={() => nav.navigate('Notifications')} />
        {isCustomer ? <MenuRow icon="gift-outline" title="Points & rewards" sub="Your points history" onPress={() => nav.navigate('Rewards')} /> : null}
      </MenuCard>

      {isCustomer ? (
        <>
          <SectionTitle action={<Button title="Add" small variant="ghost" icon="add" onPress={() => nav.navigate('AddressForm')} />}>
            Saved addresses
          </SectionTitle>
          {me.addresses.length === 0 ? <Muted>No saved addresses yet. You can also add one while booking.</Muted> : null}
          {me.addresses.map((a) => (
            <Animated.View key={a.id} entering={enter} exiting={leave} layout={layout}>
              <Card>
                <View style={s.headerRow}>
                  <Text style={s.menuTitle}>{a.label}</Text>
                  {a.is_default ? <Badge text="Default" bg={colors.successSoft} fg={colors.success} /> : null}
                </View>
                <Text style={s.body}>{addressLine({ house_street: a.house_street, barangay: a.barangay, city: a.city })}</Text>
                {a.landmark ? <Muted>Landmark: {a.landmark}</Muted> : null}
                <View style={s.actions}>
                  <Button small title="Edit" icon="create-outline" variant="secondary" onPress={() => nav.navigate('AddressForm', { id: a.id })} style={s.flex} />
                  <Button small title="Delete" icon="trash-outline" variant="danger" onPress={() => void removeAddress.run(a.id, a.label)} style={s.flex} />
                </View>
              </Card>
            </Animated.View>
          ))}
          {removeAddress.error ? <Banner tone="danger" text={removeAddress.error.message} /> : null}
        </>
      ) : null}

      <DemoRolePicker
        title="Demo: switch role"
        currentEmail={me.email}
        busy={switchTo.busy}
        onPick={(a) => void switchTo.run(a.email, a.full_name)}
      />
      {switchTo.error ? <Banner tone="danger" icon="alert-circle" text={switchTo.error.message} /> : null}

      <Button
        title="Sign out"
        icon="log-out-outline"
        variant="danger"
        onPress={async () => {
          if (await confirm({ title: 'Sign out?', confirmText: 'Sign out' })) await signOut();
        }}
      />
      <Muted style={s.center}>57 Commercial Laundry 1.0 · {config.authMode === 'demo' ? 'Demo mode' : 'Online'}</Muted>
    </FormScreen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: space.md },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.white, fontSize: font.xl, fontWeight: '800' },
  name: { fontSize: font.xl, fontWeight: '800', color: colors.text },
  body: { fontSize: font.md, color: colors.text },
  points: { backgroundColor: colors.primary, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  pointsTop: { flexDirection: 'row', alignItems: 'center' },
  pointsLabel: { color: colors.primaryTint, fontSize: font.sm, fontWeight: '700' },
  pointsValue: { color: colors.white, fontSize: 36, fontWeight: '800', ...numeric },
  pointsSub: { color: colors.white, fontSize: font.md, fontWeight: '600' },
  pointsHint: { color: colors.primaryTint, fontSize: font.xs },
  rateCard: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  menuTitle: { fontSize: font.md, fontWeight: '700', color: colors.text },
  actions: { flexDirection: 'row', gap: space.sm },
  center: { textAlign: 'center' },
});
