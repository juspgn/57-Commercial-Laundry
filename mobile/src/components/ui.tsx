// Shared UI primitives. Accessibility rules applied everywhere:
// - touch targets ≥ 48 px (TOUCH), roles + labels + states for screen readers
// - status shown as text + colour (never colour alone), AA contrast colours from theme.ts
// - loading, empty and error states with a clear next action
import Ionicons from '@expo/vector-icons/Ionicons';
import type { OrderStatus, PaymentStatus } from '@labahub/shared';
import type { ComponentProps, ReactNode } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput,
  View, type KeyboardTypeOptions, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native';
import type { ApiError } from '../lib/api';
import { colors, font, paymentColors, radius, shadow, space, statusColors, TOUCH } from '../theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export function Icon({ name, size = 20, color = colors.text }: { name: IconName; size?: number; color?: string }) {
  return <Ionicons name={name} size={size} color={color} accessibilityElementsHidden importantForAccessibility="no" />;
}

// ---------- Layout ----------
export function Screen({ children, refreshing, onRefresh, scroll = true, style }: {
  children: ReactNode; refreshing?: boolean; onRefresh?: () => void; scroll?: boolean; style?: StyleProp<ViewStyle>;
}) {
  if (!scroll) return <View style={[styles.screen, styles.screenPad, style]}>{children}</View>;
  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[styles.screenPad, style]}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[colors.primary]} /> : undefined}
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Card({ children, onPress, style, accessibilityLabel }: {
  children: ReactNode; onPress?: () => void; style?: StyleProp<ViewStyle>; accessibilityLabel?: string;
}) {
  if (!onPress) return <View style={[styles.card, style]}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.card, pressed && styles.pressed, style]}
    >
      {children}
    </Pressable>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle} accessibilityRole="header">{children}</Text>
      {action}
    </View>
  );
}

export function Row({ label, value, strong, muted, tone }: {
  label: ReactNode; value: ReactNode; strong?: boolean; muted?: boolean; tone?: 'success' | 'danger';
}) {
  const color = tone === 'success' ? colors.success : tone === 'danger' ? colors.danger : muted ? colors.textMuted : colors.text;
  const isText = (n: ReactNode) => typeof n === 'string' || typeof n === 'number';
  return (
    <View style={styles.row}>
      {isText(label) ? <Text style={[styles.rowLabel, strong && styles.strong, { color }]}>{label}</Text> : label}
      {isText(value) ? <Text style={[styles.rowValue, strong && styles.strong, { color }]}>{value}</Text> : value}
    </View>
  );
}

export const Divider = () => <View style={styles.divider} />;

export function Muted({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.muted, style]}>{children}</Text>;
}

// ---------- Buttons ----------
type Variant = 'primary' | 'cta' | 'secondary' | 'danger' | 'dangerSolid' | 'ghost';
export function Button({ title, onPress, variant = 'primary', icon, loading, disabled, small, accessibilityHint, style }: {
  title: string; onPress: () => void; variant?: Variant; icon?: IconName; loading?: boolean; disabled?: boolean;
  small?: boolean; accessibilityHint?: string; style?: StyleProp<ViewStyle>;
}) {
  const v = buttonVariants[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      hitSlop={small ? 6 : 0}
      style={({ pressed }) => [
        styles.button, small && styles.buttonSmall, { backgroundColor: v.bg, borderColor: v.border },
        pressed && styles.pressed, inactive && styles.disabled, style,
      ]}
    >
      {loading ? <ActivityIndicator color={v.fg} /> : icon ? <Icon name={icon} size={small ? 18 : 20} color={v.fg} /> : null}
      <Text style={[styles.buttonText, small && styles.buttonTextSmall, { color: v.fg }]} numberOfLines={1}>{title}</Text>
    </Pressable>
  );
}

const buttonVariants: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: colors.primary, fg: colors.white, border: colors.primary },
  cta: { bg: colors.cta, fg: colors.white, border: colors.cta },
  secondary: { bg: colors.white, fg: colors.primary, border: colors.primary },
  danger: { bg: colors.white, fg: colors.danger, border: colors.danger },
  dangerSolid: { bg: colors.danger, fg: colors.white, border: colors.danger },
  ghost: { bg: 'transparent', fg: colors.primary, border: 'transparent' },
};

