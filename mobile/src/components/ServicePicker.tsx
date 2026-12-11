// Service + add-on picker shared by customer booking (estimated qty) and the staff counter
// (actual weighed qty). Quantities use decimal-pad (kg) or number-pad (pieces/pairs).
import { formatQty, hasAtMostDecimals, peso, type BillLineInput, type Service } from '@labahub/shared';
import { StyleSheet, View } from 'react-native';
import { space } from '../theme';
import { Checkbox, TextField } from './ui';

export type Selection = Record<string, { on: boolean; qty: string }>;

export function parseQty(text: string): number | null {
  const n = Number(text.replace(',', '.').trim());
  return text.trim() === '' || !Number.isFinite(n) ? null : n;
}

/** Validates the selection and turns it into API items + bill lines (for the live estimate). */
export function readSelection(services: Service[], sel: Selection, mode: 'estimate' | 'actual') {
  const items: { service_id: string; qty: number }[] = [];
  const lines: (BillLineInput & { service: Service })[] = [];
  const errors: Record<string, string> = {};
  for (const svc of services) {
    const entry = sel[svc.id];
    if (!entry?.on) continue;
    let qty: number | null;
    if (svc.kind === 'addon') {
      qty = 1;
    } else {
      qty = parseQty(entry.qty);
      // Customers may leave the weight blank: the bill starts at the minimum until staff weigh it.
      if (qty === null && mode === 'estimate') qty = svc.min_qty > 0 ? svc.min_qty : 1;
      if (qty === null) errors[svc.id] = svc.unit === 'kg' ? 'Enter the weight in kg' : 'Enter how many';
      else if (qty <= 0) errors[svc.id] = 'Must be more than 0';
      else if (qty > 500) errors[svc.id] = 'That is too large: check the number';
      else if (!hasAtMostDecimals(qty, 2)) errors[svc.id] = 'Use at most 2 decimal places';
      else if (svc.unit !== 'kg' && !Number.isInteger(qty)) errors[svc.id] = 'Use a whole number';
    }
    if (qty !== null && !errors[svc.id]) {
      items.push({ service_id: svc.id, qty });
      lines.push({ service: svc, kind: svc.kind, unitPrice: svc.price, minQty: svc.min_qty, qty });
    }
  }
  const hasService = lines.some((l) => l.kind === 'service');
  return { items, lines, errors, hasService };
}

export function ServicePicker({ services, selection, onChange, mode, errors }: {
  services: Service[];
  selection: Selection;
  onChange: (next: Selection) => void;
  mode: 'estimate' | 'actual';
  errors: Record<string, string>;
}) {
  const set = (id: string, patch: Partial<{ on: boolean; qty: string }>) =>
    onChange({ ...selection, [id]: { on: selection[id]?.on ?? false, qty: selection[id]?.qty ?? '', ...patch } });

  return (
    <View style={s.list}>
      {services.filter((x) => x.is_active).map((svc) => {
        const entry = selection[svc.id];
        const price = svc.kind === 'addon' ? `${peso(svc.price)} per order` : `${peso(svc.price)}/${svc.unit === 'pc' ? 'pc' : svc.unit}`;
        const min = svc.kind === 'service' && svc.min_qty > 0 ? ` · min ${formatQty(svc.min_qty, svc.unit)}` : '';
        return (
          <View key={svc.id} style={s.item}>
            <Checkbox label={svc.name} sub={`${price}${min}${svc.description ? ` · ${svc.description}` : ''}`} checked={!!entry?.on} onChange={(on) => set(svc.id, { on })} />
            {entry?.on && svc.kind === 'service' ? (
              <TextField
                label={svc.unit === 'kg' ? (mode === 'estimate' ? 'Estimated weight (kg)' : 'Actual weight (kg)') : svc.unit === 'pair' ? 'How many pairs?' : 'How many pieces?'}
                value={entry.qty}
                onChangeText={(qty) => set(svc.id, { qty: qty.replace(/[^\d.,]/g, '') })}
                keyboardType={svc.unit === 'kg' ? 'decimal-pad' : 'number-pad'}
                placeholder={svc.unit === 'kg' ? 'e.g. 6.5' : 'e.g. 2'}
                error={errors[svc.id]}
                hint={mode === 'estimate' && svc.unit === 'kg' ? `Not sure? Leave blank: we bill at least ${formatQty(svc.min_qty, 'kg')} until we weigh it.` : undefined}
                maxLength={6}
                style={s.qty}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  list: { gap: space.sm },
  item: { gap: space.xs },
  qty: { marginLeft: 38 },
});
