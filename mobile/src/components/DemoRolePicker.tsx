// Demo role switcher / login helper for testing and the capstone defense: one tap signs in
// as the seeded Customer, Staff or Owner account. Only shown against the offline demo server
// (EXPO_PUBLIC_AUTH_MODE=demo); the online build never lists or accepts these accounts.
import type { Role } from '@labahub/shared';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { config } from '../config';
import { api } from '../lib/api';
import { colors, font, radius, space } from '../theme';
import { PressableScale } from './motion';
import { Icon, type IconName } from './ui';

export interface DemoAccount {
  email: string;
  full_name: string;
  role: Role;
}

/** Password of the seeded accounts on the offline demo server (supabase/seed.sql) only. */
export const DEMO_PASSWORD = 'LabaHub#2026';

const DEMO_ROLES: { role: Role; label: string; icon: IconName; prefer?: string }[] = [
  { role: 'Customer', label: 'Customer', icon: 'person-outline', prefer: 'Maria Santos' },
  { role: 'Staff', label: 'Staff', icon: 'shirt-outline', prefer: 'Ramon Bautista' },
  { role: 'Admin', label: 'Owner', icon: 'storefront-outline' },
];

/** One seeded account per role, in Customer → Staff → Owner order (empty outside demo mode). */
export function useDemoAccounts() {
  const [demo, setDemo] = useState<DemoAccount[]>([]);
  useEffect(() => {
    if (config.authMode !== 'demo') return;
    api.get<DemoAccount[]>('/auth/demo-accounts').then(setDemo).catch(() => setDemo([]));
  }, []);
  return DEMO_ROLES.flatMap((r) => {
    const account = demo.find((a) => a.role === r.role && a.full_name === r.prefer) ?? demo.find((a) => a.role === r.role);
    return account ? [{ ...r, account }] : [];
  });
}

export function DemoRolePicker({ title, currentEmail, busy, onPick }: {
  title: string;
  /** The signed-in account, shown as "You". */
  currentEmail?: string | null;
  busy?: boolean;
  onPick: (account: DemoAccount) => void;
}) {
  const picks = useDemoAccounts();
  if (picks.length === 0) return null;
  return (
    <View style={s.demo}>
      <Text style={s.title}>{title}</Text>
      <View style={s.row}>
        {picks.map((p) => {
          const current = p.account.email === currentEmail;
          return (
            <PressableScale
              key={p.role}
              disabled={busy || current}
              onPress={() => onPick(p.account)}
              accessibilityRole="button"
              accessibilityState={{ disabled: !!busy || current, selected: current }}
              accessibilityLabel={current ? `${p.label}: signed in as ${p.account.full_name}` : `Sign in as ${p.account.full_name}, ${p.label}`}
              style={[s.chip, current && s.chipOn]}
            >
              <Icon name={p.icon} color={current ? colors.white : colors.primary} />
              <Text style={[s.chipText, current && s.chipTextOn]}>{p.label}</Text>
              <Text style={[s.chipSub, current && s.chipTextOn]} numberOfLines={1}>{current ? 'You' : p.account.full_name.split(' ')[0]}</Text>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  demo: { padding: space.md, borderRadius: radius.lg, backgroundColor: colors.primarySoft, gap: space.sm },
  title: { color: colors.primaryDark, fontSize: font.sm, fontWeight: '700', textAlign: 'center' },
  row: { flexDirection: 'row', gap: space.sm },
  chip: {
    flex: 1, minHeight: 72, borderRadius: radius.md, backgroundColor: colors.white,
    alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: space.sm, paddingHorizontal: space.xs,
  },
  chipOn: { backgroundColor: colors.primary },
  chipText: { color: colors.primary, fontSize: font.sm, fontWeight: '700' },
  chipSub: { color: colors.textMuted, fontSize: font.xs },
  chipTextOn: { color: colors.white },
});
