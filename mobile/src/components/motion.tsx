// Motion primitives (react-native-reanimated, UI-thread animations). Durations stay within
// 180–320 ms. Every animation uses Reanimated's default ReduceMotion.System, so it jumps
// straight to the end state when the phone's "Reduce motion" setting is on.
import { useEffect, useState, type ReactNode } from 'react';
import {
  Keyboard, Platform, Pressable, View, type DimensionValue, type PressableProps, type StyleProp, type ViewStyle,
} from 'react-native';
import Animated, {
  cancelAnimation, Easing, FadeIn, FadeInLeft, FadeInRight, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withDelay,
  withRepeat, withTiming,
} from 'react-native-reanimated';
import { colors, motion, radius, space } from '../theme';

export const EASE_OUT = Easing.out(Easing.cubic);
const timing = (duration: number = motion.base) => ({ duration, easing: EASE_OUT });

/** Layout presets for content that appears, disappears or shifts (address fields, e-wallet inputs, bill lines). */
export const enter = FadeIn.duration(motion.base);
export const leave = FadeOut.duration(motion.fast);
export const layout = LinearTransition.duration(motion.base).easing(EASE_OUT);

// ---------- Press feedback ----------
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type PressableScaleProps = Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle>; scaleTo?: number };

/** Pressable that shrinks to ~0.97 while pressed (buttons, cards, chips). */
export function PressableScale({ scaleTo = motion.pressScale, style, onPressIn, onPressOut, children, ...rest }: PressableScaleProps) {
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(e) => {
        scale.value = withTiming(scaleTo, { duration: 90, easing: EASE_OUT });
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.value = withTiming(1, timing(motion.fast));
        onPressOut?.(e);
      }}
      style={[style, animated]}
    >
      {children}
    </AnimatedPressable>
  );
}

// ---------- Multi-step flows ----------
// Built-in presets rather than a custom Keyframe: on web, Reanimated deletes a custom
// keyframe's CSS rule on a timer, and if the next animation frame comes late (busy or
// background tab) the step would stay invisible.
const STEP_FORWARD = FadeInRight.duration(motion.slow - 40).easing(EASE_OUT);
const STEP_BACK = FadeInLeft.duration(motion.slow - 40).easing(EASE_OUT);
const stepIn = (direction: 1 | -1) => (direction === 1 ? STEP_FORWARD : STEP_BACK);

/**
 * Slides the current step in horizontally: from the right when moving forward, from the left
 * when going back. Key it by the step so each step mounts fresh.
 */
export function AnimatedStepWrapper({ direction, children, style }: { direction: 1 | -1; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Animated.View entering={stepIn(direction)} style={[{ gap: space.md }, style]}>
      {children}
    </Animated.View>
  );
}

/** Thin progress bar that eases to its new value (booking steps, loyalty progress). */
export function ProgressBar({ value, height = 6, color = colors.accent, track = colors.border, label }: {
  value: number; height?: number; color?: string; track?: string; label?: string;
}) {
  const clamped = Math.max(0, Math.min(1, value));
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withTiming(clamped, timing(motion.slow));
  }, [clamped, p]);
  const fill = useAnimatedStyle(() => ({ width: `${p.value * 100}%` as `${number}%` }));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={{ height, borderRadius: height / 2, backgroundColor: track, overflow: 'hidden' }}
    >
      <Animated.View style={[{ height, borderRadius: height / 2, backgroundColor: color }, fill]} />
    </View>
  );
}

/** Horizontal bar that grows from zero (dashboard charts); `delay` staggers a list of bars. */
export function GrowBar({ fraction, delay = 0, color = colors.primary, height = 12 }: { fraction: number; delay?: number; color?: string; height?: number }) {
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withDelay(delay, withTiming(Math.max(0, Math.min(1, fraction)), timing(motion.slow)));
  }, [fraction, delay, p]);
  const fill = useAnimatedStyle(() => ({ width: `${p.value * 100}%` as `${number}%` }));
  return (
    <View style={{ height, backgroundColor: colors.border, borderRadius: radius.sm, overflow: 'hidden', marginTop: 2 }}>
      <Animated.View style={[{ height, backgroundColor: color, borderRadius: radius.sm }, fill]} />
    </View>
  );
}

/** Vertical bar that grows up from the baseline (sales per day); fills its parent's height. */
export function GrowColumn({ fraction, delay = 0, color = colors.primary }: { fraction: number; delay?: number; color?: string }) {
  const target = Math.max(0, Math.min(1, fraction));
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withDelay(delay, withTiming(target, timing(motion.slow)));
  }, [target, delay, p]);
  const fill = useAnimatedStyle(() => ({ height: `${p.value * 100}%` as `${number}%` }));
  return (
    <View style={{ flex: 1, justifyContent: 'flex-end' }}>
      <Animated.View style={[{ backgroundColor: color, borderTopLeftRadius: 4, borderTopRightRadius: 4, minHeight: target > 0 ? 3 : 0 }, fill]} />
    </View>
  );
}

// ---------- Loading skeletons ----------
/** Grey placeholder block that gently pulses while content loads. */
export function Skeleton({ width = '100%', height = 14, round = radius.sm, style }: {
  width?: DimensionValue; height?: number; round?: number; style?: StyleProp<ViewStyle>;
}) {
  const o = useSharedValue(0.5);
  useEffect(() => {
    o.value = withRepeat(withTiming(1, { duration: 750, easing: Easing.inOut(Easing.quad) }), -1, true);
    return () => cancelAnimation(o);
  }, [o]);
  const pulse = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width, height, borderRadius: round, backgroundColor: colors.border }, pulse, style]} />;
}

/** Card-shaped skeletons with the same size as the cards they stand in for (no layout jump). */
export function SkeletonList({ count = 3, label = 'Loading', lines = 3 }: { count?: number; label?: string; lines?: number }) {
  return (
    <Animated.View
      entering={FadeIn.duration(motion.fast)}
      exiting={FadeOut.duration(motion.fast)}
      style={{ gap: space.md }}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
    >
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: space.lg, gap: space.sm }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Skeleton width="38%" height={18} />
            <Skeleton width={84} height={22} round={radius.pill} />
          </View>
          {Array.from({ length: lines - 1 }, (_, j) => <Skeleton key={j} width={j % 2 ? '55%' : '80%'} />)}
        </View>
      ))}
    </Animated.View>
  );
}

/** Full-screen loading state made of card skeletons (lists and detail screens). */
export function SkeletonScreen(props: { count?: number; label?: string; lines?: number }) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, padding: space.lg }}>
      <SkeletonList {...props} />
    </View>
  );
}

// ---------- Keyboard ----------
/** True while the software keyboard is open (iOS: as it starts to open; Android: once open). */
export function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(() => (typeof Keyboard.isVisible === 'function' ? Keyboard.isVisible() : false));
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}
