// Admin: create a promo code (percent or peso off, optional minimum, weekday, first order only
// and usage cap). The Create button rides above the keyboard.
import { hasAtMostDecimals, PROMO_CODE_RE } from '@labahub/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useDialog } from '../../components/dialogs';
import { parseQty } from '../../components/ServicePicker';
import { Banner, Card, Checkbox, Chip, FormScreen, InputField, Muted, PrimaryButton, Segmented, useInputChain } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api, newId } from '../../lib/api';
import { useAction } from '../../lib/hooks';
import { space } from '../../theme';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function PromoFormScreen({ navigation }: RootScreenProps<'PromoForm'>) {
  const { toast } = useDialog();
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [minSubtotal, setMinSubtotal] = useState('');
  const [weekday, setWeekday] = useState<number | null>(null);
  const [firstOrder, setFirstOrder] = useState(false);
  const [maxUses, setMaxUses] = useState('');
  const [touched, setTouched] = useState(false);
  const v = parseQty(value);
  const min = parseQty(minSubtotal);
  const uses = parseQty(maxUses);
  const errors = {
    code: PROMO_CODE_RE.test(code) ? null : '3–20 capital letters or digits, e.g. SUKI10',
    value: v === null || v <= 0 ? 'Enter a discount above 0' : kind === 'percent' && v > 100 ? 'Percent cannot exceed 100'
      : !hasAtMostDecimals(v, 2) ? 'Use at most 2 decimals' : null,
    min: minSubtotal && (min === null || min < 0) ? 'Enter 0 or more' : null,
    uses: maxUses && (uses === null || uses < 1 || !Number.isInteger(uses)) ? 'Enter a whole number, 1 or more' : null,
  };
  const valid = Object.values(errors).every((e) => !e);

  const save = useAction(async () => {
    await api.post('/promos', {
      code, kind, value: v, note: note.trim() || undefined, min_subtotal: min ?? undefined,
      weekday: weekday ?? undefined, first_order_only: firstOrder, max_uses: uses ?? undefined,
    }, { idempotencyKey: newId() });
    toast(`${code} created`);
    navigation.goBack();
  });
  const submit = () => { setTouched(true); if (valid) void save.run(); };
  const chain = useInputChain(submit);

  return (
    <FormScreen footer={<PrimaryButton title={code ? `Create ${code}` : 'Create promo'} icon="pricetag-outline" loading={save.busy} onPress={submit} style={{ flex: 1 }} />}>
      <Card>
        <InputField {...chain(0)} label="Code" value={code} onChangeText={(t) => setCode(t.toUpperCase().replace(/[^A-Z0-9]/g, ''))} autoCapitalize="characters"
          autoCorrect={false} error={touched ? errors.code : null} placeholder="RAINY15" maxLength={20} />
        <Segmented label="Discount type" value={kind} onChange={setKind} options={[{ value: 'percent', label: '% off laundry' }, { value: 'fixed', label: '₱ off' }]} />
        <InputField {...chain(1)} label={kind === 'percent' ? 'Percent off' : 'Amount off (₱)'} value={value} onChangeText={(t) => setValue(t.replace(/[^\d.,]/g, ''))}
          keyboardType="decimal-pad" error={touched ? errors.value : null} />
        <Muted>{kind === 'percent' ? 'Applies to the laundry subtotal, not the pickup/delivery fee.' : 'Never more than the laundry subtotal.'}</Muted>
        <InputField {...chain(2)} label="Description (optional)" value={note} onChangeText={setNote} placeholder="Rainy-season promo" maxLength={120} />
        <InputField {...chain(3)} label="Minimum laundry subtotal (optional, ₱)" value={minSubtotal} onChangeText={(t) => setMinSubtotal(t.replace(/[^\d.,]/g, ''))}
          keyboardType="decimal-pad" error={errors.min} />
        <InputField {...chain(4, 'done')} label="Maximum uses (optional)" value={maxUses} onChangeText={(t) => setMaxUses(t.replace(/\D/g, ''))}
          keyboardType="number-pad" error={errors.uses} />
      </Card>
      <Card>
        <Muted>Only on (optional)</Muted>
        <View style={s.wrap}>
          {WEEKDAYS.map((d, i) => <Chip key={d} label={d} selected={weekday === i} onPress={() => setWeekday(weekday === i ? null : i)} />)}
        </View>
        <Checkbox label="First order only" sub="For new customers (needs an account)" checked={firstOrder} onChange={setFirstOrder} />
      </Card>
      {save.error ? <Banner tone="danger" icon="alert-circle" text={save.error.message} /> : null}
    </FormScreen>
  );
}

const s = StyleSheet.create({ wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } });
