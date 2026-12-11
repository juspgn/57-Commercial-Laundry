// Admin: add or edit a service/add-on, its price and minimum. Price changes ask first and are
// written to the activity log; they apply to new orders only.
import { hasAtMostDecimals, peso, type Service, type ServiceUnit } from '@labahub/shared';
import { useState } from 'react';
import Animated from 'react-native-reanimated';
import { useDialog } from '../../components/dialogs';
import { enter, layout, leave, SkeletonList } from '../../components/motion';
import { parseQty } from '../../components/ServicePicker';
import {
  Banner, Button, Card, ErrorState, FormScreen, InputField, Muted, PrimaryButton, Screen, Segmented, useInputChain,
} from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api, newId } from '../../lib/api';
import { invalidateCatalog } from '../../lib/catalog';
import { useAction, useQuery } from '../../lib/hooks';

export function ServiceFormScreen({ route, navigation }: RootScreenProps<'ServiceForm'>) {
  const id = route.params?.id;
  const q = useQuery(() => api.get<Service[]>('/admin/services', { all: true }), [], { enabled: !!id });
  const existing = q.data?.find((x) => x.id === id);
  if (id && q.loading) return <Screen><SkeletonList count={1} lines={5} label="Loading service" /></Screen>;
  if (id && !existing) return <ErrorState error={q.error} onRetry={() => void q.reload()} />;
  return <ServiceForm key={existing?.id ?? 'new'} existing={existing} onDone={() => navigation.goBack()} />;
}

function ServiceForm({ existing, onDone }: { existing?: Service; onDone: () => void }) {
  const { confirm, toast } = useDialog();
  const [name, setName] = useState(existing?.name ?? '');
  const [kind, setKind] = useState<'service' | 'addon'>(existing?.kind ?? 'service');
  const [unit, setUnit] = useState<ServiceUnit>(existing?.unit ?? 'kg');
  const [price, setPrice] = useState(existing ? existing.price.toFixed(2) : '');
  const [minQty, setMinQty] = useState(existing ? String(existing.min_qty) : '0');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [touched, setTouched] = useState(false);
  const p = parseQty(price);
  const m = parseQty(minQty);
  const effectiveUnit: ServiceUnit = kind === 'addon' ? 'order' : unit === 'order' ? 'kg' : unit;
  const errors = {
    name: name.trim().length < 2 ? 'Enter the service name' : null,
    price: p === null || p <= 0 ? 'Enter a price above ₱0' : !hasAtMostDecimals(p, 2) ? 'Use at most 2 decimals' : null,
    min: kind === 'service' && (m === null || m < 0 || m > 100) ? 'Enter 0 to 100' : null,
  };
  const valid = !errors.name && !errors.price && !errors.min;

  const save = useAction(async () => {
    if (existing && p !== existing.price) {
      const ok = await confirm({
        title: `Change price to ${peso(p)}?`,
        message: `${existing.name}: ${peso(existing.price)} → ${peso(p)}. Applies to new orders only; the change is recorded in the activity log.`,
        confirmText: 'Change price',
      });
      if (!ok) return;
    }
    const body = {
      name: name.trim(), unit: effectiveUnit, price: p, min_qty: kind === 'addon' ? 0 : m ?? 0,
      description: description.trim() || undefined, ...(existing ? {} : { kind }),
    };
    if (existing) await api.patch(`/services/${existing.id}`, body, { idempotencyKey: newId() });
    else await api.post('/services', body, { idempotencyKey: newId() });
    invalidateCatalog();
    toast(existing ? 'Service updated' : 'Service added');
    onDone();
  });
  const remove = useAction(async () => {
    if (!existing) return;
    if (!(await confirm({ title: `Hide ${existing.name}?`, message: 'Customers can no longer choose it. Past orders are not affected.', confirmText: 'Hide', destructive: true }))) return;
    await api.del(`/services/${existing.id}`, { idempotencyKey: newId() });
    invalidateCatalog();
    toast('Service hidden', 'info');
    onDone();
  });
  const submit = () => { setTouched(true); if (valid) void save.run(); };
  const chain = useInputChain(submit);

  return (
    <FormScreen footer={<PrimaryButton title={existing ? 'Save changes' : 'Add service'} icon="checkmark" loading={save.busy} onPress={submit} style={{ flex: 1 }} />}>
      <Card>
        <InputField {...chain(0)} label="Name" value={name} onChangeText={setName} error={touched ? errors.name : null} placeholder="Wash-Dry-Fold" autoCapitalize="words" />
        {!existing ? (
          <Segmented label="Type" value={kind} onChange={setKind} options={[{ value: 'service', label: 'Service' }, { value: 'addon', label: 'Add-on (per order)' }]} />
        ) : null}
        {kind === 'service' ? (
          <Animated.View entering={enter} exiting={leave} layout={layout}>
            <Segmented label="Priced per" value={effectiveUnit} onChange={setUnit}
              options={[{ value: 'kg', label: 'kg' }, { value: 'pc', label: 'piece' }, { value: 'pair', label: 'pair' }]} />
          </Animated.View>
        ) : <Muted>Add-ons are charged once per order.</Muted>}
        <InputField {...chain(1)} label="Price (₱)" value={price} onChangeText={(v) => setPrice(v.replace(/[^\d.,]/g, ''))} keyboardType="decimal-pad"
          error={touched ? errors.price : null} selectTextOnFocus />
        {kind === 'service' ? (
          <Animated.View entering={enter} exiting={leave} layout={layout}>
            <InputField {...chain(2)} label={`Minimum (${effectiveUnit})`} value={minQty} onChangeText={(v) => setMinQty(v.replace(/[^\d.,]/g, ''))}
              keyboardType="decimal-pad" error={touched ? errors.min : null} hint="Bills at least this much, e.g. 5 kg minimum" selectTextOnFocus />
          </Animated.View>
        ) : null}
        <InputField {...chain(3, 'done')} label="Description (optional)" value={description} onChangeText={setDescription} maxLength={200} />
        {save.error ? <Banner tone="danger" icon="alert-circle" text={save.error.message} /> : null}
      </Card>
      {existing?.is_active ? <Button title="Hide from customers" icon="eye-off-outline" variant="danger" loading={remove.busy} onPress={() => void remove.run()} /> : null}
      {remove.error ? <Banner tone="danger" text={remove.error.message} /> : null}
    </FormScreen>
  );
}
