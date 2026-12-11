// Shared UI kit. Accessibility rules applied everywhere:
// - touch targets ≥ 48 px (TOUCH), roles + labels + states for screen readers
// - status shown as text + colour (never colour alone), AA contrast colours from theme.ts
// - loading, empty and error states with a clear next action
//
// Keyboard-safe layout (ScreenContainer / FormScreen):
//   SafeAreaView → measured wrapper → KeyboardAvoidingView (iOS 'padding', Android 'height')
//   → ScrollView (keyboardShouldPersistTaps="handled", 40 px bottom padding) → StickyActionBar.
// The keyboardVerticalOffset is MEASURED: React Native compares the keyboard's screen Y with the
// avoiding view's frame inside its parent, so the offset must be the parent's distance from the
// top of the window (header + status bar, or the safe-area inset on header-less screens).
// Focused fields are scrolled into view, with room for the field's hint and the button below.
import Ionicons from '@expo/vector-icons/Ionicons';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import type { OrderStatus, PaymentStatus } from '@labahub/shared';
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type Ref,
  type RefObject,
} from 'react';
import {
  ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
  type KeyboardTypeOptions, type ReturnKeyTypeOptions, type ScrollViewInstance, type StyleProp, type TextInputInstance, type TextInputProps,
  type TextStyle, type ViewInstance, type ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import type { ApiError } from '../lib/api';
import { colors, font, numeric, paymentColors, radius, shadow, space, statusColors, TOUCH } from '../theme';
import { enter, layout, leave, PressableScale, useKeyboardVisible } from './motion';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export function Icon({ name, size = 20, color = colors.text }: { name: IconName; size?: number; color?: string }) {
  return <Ionicons name={name} size={size} color={color} accessibilityElementsHidden importantForAccessibility="no" />;
}

// ---------- Keyboard-safe screen ----------
interface FieldTracker {
  focus(field: ViewInstance | null): void;
  blur(field: ViewInstance | null): void;
}
const FieldTrackerContext = createContext<FieldTracker | null>(null);

export interface ScreenContainerProps {
  children: ReactNode;
  /** Sticky bottom bar (primary actions); it rides above the keyboard. */
  footer?: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  scroll?: boolean;
  /** Content style (padding/gap). */
  style?: StyleProp<ViewStyle>;
  /** Safe-area edges to pad; only header-less screens need 'top'. */
  edges?: Edge[];
  backgroundColor?: string;
  /** Space kept visible under a focused field (its hint plus the button below it). */
  keyboardExtra?: number;
  /**
   * A block that must stay fully visible while any field is focused (e.g. the sign-in form
   * with its Sign In button). The screen scrolls so the block's bottom sits above the keyboard.
   */
  keepVisible?: RefObject<ViewInstance | null>;
  /** Scrolls back to the top whenever this value changes (e.g. the step of a multi-step form). */
  scrollTopKey?: string | number;
}

export function ScreenContainer({
  children, footer, refreshing, onRefresh, scroll = true, style, edges = [], backgroundColor, keyboardExtra = 32, keepVisible,
  scrollTopKey,
}: ScreenContainerProps) {
  const wrapperRef = useRef<ViewInstance>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const contentRef = useRef<ViewInstance>(null);
  const focused = useRef<ViewInstance | null>(null);
  const keyboardOpen = useRef(false);
  const scrollY = useRef(0);
  const viewportH = useRef(0);
  const [offset, setOffset] = useState(0);

  const measure = useCallback(() => {
    wrapperRef.current?.measureInWindow((_x, y) => {
      if (Number.isFinite(y)) setOffset((prev) => (Math.abs(prev - y) > 0.5 ? y : prev));
    });
  }, []);
  // Measure again once the push / modal transition has settled.
  useEffect(() => {
    const t = setTimeout(measure, 450);
    return () => clearTimeout(t);
  }, [measure]);
  useEffect(() => {
    if (scrollTopKey !== undefined) scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [scrollTopKey]);

  const reveal = useCallback((field: ViewInstance | null) => {
    const content = contentRef.current;
    const sv = scrollRef.current;
    const block = keepVisible?.current ?? null;
    const target = block ?? field;
    if (!field || !target || !content || !sv) return;
    target.measureLayout(content, (_x, y, _w, h) => {
      const vh = viewportH.current;
      if (vh <= 0) return;
      const top = Math.max(0, y - space.md);
      const bottom = y + h + (block ? space.md : keyboardExtra);
      if (bottom > scrollY.current + vh) sv.scrollTo({ y: block ? bottom - vh : Math.min(top, bottom - vh), animated: true });
      else if (top < scrollY.current) sv.scrollTo({ y: top, animated: true });
    }, () => undefined);
  }, [keyboardExtra, keepVisible]);

  useEffect(() => {
    if (!scroll) return undefined;
    const subs = [
      Keyboard.addListener('keyboardDidShow', () => {
        keyboardOpen.current = true;
        // after the avoiding view has resized the scroll area
        setTimeout(() => reveal(focused.current), 60);
      }),
      Keyboard.addListener('keyboardDidHide', () => {
        keyboardOpen.current = false;
        measure();
      }),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [scroll, reveal, measure]);

  const tracker = useMemo<FieldTracker>(() => ({
    focus(field) {
      focused.current = field;
      if (keyboardOpen.current) setTimeout(() => reveal(field), 80); // moving between fields
    },
    blur(field) {
      if (focused.current === field) focused.current = null;
    },
  }), [reveal]);

  const content = (
    <View ref={contentRef} collapsable={false} style={[styles.screenPad, style]}>
      {children}
    </View>
  );

  return (
    <SafeAreaView edges={edges} style={[styles.screen, backgroundColor ? { backgroundColor } : null]}>
      <View ref={wrapperRef} collapsable={false} style={styles.flex} onLayout={measure}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={offset}
        >
          <FieldTrackerContext.Provider value={tracker}>
            {scroll ? (
              <ScrollView
                ref={scrollRef}
                style={styles.flex}
                contentContainerStyle={styles.grow}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                scrollEventThrottle={32}
                onScroll={(e) => { scrollY.current = e.nativeEvent.contentOffset.y; }}
                onLayout={(e) => { viewportH.current = e.nativeEvent.layout.height; }}
                refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[colors.primary]} tintColor={colors.primary} /> : undefined}
              >
                {content}
              </ScrollView>
            ) : (
              <View style={styles.flex}>{content}</View>
            )}
            {footer ? <StickyActionBar>{footer}</StickyActionBar> : null}
          </FieldTrackerContext.Provider>
        </KeyboardAvoidingView>
      </View>
    </SafeAreaView>
  );
}

/** Form screens use the same container; the name reads better at call sites. */
export const FormScreen = ScreenContainer;
/** Older name kept for list/detail screens. */
export const Screen = ScreenContainer;

/**
 * Bottom action bar. Inside a tab screen the tab bar already covers the home indicator;
 * elsewhere the bar pads for it, except while the keyboard is open.
 */
export function StickyActionBar({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const insets = useSafeAreaInsets();
  const inTabs = useContext(BottomTabBarHeightContext) !== undefined;
  const keyboard = useKeyboardVisible();
  const bottom = inTabs || keyboard ? space.md : Math.max(insets.bottom, space.md);
  return <View style={[styles.actionBar, { paddingBottom: bottom }, style]}>{children}</View>;
}

// ---------- Surfaces ----------
export function Card({ children, onPress, style, accessibilityLabel, accessibilityHint }: {
  children: ReactNode; onPress?: () => void; style?: StyleProp<ViewStyle>; accessibilityLabel?: string; accessibilityHint?: string;
}) {
  if (!onPress) return <View style={[styles.card, style]}>{children}</View>;
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={[styles.card, style]}
    >
      {children}
    </PressableScale>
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
export interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: Variant;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  small?: boolean;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
}

export function Button({ title, onPress, variant = 'primary', icon, loading, disabled, small, accessibilityHint, style }: ButtonProps) {
  const v = buttonVariants[variant];
  const inactive = disabled || loading;
  return (
    <PressableScale
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      hitSlop={small ? 6 : 0}
      style={[styles.button, small && styles.buttonSmall, { backgroundColor: v.bg, borderColor: v.border }, inactive && styles.disabled, style]}
    >
      {loading ? <ActivityIndicator color={v.fg} /> : icon ? <Icon name={icon} size={small ? 18 : 20} color={v.fg} /> : null}
      <Text style={[styles.buttonText, small && styles.buttonTextSmall, { color: v.fg }]} numberOfLines={1}>{title}</Text>
    </PressableScale>
  );
}

/** The one main action of a screen (warm accent, AA contrast). */
export function PrimaryButton(props: Omit<ButtonProps, 'variant'>) {
  return <Button {...props} variant="cta" />;
}

const buttonVariants: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: colors.primary, fg: colors.white, border: colors.primary },
  cta: { bg: colors.cta, fg: colors.white, border: colors.cta },
  secondary: { bg: colors.white, fg: colors.primary, border: colors.primary },
  danger: { bg: colors.white, fg: colors.danger, border: colors.danger },
  dangerSolid: { bg: colors.dangerAccent, fg: colors.white, border: colors.dangerAccent },
  ghost: { bg: 'transparent', fg: colors.primary, border: 'transparent' },
};

// ---------- Inputs ----------
export interface InputFieldProps extends TextInputProps {
  label: string;
  error?: string | null;
  hint?: string;
  keyboardType?: KeyboardTypeOptions;
  /** Container style. */
  style?: StyleProp<ViewStyle>;
  /** Decorative icon inside the box, before the text. */
  leftIcon?: IconName;
  /** Control inside the box, after the text (e.g. a show-password button). */
  right?: ReactNode;
  ref?: Ref<TextInputInstance>;
}

export function InputField({ label, error, hint, keyboardType, style, leftIcon, right, ref, onFocus, onBlur, ...props }: InputFieldProps) {
  const tracker = useContext(FieldTrackerContext);
  const fieldRef = useRef<ViewInstance>(null);
  const [focused, setFocused] = useState(false);
  const boxed = !!leftIcon || !!right;
  const input = (
    <TextInput
      {...props}
      ref={ref}
      keyboardType={keyboardType}
      accessibilityLabel={label}
      accessibilityHint={error ?? hint}
      placeholderTextColor={colors.placeholder}
      onFocus={(e) => {
        setFocused(true);
        tracker?.focus(fieldRef.current);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        tracker?.blur(fieldRef.current);
        onBlur?.(e);
      }}
      style={[
        styles.input, !boxed && focused && styles.inputFocused, !boxed && !!error && styles.inputError,
        props.multiline && styles.inputMultiline, boxed && styles.inputBare,
      ]}
    />
  );
  return (
    <View ref={fieldRef} collapsable={false} style={[styles.field, style]}>
      <Text style={styles.label}>{label}</Text>
      {boxed ? (
        <View style={[styles.inputBox, focused && styles.inputFocused, !!error && styles.inputError]}>
          {leftIcon ? <Icon name={leftIcon} color={focused ? colors.primary : colors.textMuted} /> : null}
          {input}
          {right}
        </View>
      ) : input}
      {error ? (
        <Animated.Text entering={enter} style={styles.error} accessibilityLiveRegion="polite" accessibilityRole="alert">{error}</Animated.Text>
      ) : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** Older name for InputField. */
export const TextField = InputField;

type ChainProps = Pick<TextInputProps, 'returnKeyType' | 'submitBehavior' | 'onSubmitEditing'> & { ref: (r: TextInputInstance | null) => void };

/**
 * Moves focus through a form with the keyboard's return key: every field gets "next" and
 * focuses the following one; the last field gets "done"/"go" and submits.
 * Usage: const chain = useInputChain(submit); <InputField {...chain(0)} /> … <InputField {...chain(2, 'go')} />
 */
export function useInputChain(onSubmit?: () => void) {
  const refs = useRef<(TextInputInstance | null)[]>([]);
  const submitRef = useRef(onSubmit);
  submitRef.current = onSubmit;
  return useMemo(() => {
    const chain = (index: number, lastKey?: ReturnKeyTypeOptions): ChainProps => ({
      ref: (r) => { refs.current[index] = r; },
      returnKeyType: lastKey ?? 'next',
      submitBehavior: lastKey ? 'blurAndSubmit' : 'submit',
      onSubmitEditing: () => {
        if (!lastKey) {
          const next = refs.current.slice(index + 1).find((r) => r != null);
          if (next) {
            next.focus();
            return;
          }
          Keyboard.dismiss();
          return;
        }
        submitRef.current?.();
      },
    });
    /** Puts the cursor in field `index` (e.g. the first invalid one after a failed submit). */
    const focus = (index: number) => refs.current[index]?.focus();
    return Object.assign(chain, { focus });
  }, []);
}

export function Segmented<T extends string>({ options, value, onChange, label }: {
  options: readonly { value: T; label: string; sub?: string }[]; value: T | null; onChange: (v: T) => void; label?: string;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segmented}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <PressableScale
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            accessibilityLabel={o.sub ? `${o.label}, ${o.sub}` : o.label}
            style={[styles.segment, selected && styles.segmentOn]}
          >
            <Text style={[styles.segmentText, selected && styles.segmentTextOn]}>{o.label}</Text>
            {o.sub ? <Text style={[styles.segmentSub, selected && styles.segmentTextOn]}>{o.sub}</Text> : null}
          </PressableScale>
        );
      })}
    </View>
  );
}

