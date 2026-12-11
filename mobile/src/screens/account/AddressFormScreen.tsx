// Add or edit a saved address: house/unit & street, barangay, city, optional landmark.
// Next → Next → … → Done saves; the Save button stays above the keyboard.
import type { Address } from '@labahub/shared';
import { useState } from 'react';
import { useDialog } from '../../components/dialogs';
import { Banner, Card, Checkbox, FormScreen, InputField, PrimaryButton, useInputChain } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useAuth, useMe } from '../../lib/auth';
import { useAction } from '../../lib/hooks';

export function AddressFormScreen({ route, navigation }: RootScreenProps<'AddressForm'>) {
  const me = useMe();
  const { refreshMe } = useAuth();
  const { toast } = useDialog();
  const existing = me.addresses.find((a) => a.id === route.params?.id);
  const [form, setForm] = useState({
    label: existing?.label ?? 'Home',
    house_street: existing?.house_street ?? '',
    barangay: existing?.barangay ?? '',
    city: existing?.city ?? '',
    landmark: existing?.landmark ?? '',
    is_default: existing?.is_default ?? me.addresses.length === 0,
  });
  const [touched, setTouched] = useState(false);
  const errors = {
    label: form.label.trim().length < 1 ? 'Give this address a name' : null,
    house_street: form.house_street.trim().length < 3 ? 'Enter the house/unit no. and street' : null,
    barangay: form.barangay.trim().length < 2 ? 'Enter the barangay' : null,
    city: form.city.trim().length < 2 ? 'Enter the city or municipality' : null,
  };
  const valid = !errors.label && !errors.house_street && !errors.barangay && !errors.city;
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const save = useAction(async () => {
    const body = { ...form, label: form.label.trim(), landmark: form.landmark.trim() || null };
    if (existing) await api.patch<Address>(`/me/addresses/${existing.id}`, body, { retries: 0 });
    else await api.post<Address>('/me/addresses', body, { retries: 0 });
    await refreshMe();
    toast('Address saved');
    navigation.goBack();
  });
  const submit = () => { setTouched(true); if (valid) void save.run(); };
  const chain = useInputChain(submit);

  return (
    <FormScreen footer={<PrimaryButton title="Save address" icon="checkmark" loading={save.busy} onPress={submit} style={{ flex: 1 }} />}>
      <Card>
        <InputField {...chain(0)} label="Label" value={form.label} onChangeText={set('label')} placeholder="Home, Office…" maxLength={30}
          error={touched ? errors.label : null} autoCapitalize="words" />
        <InputField {...chain(1)} label="House/unit no. and street" value={form.house_street} onChangeText={set('house_street')}
          error={touched ? errors.house_street : null} placeholder="45 Mabini St." autoComplete="street-address" />
        <InputField {...chain(2)} label="Barangay" value={form.barangay} onChangeText={set('barangay')} error={touched ? errors.barangay : null}
          placeholder="Poblacion" autoCapitalize="words" />
        <InputField {...chain(3)} label="City / municipality" value={form.city} onChangeText={set('city')} error={touched ? errors.city : null}
          placeholder="Antipolo City" autoCapitalize="words" />
        <InputField {...chain(4, 'done')} label="Landmark (optional)" value={form.landmark} onChangeText={set('landmark')} placeholder="Near the chapel" />
        <Checkbox label="Use as my default address" checked={form.is_default} onChange={(v) => setForm((f) => ({ ...f, is_default: v }))} />
        {save.error ? <Banner tone="danger" text={save.error.message} /> : null}
      </Card>
    </FormScreen>
  );
}
