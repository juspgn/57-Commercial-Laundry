// Admin: add or edit a supply item. Changing the stock here records an "adjustment"
// transaction with the note, so every stock change stays traceable.
import { SUPPLY_UNITS, type Supply, type SupplyUnit } from '@labahub/shared';
import { useState } from 'react';
import Animated from 'react-native-reanimated';
import { useDialog } from '../../components/dialogs';
import { enter, layout, leave, SkeletonList } from '../../components/motion';
import { parseQty } from '../../components/ServicePicker';
import { Banner, Button, Card, ErrorState, FormScreen, InputField, PrimaryButton, Screen, Segmented, useInputChain } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api, newId } from '../../lib/api';
import { useAction, useQuery } from '../../lib/hooks';

export function SupplyFormScreen({ route, navigation }: RootScreenProps<'SupplyForm'>) {
  const id = route.params?.id;
  const q = useQuery(() => api.get<Supply[]>('/supplies'), [], { enabled: !!id });
  const existing = q.data?.find((x) => x.id === id);
  if (id && q.loading) return <Screen><SkeletonList count={1} lines={5} label="Loading supply item" /></Screen>;
  if (id && !existing) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  return <SupplyForm key={existing?.id ?? 'new'} existing={existing} onDone={() => navigation.goBack()} />;
}

function SupplyForm({ existing, onDone }: { existing?: Supply; onDone: () => void }) {
  const { confirm, toast } = useDialog();
  const [name, setName] = useState(existing?.name ?? '');
  const [unit, setUnit] = useState<SupplyUnit>(existing?.unit ?? 'pcs');
  const [stock, setStock] = useState(existing ? String(existing.stock) : '');
  const [reorder, setReorder] = useState(existing ? String(existing.reorder_level) : '');
  const [perLoad, setPerLoad] = useState(existing ? String(existing.use_per_load) : '0');
  const [cost, setCost] = useState(existing ? String(existing.cost_per_unit) : '0');
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  const nums = { stock: parseQty(stock), reorder: parseQty(reorder), perLoad: parseQty(perLoad), cost: parseQty(cost) };
  const bad = (n: number | null) => (n === null || n < 0 ? 'Enter 0 or more' : null);
  const errors = { name: name.trim().length < 2 ? 'Enter the item name' : null, stock: bad(nums.stock), reorder: bad(nums.reorder), perLoad: bad(nums.perLoad), cost: bad(nums.cost) };
  const valid = Object.values(errors).every((e) => !e);
  const stockChanged = !!existing && nums.stock !== existing.stock;

  const save = useAction(async () => {
    const body = {
      name: name.trim(), unit, stock: nums.stock, reorder_level: nums.reorder, use_per_load: nums.perLoad, cost_per_unit: nums.cost,
      ...(existing && note.trim() ? { note: note.trim() } : {}),
    };
    if (existing) await api.patch(`/supplies/${existing.id}`, body, { idempotencyKey: newId() });
    else await api.post('/supplies', body, { idempotencyKey: newId() });
    toast(existing ? 'Supply updated' : 'Supply added');
    onDone();
  });
  const remove = useAction(async () => {
    if (!existing) return;
    if (!(await confirm({ title: `Remove ${existing.name}?`, message: 'It will no longer be deducted or listed. Its history is kept.', confirmText: 'Remove', destructive: true }))) return;
    await api.del(`/supplies/${existing.id}`, { idempotencyKey: newId() });
    toast('Supply removed', 'info');
    onDone();
  });
  const submit = () => { setTouched(true); if (valid) void save.run(); };
  const chain = useInputChain(submit);

  const t = (k: keyof typeof errors) => (touched ? errors[k] : null);
  return (
    <FormScreen footer={<PrimaryButton title={existing ? 'Save changes' : 'Add item'} icon="checkmark" loading={save.busy} onPress={submit} style={{ flex: 1 }} />}>
      <Card>
        <InputField {...chain(0)} label="Item name" value={name} onChangeText={setName} error={t('name')} placeholder="Liquid detergent" autoCapitalize="words" />
        <Segmented label="Unit" value={unit} onChange={setUnit} options={SUPPLY_UNITS.map((u) => ({ value: u, label: u }))} />
        <InputField {...chain(1)} label={`Stock on hand (${unit})`} value={stock} onChangeText={setStock} keyboardType="decimal-pad" error={t('stock')} selectTextOnFocus />
        {stockChanged ? (
          <Animated.View entering={enter} exiting={leave} layout={layout}>
            <InputField {...chain(2)} label="Reason for stock change" value={note} onChangeText={setNote} placeholder="Physical count, spillage…" />
          </Animated.View>
        ) : null}
        <InputField {...chain(3)} label={`Reorder level (${unit})`} value={reorder} onChangeText={setReorder} keyboardType="decimal-pad" error={t('reorder')}
          hint="Shown as low stock when stock is at or below this" selectTextOnFocus />
        <InputField {...chain(4)} label={`Used per load (${unit})`} value={perLoad} onChangeText={setPerLoad} keyboardType="decimal-pad" error={t('perLoad')}
          hint="Deducted for each ~7 kg washer load. Use 0 if not used per load." selectTextOnFocus />
        <InputField {...chain(5, 'done')} label="Cost per unit (₱)" value={cost} onChangeText={setCost} keyboardType="decimal-pad" error={t('cost')} selectTextOnFocus />
        {save.error ? <Banner tone="danger" icon="alert-circle" text={save.error.message} /> : null}
      </Card>
      {existing ? <Button title="Remove item" icon="trash-outline" variant="danger" loading={remove.busy} onPress={() => void remove.run()} /> : null}
      {remove.error ? <Banner tone="danger" text={remove.error.message} /> : null}
    </FormScreen>
  );
}