/** Settings-style row with an icon, title, optional subtitle and count badge (menus, hubs). */
export function MenuRow({ icon, title, sub, onPress, badge }: { icon: IconName; title: string; sub?: string; onPress: () => void; badge?: number }) {
  return (
    <PressableScale onPress={onPress} scaleTo={0.98} accessibilityRole="button"
      accessibilityLabel={[title, sub, badge ? `${badge} new` : null].filter(Boolean).join(', ')} style={styles.menuRow}>
      <View style={styles.menuIcon}><Icon name={icon} size={22} color={colors.primary} /></View>
      <View style={styles.flex}>
        <Text style={styles.menuTitle}>{title}</Text>
        {sub ? <Text style={styles.hint}>{sub}</Text> : null}
      </View>
      {badge ? <View style={styles.count}><Text style={styles.countText}>{badge}</Text></View> : null}
      <Icon name="chevron-forward" color={colors.textMuted} />
    </PressableScale>
  );
}

/** Groups MenuRows in one card. */
export function MenuCard({ children }: { children: ReactNode }) {
  return <View style={[styles.card, styles.menuCard]}>{children}</View>;
}

/** Large radio option card (fulfillment type, saved address, pay now / later). */
export function ChoiceCard({ title, sub, right, icon, selected, onPress }: {
  title: string; sub?: string; right?: string; icon?: IconName; selected: boolean; onPress: () => void;
}) {
  return (
    <PressableScale
      onPress={onPress}
      scaleTo={0.98}
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected }}
      accessibilityLabel={[title, sub, right].filter(Boolean).join(', ')}
      style={[styles.choice, selected && styles.choiceOn]}
    >
      {icon ? (
        <View style={[styles.choiceIcon, selected && styles.choiceIconOn]}>
          <Icon name={icon} size={22} color={selected ? colors.white : colors.primary} />
        </View>
      ) : null}
      <View style={styles.flex}>
        <Text style={styles.choiceTitle}>{title}</Text>
        {sub ? <Text style={styles.hint}>{sub}</Text> : null}
      </View>
      {right ? <Text style={[styles.choiceRight, selected && styles.choiceRightOn]}>{right}</Text> : null}
      <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} size={22} color={selected ? colors.primary : colors.inputBorder} />
    </PressableScale>
  );
}

