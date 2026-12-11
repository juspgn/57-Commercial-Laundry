// Counter order (staff/admin): find the customer by mobile (so points still accrue) or type a
// walk-in name, enter the WEIGHED quantities, apply promo/points, and take payment now or later.
// Walk-in and Delivery Only orders start as Received with a confirmed final bill.
// Used by the staff "New / Weigh" tab and by the owner's "New counter order" screen.
import { useNavigation } from '@react-navigation/native';
import {
  computeBill, digitsOnly, FULFILLMENT_TYPES, maxRedeemablePoints, MOBILE_RE, peso, PROMO_CODE_RE, validateMobile,
  validateReference, type Fulfillment, type OrderDetail, type Quote,
} from '@labahub/shared';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useDialog } from '../../components/dialogs';
import { enter, layout, leave } from '../../components/motion';
import { BillCard, type BillView } from '../../components/order';
import { readSelection, ServicePicker, type Selection } from '../../components/ServicePicker';
import {
  Banner, Button, Card, Chip, ErrorState, FormScreen, InputField, LoadingState, Muted, PrimaryButton, SectionTitle, Segmented, useInputChain,
} from '../../components/ui';
import { api, newId } from '../../lib/api';
import { feeFor, useCatalog } from '../../lib/catalog';
import { useAction, useIdempotentKey } from '../../lib/hooks';
import { space } from '../../theme';

interface FoundCustomer { id: string; full_name: string; mobile: string; points_balance: number }
type PayNow = 'Later' | 'Cash' | 'GCash' | 'Maya';

export function CounterScreen() {
  return <CounterForm />;
}

