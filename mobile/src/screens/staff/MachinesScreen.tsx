// Machines (W1–W4 washers, D1–D3 dryers: assigned/freed automatically by status changes) and
// supplies (deducted per ~7 kg load when washing starts; low stock = stock ≤ reorder level).
import { useNavigation } from '@react-navigation/native';
import { hasAtMostDecimals, type Machine, type Supply } from '@labahub/shared';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDialog } from '../../components/dialogs';
import { parseQty } from '../../components/ServicePicker';
import { Badge, Banner, Button, Card, ErrorState, LoadingState, Muted, Screen, SectionTitle, Segmented, TextField } from '../../components/ui';
import { api, newId } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { useAction, useQuery } from '../../lib/hooks';
import { useRealtime } from '../../lib/supabase';
import { colors, font, radius, space } from '../../theme';

const MACHINE_COLORS = {
  Available: { bg: colors.successSoft, fg: colors.success, icon: '●' },
  'In Use': { bg: colors.infoSoft, fg: colors.info, icon: '⟳' },
  Maintenance: { bg: colors.warningSoft, fg: colors.warning, icon: '🔧' },
} as const;

const fmt = (n: number) => String(Number(n.toFixed(3)));

export function MachinesScreen() {
  const nav = useNavigation();
  const me = useMe();
  const isAdmin = me.role === 'Admin';
  const { confirm, toast } = useDialog();
  const [tab, setTab] = useState<'machines' | 'supplies'>('machines');
  const machines = useQuery(() => api.get<Machine[]>('/machines'), [], { pollMs: 15_000 });
  const supplies = useQuery(() => api.get<Supply[]>('/supplies'), [], { pollMs: 60_000 });
  useRealtime('machines', undefined, () => void machines.reload({ silent: true }));
  const [restocking, setRestocking] = useState<Supply | null>(null);

  const toggle = useAction(async (m: Machine) => {
    const next = m.status === 'Maintenance' ? 'Available' : 'Maintenance';
    const ok = await confirm({
      title: `${m.code}: set to ${next}?`,
      message: next === 'Maintenance' ? 'It will not be auto-assigned to new loads until set back to Available.' : 'It can be assigned to new loads again.',
      confirmText: `Set ${next}`,
    });
    if (!ok) return;
    await api.patch(`/machines/${m.id}/status`, { status: next }, { idempotencyKey: newId() });
    toast(`${m.code} is now ${next}`);
    void machines.reload({ silent: true });
  });

  const lowCount = (supplies.data ?? []).filter((x) => x.is_low_stock).length;
  return (
    <Screen refreshing={machines.refreshing || supplies.refreshing} onRefresh={() => { void machines.reload(); void supplies.reload(); }}>
      <Segmented label="Show" value={tab} onChange={setTab} options={[
        { value: 'machines', label: 'Machines' },
        { value: 'supplies', label: lowCount ? `Supplies · ${lowCount} low` : 'Supplies' },
      ]} />
      {toggle.error ? <Banner tone="danger" icon="alert-circle" text={toggle.error.message} /> : null}

      {tab === 'machines' ? (
        machines.loading ? <LoadingState /> : !machines.data ? <ErrorState error={machines.error} onRetry={() => void machines.reload()} /> : (
          (['Washer', 'Dryer'] as const).map((type) => (
            <View key={type} style={{ gap: space.sm }}>
              <SectionTitle>{type}s</SectionTitle>
              <View style={s.grid}>
                {machines.data!.filter((m) => m.type === type).map((m) => {
                  const c = MACHINE_COLORS[m.status];
                  return (
                    <Pressable
                      key={m.id}
                      onPress={() => (m.current_order_id ? nav.navigate('OrderDetail', { id: m.current_order_id }) : isAdmin ? void toggle.run(m) : undefined)}
                      accessibilityRole="button"
                      accessibilityLabel={`${type} ${m.code}, ${m.status}${m.claim_code ? `, order ${m.claim_code}` : ''}`}
                      style={[s.machine, { borderColor: c.fg }]}
                    >
                      <Text style={s.machineCode}>{m.code}</Text>
                      <Badge text={m.status} bg={c.bg} fg={c.fg} icon={c.icon} />
                      <Muted>{m.claim_code ?? `${m.capacity_kg} kg`}</Muted>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))
        )
      ) : supplies.loading ? <LoadingState /> : !supplies.data ? <ErrorState error={supplies.error} onRetry={() => void supplies.reload()} /> : (
        <>
          {isAdmin ? <Button title="Add supply item" icon="add" variant="secondary" onPress={() => nav.navigate('SupplyForm')} /> : null}
          {supplies.data.map((x) => (
            <Card key={x.id} style={x.is_low_stock ? s.low : undefined}>
              <View style={s.row}>
                <Text style={s.name}>{x.name}</Text>
                {x.is_low_stock ? <Badge text="Low stock" bg={colors.dangerSoft} fg={colors.danger} icon="!" /> : <Badge text="OK" bg={colors.successSoft} fg={colors.success} icon="✓" />}
              </View>
              <Text style={[s.stock, x.is_low_stock && { color: colors.danger }]}>{fmt(x.stock)} {x.unit}</Text>
              <Muted>
                Reorder at {fmt(x.reorder_level)} {x.unit} ·{' '}
                {x.use_per_load > 0 ? `uses ${fmt(x.use_per_load)} ${x.unit} per load` : 'not deducted per load'}
              </Muted>
              <View style={s.row}>
                <Button small title="Restock" icon="add-circle-outline" onPress={() => setRestocking(x)} style={s.flex} />
                {isAdmin ? <Button small title="Edit" variant="secondary" onPress={() => nav.navigate('SupplyForm', { id: x.id })} style={s.flex} /> : null}
              </View>
            </Card>
          ))}
        </>
      )}
      <RestockModal supply={restocking} onClose={() => setRestocking(null)} onDone={(msg) => { setRestocking(null); toast(msg); void supplies.reload({ silent: true }); }} />
    </Screen>
  );
}

function RestockModal({ supply, onClose, onDone }: { supply: Supply | null; onClose: () => void; onDone: (msg: string) => void }) {
  const insets = useSafeAreaInsets();
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const n = parseQty(qty);
  const error = qty && (n === null || n <= 0 || !hasAtMostDecimals(n, 3)) ? 'Enter a quantity above 0 (up to 3 decimals)' : null;
  const save = useAction(async () => {
    if (!supply || n === null) return;
    await api.post(`/supplies/${supply.id}/restock`, { qty: n, note: note.trim() || undefined }, { idempotencyKey: newId() });
    setQty('');
    setNote('');
    onDone(`${supply.name}: +${fmt(n)} ${supply.unit}`);
  });
  return (
    <Modal visible={!!supply} transparent animationType="slide" onRequestClose={onClose}>
      {/* the decimal-pad keyboard must not cover the sheet; the home indicator must not either */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.backdrop}>
        <View style={[s.sheet, { paddingBottom: space.xl + insets.bottom }]} accessibilityViewIsModal>
          <Text style={s.sheetTitle} accessibilityRole="header">Restock {supply?.name}</Text>
          <Muted>Current stock: {supply ? `${fmt(supply.stock)} ${supply.unit}` : ''}</Muted>
          <TextField label={`Quantity added (${supply?.unit ?? ''})`} value={qty} onChangeText={(v) => setQty(v.replace(/[^\d.,]/g, ''))}
            keyboardType="decimal-pad" error={error} autoFocus maxLength={9} />
          <TextField label="Note (optional)" value={note} onChangeText={setNote} placeholder="Supplier, receipt no." maxLength={200} />
          {save.error ? <Banner tone="danger" text={save.error.message} /> : null}
          <View style={s.row}>
            <Button title="Cancel" variant="secondary" onPress={onClose} style={s.flex} />
            <Button title="Add stock" loading={save.busy} disabled={!n || !!error} onPress={() => void save.run()} style={s.flex} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  machine: {
    flexBasis: '46%', flexGrow: 1, minHeight: 104, backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 2,
    padding: space.md, gap: space.xs,
  },
  machineCode: { fontSize: font.xxl, fontWeight: '800', color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  name: { fontSize: font.md, fontWeight: '700', color: colors.text, flex: 1 },
  stock: { fontSize: font.xl, fontWeight: '800', color: colors.text },
  low: { borderWidth: 2, borderColor: colors.danger },
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space.xl, gap: space.md },
  sheetTitle: { fontSize: font.xl, fontWeight: '700', color: colors.text },
});
