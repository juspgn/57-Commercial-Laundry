// Customer booking: how (fee), where (address), what (services + add-ons), when (date/slot),
// promo + points, payment preference, and a live ESTIMATED bill. The server recomputes the
// bill from current prices when the order is placed; staff confirm the final bill after weighing.
import { useNavigation } from '@react-navigation/native';
import {
  computeBill, FULFILLMENT_TYPES, maxRedeemablePoints, peso, PROMO_CODE_RE, type Fulfillment, type OrderDetail, type PaymentMethod,
  type Quote,
} from '@labahub/shared';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useDialog } from '../../components/dialogs';
import { BillCard, type BillView } from '../../components/order';
import { readSelection, ServicePicker, type Selection } from '../../components/ServicePicker';
import {
  Banner, Button, Card, Checkbox, Chip, ErrorState, LoadingState, Muted, Screen, SectionTitle, Segmented, TextField,
} from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth, useMe } from '../../lib/auth';
import { feeFor, upcomingDates, useCatalog } from '../../lib/catalog';
import { useAction, useIdempotentKey } from '../../lib/hooks';
import { space } from '../../theme';

const NEW_ADDRESS = 'new';

export function BookScreen() {
  const nav = useNavigation();
  const me = useMe();
  const { refreshMe } = useAuth();
  const { confirm, toast } = useDialog();
  const catalog = useCatalog();
  const idem = useIdempotentKey();

  const [fulfillment, setFulfillment] = useState<Fulfillment>('Pickup & Delivery');
  const defaultAddress = me.addresses.find((a) => a.is_default) ?? me.addresses[0];
  const [addressId, setAddressId] = useState<string>(defaultAddress?.id ?? NEW_ADDRESS);
  const [address, setAddress] = useState({ house_street: '', barangay: '', city: '', landmark: '' });
  const [saveAddress, setSaveAddress] = useState(true);
  const [selection, setSelection] = useState<Selection>({});
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [promoInput, setPromoInput] = useState('');
  const [promo, setPromo] = useState<Quote['promo']>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [points, setPoints] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [notes, setNotes] = useState('');
  const [showErrors, setShowErrors] = useState(false);

  const settings = catalog.data?.settings;
  const services = catalog.data?.services ?? [];
  const dates = useMemo(() => upcomingDates(7, settings?.timezone), [settings?.timezone]);
  const picked = readSelection(services, selection, 'estimate');
  const fee = settings ? feeFor(settings, fulfillment) : 0;
  const block = { points: settings?.redeem_block_points ?? 100, value: settings?.redeem_block_value ?? 50 };

  const billInput = { lines: picked.lines, deliveryFee: fee, promo, redeemBlockPoints: block.points, redeemBlockValue: block.value };
  const beforePoints = computeBill(billInput);
  const maxPoints = maxRedeemablePoints(me.points_balance, beforePoints.itemsSubtotal - beforePoints.promoDiscount, block.points, block.value);
  const usedPoints = Math.min(points, maxPoints); // if the bill shrinks, never redeem more than it can absorb
  const bill = computeBill({ ...billInput, points: usedPoints });
  const pointOptions = Array.from({ length: Math.min(maxPoints / block.points, 4) }, (_, i) => (i + 1) * block.points);

  const needsAddress = fulfillment !== 'Walk-in';
  const addressValid = !needsAddress || addressId !== NEW_ADDRESS ||
    (address.house_street.trim().length >= 3 && address.barangay.trim().length >= 2 && address.city.trim().length >= 2);
  const scheduleValid = fulfillment !== 'Pickup & Delivery' || (!!date && !!slot);
  const formErrors = [
    !picked.hasService && 'Choose at least one service.',
    Object.keys(picked.errors).length > 0 && 'Check the quantities you entered.',
    !addressValid && 'Enter the house/street, barangay and city.',
    !scheduleValid && 'Pick a pickup date and time slot.',
  ].filter(Boolean) as string[];

  const applyPromo = useAction(async () => {
    setPromoError(null);
    const code = promoInput.trim().toUpperCase();
    if (!PROMO_CODE_RE.test(code)) {
      setPromoError('Promo codes are 3–20 letters or digits');
      return;
    }
    if (!picked.hasService) {
      setPromoError('Choose a service first');
      return;
    }
    try {
      const quote = await api.post<Quote>('/orders/quote', { fulfillment, items: picked.items, promo_code: code }, { retries: 1 });
      setPromo(quote.promo);
      toast(`Promo ${code} applied`);
    } catch (e) {
      setPromo(null);
      setPromoError(e instanceof Error ? e.message : 'Promo could not be applied');
    }
  });

  const submit = useAction(async () => {
    const body = {
      fulfillment,
      items: picked.items,
      promo_code: promo?.code ?? undefined,
      points_to_redeem: usedPoints || undefined,
      ...(needsAddress
        ? addressId === NEW_ADDRESS
          ? { address: { ...address, landmark: address.landmark || undefined }, save_address: saveAddress }
          : { address_id: addressId }
        : {}),
      schedule_date: date ?? undefined,
      time_slot: slot ?? undefined,
      payment_method: method,
      notes: notes.trim() || undefined,
    };
    const ok = await confirm({
      title: fulfillment === 'Pickup & Delivery' ? 'Book this pickup?' : 'Place this order?',
      message: `Estimated total ${peso(bill.total)}. The final bill is confirmed after weighing.`,
      confirmText: 'Book now',
    });
    if (!ok) return;
    const order = await api.post<OrderDetail>('/orders', body, { idempotencyKey: idem.keyFor(body) });
    idem.reset();
    setSelection({});
    setPromo(null);
    setPromoInput('');
    setPoints(0);
    setNotes('');
    setShowErrors(false);
    void refreshMe();
    toast(`Booked! Your claim code is ${order.claim_code}`);
    nav.navigate('OrderDetail', { id: order.id });
  });

  if (catalog.loading) return <LoadingState label="Loading services and prices…" />;
  if (!settings) return <ErrorState error={catalog.error} onRetry={() => void catalog.reload()} />;

  const billView: BillView = {
    final: false, fulfillment,
    lines: picked.lines.map((l, i) => ({
      name: l.service.name, kind: l.kind, unit: l.service.unit, unitPrice: l.unitPrice, qty: l.qty, minQty: l.minQty,
      billableQty: bill.lines[i]?.billableQty ?? l.qty, lineTotal: bill.lines[i]?.lineTotal ?? 0,
    })),
    itemsSubtotal: bill.itemsSubtotal, promoCode: promo?.code ?? null, promoDiscount: bill.promoDiscount,
    pointsRedeemed: usedPoints, pointsDiscount: bill.pointsDiscount, deliveryFee: bill.deliveryFee, total: bill.total,
  };

  return (
    <Screen>
      <SectionTitle>1. How should we get your laundry?</SectionTitle>
      <Segmented
        label="Service type"
        value={fulfillment}
        onChange={setFulfillment}
        options={FULFILLMENT_TYPES.map((f) => ({ value: f, label: f, sub: feeFor(settings, f) > 0 ? `+${peso(feeFor(settings, f))}` : 'No fee' }))}
      />
      <Muted>
        {fulfillment === 'Walk-in' ? 'Drop off and claim your laundry at the shop.'
          : fulfillment === 'Pickup & Delivery' ? 'We pick up your laundry and deliver it back.'
            : 'You drop off at the shop; we deliver it back to you.'}
      </Muted>

      {needsAddress ? (
        <>
          <SectionTitle>2. Address</SectionTitle>
          <Card>
            <Segmented
              label="Address"
              value={addressId}
              onChange={setAddressId}
              options={[
                ...me.addresses.map((a) => ({ value: a.id, label: a.label, sub: `${a.house_street}, ${a.barangay}` })),
                { value: NEW_ADDRESS, label: 'New address' },
              ]}
            />
            {addressId === NEW_ADDRESS ? (
              <>
                <TextField label="House/unit no. and street" value={address.house_street} onChangeText={(v) => setAddress({ ...address, house_street: v })}
                  error={showErrors && address.house_street.trim().length < 3 ? 'Required' : null} placeholder="45 Mabini St." autoComplete="street-address" />
                <TextField label="Barangay" value={address.barangay} onChangeText={(v) => setAddress({ ...address, barangay: v })}
                  error={showErrors && address.barangay.trim().length < 2 ? 'Required' : null} placeholder="Poblacion" />
                <TextField label="City / municipality" value={address.city} onChangeText={(v) => setAddress({ ...address, city: v })}
                  error={showErrors && address.city.trim().length < 2 ? 'Required' : null} placeholder="Antipolo City" />
                <TextField label="Landmark (optional)" value={address.landmark} onChangeText={(v) => setAddress({ ...address, landmark: v })} placeholder="Near the chapel" />
                <Checkbox label="Save this address" checked={saveAddress} onChange={setSaveAddress} />
              </>
            ) : null}
          </Card>
        </>
      ) : null}

      <SectionTitle>{needsAddress ? '3' : '2'}. Services</SectionTitle>
      <Card>
        <ServicePicker services={services} selection={selection} onChange={setSelection} mode="estimate" errors={picked.errors} />
      </Card>

      <SectionTitle>{fulfillment === 'Pickup & Delivery' ? 'Pickup schedule' : 'Drop-off day (optional)'}</SectionTitle>
      <View style={s.wrap}>
        {dates.map((d) => <Chip key={d.value} label={d.label} selected={date === d.value} onPress={() => setDate(date === d.value ? null : d.value)} />)}
      </View>
      <View style={s.wrap}>
        {settings.time_slots.map((t) => <Chip key={t} label={t} selected={slot === t} onPress={() => setSlot(slot === t ? null : t)} />)}
      </View>
      {showErrors && !scheduleValid ? <Banner tone="danger" text="Pick a pickup date and time slot." /> : null}

      <SectionTitle>Promo & points</SectionTitle>
      <Card>
        <View style={s.promoRow}>
          <TextField label="Promo code" value={promoInput} onChangeText={(v) => { setPromoInput(v.toUpperCase()); setPromoError(null); }}
            autoCapitalize="characters" placeholder="SUKI10" error={promoError} style={s.flex} />
          <Button title={promo ? 'Applied' : 'Apply'} small variant="secondary" loading={applyPromo.busy} onPress={() => void applyPromo.run()} style={s.apply} />
        </View>
        {promo ? (
          <Banner tone="success" icon="pricetag" text={`${promo.code}: ${promo.kind === 'percent' ? `${promo.value}% off laundry` : `${peso(promo.value)} off`}${promo.note ? ` · ${promo.note}` : ''}`} />
        ) : null}
        <Text>Points balance: {me.points_balance} ({block.points} pts = {peso(block.value)} off)</Text>
        {pointOptions.length > 0 ? (
          <View style={s.wrap}>
            <Chip label="Don't use" selected={usedPoints === 0} onPress={() => setPoints(0)} />
            {pointOptions.map((p) => <Chip key={p} label={`${p} pts (−${peso((p / block.points) * block.value)})`} selected={usedPoints === p} onPress={() => setPoints(p)} />)}
          </View>
        ) : <Muted>Collect {block.points} points to get {peso(block.value)} off. You earn 1 point for every {peso(settings.peso_per_point)} spent.</Muted>}
      </Card>

      <SectionTitle>Payment</SectionTitle>
      <Segmented label="Payment method" value={method} onChange={setMethod} options={[{ value: 'Cash', label: 'Cash' }, { value: 'GCash', label: 'GCash' }, { value: 'Maya', label: 'Maya' }]} />
      <Muted>{method === 'Cash' ? 'Pay in cash when we deliver or when you claim.' : `Pay with ${method} in the app once staff confirm your final bill.`}</Muted>
      <TextField label="Notes for the shop (optional)" value={notes} onChangeText={setNotes} multiline maxLength={300} placeholder="e.g. Separate the whites, gate code 1234" />

      {picked.lines.length > 0 ? <BillCard bill={billView} /> : null}
      {showErrors && formErrors.length > 0 ? <Banner tone="danger" icon="alert-circle" text={formErrors.join(' ')} /> : null}
      {submit.error ? <Banner tone="danger" icon="alert-circle" text={submit.error.message} /> : null}
      <Button
        title={fulfillment === 'Pickup & Delivery' ? `Book pickup · ${peso(bill.total)}` : `Place order · ${peso(bill.total)}`}
        variant="cta"
        loading={submit.busy}
        onPress={() => {
          setShowErrors(true);
          if (formErrors.length === 0) void submit.run();
        }}
      />
    </Screen>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  promoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  flex: { flex: 1 },
  apply: { marginTop: 22 },
});
