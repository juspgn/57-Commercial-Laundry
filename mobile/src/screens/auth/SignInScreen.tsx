// Sign in. Keyboard-safe: the blue header shrinks while the keyboard is open and the screen
// scrolls so the whole form, including the Sign in button, stays above the keyboard; the
// first tap on the button signs in (taps are "handled", they don't just close the keyboard).
// Email → Next → Password → Go submits.
import { useNavigation } from '@react-navigation/native';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type ViewInstance } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DEMO_PASSWORD, DemoRolePicker } from '../../components/DemoRolePicker';
import { layout, useKeyboardVisible } from '../../components/motion';
import { Banner, Button, Icon, InputField, PrimaryButton, ScreenContainer, useInputChain } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { useAction } from '../../lib/hooks';
import { colors, font, motion, space, TOUCH } from '../../theme';

export function SignInScreen() {
  const nav = useNavigation();
  const insets = useSafeAreaInsets();
  const { signIn } = useAuth();
  const keyboard = useKeyboardVisible();
  const formRef = useRef<ViewInstance>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const { run, busy, error } = useAction(signIn);

  const canSubmit = /\S+@\S+\.\S+/.test(email.trim()) && password.length >= 6;
  const submit = () => {
    if (canSubmit && !busy) void run(email.trim(), password);
  };
  const chain = useInputChain(submit);

  return (
    <ScreenContainer edges={['top']} backgroundColor={colors.primary} style={styles.content} keepVisible={formRef}>
      <Animated.View layout={layout} style={[styles.hero, keyboard && styles.heroCompact]}>
        <Animated.View layout={layout} style={[styles.logoBadge, keyboard && styles.logoBadgeCompact]}>
          <Text style={[styles.logoEmoji, keyboard && styles.logoEmojiCompact]} accessibilityElementsHidden importantForAccessibility="no">🧺</Text>
        </Animated.View>
        <Animated.Text layout={layout} style={[styles.brand, keyboard && styles.brandCompact]} accessibilityRole="header">57 Commercial Laundry</Animated.Text>
        {!keyboard ? (
          <Animated.View entering={FadeIn.duration(motion.base)} exiting={FadeOut.duration(motion.fast)} style={styles.heroText}>
            <Text style={styles.tagline}>Laba made easy.</Text>
            <Text style={styles.sub}>Book a pickup, track every step, pay with GCash or Maya.</Text>
          </Animated.View>
        ) : null}
      </Animated.View>

      <View style={[styles.sheet, { paddingBottom: space.xl + insets.bottom }]}>
        <View ref={formRef} collapsable={false} style={styles.form}>
          <Text style={styles.title}>Welcome back</Text>
          <InputField
            {...chain(0)}
            label="Email"
            leftIcon="mail-outline"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            placeholder="you@example.com"
          />
          <InputField
            {...chain(1, 'go')}
            label="Password"
            leftIcon="lock-closed-outline"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoComplete="current-password"
            textContentType="password"
            placeholder="Your password"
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
          <PrimaryButton title="Sign in" icon="log-in-outline" loading={busy} disabled={!canSubmit} onPress={submit} />
        </View>

        <View style={styles.signupRow}>
          <Text style={styles.muted}>New to 57 Commercial Laundry?</Text>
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

        <DemoRolePicker
          title="Try the demo · one tap signs you in"
          busy={busy}
          onPick={(a) => {
            setEmail(a.email);
            setPassword(DEMO_PASSWORD);
            void run(a.email, DEMO_PASSWORD);
          }}
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { padding: 0, paddingBottom: 0, gap: 0, flexGrow: 1 },
  hero: { alignItems: 'center', paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: space.xl + space.xs, gap: space.xs },
  heroCompact: { flexDirection: 'row', justifyContent: 'center', paddingTop: space.md, paddingBottom: space.md, gap: space.sm },
  heroText: { alignItems: 'center', gap: space.xs },
  logoBadge: {
    width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center', justifyContent: 'center', marginBottom: space.xs,
  },
  logoBadgeCompact: { width: 40, height: 40, borderRadius: 20, marginBottom: 0 },
  logoEmoji: { fontSize: 34 },
  logoEmojiCompact: { fontSize: 22 },
  brand: { color: colors.white, fontSize: 32, lineHeight: 38, fontWeight: '800', letterSpacing: 0.3, textAlign: 'center' },
  brandCompact: { fontSize: font.xxl, lineHeight: 30 },
  tagline: { color: colors.white, fontSize: font.xl, fontWeight: '700' },
  sub: { color: colors.primaryTint, fontSize: font.md, textAlign: 'center', maxWidth: 300, lineHeight: 21 },
  sheet: {
    flexGrow: 1, backgroundColor: colors.card, borderTopLeftRadius: 28, borderTopRightRadius: 28,
    paddingHorizontal: space.xl, paddingTop: space.xl, gap: space.md,
  },
  form: { gap: space.md },
  title: { fontSize: font.xxl, fontWeight: '800', color: colors.text },
  eye: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  signupRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: space.xs },
  muted: { color: colors.textMuted, fontSize: font.md },
  linkHit: { minHeight: TOUCH, justifyContent: 'center' },
  link: { color: colors.primary, fontSize: font.md, fontWeight: '700' },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  line: { flex: 1, height: 1, backgroundColor: colors.divider },
  orText: { color: colors.textMuted, fontSize: font.sm },
});
