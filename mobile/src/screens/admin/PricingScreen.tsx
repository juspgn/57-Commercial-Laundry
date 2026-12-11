// Admin pricing: services/add-ons (each price change is audit-logged as price.changed) and
// promo codes. New prices apply to NEW orders only: existing orders keep their snapshot.
import { useNavigation } from '@react-navigation/native';
import { formatQty, peso, type Promo, type Service } from '@labahub/shared';
import { StyleSheet, Text, View } from 'react-native';
import { useDialog } from '../../components/dialogs';
import { SkeletonScreen } from '../../components/motion';
import { Badge, Banner, Button, Card, ErrorState, Muted, Screen, SectionTitle } from '../../components/ui';
import { api, newId } from '../../lib/api';
import { invalidateCatalog } from '../../lib/catalog';
import { useAction, useQuery } from '../../lib/hooks';
import { colors, font, space } from '../../theme';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function PricingScreen() {
  const nav = useNavigation();
  const { confirm, toast } = useDialog();
  const services = useQuery(() => api.get<Service[]>('/admin/services', { all: true }), []);
  const promos = useQuery(() => api.get<Promo[]>('/promos'), []);
  const removePromo = useAction(async (p: Promo) => {
    if (!(await confirm({ title: `Deactivate ${p.code}?`, message: 'Customers can no longer use it. Past orders keep their discount.', confirmText: 'Deactivate', destructive: true }))) return;
    await api.del(`/promos/${p.id}`, { idempotencyKey: newId() });
    toast(`${p.code} deactivated`, 'info');
    void promos.reload({ silent: true });
  });

  if (services.loading || promos.loading) return <SkeletonScreen count={3} label="Loading prices and promos" />;
  if (!services.data || !promos.data) return <ErrorState error={services.error ?? promos.error} onRetry={() => { void services.reload(); void promos.reload(); }} />;

  return (
    <Screen refreshing={services.refreshing} onRefresh={() => { invalidateCatalog(); void services.reload(); void promos.reload(); }}>
      <SectionTitle action={<Button small variant="ghost" icon="add" title="Add" onPress={() => nav.navigate('ServiceForm')} />}>Services & add-ons</SectionTitle>
      <Muted>Price changes apply to new orders. Orders already placed keep the price they were booked at.</Muted>
      {services.data.map((svc) => (
        <Card key={svc.id} onPress={() => nav.navigate('ServiceForm', { id: svc.id })} accessibilityLabel={`${svc.name}, ${peso(svc.price)}. Tap to edit`}>
          <View style={s.row}>
            <Text style={s.name}>{svc.name}</Text>
            <Text style={s.price}>{peso(svc.price)}<Text style={s.unit}>/{svc.unit === 'order' ? 'order' : svc.unit}</Text></Text>
          </View>
          <View style={s.row}>
            <Muted>{svc.kind === 'addon' ? 'Add-on' : svc.min_qty > 0 ? `Minimum ${formatQty(svc.min_qty, svc.unit)}` : 'No minimum'}</Muted>
            {!svc.is_active ? <Badge text="Inactive" bg={colors.divider} fg={colors.textMuted} /> : null}
          </View>
        </Card>
      ))}

      <SectionTitle action={<Button small variant="ghost" icon="add" title="Add" onPress={() => nav.navigate('PromoForm')} />}>Promo codes</SectionTitle>
      {removePromo.error ? <Banner tone="danger" text={removePromo.error.message} /> : null}
      {promos.data.map((p) => (
        <Card key={p.id}>
          <View style={s.row}>
            <Text style={s.code}>{p.code}</Text>
            <Text style={s.price}>{p.kind === 'percent' ? `${p.value}% off` : `${peso(p.value)} off`}</Text>
          </View>
          {p.note ? <Muted>{p.note}</Muted> : null}
          <Muted>
            {[p.weekday !== null ? `${WEEKDAYS[p.weekday]} only` : null, p.first_order_only ? 'first order only' : null,
              p.min_subtotal > 0 ? `min ${peso(p.min_subtotal)}` : null, `used ${p.times_used}${p.max_uses ? `/${p.max_uses}` : ''}`]
              .filter(Boolean).join(' · ')}
          </Muted>
          <Button small title="Deactivate" variant="danger" onPress={() => void removePromo.run(p)} />
        </Card>
      ))}
    </Screen>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  name: { fontSize: font.md, fontWeight: '700', color: colors.text, flex: 1 },
  code: { fontSize: font.lg, fontWeight: '800', color: colors.text, letterSpacing: 1 },
  price: { fontSize: font.lg, fontWeight: '800', color: colors.text },
  unit: { fontSize: font.sm, fontWeight: '600', color: colors.textMuted },
});