export function CounterForm({ header }: { header?: ReactNode }) {
  const nav = useNavigation();
  const { confirm, toast } = useDialog();
  const catalog = useCatalog();
  const idem = useIdempotentKey();
  const [mobile, setMobile] = useState('');
  const [customer, setCustomer] = useState<FoundCustomer | null | undefined>(undefined); // undefined = not searched
  const [name, setName] = useState('');
  const [fulfillment, setFulfillment] = useState<Fulfillment>('Walk-in');
  const [address, setAddress] = useState({ house_street: '', barangay: '', city: '' });
  const [selection, setSelection] = useState<Selection>({});
  const [promoInput, setPromoInput] = useState('');
  const [promo, setPromo] = useState<Quote['promo']>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [points, setPoints] = useState(0);
  const [payNow, setPayNow] = useState<PayNow>('Cash');
  const [wallet, setWallet] = useState('');
  const [reference, setReference] = useState('');
  const [showErrors, setShowErrors] = useState(false);

  const lookup = useAction(async () => {
    const found = await api.get<FoundCustomer | null>('/customers/lookup', { mobile: digitsOnly(mobile) });
    setCustomer(found);
    setPoints(0);
  });

  const settings = catalog.data?.settings;
  const services = catalog.data?.services ?? [];
  const mode = fulfillment === 'Pickup & Delivery' ? 'estimate' : 'actual';
  const picked = readSelection(services, selection, mode);
  const fee = settings ? feeFor(settings, fulfillment) : 0;
  const block = { points: settings?.redeem_block_points ?? 100, value: settings?.redeem_block_value ?? 50 };
  const billInput = { lines: picked.lines, deliveryFee: fee, promo, redeemBlockPoints: block.points, redeemBlockValue: block.value };
  const before = computeBill(billInput);
  const maxPoints = customer ? maxRedeemablePoints(customer.points_balance, before.itemsSubtotal - before.promoDiscount, block.points, block.value) : 0;
  const usedPoints = Math.min(points, maxPoints);
  const bill = computeBill({ ...billInput, points: usedPoints });
  const isWallet = payNow === 'GCash' || payNow === 'Maya';
  const cleanMobile = digitsOnly(mobile);

  const errors = [
    !customer && name.trim().length < 2 && 'Enter the customer name (or find their account by mobile).',
    cleanMobile && !MOBILE_RE.test(cleanMobile) && 'Mobile number must be 11 digits starting with 09.',
    !picked.hasService && 'Choose at least one service.',
    Object.keys(picked.errors).length > 0 && 'Enter the weighed quantity for each service.',
    fulfillment !== 'Walk-in' && (address.house_street.trim().length < 3 || address.barangay.trim().length < 2 || address.city.trim().length < 2)
      && 'Enter the delivery address.',
    isWallet && (validateMobile(wallet) || validateReference(reference)) && `Check the ${payNow} number and reference no.`,
  ].filter(Boolean) as string[];

  const applyPromo = useAction(async () => {
    setPromoError(null);
    const code = promoInput.trim().toUpperCase();
    if (!PROMO_CODE_RE.test(code)) return setPromoError('Promo codes are 3–20 letters or digits');
    try {
      const quote = await api.post<Quote>('/orders/quote', { fulfillment, items: picked.items, promo_code: code, customer_id: customer?.id }, { retries: 1 });
      setPromo(quote.promo);
    } catch (e) {
      setPromo(null);
      setPromoError(e instanceof Error ? e.message : 'Promo could not be applied');
    }
  });

  const submit = useAction(async () => {
    const body = {
      fulfillment,
      items: picked.items,
      ...(customer ? { customer_id: customer.id } : { customer_name: name.trim(), customer_mobile: cleanMobile || undefined }),
      ...(fulfillment !== 'Walk-in' ? { address } : {}),
      promo_code: promo?.code,
      points_to_redeem: usedPoints || undefined,
      payment_method: payNow === 'Later' ? 'Cash' : payNow,
      ...(isWallet ? { payment: { method: payNow, wallet_number: digitsOnly(wallet), reference_no: digitsOnly(reference), amount: bill.total } } : {}),
    };
    const ok = await confirm({
      title: `Create order for ${customer?.full_name ?? name.trim()}?`,
      message: `${mode === 'actual' ? 'Final bill' : 'Estimated bill'} ${peso(bill.total)}${payNow === 'Later' ? ' · pay later' : ` · paid by ${payNow}`}`,
      confirmText: 'Create order',
    });
    if (!ok) return;
    const order = await api.post<OrderDetail>('/orders', body, { idempotencyKey: idem.keyFor(body) });
    idem.reset();
    if (payNow === 'Cash' && order.balance > 0) {
      await api.post(`/orders/${order.id}/payments`, { method: 'Cash', amount: order.balance, kind: 'Payment' }, { idempotencyKey: newId() })
        .catch(() => toast('Order saved, but the cash payment was not recorded. Record it from the order.', 'danger'));
    }
    toast(`Order ${order.claim_code} created`);
    setSelection({}); setCustomer(undefined); setMobile(''); setName(''); setPromo(null); setPromoInput(''); setPoints(0);
    setAddress({ house_street: '', barangay: '', city: '' }); setWallet(''); setReference(''); setShowErrors(false);
    nav.navigate('OrderDetail', { id: order.id });
  });
  const create = () => { setShowErrors(true); if (errors.length === 0) void submit.run(); };

  const addressChain = useInputChain();
  const walletChain = useInputChain(create);

  if (catalog.loading) return <LoadingState />;
  if (!settings) return <ErrorState error={catalog.error} onRetry={() => void catalog.reload()} />;

  const billView: BillView = {
    final: mode === 'actual', fulfillment,
    lines: picked.lines.map((l, i) => ({
      name: l.service.name, kind: l.kind, unit: l.service.unit, unitPrice: l.unitPrice, qty: l.qty, minQty: l.minQty,
      billableQty: bill.lines[i]?.billableQty ?? l.qty, lineTotal: bill.lines[i]?.lineTotal ?? 0,
    })),
    itemsSubtotal: bill.itemsSubtotal, promoCode: promo?.code ?? null, promoDiscount: bill.promoDiscount,
    pointsRedeemed: usedPoints, pointsDiscount: bill.pointsDiscount, deliveryFee: bill.deliveryFee, total: bill.total,
  };
  const setAddr = (k: keyof typeof address) => (v: string) => setAddress((a) => ({ ...a, [k]: v }));

  return (
    <FormScreen
      footer={<PrimaryButton title={`Create order · ${peso(bill.total)}`} icon="checkmark-circle-outline" loading={submit.busy} onPress={create} style={s.flex} />}
    >
      {header}
      <SectionTitle>Customer</SectionTitle>
      <Card>
        <View style={s.row}>
          <InputField label="Mobile number" value={mobile} onChangeText={(v) => { setMobile(v.replace(/[^\d\s-]/g, '')); setCustomer(undefined); }}
            keyboardType="phone-pad" placeholder="09171234567" maxLength={13} style={s.flex}
            returnKeyType="search" onSubmitEditing={() => { if (MOBILE_RE.test(cleanMobile)) void lookup.run(); }}
            error={mobile && validateMobile(mobile) && cleanMobile.length >= 11 ? validateMobile(mobile) : null} />
          <Button title="Find" small variant="secondary" icon="search" loading={lookup.busy} disabled={!MOBILE_RE.test(cleanMobile)}
            onPress={() => void lookup.run()} style={s.inline} />
        </View>
        {customer ? (
          <Animated.View entering={enter} exiting={leave}>
            <Banner tone="success" icon="person-circle" text={`${customer.full_name} · ${customer.points_balance} points`} />
          </Animated.View>
        ) : (
          <Animated.View entering={enter} exiting={leave} layout={layout} style={s.gap}>
            {customer === null ? <Muted>No account with this number. It will be saved on the order as a walk-in.</Muted> : null}
            <InputField label="Customer name" value={name} onChangeText={setName} placeholder="Juan Dela Cruz" autoComplete="name"
              autoCapitalize="words" returnKeyType="done" error={showErrors && name.trim().length < 2 ? 'Required' : null} />
          </Animated.View>
        )}
      </Card>

      <SectionTitle>Service type</SectionTitle>
      <Segmented label="Service type" value={fulfillment} onChange={setFulfillment}
        options={FULFILLMENT_TYPES.map((f) => ({ value: f, label: f, sub: feeFor(settings, f) ? `+${peso(feeFor(settings, f))}` : 'No fee' }))} />
      {fulfillment !== 'Walk-in' ? (
        <Animated.View entering={enter} exiting={leave} layout={layout}>
          <Card>
            <InputField {...addressChain(0)} label="House/unit no. and street" value={address.house_street} onChangeText={setAddr('house_street')} />
            <InputField {...addressChain(1)} label="Barangay" value={address.barangay} onChangeText={setAddr('barangay')} />
            <InputField {...addressChain(2, 'done')} label="City / municipality" value={address.city} onChangeText={setAddr('city')} />
          </Card>
        </Animated.View>
      ) : null}

      <SectionTitle>{mode === 'actual' ? 'Weighed items' : 'Items (estimate; weigh at pickup)'}</SectionTitle>
      <Card>
        <ServicePicker services={services} selection={selection} onChange={setSelection} mode={mode} errors={showErrors ? picked.errors : {}} />
      </Card>

      <SectionTitle>Promo & points</SectionTitle>
      <Card>
        <View style={s.row}>
          <InputField label="Promo code" value={promoInput} onChangeText={(v) => { setPromoInput(v.toUpperCase()); setPromoError(null); }}
            autoCapitalize="characters" autoCorrect={false} error={promoError} style={s.flex}
            returnKeyType="done" onSubmitEditing={() => void applyPromo.run()} />
          <Button title={promo ? 'Applied' : 'Apply'} small variant="secondary" icon={promo ? 'checkmark' : undefined}
            loading={applyPromo.busy} onPress={() => void applyPromo.run()} style={s.inline} />
        </View>
        {customer && maxPoints > 0 ? (
          <View style={s.wrap}>
            <Chip label="No points" selected={usedPoints === 0} onPress={() => setPoints(0)} />
            {Array.from({ length: Math.min(maxPoints / block.points, 4) }, (_, i) => (i + 1) * block.points).map((p) => (
              <Chip key={p} label={`${p} pts`} selected={usedPoints === p} onPress={() => setPoints(p)} />
            ))}
          </View>
        ) : null}
      </Card>

      <SectionTitle>Payment</SectionTitle>
      <Segmented label="Payment" value={payNow} onChange={setPayNow} options={(['Cash', 'GCash', 'Maya', 'Later'] as const).map((p) => ({ value: p, label: p === 'Later' ? 'Pay later' : p }))} />
      {isWallet ? (
        <Animated.View entering={enter} exiting={leave} layout={layout}>
          <Card>
            <InputField {...walletChain(0)} label={`${payNow} number`} value={wallet} onChangeText={(v) => setWallet(v.replace(/[^\d\s-]/g, ''))}
              keyboardType="phone-pad" maxLength={13} error={wallet ? validateMobile(wallet) : null} hint="11 digits starting with 09" />
            <InputField {...walletChain(1, 'done')} label="Reference no." value={reference} onChangeText={(v) => setReference(v.replace(/[^\d\s-]/g, ''))}
              keyboardType="number-pad" maxLength={16} error={reference ? validateReference(reference) : null} hint="8 to 13 digits" />
          </Card>
        </Animated.View>
      ) : null}

      {picked.lines.length > 0 ? <BillCard bill={billView} preview note="Pickup orders are weighed at pickup; the bill is confirmed then." /> : null}
      {showErrors && errors.length > 0 ? <Banner tone="danger" icon="alert-circle" text={errors.join(' ')} /> : null}
      {submit.error ? <Banner tone="danger" icon="alert-circle" text={submit.error.message} /> : null}
    </FormScreen>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  gap: { gap: space.md },
  flex: { flex: 1 },
  inline: { marginTop: 22 },
});
