// Customer booking in 3 steps, each sliding in horizontally under an animated progress bar:
//   1. Walk-in (₱0) / Pickup & Delivery (₱50) / Delivery Only (₱30) + saved or new address
//   2. Services, add-ons, estimated kg/pcs, date and time slot
//   3. Promo code, points (100 pts = ₱50 off) and payment (Cash, or GCash/Maya now or after weighing)
// The estimated total in the sticky bar updates live. The server recomputes the bill from
// current prices when the order is placed; staff confirm the final bill after weighing.
import { useNavigation } from '@react-navigation/native';
import {
  BOOKING_STEP_TITLES, bookingStepErrors, computeBill, digitsOnly, firstInvalidBookingStep, FULFILLMENT_TYPES, maxRedeemablePoints, peso,
  PROMO_CODE_RE, validateMobile, validateReference, type BookingDraft, type BookingStep, type Fulfillment, type OrderDetail,
  type PaymentMethod, type Quote,
} from '@labahub/shared';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useDialog } from '../../components/dialogs';
import { AnimatedStepWrapper, enter, layout, leave, ProgressBar } from '../../components/motion';
import { AnimatedAmount, BillCard, type BillView } from '../../components/order';
import { readSelection, ServicePicker, type Selection } from '../../components/ServicePicker';
import {
  Banner, Button, Card, Checkbox, Chip, ChoiceCard, ErrorState, FormScreen, InputField, LoadingState, Muted, PrimaryButton, SectionTitle,
  Segmented, useInputChain, type IconName,
} from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth, useMe } from '../../lib/auth';
import { feeFor, upcomingDates, useCatalog } from '../../lib/catalog';
import { useAction, useIdempotentKey } from '../../lib/hooks';
import { colors, font, numeric, space } from '../../theme';

const NEW_ADDRESS = 'new';
const FULFILLMENT_INFO: Record<Fulfillment, { icon: IconName; sub: string }> = {
  'Walk-in': { icon: 'storefront-outline', sub: 'Drop off and claim at the shop' },
  'Pickup & Delivery': { icon: 'bicycle-outline', sub: 'We pick up and deliver it back' },
  'Delivery Only': { icon: 'home-outline', sub: 'You drop off, we deliver it back' },
};