export function Chip({ label, selected, onPress, count, icon }: { label: string; selected?: boolean; onPress: () => void; count?: number; icon?: IconName }) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      hitSlop={4}
      style={[styles.chip, selected && styles.chipOn]}
    >
      {icon ? <Icon name={icon} size={16} color={selected ? colors.primaryDark : colors.textMuted} /> : null}
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{count === undefined ? label : `${label} · ${count}`}</Text>
    </PressableScale>
  );
}

export function Checkbox({ label, sub, checked, onChange }: { label: string; sub?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <PressableScale
      onPress={() => onChange(!checked)}
      scaleTo={0.985}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={sub ? `${label}, ${sub}` : label}
      style={styles.checkRow}
    >
      <Icon name={checked ? 'checkbox' : 'square-outline'} size={26} color={checked ? colors.primary : colors.inputBorder} />
      <View style={{ flex: 1 }}>
        <Text style={styles.checkLabel}>{label}</Text>
        {sub ? <Text style={styles.hint}>{sub}</Text> : null}
      </View>
    </PressableScale>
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
    <Animated.View entering={enter} style={styles.state}>
      <View style={styles.stateIcon}><Icon name={icon} size={36} color={colors.primary} /></View>
      <Text style={styles.stateTitle}>{title}</Text>
      {message ? <Text style={styles.stateText}>{message}</Text> : null}
      {action}
    </Animated.View>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError | null; onRetry?: () => void }) {
  return (
    <Animated.View entering={enter} style={styles.state} accessibilityRole="alert">
      <Icon name={error?.isNetwork ? 'cloud-offline-outline' : 'alert-circle-outline'} size={44} color={colors.dangerAccent} />
      <Text style={styles.stateTitle}>{error?.isNetwork ? 'You are offline' : 'Something went wrong'}</Text>
      <Text style={styles.stateText}>{error?.message ?? 'Please try again.'}</Text>
      {/* Short request reference: matches the start of the request ID in the API logs (docs/OPERATIONS.md § 6). */}
      {error?.requestId && !error.isNetwork ? (
        <Text style={styles.stateRef} selectable>
          Ref {error.requestId.slice(0, 8)}
        </Text>
      ) : null}
      {onRetry ? <Button title="Try again" icon="refresh" onPress={onRetry} variant="secondary" /> : null}
    </Animated.View>
  );
}

