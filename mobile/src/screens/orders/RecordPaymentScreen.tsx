// Record a payment. Staff: Cash/GCash/Maya, saved as Verified. Customers: GCash/Maya only,
// saved as Pending until staff verify the reference no. Live checks: wallet number = 11 digits
// starting with 09; reference no. = 8–13 digits (uniqueness is enforced by the database).
import { digitsOnly, hasAtMostDecimals, peso, validateMobile, validateReference, type OrderDetail, type PaymentMethod } from '@labahub/shared';
import { useState } from 'react';
import { parseQty } from '../../components/ServicePicker';
import { useDialog } from '../../components/dialogs';
import { Banner, Button, Card, Muted, Row, Screen, Segmented, TextField } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { useAction, useIdempotentKey } from '../../lib/hooks';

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
  const [touched, setTouched] = useState(false);

  const isWallet = method !== 'Cash';
  const amt = parseQty(amount);
  const errors = {
    amount: amt === null || amt <= 0 ? 'Enter the amount' : !hasAtMostDecimals(amt, 2) ? 'Use at most 2 decimal places'
      : amt > balance ? `Cannot be more than the ${peso(balance)} balance` : null,
    wallet: isWallet && (touched || wallet) ? validateMobile(wallet) : null,
    reference: isWallet && (touched || reference) ? validateReference(reference) : null,
  };
  const valid = !errors.amount && (!isWallet || (!validateMobile(wallet) && !validateReference(reference)));
  const [cashReceived, setCashReceived] = useState('');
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

  return (
    <Screen>
      <Card>
        <Row label={`Balance for ${claimCode}`} value={peso(balance)} strong />
      </Card>
      <Segmented
        label="Payment method"
        value={method}
        onChange={(m) => { setMethod(m); setTouched(false); }}
        options={(isStaff ? (['Cash', 'GCash', 'Maya'] as const) : (['GCash', 'Maya'] as const)).map((m) => ({ value: m, label: m }))}
      />
      <Card>
        <TextField label="Amount (₱)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.,]/g, ''))}
          keyboardType="decimal-pad" error={touched ? errors.amount : null} maxLength={9} />
        {isWallet ? (
          <>
            {!isStaff ? <Muted>Send the payment with your {method} app first, then enter the details below.</Muted> : null}
            <TextField
              label={`${method} number`}
              value={wallet}
              onChangeText={(v) => setWallet(v.replace(/[^\d\s-]/g, ''))}
              keyboardType="phone-pad"
              placeholder="09171234567"
              maxLength={13}
              error={errors.wallet}
              hint="11 digits starting with 09"
            />
            <TextField
              label="Reference no."
              value={reference}
              onChangeText={(v) => setReference(v.replace(/[^\d\s-]/g, ''))}
              keyboardType="number-pad"
              placeholder="From your payment receipt"
              maxLength={16}
              error={errors.reference}
              hint="8 to 13 digits, from the payment receipt"
            />
          </>
        ) : (
          <TextField label="Cash received (optional)" value={cashReceived} onChangeText={(v) => setCashReceived(v.replace(/[^\d.,]/g, ''))}
            keyboardType="decimal-pad" maxLength={9} hint="Shows the change to give back" />
        )}
        {change !== null ? <Banner tone="info" icon="cash" text={`Change to give: ${peso(change)}`} /> : null}
        {submit.error ? <Banner tone="danger" icon="alert-circle" text={submit.error.message} /> : null}
        <Button
          title={`Record ${amt ? peso(amt) : 'payment'}`}
          variant="cta"
          loading={submit.busy}
          onPress={() => {
            setTouched(true);
            if (valid) void submit.run();
          }}
        />
      </Card>
    </Screen>
  );
}
