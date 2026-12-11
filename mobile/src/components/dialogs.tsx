// Cross-platform confirmation dialogs, toasts and bottom sheets. (React Native's Alert.alert
// does nothing on web, so the app uses its own accessible modal.) Every destructive or
// money-related action asks first: cancel order, reject payment, move to Completed, role
// changes, removing items. All three animate on the UI thread (fade + scale / slide).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, font, motion, radius, space } from '../theme';
import { EASE_OUT } from './motion';
import { Button } from './ui';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
}
type Tone = 'success' | 'warning' | 'danger' | 'info';

interface DialogValue {
  confirm(options: ConfirmOptions): Promise<boolean>;
  toast(text: string, tone?: Tone): void;
}

const DialogContext = createContext<DialogValue | null>(null);

/** Keeps a modal mounted while it animates out; `p` runs 0 → 1 when shown. */
function usePresence(visible: boolean) {
  const [mounted, setMounted] = useState(visible);
  const p = useSharedValue(0);
  useEffect(() => {
    if (visible) {
      setMounted(true);
      p.value = withTiming(1, { duration: motion.base, easing: EASE_OUT });
      return undefined;
    }
    p.value = withTiming(0, { duration: motion.fast });
    const t = setTimeout(() => setMounted(false), motion.fast);
    return () => clearTimeout(t);
  }, [visible, p]);
  return { mounted, p };
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const [open, setOpen] = useState(false);
  const [toastState, setToastState] = useState<{ id: number; text: string; tone: Tone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { mounted, p } = usePresence(open);

  const confirm = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => {
      setDialog({ ...options, resolve });
      setOpen(true);
    }),
    [],
  );
  const close = (ok: boolean) => {
    if (!open) return; // ignore a second tap while it animates out
    dialog?.resolve(ok);
    setOpen(false);
  };
  const toast = useCallback((text: string, tone: Tone = 'success') => {
    setToastState({ id: Date.now(), text, tone });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToastState(null), 3500);
  }, []);

  const backdrop = useAnimatedStyle(() => ({ opacity: p.value }));
  const card = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ scale: 0.94 + p.value * 0.06 }, { translateY: (1 - p.value) * 12 }] }));

  const value = useMemo(() => ({ confirm, toast }), [confirm, toast]);
  const toastColors = { success: colors.success, warning: colors.warning, danger: colors.danger, info: colors.primaryDark };
  const confirmLabel = dialog?.confirmText ?? 'Confirm';
  const cancelLabel = dialog?.cancelText ?? 'Cancel';
  // Long labels ("Record payment", "Keep booking") get full-width stacked buttons so they never
  // truncate on a 360-pt phone; short ones sit side by side.
  const stacked = Math.max(confirmLabel.length, cancelLabel.length) > 10;
  const confirmButton = (
    <Button
      title={confirmLabel}
      variant={dialog?.destructive ? 'dangerSolid' : 'primary'}
      onPress={() => close(true)}
      style={stacked ? undefined : s.flex}
    />
  );
  const cancelButton = <Button title={cancelLabel} variant="secondary" onPress={() => close(false)} style={stacked ? undefined : s.flex} />;

  return (
    <DialogContext.Provider value={value}>
      {children}
      <Modal visible={mounted} transparent animationType="none" statusBarTranslucent onRequestClose={() => close(false)}>
        <Animated.View style={[s.backdrop, backdrop]}>
          <Animated.View style={[s.dialog, card]} accessibilityViewIsModal accessibilityRole="alert">
            <Text style={s.title} accessibilityRole="header">{dialog?.title}</Text>
            {dialog?.message ? <Text style={s.message}>{dialog.message}</Text> : null}
            {stacked ? (
              <View style={s.actionsStacked}>
                {confirmButton}
                {cancelButton}
              </View>
            ) : (
              <View style={s.actions}>
                {cancelButton}
                {confirmButton}
              </View>
            )}
          </Animated.View>
        </Animated.View>
      </Modal>
      {toastState ? (
        <Animated.View
          key={toastState.id}
          entering={FadeInDown.duration(motion.base)}
          exiting={FadeOutDown.duration(motion.fast)}
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={[s.toast, { bottom: insets.bottom + 76, backgroundColor: toastColors[toastState.tone] }]}
        >
          <Text style={s.toastText}>{toastState.text}</Text>
        </Animated.View>
      ) : null}
    </DialogContext.Provider>
  );
}

export function useDialog(): DialogValue {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error('useDialog must be used inside <DialogProvider>');
  return ctx;
}

/**
 * Bottom sheet that slides up over a dimmed backdrop and stays above the keyboard
 * (restock, quick edits). Tap the backdrop or the system back button to close.
 */
export function BottomSheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { mounted, p } = usePresence(visible);
  const backdrop = useAnimatedStyle(() => ({ opacity: p.value }));
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - p.value) * 480 }] }));
  return (
    <Modal visible={mounted} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      {/* The modal is its own window starting at y = 0, so no keyboard offset is needed. */}
      <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Animated.View style={[StyleSheet.absoluteFill, s.dim, backdrop]}>
          <Pressable style={s.flex} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        </Animated.View>
        <View style={s.sheetHost} pointerEvents="box-none">
          <Animated.View style={[s.sheet, { paddingBottom: space.xl + insets.bottom }, sheet]} accessibilityViewIsModal>
            <View style={s.handle} />
            <Text style={s.sheetTitle} accessibilityRole="header">{title}</Text>
            {children}
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: space.xl },
  dialog: { backgroundColor: colors.white, borderRadius: radius.xl, padding: space.xl, gap: space.md, maxWidth: 480, width: '100%', alignSelf: 'center' },
  title: { fontSize: font.xl, fontWeight: '700', color: colors.text },
  message: { fontSize: font.md, color: colors.textMuted, lineHeight: 22 },
  actions: { flexDirection: 'row', gap: space.md, marginTop: space.sm },
  actionsStacked: { gap: space.sm, marginTop: space.sm },
  toast: { position: 'absolute', left: space.lg, right: space.lg, borderRadius: radius.md, padding: space.md, alignItems: 'center' },
  toastText: { color: colors.white, fontSize: font.md, fontWeight: '600', textAlign: 'center' },
  dim: { backgroundColor: colors.overlay },
  sheetHost: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.white, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    paddingHorizontal: space.xl, paddingTop: space.sm, gap: space.md, maxWidth: 640, width: '100%', alignSelf: 'center',
  },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.border, marginBottom: space.xs },
  sheetTitle: { fontSize: font.xl, fontWeight: '700', color: colors.text },
});
