import { createNavigationContainerRef, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DialogProvider } from './components/dialogs';
import { AuthProvider } from './lib/auth';
import { onNotificationTap } from './lib/push';
import { RootNavigator } from './navigation/RootNavigator';
import type { RootStackParamList } from './navigation/types';
import { colors } from './theme';

const navigationRef = createNavigationContainerRef<RootStackParamList>();

const theme = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, primary: colors.primary, background: colors.bg, card: colors.white, text: colors.text, border: colors.border },
};

export default function App() {
  // Tapping a push notification opens the order it is about.
  useEffect(() => onNotificationTap((orderId) => {
    if (orderId && navigationRef.isReady()) navigationRef.navigate('OrderDetail', { id: orderId });
  }), []);

  return (
    // Gesture root first: swipe-back and pressables share one gesture system.
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <AuthProvider>
          <DialogProvider>
            <NavigationContainer
              ref={navigationRef}
              theme={theme}
              documentTitle={{ formatter: (o, r) => { const t = o?.title ?? r?.name; return t && t !== '57 Commercial Laundry' ? `${t} · 57 Commercial Laundry` : '57 Commercial Laundry'; } }}
            >
              <RootNavigator />
            </NavigationContainer>
            <StatusBar style="light" />
          </DialogProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
