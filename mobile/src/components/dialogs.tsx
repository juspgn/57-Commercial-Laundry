// Cross-platform confirmation dialogs and toasts. (React Native's Alert.alert does nothing on
// web, so the app uses its own accessible modal.) Every destructive or money-related action
// asks first: cancel order, reject payment, move to Completed, role changes, removing items.
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, font, radius, space } from '../theme';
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

export function DialogProvider({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const [toastState, setToastState] = useState<{ text: string; tone: Tone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const confirm = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setDialog({ ...options, resolve })),
    [],
  );
  const close = (ok: boolean) => {
    dialog?.resolve(ok);
    setDialog(null);
  };
  const toast = useCallback((text: string, tone: Tone = 'success') => {
    setToastState({ text, tone });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToastState(null), 3500);
  }, []);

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
      <Modal visible={!!dialog} transparent animationType="fade" onRequestClose={() => close(false)}>
        <View style={s.backdrop}>
          <View style={s.dialog} accessibilityViewIsModal accessibilityRole="alert">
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
          </View>
        </View>
      </Modal>
      {toastState ? (
        <View
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={[s.toast, { bottom: insets.bottom + 72, backgroundColor: toastColors[toastState.tone] }]}
        >
          <Text style={s.toastText}>{toastState.text}</Text>
        </View>
      ) : null}
    </DialogContext.Provider>
  );
}

export function useDialog(): DialogValue {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error('useDialog must be used inside <DialogProvider>');
  return ctx;
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: space.xl },
  dialog: { backgroundColor: colors.white, borderRadius: radius.lg, padding: space.xl, gap: space.md, maxWidth: 480, width: '100%', alignSelf: 'center' },
  title: { fontSize: font.xl, fontWeight: '700', color: colors.text },
  message: { fontSize: font.md, color: colors.textMuted, lineHeight: 22 },
  actions: { flexDirection: 'row', gap: space.md, marginTop: space.sm },
  actionsStacked: { gap: space.sm, marginTop: space.sm },
  flex: { flex: 1 },
  toast: { position: 'absolute', left: space.lg, right: space.lg, borderRadius: radius.md, padding: space.md, alignItems: 'center' },
  toastText: { color: colors.white, fontSize: font.md, fontWeight: '600', textAlign: 'center' },
});
