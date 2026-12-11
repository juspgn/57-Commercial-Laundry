// Public tracking (no account): claim code + last 4 digits of the mobile number.
// The API returns status and amounts only — no name, phone or full address.
import { normalizeClaimCode, peso, type Fulfillment, type OrderStatus, type PaymentStatus } from '@labahub/shared';
import { useState } from 'react';
import { Text } from 'react-native';
import { StatusTimeline } from '../../components/order';
import { Banner, Button, Card, PaymentBadge, Row, Screen, StatusBadge, TextField } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useAction } from '../../lib/hooks';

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

  return (
    <Screen>
      <Card>
        <TextField
          label="Claim code"
          value={code}
          onChangeText={(v) => setCode(v.toUpperCase())}
          placeholder="LND-0142"
          autoCapitalize="characters"
          error={code && !normalized ? 'Claim codes look like LND-0142' : null}
          hint={normalized && normalized !== code ? `We will look up ${normalized}` : undefined}
        />
        <TextField
          label="Last 4 digits of your mobile number"
          value={last4}
          onChangeText={(v) => setLast4(v.replace(/\D/g, '').slice(0, 4))}
          keyboardType="number-pad"
          maxLength={4}
          placeholder="4567"
        />
        {error ? <Banner tone="danger" icon="alert-circle" text={error.message} /> : null}
        <Button title="Track order" icon="search" loading={busy} disabled={!normalized || last4.length !== 4} onPress={() => void run()} />
      </Card>

      {result ? (
        <>
          <Card>
            <Row label={<Text style={{ fontWeight: '800', fontSize: 20 }}>{result.claim_code}</Text>} value={<StatusBadge status={result.status} />} />
            <Text>{result.summary}</Text>
            {result.area ? <Text>{result.fulfillment} · {result.area}</Text> : <Text>{result.fulfillment}</Text>}
            <Row label={result.bill_is_final ? 'Total' : 'Estimated total'} value={peso(result.total_amount)} strong />
            <Row label="Payment" value={<PaymentBadge status={result.payment_status} />} />
            {result.balance > 0 ? <Row label="Balance due" value={peso(result.balance)} tone="danger" /> : null}
          </Card>
          <StatusTimeline status={result.status} fulfillment={result.fulfillment} />
        </>
      ) : null}
    </Screen>
  );
}
