// Session + current profile for the whole app.
// The role ALWAYS comes from GET /me (the profiles table), never from the token's metadata,
// so changing a user's role takes effect on their next request.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Me } from '@labahub/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { config } from '../config';
import { api, ApiError, configureApi, toApiError } from './api';
import { registerForPush, unregisterPush } from './push';
import { supabase } from './supabase';

const DEMO_TOKEN_KEY = 'labahub.demoToken';

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn' | 'offline';

export interface SignUpInput {
  fullName: string;
  mobile: string;
  email: string;
  password: string;
}

interface AuthValue {
  status: AuthStatus;
  me: Me | null;
  /** last start-up error (offline / server down) */
  error: ApiError | null;
  signIn(email: string, password: string): Promise<void>;
  signUp(input: SignUpInput): Promise<{ needsEmailConfirmation: boolean }>;
  signOut(): Promise<void>;
  /** Signs in as another account without passing through the sign-in screen (demo role switcher). */
  switchAccount(email: string, password: string): Promise<void>;
  refreshMe(): Promise<void>;
  retry(): Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const demoToken = useRef<string | null>(null);
  const pushToken = useRef<string | null>(null);

  const getToken = useCallback(async (): Promise<string | null> => {
    if (config.authMode === 'supabase') {
      if (!supabase) return null;
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    }
    return demoToken.current;
  }, []);

  const clearLocal = useCallback(async () => {
    demoToken.current = null;
    pushToken.current = null;
    await AsyncStorage.removeItem(DEMO_TOKEN_KEY).catch(() => undefined);
    setMe(null);
    setStatus('signedOut');
  }, []);

  const loadMe = useCallback(async () => {
    const profile = await api.get<Me>('/me');
    setMe(profile);
    setError(null);
    setStatus('signedIn');
    void registerForPush().then((token) => {
      pushToken.current = token;
    });
  }, []);

  const boot = useCallback(async () => {
    setStatus('loading');
    try {
      if (config.authMode === 'demo') demoToken.current = await AsyncStorage.getItem(DEMO_TOKEN_KEY);
      if (!(await getToken())) {
        setStatus('signedOut');
        return;
      }
      await loadMe();
    } catch (e) {
      const err = toApiError(e);
      if (err.isNetwork || err.status >= 500) {
        setError(err); // keep the saved session; let the user retry when back online
        setStatus('offline');
      } else {
        await clearLocal();
      }
    }
  }, [getToken, loadMe, clearLocal]);

  useEffect(() => {
    configureApi({
      getToken,
      // Only a rejection of the token we still hold ends the session. A request that went out
      // without a token (e.g. during a hot reload) or with a token since replaced by a refresh
      // or an account switch is just a failed request.
      onUnauthorized: (sentToken) => {
        void getToken().then((current) => {
          if (sentToken && sentToken === current) void clearLocal();
        });
      },
    });
    void boot();
    const sub = supabase?.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') void clearLocal();
    });
    return () => sub?.data.subscription.unsubscribe();
  }, [getToken, clearLocal, boot]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (config.authMode === 'supabase') {
      if (!supabase) throw new ApiError(0, 'CONFIG', 'Supabase is not configured (EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY).');
      const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (authError) {
        throw new ApiError(401, 'UNAUTHENTICATED', /invalid login/i.test(authError.message) ? 'Wrong email or password' : authError.message);
      }
    } else {
      const res = await api.post<{ access_token: string }>('/auth/demo-login', { email: email.trim(), password }, { retries: 1 });
      demoToken.current = res.access_token;
      await AsyncStorage.setItem(DEMO_TOKEN_KEY, res.access_token);
    }
    await loadMe();
  }, [loadMe]);

  const signUp = useCallback(async (input: SignUpInput) => {
    const profile = { full_name: input.fullName.trim(), mobile: input.mobile };
    if (config.authMode === 'supabase') {
      if (!supabase) throw new ApiError(0, 'CONFIG', 'Supabase is not configured.');
      // handle_new_user() copies full_name/mobile into profiles and ALWAYS assigns the Customer role.
      const { data, error: authError } = await supabase.auth.signUp({
        email: input.email.trim(),
        password: input.password,
        options: { data: profile },
      });
      if (authError) throw new ApiError(422, 'VALIDATION_ERROR', authError.message);
      if (!data.session) return { needsEmailConfirmation: true };
    } else {
      const res = await api.post<{ access_token: string }>(
        '/auth/demo-signup',
        { ...profile, email: input.email.trim(), password: input.password },
        { retries: 0 },
      );
      demoToken.current = res.access_token;
      await AsyncStorage.setItem(DEMO_TOKEN_KEY, res.access_token);
    }
    await loadMe();
    return { needsEmailConfirmation: false };
  }, [loadMe]);

  const signOut = useCallback(async () => {
    if (pushToken.current) await unregisterPush(pushToken.current);
    if (supabase && config.authMode === 'supabase') await supabase.auth.signOut().catch(() => undefined);
    await clearLocal();
  }, [clearLocal]);

  const switchAccount = useCallback(async (email: string, password: string) => {
    // The new token only replaces the old one once the sign-in succeeds; the navigator
    // resets itself because its screens are keyed by the signed-in user's id.
    if (pushToken.current) await unregisterPush(pushToken.current).catch(() => undefined);
    pushToken.current = null;
    await signIn(email, password);
  }, [signIn]);

  const refreshMe = useCallback(async () => {
    setMe(await api.get<Me>('/me'));
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ status, me, error, signIn, signUp, signOut, switchAccount, refreshMe, retry: boot }),
    [status, me, error, signIn, signUp, signOut, switchAccount, refreshMe, boot],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** For screens that only render when signed in. */
export function useMe(): Me {
  const { me } = useAuth();
  if (!me) throw new Error('useMe called while signed out');
  return me;
}