export function BookScreen() {
  const nav = useNavigation();
  const me = useMe();
  const { refreshMe } = useAuth();
  const { confirm, toast } = useDialog();
  const catalog = useCatalog();
  const idem = useIdempotentKey();

  const [step, setStep] = useState<BookingStep>(1);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [showErrors, setShowErrors] = useState<Record<BookingStep, boolean>>({ 1: false, 2: false, 3: false });

  const [fulfillment, setFulfillment] = useState<Fulfillment>('Pickup & Delivery');
  const defaultAddress = me.addresses.find((a) => a.is_default) ?? me.addresses[0];
  const [addressId, setAddressId] = useState<string>(defaultAddress?.id ?? NEW_ADDRESS);
  const [address, setAddress] = useState({ house_street: '', barangay: '', city: '', landmark: '' });
  const [saveAddress, setSaveAddress] = useState(true);
  const [selection, setSelection] = useState<Selection>({});
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [promoInput, setPromoInput] = useState('');
  const [promo, setPromo] = useState<Quote['promo']>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [points, setPoints] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [payNow, setPayNow] = useState(false);
  const [wallet, setWallet] = useState(me.mobile ?? '');
  const [reference, setReference] = useState('');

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
  const isWallet = method !== 'Cash';

  const draft: BookingDraft = {
    fulfillment, addressId: addressId === NEW_ADDRESS ? null : addressId, address, hasService: picked.hasService,
    quantityErrors: Object.keys(picked.errors).length, scheduleDate: date, timeSlot: slot, paymentMethod: method,
    payNow: isWallet && payNow, walletNumber: wallet, referenceNo: reference,
  };
  const stepErrors = bookingStepErrors(step, draft);

  const go = (to: BookingStep) => {
    setDirection(to > step ? 1 : -1);
    setStep(to);
  };
  // After a failed "Next", put the cursor in the first field that needs fixing.
  const focusFirstInvalid = (at: BookingStep) => {
    if (at === 1 && needsAddress && addressId === NEW_ADDRESS) {
      const idx = address.house_street.trim().length < 3 ? 0 : address.barangay.trim().length < 2 ? 1 : address.city.trim().length < 2 ? 2 : -1;
      if (idx >= 0) addressChain.focus(idx);
    } else if (at === 3 && isWallet && payNow) {
      if (validateMobile(wallet)) payChain.focus(0);
      else if (validateReference(reference)) payChain.focus(1);
    }
  };
  const next = () => {
    setShowErrors((e) => ({ ...e, [step]: true }));
    if (stepErrors.length > 0) focusFirstInvalid(step);
    else if (step < 3) go((step + 1) as BookingStep);
  };

  const applyPromo = useAction(async () => {
    setPromoError(null);
    const code = promoInput.trim().toUpperCase();
    if (!PROMO_CODE_RE.test(code)) return setPromoError('Promo codes are 3–20 letters or digits');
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
    const invalid = firstInvalidBookingStep(draft);
    if (invalid) {
      setShowErrors((e) => ({ ...e, [invalid]: true }));
      if (invalid !== step) go(invalid);
      else focusFirstInvalid(invalid);
      return;
    }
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
      ...(isWallet && payNow ? { payment: { method, wallet_number: digitsOnly(wallet), reference_no: digitsOnly(reference) } } : {}),
      notes: notes.trim() || undefined,
    };
    const ok = await confirm({
      title: fulfillment === 'Pickup & Delivery' ? 'Book this pickup?' : 'Place this order?',
      message: `Estimated total ${peso(bill.total)}. The final bill is confirmed after weighing.`
        + (isWallet && payNow ? ` Your ${method} payment is checked by the shop before it counts.` : ''),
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
    setReference('');
    setPayNow(false);
    setShowErrors({ 1: false, 2: false, 3: false });
    setDirection(-1);
    setStep(1);
    void refreshMe();
    toast(`Booked! Your claim code is ${order.claim_code}`);
    nav.navigate('OrderDetail', { id: order.id });
  });

  const addressChain = useInputChain(next);
  const payChain = useInputChain(() => void submit.run());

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
  const set = (k: keyof typeof address) => (v: string) => setAddress((a) => ({ ...a, [k]: v }));
  const fieldError = (ok: boolean) => (showErrors[1] && !ok ? 'Required' : null);
  const bookLabel = fulfillment === 'Pickup & Delivery' ? 'Book pickup' : 'Place order';

  const footer = (
    <View style={s.footer}>
      <View style={s.footerSummary}>
        <Text style={s.footerLabel}>{picked.lines.length ? 'Estimated total' : `${fulfillment} fee`}</Text>
        <AnimatedAmount value={picked.lines.length ? bill.total : fee} style={s.footerAmount} />
      </View>
      {showErrors[step] && stepErrors.length > 0 ? (
        <Animated.Text entering={enter} exiting={leave} style={s.footerError} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {stepErrors[0]}{stepErrors.length > 1 ? ` (+${stepErrors.length - 1} more)` : ''}
        </Animated.Text>
      ) : null}
      <View style={s.footerButtons}>
        {step > 1 ? (
          <Button title="Back" icon="chevron-back" variant="secondary" onPress={() => go((step - 1) as BookingStep)} style={s.back} />
        ) : null}
        {step < 3 ? (
          <Button title={step === 1 ? 'Next: services' : 'Next: payment'} icon="chevron-forward" onPress={next} style={s.flex} />
        ) : (
          <PrimaryButton title={`${bookLabel} · ${peso(bill.total)}`} loading={submit.busy} onPress={() => void submit.run()} style={s.flex} />
        )}
      </View>
    </View>
  );

  return (
    <FormScreen footer={footer} scrollTopKey={step}>
      <View style={s.progress}>
        <View style={s.progressHead}>
          <Text style={s.stepCount}>Step {step} of 3</Text>
          <Text style={s.stepTitle} accessibilityRole="header">{BOOKING_STEP_TITLES[step]}</Text>
        </View>
        <ProgressBar value={step / 3} label={`Booking step ${step} of 3`} />
      </View>

      <AnimatedStepWrapper key={step} direction={direction}>
        {step === 1 ? (
          <>
            <View accessibilityRole="radiogroup" accessibilityLabel="Service type" style={s.choices}>
              {FULFILLMENT_TYPES.map((f) => (
                <ChoiceCard
                  key={f}
                  title={f}
                  sub={FULFILLMENT_INFO[f].sub}
                  icon={FULFILLMENT_INFO[f].icon}
                  right={feeFor(settings, f) > 0 ? `+${peso(feeFor(settings, f))}` : 'Free'}
                  selected={fulfillment === f}
                  onPress={() => setFulfillment(f)}
                />
              ))}
            </View>

            {needsAddress ? (
              <Animated.View entering={enter} exiting={leave} layout={layout} style={s.block}>
                <SectionTitle>{fulfillment === 'Pickup & Delivery' ? 'Pickup & delivery address' : 'Delivery address'}</SectionTitle>
                <View accessibilityRole="radiogroup" accessibilityLabel="Address" style={s.choices}>
                  {me.addresses.map((a) => (
                    <ChoiceCard key={a.id} title={a.label} sub={`${a.house_street}, ${a.barangay}, ${a.city}`} icon="location-outline"
                      selected={addressId === a.id} onPress={() => setAddressId(a.id)} />
                  ))}
                  <ChoiceCard title="New address" icon="add-circle-outline" selected={addressId === NEW_ADDRESS} onPress={() => setAddressId(NEW_ADDRESS)} />
                </View>
                {addressId === NEW_ADDRESS ? (
                  <Animated.View entering={enter} exiting={leave} layout={layout}>
                    <Card>
                      <InputField {...addressChain(0)} label="House/unit no. and street" value={address.house_street} onChangeText={set('house_street')}
                        error={fieldError(address.house_street.trim().length >= 3)} placeholder="45 Mabini St." autoComplete="street-address" />
                      <InputField {...addressChain(1)} label="Barangay" value={address.barangay} onChangeText={set('barangay')}
                        error={fieldError(address.barangay.trim().length >= 2)} placeholder="Poblacion" />
                      <InputField {...addressChain(2)} label="City / municipality" value={address.city} onChangeText={set('city')}
                        error={fieldError(address.city.trim().length >= 2)} placeholder="Antipolo City" />
                      <InputField {...addressChain(3, 'go')} label="Landmark (optional)" value={address.landmark} onChangeText={set('landmark')}
                        placeholder="Near the chapel" />
                      <Checkbox label="Save this address" checked={saveAddress} onChange={setSaveAddress} />
                    </Card>
                  </Animated.View>
                ) : null}
              </Animated.View>
            ) : (
              <Animated.View entering={enter} exiting={leave} layout={layout}>
                <Banner tone="info" icon="storefront-outline" text="Bring your laundry to the shop. We weigh it there and text you when it is ready." />
              </Animated.View>
            )}
          </>
        ) : null}

        {step === 2 ? (
          <>
            <Card>
              <ServicePicker services={services} selection={selection} onChange={setSelection} mode="estimate" errors={picked.errors} />
            </Card>
            <SectionTitle>{fulfillment === 'Pickup & Delivery' ? 'Pickup date & time' : 'Drop-off day (optional)'}</SectionTitle>
            <View style={s.wrap}>
              {dates.map((d) => <Chip key={d.value} label={d.label} selected={date === d.value} onPress={() => setDate(date === d.value ? null : d.value)} />)}
            </View>
            <View style={s.wrap}>
              {settings.time_slots.map((t) => <Chip key={t} icon="time-outline" label={t} selected={slot === t} onPress={() => setSlot(slot === t ? null : t)} />)}
            </View>
            <InputField label="Notes for the shop (optional)" value={notes} onChangeText={setNotes} multiline maxLength={300}
              placeholder="e.g. Separate the whites, gate code 1234" />
          </>
        ) : null}

        {step === 3 ? (
          <>
            <Card>
              <View style={s.promoRow}>
                <InputField label="Promo code" value={promoInput} onChangeText={(v) => { setPromoInput(v.toUpperCase()); setPromoError(null); }}
                  autoCapitalize="characters" autoCorrect={false} placeholder="SUKI10" error={promoError} style={s.flex}
                  returnKeyType="done" onSubmitEditing={() => void applyPromo.run()} />
                <Button title={promo ? 'Applied' : 'Apply'} small variant="secondary" icon={promo ? 'checkmark' : undefined}
                  loading={applyPromo.busy} onPress={() => void applyPromo.run()} style={s.apply} />
              </View>
              {promo ? (
                <Banner tone="success" icon="pricetag" text={`${promo.code}: ${promo.kind === 'percent' ? `${promo.value}% off laundry` : `${peso(promo.value)} off`}${promo.note ? ` · ${promo.note}` : ''}`} />
              ) : null}
              <Text style={s.points}>Points balance: <Text style={s.pointsValue}>{me.points_balance}</Text> ({block.points} pts = {peso(block.value)} off)</Text>
              {pointOptions.length > 0 ? (
                <View style={s.wrap}>
                  <Chip label="Don't use" selected={usedPoints === 0} onPress={() => setPoints(0)} />
                  {pointOptions.map((p) => <Chip key={p} label={`${p} pts (−${peso((p / block.points) * block.value)})`} selected={usedPoints === p} onPress={() => setPoints(p)} />)}
                </View>
              ) : <Muted>Collect {block.points} points to get {peso(block.value)} off. You earn 1 point for every {peso(settings.peso_per_point)} spent.</Muted>}
            </Card>

            <SectionTitle>Payment</SectionTitle>
            <Segmented label="Payment method" value={method} onChange={(m) => { setMethod(m); if (m === 'Cash') setPayNow(false); }}
              options={[{ value: 'Cash', label: 'Cash' }, { value: 'GCash', label: 'GCash' }, { value: 'Maya', label: 'Maya' }]} />
            {!isWallet ? (
              <Muted>Pay in cash when we deliver or when you claim.</Muted>
            ) : (
              <Animated.View entering={enter} exiting={leave} layout={layout} style={s.block}>
                <View accessibilityRole="radiogroup" accessibilityLabel="When to pay" style={s.choices}>
                  <ChoiceCard title="Pay after weighing" sub="Recommended: pay the confirmed final bill in the app" icon="scale-outline"
                    selected={!payNow} onPress={() => setPayNow(false)} />
                  <ChoiceCard title="Pay now" sub={`Send the estimated ${peso(bill.total)} by ${method}; any difference is settled after weighing`}
                    icon="flash-outline" selected={payNow} onPress={() => setPayNow(true)} />
                </View>
                {payNow ? (
                  <Animated.View entering={enter} exiting={leave} layout={layout}>
                    <Card>
                      <InputField {...payChain(0)} label={`${method} number`} value={wallet} onChangeText={(v) => setWallet(v.replace(/[^\d\s-]/g, ''))}
                        keyboardType="phone-pad" placeholder="09171234567" maxLength={13} hint="11 digits starting with 09"
                        error={(showErrors[3] || wallet.length >= 11) && validateMobile(wallet) ? validateMobile(wallet) : null} />
                      <InputField {...payChain(1, 'done')} label="Reference no." value={reference} onChangeText={(v) => setReference(v.replace(/[^\d\s-]/g, ''))}
                        keyboardType="number-pad" placeholder="From your payment receipt" maxLength={16} hint="8 to 13 digits"
                        error={(showErrors[3] || reference.length >= 8) && validateReference(reference) ? validateReference(reference) : null} />
                    </Card>
                  </Animated.View>
                ) : null}
              </Animated.View>
            )}

            {picked.lines.length > 0 ? <BillCard bill={billView} /> : null}
            {submit.error ? <Banner tone="danger" icon="alert-circle" text={submit.error.message} /> : null}
          </>
        ) : null}

        {showErrors[step] && stepErrors.length > 0 ? <Banner tone="danger" icon="alert-circle" text={stepErrors.join(' ')} /> : null}
      </AnimatedStepWrapper>
    </FormScreen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  block: { gap: space.md },
  choices: { gap: space.sm },
  progress: { gap: space.sm },
  progressHead: { gap: 2 },
  stepCount: { fontSize: font.sm, fontWeight: '700', color: colors.primary, textTransform: 'uppercase', letterSpacing: 0.6 },
  stepTitle: { fontSize: font.xl, fontWeight: '800', color: colors.text },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  promoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  apply: { marginTop: 22 },
  points: { fontSize: font.md, color: colors.text },
  pointsValue: { fontWeight: '800', ...numeric },
  footer: { flex: 1, gap: space.sm },
  footerSummary: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  footerLabel: { fontSize: font.sm, color: colors.textMuted, fontWeight: '600' },
  footerAmount: { fontSize: font.lg },
  footerError: { fontSize: font.sm, fontWeight: '600', color: colors.danger },
  footerButtons: { flexDirection: 'row', gap: space.md },
  back: { minWidth: 104 },
});
