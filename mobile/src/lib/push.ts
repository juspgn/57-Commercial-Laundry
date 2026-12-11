// Web build: no device push (the in-app notification list still works).
// iOS/Android use push.native.ts.
export async function registerForPush(): Promise<string | null> {
  return null;
}

export async function unregisterPush(_token: string): Promise<void> {
  return undefined;
}

export function onNotificationTap(_handler: (orderId: string | null) => void): () => void {
  return () => undefined;
}
