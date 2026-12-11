// Expo push notifications (free; FCM on Android and APNs on iOS through Expo's push service).
// The API stores the device token; its push worker sends one push per in-app notification row.
// In-app notifications (GET /me/notifications) always work, even when push is unavailable.
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { config } from '../config';
import { api } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/** Asks permission once, gets the Expo push token and registers it. Returns null when push is unavailable. */
export async function registerForPush(): Promise<string | null> {
  try {
    if (Platform.OS === 'android') {
      // Pushes without a channelId use "default"; create it with heads-up importance.
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Order updates',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    const current = await Notifications.getPermissionsAsync();
    let granted = current.granted;
    if (!granted && current.canAskAgain) granted = (await Notifications.requestPermissionsAsync()).granted;
    if (!granted || !config.easProjectId) return null;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: config.easProjectId });
    await api.post('/me/devices', { token, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
    return token;
  } catch {
    // Expo Go on Android has no remote push since SDK 53 (use a development build), or offline.
    return null;
  }
}

export async function unregisterPush(token: string): Promise<void> {
  await api.del(`/me/devices/${encodeURIComponent(token)}`).catch(() => undefined);
}

/** Opens the related order when the user taps a push notification. */
export function onNotificationTap(handler: (orderId: string | null) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as { orderId?: unknown } | null | undefined;
    handler(typeof data?.orderId === 'string' ? data.orderId : null);
  });
  return () => sub.remove();
}
