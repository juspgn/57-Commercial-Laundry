// Public tracking (no account): claim code + last 4 digits of the mobile number.
// The API returns status and amounts only — no name, phone or full address.
import { normalizeClaimCode, peso, type Fulfillment, type OrderStatus, type PaymentStatus } from '@labahub/shared';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import Animated from 'react-native-reanimated';
import { enter } from '../../components/motion';
import { StatusTimeline } from '../../components/order';
import { Banner, Button, Card, FormScreen, InputField, PaymentBadge, Row, StatusBadge, useInputChain } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useAction } from '../../lib/hooks';
import { colors, font, numeric, space } from '../../theme';

interface Tracking {
  claim_code: string;
  status: OrderStatus;
  fulfillment: Fulfillment;
  payment_status: PaymentStatus;
  total_amount: number;
  balance: number;
  bill_is_final: boolean;
  summary: string;
  area: string | null;
  created_at: string;
  received_at: string | null;
  completed_at: string | null;
}

export function TrackScreen({ route }: RootScreenProps<'Track'>) {
  const [code, setCode] = useState(route.params?.code ?? '');
  const [last4, setLast4] = useState('');
  const [result, setResult] = useState<Tracking | null>(null);
  const normalized = normalizeClaimCode(code);
  const { run, busy, error } = useAction(async () => {
    if (!normalized) return;
    setResult(await api.get<Tracking>(`/track/${encodeURIComponent(normalized)}`, { last4 }));
  });
  const ready = !!normalized && last4.length === 4;
  const chain = useInputChain(() => { if (ready) void run(); });

  return (
    <FormScreen>
      <Card>
        <InputField
          {...chain(0)}
          label="Claim code"
          value={code}
          onChangeText={(v) => setCode(v.toUpperCase())}
          placeholder="LND-0142"
          autoCapitalize="characters"
          autoCorrect={false}
          error={code && !normalized ? 'Claim codes look like LND-0142' : null}
          hint={normalized && normalized !== code ? `We will look up ${normalized}` : undefined}
        />
        <InputField
          {...chain(1, 'search')}
          label="Last 4 digits of your mobile number"
          value={last4}
          onChangeText={(v) => setLast4(v.replace(/\D/g, '').slice(0, 4))}
          keyboardType="number-pad"
          maxLength={4}
          placeholder="4567"
        />
        {error ? <Banner tone="danger" icon="alert-circle" text={error.message} /> : null}
        <Button title="Track order" icon="search" loading={busy} disabled={!ready} onPress={() => void run()} />
      </Card>

      {result ? (
        <Animated.View entering={enter} style={s.result}>
          <Card>
            <Row label={<Text style={s.code}>{result.claim_code}</Text>} value={<StatusBadge status={result.status} />} />
            <Text style={s.body}>{result.summary}</Text>
            <Text style={s.body}>{result.area ? `${result.fulfillment} · ${result.area}` : result.fulfillment}</Text>
            <Row label={result.bill_is_final ? 'Total' : 'Estimated total'} value={peso(result.total_amount)} strong />
            <Row label="Payment" value={<PaymentBadge status={result.payment_status} />} />
            {result.balance > 0 ? <Row label="Balance due" value={peso(result.balance)} tone="danger" /> : null}
          </Card>
          <StatusTimeline status={result.status} fulfillment={result.fulfillment} />
        </Animated.View>
      ) : null}
    </FormScreen>
  );
}

const s = StyleSheet.create({
  result: { gap: space.md },
  code: { fontWeight: '800', fontSize: font.xl, color: colors.text, ...numeric },
  body: { fontSize: font.md, color: colors.text },
});