// ---------- Inputs ----------
export function TextField({ label, error, hint, keyboardType, style, leftIcon, right, ...props }: TextInputProps & {
  label: string; error?: string | null; hint?: string; keyboardType?: KeyboardTypeOptions; style?: StyleProp<ViewStyle>;
  /** Decorative icon inside the box, before the text. */
  leftIcon?: IconName;
  /** Control inside the box, after the text (e.g. a show-password button). */
  right?: ReactNode;
}) {
  const boxed = !!leftIcon || !!right;
  const input = (
    <TextInput
      {...props}
      keyboardType={keyboardType}
      accessibilityLabel={label}
      accessibilityHint={error ?? hint}
      placeholderTextColor="#6B7280"
      style={[styles.input, !boxed && !!error && styles.inputError, props.multiline && styles.inputMultiline, boxed && styles.inputBare]}
    />
  );
  return (
    <View style={[styles.field, style]}>
      <Text style={styles.label}>{label}</Text>
      {boxed ? (
        <View style={[styles.inputBox, !!error && styles.inputError]}>
          {leftIcon ? <Icon name={leftIcon} color={colors.textMuted} /> : null}
          {input}
          {right}
        </View>
      ) : input}
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">{error}</Text>
      ) : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: {
  options: readonly { value: T; label: string; sub?: string }[]; value: T | null; onChange: (v: T) => void; label?: string;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segmented}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            accessibilityLabel={o.sub ? `${o.label}, ${o.sub}` : o.label}
            style={[styles.segment, selected && styles.segmentOn]}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextOn]}>{o.label}</Text>
            {o.sub ? <Text style={[styles.segmentSub, selected && styles.segmentTextOn]}>{o.sub}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({ label, selected, onPress, count }: { label: string; selected?: boolean; onPress: () => void; count?: number }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      style={[styles.chip, selected && styles.chipOn]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{count === undefined ? label : `${label} · ${count}`}</Text>
    </Pressable>
  );
}

export function Checkbox({ label, sub, checked, onChange }: { label: string; sub?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable
      onPress={() => onChange(!checked)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={sub ? `${label}, ${sub}` : label}
      style={styles.checkRow}
    >
      <Icon name={checked ? 'checkbox' : 'square-outline'} size={26} color={checked ? colors.primary : colors.textMuted} />
      <View style={{ flex: 1 }}>
        <Text style={styles.checkLabel}>{label}</Text>
        {sub ? <Text style={styles.hint}>{sub}</Text> : null}
      </View>
    </Pressable>
  );
}

// ---------- Badges ----------
export function Badge({ text, bg, fg, icon }: { text: string; bg: string; fg: string; icon?: string }) {
  return (
    <View style={[styles.badge, { backgroundColor: bg }]} accessibilityLabel={text}>
      <Text style={[styles.badgeText, { color: fg }]}>{icon ? `${icon} ${text}` : text}</Text>
    </View>
  );
}

export function StatusBadge({ status }: { status: OrderStatus }) {
  const c = statusColors[status];
  return <Badge text={status} bg={c.bg} fg={c.fg} icon={c.icon} />;
}

export function PaymentBadge({ status }: { status: PaymentStatus }) {
  const c = paymentColors[status];
  return <Badge text={status} bg={c.bg} fg={c.fg} icon={status === 'Paid' ? '✓' : status === 'Partial' ? '◐' : '!'} />;
}

// ---------- States ----------
export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <View style={styles.state} accessibilityLiveRegion="polite">
      <ActivityIndicator size="large" color={colors.primary} />
      <Text style={styles.stateText}>{label}</Text>
    </View>
  );
}