export function Banner({ tone = 'info', text, icon }: { tone?: 'info' | 'warning' | 'danger' | 'success'; text: string; icon?: IconName }) {
  const map = {
    info: [colors.infoSoft, colors.info], warning: [colors.warningSoft, colors.warning],
    danger: [colors.dangerSoft, colors.danger], success: [colors.successSoft, colors.success],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <Animated.View
      entering={enter}
      exiting={leave}
      layout={layout}
      style={[styles.banner, { backgroundColor: bg }]}
      accessibilityRole={tone === 'danger' ? 'alert' : undefined}
      accessibilityLiveRegion={tone === 'danger' ? 'polite' : undefined}
    >
      {icon ? <Icon name={icon} color={fg} /> : null}
      <Text style={[styles.bannerText, { color: fg }]}>{text}</Text>
    </Animated.View>
  );
}

export const styles = StyleSheet.create({
  flex: { flex: 1 },
  grow: { flexGrow: 1 },
  screen: { flex: 1, backgroundColor: colors.bg },
  screenPad: { padding: space.lg, paddingBottom: 40, gap: space.md },
  actionBar: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.md,
    backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border,
    shadowColor: '#0F172A', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: -2 }, elevation: 8,
  },
  card: {
    backgroundColor: colors.card, borderRadius: radius.lg, padding: space.lg, gap: space.sm,
    borderWidth: 1, borderColor: colors.border, ...shadow,
  },
  disabled: { opacity: 0.5 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.sm, minHeight: 32 },
  sectionTitle: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: space.md, paddingVertical: 2 },
  rowLabel: { fontSize: font.md, flexShrink: 1 },
  rowValue: { fontSize: font.md, textAlign: 'right', ...numeric },
  strong: { fontWeight: '700', fontSize: font.lg },
  divider: { height: 1, backgroundColor: colors.divider, marginVertical: space.xs },
  muted: { color: colors.textMuted, fontSize: font.sm },
  button: {
    minHeight: TOUCH, borderRadius: radius.md, borderWidth: 1.5, paddingHorizontal: space.lg,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm,
  },
  buttonSmall: { minHeight: 44, paddingHorizontal: space.md },
  buttonText: { fontSize: font.md, fontWeight: '700', ...numeric },
  buttonTextSmall: { fontSize: font.sm },
  field: { gap: space.xs },
  label: { fontSize: font.sm, fontWeight: '600', color: colors.text },
  input: {
    minHeight: TOUCH, borderWidth: 1.5, borderColor: colors.inputBorder, borderRadius: radius.md, backgroundColor: colors.white,
    paddingHorizontal: space.md, fontSize: font.lg, color: colors.text,
  },
  inputFocused: { borderColor: colors.primary },
  inputMultiline: { minHeight: 88, paddingTop: space.md, textAlignVertical: 'top' },
  inputError: { borderColor: colors.danger },
  inputBox: {
    minHeight: TOUCH, borderWidth: 1.5, borderColor: colors.inputBorder, borderRadius: radius.md, backgroundColor: colors.white,
    paddingLeft: space.md, flexDirection: 'row', alignItems: 'center', gap: space.sm,
  },
  inputBare: { flex: 1, borderWidth: 0, paddingHorizontal: 0, backgroundColor: 'transparent' },
  error: { color: colors.danger, fontSize: font.sm, fontWeight: '600' },
  hint: { color: colors.textMuted, fontSize: font.sm },
  segmented: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  segment: {
    flexGrow: 1, flexBasis: 90, minHeight: TOUCH, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.inputBorder,
    backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.sm, paddingVertical: space.xs,
  },
  segmentOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  segmentText: { fontSize: font.md, fontWeight: '600', color: colors.text, textAlign: 'center' },
  segmentSub: { fontSize: font.xs, color: colors.textMuted, textAlign: 'center', ...numeric },
  segmentTextOn: { color: colors.white },
  chip: {
    minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.inputBorder,
    backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: space.xs,
  },
  chipOn: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  chipText: { fontSize: font.sm, fontWeight: '600', color: colors.text, ...numeric },
  chipTextOn: { color: colors.primaryDark },
  menuCard: { padding: space.xs, gap: 0 },
  menuRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60,
    paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md,
  },
  menuIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
  menuTitle: { fontSize: font.md, fontWeight: '700', color: colors.text },
  count: {
    minWidth: 24, height: 24, borderRadius: 12, backgroundColor: colors.dangerAccent,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6,
  },
  countText: { color: colors.white, fontSize: font.xs, fontWeight: '800', ...numeric },
  choice: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, padding: space.md,
    borderRadius: radius.lg, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.card,
  },
  choiceOn: { borderColor: colors.primary, backgroundColor: colors.primaryTint },
  choiceIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  choiceIconOn: { backgroundColor: colors.primary },
  choiceTitle: { fontSize: font.md, fontWeight: '700', color: colors.text },
  choiceRight: { fontSize: font.md, fontWeight: '700', color: colors.textMuted, ...numeric },
  choiceRightOn: { color: colors.primaryDark },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: TOUCH },
  checkLabel: { fontSize: font.md, fontWeight: '600', color: colors.text },
  badge: { alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: space.sm + 2, paddingVertical: 4 },
  badgeText: { fontSize: font.xs, fontWeight: '700' },
  state: { alignItems: 'center', justifyContent: 'center', padding: space.xxl, gap: space.md },
  stateIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
  stateTitle: { fontSize: font.lg, fontWeight: '700', color: colors.text, textAlign: 'center' },
  stateText: { fontSize: font.md, color: colors.textMuted, textAlign: 'center' },
  stateRef: { fontSize: font.xs, color: colors.textMuted, textAlign: 'center', ...numeric },
  banner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  bannerText: { flex: 1, fontSize: font.sm, fontWeight: '600' },
});
