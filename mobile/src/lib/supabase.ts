// Supabase client for authentication (sign in/up, session refresh) and Realtime updates.
// Business writes never go through this client: they go to the Express API, which runs the
// transactional RPCs. Direct table access from the app is read-only and limited by RLS.
import './polyfills';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { config, supabaseConfigured } from '../config';

export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
    })
  : null;

// Refresh tokens only while the app is in the foreground (Supabase guidance for React Native).
if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}

type RealtimeTable = 'orders' | 'notifications' | 'machines';
let channelSeq = 0;

/**
 * Calls onChange when rows in `table` change (RLS decides which rows this user may see).
 * Without Supabase (demo mode) it does nothing and screens fall back to polling.
 */
export function useRealtime(table: RealtimeTable, filter: string | undefined, onChange: () => void, enabled = true) {
  const handler = useRef(onChange);
  handler.current = onChange;
  useEffect(() => {
    if (!supabase || !enabled) return undefined;
    const client = supabase;
    const channel = client
      .channel(`labahub-${table}-${++channelSeq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table, filter }, () => handler.current())
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [table, filter, enabled]);
}
