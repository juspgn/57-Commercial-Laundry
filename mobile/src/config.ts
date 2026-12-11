// Build-time configuration. Expo inlines EXPO_PUBLIC_* variables when the bundle is built,
// so each one must be read with its full literal name (no destructuring).
// Never put secrets here: everything in EXPO_PUBLIC_* ships inside the app.

import Constants from 'expo-constants';
import { Platform } from 'react-native';

export type AuthMode = 'demo' | 'supabase';

const trimSlash = (url: string) => url.replace(/\/+$/, '');

/**
 * On a phone, "localhost" is the phone itself. In development the app was loaded from the
 * computer's Expo server, so a localhost API URL is pointed at that computer instead
 * (Constants.expoConfig.hostUri, e.g. "192.168.137.1:8082"). Release builds have no dev
 * server host, and the web app runs on the computer, so both keep the URL as given.
 */
export function resolveApiUrl(raw: string, devServerHostUri: string | undefined, platform: string): string {
  const url = trimSlash(raw);
  if (platform === 'web' || !devServerHostUri) return url;
  const host = /^(\[[^\]]+\]|[^:/]+)/.exec(devServerHostUri)?.[1];
  if (!host) return url;
  return url.replace(/^(https?:\/\/)(localhost|127\.0\.0\.1)(?=[:/]|$)/i, `$1${host}`);
}

export const config = {
  /** Express API base, e.g. http://192.168.1.20:4000/api/v1. See resolveApiUrl for "localhost". */
  apiUrl: resolveApiUrl(
    process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000/api/v1',
    Constants.expoConfig?.hostUri,
    Platform.OS,
  ),
  /** "demo" signs in against the offline demo server; "supabase" uses Supabase Auth. */
  authMode: (process.env.EXPO_PUBLIC_AUTH_MODE === 'supabase' ? 'supabase' : 'demo') as AuthMode,
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL || '',
  /** The publishable "anon" key: safe in the app because RLS protects every table. */
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '',
  /** EAS project id, needed for Expo push tokens in development/production builds. */
  easProjectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID || '',
  requestTimeoutMs: 15_000,
} as const;

export const supabaseConfigured = Boolean(config.supabaseUrl && config.supabaseAnonKey);
