// Record a payment. Staff: Cash/GCash/Maya, saved as Verified. Customers: GCash/Maya only,
// saved as Pending until staff verify the reference no. Live checks: wallet number = 11 digits
// starting with 09; reference no. = 8–13 digits (uniqueness is enforced by the database).
// Keyboard-safe: Next moves between fields, Done records, and the Record button rides above
// the keyboard in a sticky bar.
import { digitsOnly, hasAtMostDecimals, peso, validateMobile, validateReference, type OrderDetail, type PaymentMethod } from '@labahub/shared';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useDialog } from '../../components/dialogs';
import { enter, layout, leave } from '../../components/motion';
import { AnimatedAmount } from '../../components/order';
import { parseQty } from '../../components/ServicePicker';
import { Banner, Card, FormScreen, InputField, Muted, PrimaryButton, Segmented, useInputChain } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { useAction, useIdempotentKey } from '../../lib/hooks';
import { colors, font, space } from '../../theme';

export function RecordPaymentScreen({ route, navigation }: RootScreenProps<'RecordPayment'>) {
  const { orderId, claimCode, balance } = route.params;
  const me = useMe();
  const isStaff = me.role !== 'Customer';
  const { confirm, toast } = useDialog();
  const idem = useIdempotentKey();
  const [method, setMethod] = useState<PaymentMethod>(isStaff ? 'Cash' : 'GCash');
  const [amount, setAmount] = useState(balance.toFixed(2));
  const [wallet, setWallet] = useState(isStaff ? '' : (me.mobile ?? ''));
  const [reference, setReference] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [touched, setTouched] = useState(false);

  const isWallet = method !== 'Cash';
  const amt = parseQty(amount);
  const errors = {
    amount: amt === null || amt <= 0 ? 'Enter the amount' : !hasAtMostDecimals(amt, 2) ? 'Use at most 2 decimal places'
      : amt > balance ? `Cannot be more than the ${peso(balance)} balance` : null,
    wallet: isWallet && (touched || wallet.length >= 11) ? validateMobile(wallet) : null,
    reference: isWallet && (touched || reference.length >= 8) ? validateReference(reference) : null,
  };
  const valid = !errors.amount && (!isWallet || (!validateMobile(wallet) && !validateReference(reference)));
  const received = parseQty(cashReceived);
  const change = method === 'Cash' && amt !== null && received !== null && received >= amt ? received - amt : null;

  const submit = useAction(async () => {
    const body = {
      method, amount: amt, kind: 'Payment' as const,
      ...(isWallet ? { wallet_number: digitsOnly(wallet), reference_no: digitsOnly(reference) } : {}),
    };
    const ok = await confirm({
      title: `Record ${peso(amt)} ${method}?`,
      message: isWallet
        ? `${method} ${digitsOnly(wallet)} · Ref ${digitsOnly(reference)}${isStaff ? '' : '\nStaff will verify the reference no. before it counts as paid.'}`
        : `Cash payment for ${claimCode}.`,
      confirmText: 'Record payment',
    });
    if (!ok) return;
    await api.post<OrderDetail>(`/orders/${orderId}/payments`, body, { idempotencyKey: idem.keyFor({ orderId, ...body }) });
    idem.reset();
    toast(isStaff || !isWallet ? 'Payment recorded' : 'Payment sent for verification');
    navigation.goBack();
  });
  const record = () => {
    setTouched(true);
    if (valid) void submit.run();
  };
  const chain = useInputChain(record);

  return (
    <FormScreen
      footer={<PrimaryButton title={`Record ${amt && !errors.amount ? peso(amt) : 'payment'}`} icon="cash-outline" loading={submit.busy} onPress={record} style={s.flex} />}
    >
      <Card style={s.balance}>
        <Text style={s.balanceLabel}>Balance for {claimCode}</Text>
        <AnimatedAmount value={balance} style={s.balanceValue} />
      </Card>
      <Segmented
        label="Payment method"
        value={method}
        onChange={(m) => { setMethod(m); setTouched(false); }}
        options={(isStaff ? (['Cash', 'GCash', 'Maya'] as const) : (['GCash', 'Maya'] as const)).map((m) => ({ value: m, label: m }))}
      />
      <Card>
        <InputField {...chain(0)} label="Amount (₱)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.,]/g, ''))}
          keyboardType="decimal-pad" error={touched || amount === '' ? errors.amount : amt !== null && amt > balance ? errors.amount : null} maxLength={9} selectTextOnFocus />
        {isWallet ? (
          <Animated.View key="wallet" entering={enter} exiting={leave} layout={layout} style={s.gap}>
            {!isStaff ? <Muted>Send the payment with your {method} app first, then enter the details below.</Muted> : null}
            <InputField
              {...chain(1)}
              label={`${method} number`}
              value={wallet}
              onChangeText={(v) => setWallet(v.replace(/[^\d\s-]/g, ''))}
              keyboardType="phone-pad"
              placeholder="09171234567"
              maxLength={13}
              error={errors.wallet}
              hint="11 digits starting with 09"
            />
            <InputField
              {...chain(2, 'done')}
              label="Reference no."
              value={reference}
              onChangeText={(v) => setReference(v.replace(/[^\d\s-]/g, ''))}
              keyboardType="number-pad"
              placeholder="From your payment receipt"
              maxLength={16}
              error={errors.reference}
              hint="8 to 13 digits, from the payment receipt"
            />
          </Animated.View>
        ) : (
          <Animated.View key="cash" entering={enter} exiting={leave} layout={layout} style={s.gap}>
            <InputField {...chain(1, 'done')} label="Cash received (optional)" value={cashReceived} onChangeText={(v) => setCashReceived(v.replace(/[^\d.,]/g, ''))}
              keyboardType="decimal-pad" maxLength={9} hint="Shows the change to give back" />
            {change !== null ? (
              <Animated.View entering={enter} exiting={leave}>
                <View style={s.change} accessible accessibilityLabel={`Change to give: ${peso(change)}`}>
                  <Text style={s.changeLabel}>Change to give</Text>
                  <AnimatedAmount value={change} style={s.changeValue} />
                </View>
              </Animated.View>
            ) : null}
          </Animated.View>
        )}
        {submit.error ? <Banner tone="danger" icon="alert-circle" text={submit.error.message} /> : null}
      </Card>
    </FormScreen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: space.md },
  balance: { alignItems: 'center', gap: space.xs },
  balanceLabel: { fontSize: font.sm, color: colors.textMuted, fontWeight: '600' },
  balanceValue: { fontSize: font.hero },
  change: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: space.md, borderRadius: 12, backgroundColor: colors.successSoft },
  changeLabel: { fontSize: font.md, fontWeight: '700', color: colors.success },
  changeValue: { fontSize: font.xl, color: colors.success },
});