export function EmptyState({ icon = 'file-tray-outline', title, message, action }: {
  icon?: IconName; title: string; message?: string; action?: ReactNode;
}) {
  return (
    <View style={styles.state}>
      <Icon name={icon} size={44} color={colors.textMuted} />
      <Text style={styles.stateTitle}>{title}</Text>
      {message ? <Text style={styles.stateText}>{message}</Text> : null}
      {action}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError | null; onRetry?: () => void }) {
  return (
    <View style={styles.state} accessibilityRole="alert">
      <Icon name={error?.isNetwork ? 'cloud-offline-outline' : 'alert-circle-outline'} size={44} color={colors.danger} />
      <Text style={styles.stateTitle}>{error?.isNetwork ? 'You are offline' : 'Something went wrong'}</Text>
      <Text style={styles.stateText}>{error?.message ?? 'Please try again.'}</Text>
      {onRetry ? <Button title="Try again" icon="refresh" onPress={onRetry} variant="secondary" /> : null}
    </View>
  );
}

export function Banner({ tone = 'info', text, icon }: { tone?: 'info' | 'warning' | 'danger' | 'success'; text: string; icon?: IconName }) {
  const map = {
    info: [colors.infoSoft, colors.info], warning: [colors.warningSoft, colors.warning],
    danger: [colors.dangerSoft, colors.danger], success: [colors.successSoft, colors.success],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={[styles.banner, { backgroundColor: bg }]} accessibilityRole={tone === 'danger' ? 'alert' : undefined}>
      {icon ? <Icon name={icon} color={fg} /> : null}
      <Text style={[styles.bannerText, { color: fg }]}>{text}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  screenPad: { padding: space.lg, paddingBottom: space.xxl * 2, gap: space.md },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: space.lg, gap: space.sm, ...shadow },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.5 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.sm },
  sectionTitle: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: space.md, paddingVertical: 2 },
  rowLabel: { fontSize: font.md, flexShrink: 1 },
  rowValue: { fontSize: font.md, textAlign: 'right', fontVariant: ['tabular-nums'] },
  strong: { fontWeight: '700', fontSize: font.lg },
  divider: { height: 1, backgroundColor: colors.divider, marginVertical: space.xs },
  muted: { color: colors.textMuted, fontSize: font.sm },
  button: {
    minHeight: TOUCH, borderRadius: radius.md, borderWidth: 1.5, paddingHorizontal: space.lg,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm,
  },
  buttonSmall: { minHeight: 44, paddingHorizontal: space.md },
  buttonText: { fontSize: font.md, fontWeight: '700' },
  buttonTextSmall: { fontSize: font.sm },
  field: { gap: space.xs },
  label: { fontSize: font.sm, fontWeight: '600', color: colors.text },
  input: {
    minHeight: TOUCH, borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.white,
    paddingHorizontal: space.md, fontSize: font.lg, color: colors.text,
  },
  inputMultiline: { minHeight: 88, paddingTop: space.md, textAlignVertical: 'top' },
  inputError: { borderColor: colors.danger },
  inputBox: {
    minHeight: TOUCH, borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.white,
    paddingLeft: space.md, flexDirection: 'row', alignItems: 'center', gap: space.sm,
  },
  inputBare: { flex: 1, borderWidth: 0, paddingHorizontal: 0, backgroundColor: 'transparent' },
  error: { color: colors.danger, fontSize: font.sm, fontWeight: '600' },
  hint: { color: colors.textMuted, fontSize: font.sm },
  segmented: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  segment: {
    flexGrow: 1, flexBasis: 90, minHeight: TOUCH, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.sm, paddingVertical: space.xs,
  },
  segmentOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  segmentText: { fontSize: font.md, fontWeight: '600', color: colors.text, textAlign: 'center' },
  segmentSub: { fontSize: font.xs, color: colors.textMuted, textAlign: 'center' },
  segmentTextOn: { color: colors.white },
  chip: {
    minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  chipText: { fontSize: font.sm, fontWeight: '600', color: colors.text },
  chipTextOn: { color: colors.primaryDark },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: TOUCH },
  checkLabel: { fontSize: font.md, fontWeight: '600', color: colors.text },
  badge: { alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: space.sm + 2, paddingVertical: 4 },
  badgeText: { fontSize: font.xs, fontWeight: '700' },
  state: { alignItems: 'center', justifyContent: 'center', padding: space.xxl, gap: space.md },
  stateTitle: { fontSize: font.lg, fontWeight: '700', color: colors.text, textAlign: 'center' },
  stateText: { fontSize: font.md, color: colors.textMuted, textAlign: 'center' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  bannerText: { flex: 1, fontSize: font.sm, fontWeight: '600' },
});
