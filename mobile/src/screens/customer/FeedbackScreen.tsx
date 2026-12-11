// 1–5 star rating + optional comment once an order is completed (one rating per order).
// Stars pop when tapped; the Submit button stays above the keyboard while typing a comment.
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { useDialog } from '../../components/dialogs';
import { PressableScale } from '../../components/motion';
import { Banner, Card, FormScreen, InputField, Muted, PrimaryButton } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { api } from '../../lib/api';
import { useAction, useIdempotentKey } from '../../lib/hooks';
import { colors, font, TOUCH } from '../../theme';

const LABELS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

function Star({ n, rating, onPress }: { n: number; rating: number; onPress: () => void }) {
  const on = n <= rating;
  const pop = useSharedValue(1);
  useEffect(() => {
    if (on) pop.value = withSequence(withTiming(1.25, { duration: 110 }), withTiming(1, { duration: 140 }));
  }, [on, pop]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  return (
    <PressableScale
      onPress={onPress}
      scaleTo={0.9}
      accessibilityRole="radio"
      accessibilityState={{ checked: rating === n, selected: rating === n }}
      accessibilityLabel={`${n} star${n > 1 ? 's' : ''}, ${LABELS[n]}`}
      style={s.star}
    >
      <Animated.Text style={[s.starText, { color: on ? colors.warning : colors.border }, style]}>★</Animated.Text>
    </PressableScale>
  );
}

export function FeedbackScreen({ route, navigation }: RootScreenProps<'Feedback'>) {
  const { orderId, claimCode } = route.params;
  const { toast } = useDialog();
  const idem = useIdempotentKey();
  const [rating, setRating] = useState(route.params.rating ?? 0);
  const [comment, setComment] = useState('');
  const submit = useAction(async () => {
    const body = { rating, comment: comment.trim() || undefined };
    await api.post(`/orders/${orderId}/feedback`, body, { idempotencyKey: idem.keyFor({ orderId, ...body }) });
    toast('Thank you for your feedback!');
    navigation.goBack();
  });

  return (
    <FormScreen
      footer={<PrimaryButton title={rating ? `Submit ${rating}-star rating` : 'Submit rating'} icon="star" disabled={rating === 0} loading={submit.busy}
        onPress={() => void submit.run()} style={{ flex: 1 }} />}
    >
      <Card>
        <Text style={s.title}>How was order {claimCode}?</Text>
        <View style={s.stars} accessibilityRole="radiogroup" accessibilityLabel="Rating from 1 to 5 stars">
          {[1, 2, 3, 4, 5].map((n) => <Star key={n} n={n} rating={rating} onPress={() => setRating(n)} />)}
        </View>
        <Muted style={s.center}>{rating ? LABELS[rating] : 'Tap a star to rate'}</Muted>
        <InputField label="Comment (optional)" value={comment} onChangeText={setComment} multiline maxLength={500}
          placeholder="e.g. Mabango at maayos ang tiklop!" hint={`${comment.length}/500`} />
        {submit.error ? <Banner tone="danger" icon="alert-circle" text={submit.error.message} /> : null}
      </Card>
    </FormScreen>
  );
}

const s = StyleSheet.create({
  title: { fontSize: font.xl, fontWeight: '700', color: colors.text },
  stars: { flexDirection: 'row', justifyContent: 'center', gap: 4 },
  star: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
  starText: { fontSize: 40 },
  center: { textAlign: 'center' },
});
