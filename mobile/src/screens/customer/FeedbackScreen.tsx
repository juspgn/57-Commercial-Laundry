import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useDialog } from '../../components/dialogs';
import { Banner, Button, Card, Muted, Screen, TextField } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useAction, useIdempotentKey } from '../../lib/hooks';
import { colors, TOUCH } from '../../theme';

const LABELS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

export function FeedbackScreen({ route, navigation }: RootScreenProps<'Feedback'>) {
  const { orderId, claimCode } = route.params;
  const { toast } = useDialog();
  const idem = useIdempotentKey();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const submit = useAction(async () => {
    const body = { rating, comment: comment.trim() || undefined };
    await api.post(`/orders/${orderId}/feedback`, body, { idempotencyKey: idem.keyFor({ orderId, ...body }) });
    toast('Thank you for your feedback!');
    navigation.goBack();
  });

  return (
    <Screen>
      <Card>
        <Text style={s.title}>How was order {claimCode}?</Text>
        <View style={s.stars} accessibilityRole="radiogroup" accessibilityLabel="Rating from 1 to 5 stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable
              key={n}
              onPress={() => setRating(n)}
              accessibilityRole="radio"
              accessibilityState={{ checked: rating === n }}
              accessibilityLabel={`${n} star${n > 1 ? 's' : ''}, ${LABELS[n]}`}
              style={s.star}
            >
              <Text style={[s.starText, { color: n <= rating ? '#B45309' : colors.border }]}>★</Text>
            </Pressable>
          ))}
        </View>
        <Muted>{rating ? LABELS[rating] : 'Tap a star to rate'}</Muted>
        <TextField label="Comment (optional)" value={comment} onChangeText={setComment} multiline maxLength={500}
          placeholder="e.g. Mabango at maayos ang tiklop!" />
        {submit.error ? <Banner tone="danger" icon="alert-circle" text={submit.error.message} /> : null}
        <Button title="Submit rating" variant="cta" disabled={rating === 0} loading={submit.busy} onPress={() => void submit.run()} />
      </Card>
    </Screen>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  stars: { flexDirection: 'row', justifyContent: 'center', gap: 4 },
  star: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
  starText: { fontSize: 40 },
});
