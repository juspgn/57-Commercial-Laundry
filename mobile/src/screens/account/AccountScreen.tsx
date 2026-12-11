// Profile, saved addresses (customers), notifications and sign-out — for every role.
import { useNavigation } from '@react-navigation/native';
import { digitsOnly, formatMobile, validateMobile, type Me } from '@labahub/shared';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useDialog } from '../../components/dialogs';
import { addressLine } from '../../components/order';
import { Badge, Banner, Button, Card, Muted, Row, Screen, SectionTitle, TextField } from '../../components/ui';
import { config } from '../../config';
import { api } from '../../lib/api';
import { useAuth, useMe } from '../../lib/auth';
import { useAction, useQuery } from '../../lib/hooks';
import { colors, font, space } from '../../theme';

export function AccountScreen() {
  const nav = useNavigation();
  const me = useMe();
  const { signOut, refreshMe } = useAuth();
  const { confirm, toast } = useDialog();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(me.full_name);
  const [mobile, setMobile] = useState(me.mobile ?? '');
  const unread = useQuery(() => api.get<{ unread: number }>('/me/notifications'), [], { pollMs: 60_000 });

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
  const mobileError = mobile ? validateMobile(mobile) : null;

  return (
    <Screen>
      <Card>
        <View style={s.headerRow}>
          <Text style={s.name}>{me.full_name}</Text>
          <Badge text={me.role} bg={colors.primarySoft} fg={colors.primaryDark} />
        </View>
        {me.email ? <Muted>{me.email}</Muted> : null}
        {!editing ? (
          <>
            <Row label="Mobile" value={me.mobile ? formatMobile(me.mobile) : 'Not set'} />
            <Button title="Edit profile" small variant="secondary" icon="create-outline" onPress={() => setEditing(true)} />
          </>
        ) : (
          <>
            <TextField label="Full name" value={name} onChangeText={setName} autoComplete="name" />
            <TextField label="Mobile number" value={mobile} onChangeText={(v) => setMobile(v.replace(/[^\d\s-]/g, ''))} keyboardType="phone-pad"
              maxLength={13} error={mobileError} hint="11 digits starting with 09" />
            {save.error ? <Banner tone="danger" text={save.error.message} /> : null}
            <View style={s.actions}>
              <Button title="Cancel" variant="secondary" onPress={() => { setEditing(false); setName(me.full_name); setMobile(me.mobile ?? ''); }} style={s.flex} />
              <Button title="Save" loading={save.busy} disabled={name.trim().length < 2 || !!mobileError} onPress={() => void save.run()} style={s.flex} />
            </View>
          </>
        )}
      </Card>

      <Button
        title={`Notifications${unread.data?.unread ? ` (${unread.data.unread} new)` : ''}`}
        icon="notifications-outline"
        variant="secondary"
        onPress={() => nav.navigate('Notifications')}
      />

      {me.role === 'Customer' ? (
        <>
          <SectionTitle action={<Button title="Add" small variant="ghost" icon="add" onPress={() => nav.navigate('AddressForm')} />}>
            Saved addresses
          </SectionTitle>
          {me.addresses.length === 0 ? <Muted>No saved addresses yet. You can also add one while booking.</Muted> : null}
          {me.addresses.map((a) => (
            <Card key={a.id}>
              <View style={s.headerRow}>
                <Text style={s.label}>{a.label}</Text>
                {a.is_default ? <Badge text="Default" bg={colors.successSoft} fg={colors.success} /> : null}
              </View>
              <Text>{addressLine({ house_street: a.house_street, barangay: a.barangay, city: a.city })}</Text>
              {a.landmark ? <Muted>Landmark: {a.landmark}</Muted> : null}
              <View style={s.actions}>
                <Button small title="Edit" variant="secondary" onPress={() => nav.navigate('AddressForm', { id: a.id })} style={s.flex} />
                <Button small title="Delete" variant="danger" onPress={() => void removeAddress.run(a.id, a.label)} style={s.flex} />
              </View>
            </Card>
          ))}
          {removeAddress.error ? <Banner tone="danger" text={removeAddress.error.message} /> : null}
        </>
      ) : null}

      <Button
        title="Sign out"
        icon="log-out-outline"
        variant="danger"
        onPress={async () => {
          if (await confirm({ title: 'Sign out?', confirmText: 'Sign out' })) await signOut();
        }}
      />
      <Muted style={s.center}>LabaHub 1.0 · {config.authMode === 'demo' ? 'Demo mode' : 'Supabase'} · {config.apiUrl}</Muted>
    </Screen>
  );
}

const s = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  name: { fontSize: font.xl, fontWeight: '800', color: colors.text, flexShrink: 1 },
  label: { fontSize: font.md, fontWeight: '700', color: colors.text },
  actions: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
});
