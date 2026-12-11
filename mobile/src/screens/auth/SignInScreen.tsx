import { useNavigation } from '@react-navigation/native';
import type { Role } from '@labahub/shared';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Banner, Button, Icon, TextField, type IconName } from '../../components/ui';
import { config } from '../../config';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useAction } from '../../lib/hooks';
import { colors, font, radius, space, TOUCH } from '../../theme';

interface DemoAccount {
  email: string;
  full_name: string;
  role: Role;
}

/** Password of the seeded accounts on the offline demo server (supabase/seed.sql) only. */
const DEMO_PASSWORD = 'LabaHub#2026';

/** One-tap demo sign-in, one button per role (offline demo server only). */
const DEMO_ROLES: { role: Role; label: string; icon: IconName; prefer?: string }[] = [
  { role: 'Customer', label: 'Customer', icon: 'person-outline', prefer: 'Maria Santos' },
  { role: 'Staff', label: 'Staff', icon: 'shirt-outline', prefer: 'Ramon Bautista' },
  { role: 'Admin', label: 'Owner', icon: 'storefront-outline' },
];

export function SignInScreen() {
  const nav = useNavigation();
  const insets = useSafeAreaInsets();
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [demo, setDemo] = useState<DemoAccount[]>([]);
  const { run, busy, error } = useAction(signIn);

  useEffect(() => {
    if (config.authMode !== 'demo') return;
    api.get<DemoAccount[]>('/auth/demo-accounts').then(setDemo).catch(() => setDemo([]));
  }, []);

  const canSubmit = /\S+@\S+\.\S+/.test(email.trim()) && password.length >= 6;
  const submit = () => {
    if (canSubmit && !busy) void run(email.trim(), password);
  };

  const demoPicks = DEMO_ROLES.flatMap((r) => {
    const account = demo.find((a) => a.role === r.role && a.full_name === r.prefer) ?? demo.find((a) => a.role === r.role);
    return account ? [{ ...r, account }] : [];
  });

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.hero}>
            <View style={styles.logoBadge}>
              <Text style={styles.logoEmoji} accessibilityElementsHidden importantForAccessibility="no">🧺</Text>
            </View>
            <Text style={styles.brand} accessibilityRole="header">LabaHub</Text>
            <Text style={styles.tagline}>Laba made easy.</Text>
            <Text style={styles.sub}>Book a pickup, track every step, pay with GCash or Maya.</Text>
          </View>

          <View style={[styles.sheet, { paddingBottom: space.xl + insets.bottom }]}>
            <Text style={styles.title}>Welcome back</Text>

            <TextField
              label="Email"
              leftIcon="mail-outline"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              textContentType="emailAddress"
              placeholder="you@example.com"
              returnKeyType="next"
            />
            <TextField
              label="Password"
              leftIcon="lock-closed-outline"
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoComplete="current-password"
              textContentType="password"
              placeholder="Your password"
              returnKeyType="go"
              onSubmitEditing={submit}
              right={
                <Pressable
                  onPress={() => setShowPassword((v) => !v)}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                  style={styles.eye}
                >
                  <Icon name={showPassword ? 'eye-off-outline' : 'eye-outline'} color={colors.primary} />
                </Pressable>
              }
            />

            {error ? <Banner tone="danger" icon="alert-circle" text={error.message} /> : null}
            <Button title="Sign in" variant="cta" loading={busy} disabled={!canSubmit} onPress={submit} />

            <View style={styles.signupRow}>
              <Text style={styles.muted}>New to LabaHub?</Text>
              <Pressable onPress={() => nav.navigate('SignUp')} accessibilityRole="link" style={styles.linkHit}>
                <Text style={styles.link}>Create an account</Text>
              </Pressable>
            </View>

            <View style={styles.orRow}>
              <View style={styles.line} />
              <Text style={styles.orText}>or</Text>
              <View style={styles.line} />
            </View>

            <Button
              title="Track an order"
              icon="qr-code-outline"
              variant="secondary"
              accessibilityHint="Check an order's status with its claim code. No account needed."
              onPress={() => nav.navigate('Track')}
            />

            {demoPicks.length > 0 ? (
              <View style={styles.demo}>
                <Text style={styles.demoTitle}>Try the demo · one tap signs you in</Text>
                <View style={styles.demoRow}>
                  {demoPicks.map((p) => (
                    <Pressable
                      key={p.role}
                      disabled={busy}
                      onPress={() => {
                        setEmail(p.account.email);
                        setPassword(DEMO_PASSWORD);
                        void run(p.account.email, DEMO_PASSWORD);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Sign in as ${p.account.full_name}, ${p.label}`}
                      style={({ pressed }) => [styles.demoChip, pressed && styles.pressed]}
                    >
                      <Icon name={p.icon} color={colors.primary} />
                      <Text style={styles.demoChipText}>{p.label}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.primary },
  flex: { flex: 1 },
  scroll: { flexGrow: 1 },
  hero: { alignItems: 'center', paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: space.xl + space.xs, gap: space.xs },
  logoBadge: {
    width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center', justifyContent: 'center', marginBottom: space.xs,
  },
  logoEmoji: { fontSize: 34 },
  brand: { color: colors.white, fontSize: 36, fontWeight: '800', letterSpacing: 0.5 },
  tagline: { color: colors.white, fontSize: font.xl, fontWeight: '700' },
  sub: { color: colors.primarySoft, fontSize: font.md, textAlign: 'center', maxWidth: 300, lineHeight: 21 },
  sheet: {
    flexGrow: 1, backgroundColor: colors.card, borderTopLeftRadius: 28, borderTopRightRadius: 28,
    paddingHorizontal: space.xl, paddingTop: space.xl, gap: space.md,
  },
  title: { fontSize: font.xxl, fontWeight: '800', color: colors.text },
  eye: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  signupRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: space.xs },
  muted: { color: colors.textMuted, fontSize: font.md },
  linkHit: { minHeight: TOUCH, justifyContent: 'center' },
  link: { color: colors.primary, fontSize: font.md, fontWeight: '700' },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  line: { flex: 1, height: 1, backgroundColor: colors.divider },
  orText: { color: colors.textMuted, fontSize: font.sm },
  demo: { marginTop: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.primarySoft, gap: space.sm },
  demoTitle: { color: colors.primaryDark, fontSize: font.sm, fontWeight: '700', textAlign: 'center' },
  demoRow: { flexDirection: 'row', gap: space.sm },
  demoChip: {
    flex: 1, minHeight: 64, borderRadius: radius.md, backgroundColor: colors.white,
    alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: space.sm,
  },
  demoChipText: { color: colors.primary, fontSize: font.sm, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
