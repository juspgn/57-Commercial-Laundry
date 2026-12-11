// Navigation: signed-out stack, or one bottom-tab bar per role plus shared stack screens
// (order detail, payment, weighing, forms) pushed above the tabs.
//   Customer · Track, Book, Account        Staff · Orders, New / Weigh, Shop
//   Admin    · Dashboard, Orders, Manage, Insights
// Motion: native slide transitions with swipe-back (iOS edge swipe, Android back gesture),
// payment entry slides up from the bottom, and tabs switch with a quick 200 ms shift while
// an animated pill grows behind the active icon.
import { createBottomTabNavigator, type BottomTabNavigationOptions } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackNavigationOptions } from '@react-navigation/native-stack';
import { useEffect } from 'react';
import { Easing, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EASE_OUT } from '../components/motion';
import { ErrorState, Icon, LoadingState, type IconName } from '../components/ui';
import { useAuth } from '../lib/auth';
import { AccountScreen } from '../screens/account/AccountScreen';
import { AddressFormScreen } from '../screens/account/AddressFormScreen';
import { NotificationsScreen } from '../screens/account/NotificationsScreen';
import { ActivityLogScreen, CustomersScreen, FeedbackListScreen, ManageScreen, UsersScreen } from '../screens/admin/AdminListsScreens';
import { DashboardScreen } from '../screens/admin/DashboardScreen';
import { InsightsScreen } from '../screens/admin/InsightsScreen';
import { PricingScreen } from '../screens/admin/PricingScreen';
import { PromoFormScreen } from '../screens/admin/PromoFormScreen';
import { ServiceFormScreen } from '../screens/admin/ServiceFormScreen';
import { SupplyFormScreen } from '../screens/admin/SupplyFormScreen';
import { SignInScreen } from '../screens/auth/SignInScreen';
import { SignUpScreen } from '../screens/auth/SignUpScreen';
import { TrackScreen } from '../screens/auth/TrackScreen';
import { BookScreen } from '../screens/customer/BookScreen';
import { FeedbackScreen } from '../screens/customer/FeedbackScreen';
import { HomeScreen } from '../screens/customer/HomeScreen';
import { OrderHistoryScreen } from '../screens/customer/OrderHistoryScreen';
import { RewardsScreen } from '../screens/customer/RewardsScreen';
import { OrderDetailScreen } from '../screens/orders/OrderDetailScreen';
import { RecordPaymentScreen } from '../screens/orders/RecordPaymentScreen';
import { BoardScreen } from '../screens/staff/BoardScreen';
import { CounterScreen } from '../screens/staff/CounterScreen';
import { DeskScreen } from '../screens/staff/DeskScreen';
import { MachinesScreen } from '../screens/staff/MachinesScreen';
import { PaymentsScreen } from '../screens/staff/PaymentsScreen';
import { ScanScreen } from '../screens/staff/ScanScreen';
import { WeighScreen } from '../screens/staff/WeighScreen';
import { colors, motion } from '../theme';
import type { RootStackParamList, TabParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

const header = {
  headerStyle: { backgroundColor: colors.primary },
  headerTintColor: colors.white,
  headerTitleStyle: { fontWeight: '700' as const },
  headerShadowVisible: false,
};

// ---------- Header actions ----------
function HeaderButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}
      style={({ pressed }) => [s.headerButton, pressed && { opacity: 0.6 }]}>
      <Icon name={icon} size={24} color={colors.white} />
    </Pressable>
  );
}

function HeaderActions({ scan, bell = true, profile }: { scan?: boolean; bell?: boolean; profile?: boolean }) {
  const nav = useNavigation();
  return (
    <View style={s.headerActions}>
      {scan ? <HeaderButton icon="qr-code-outline" label="Scan claim code" onPress={() => nav.navigate('Scan')} /> : null}
      {bell ? <HeaderButton icon="notifications-outline" label="Notifications" onPress={() => nav.navigate('Notifications')} /> : null}
      {profile ? <HeaderButton icon="person-circle-outline" label="My account" onPress={() => nav.navigate('Profile')} /> : null}
    </View>
  );
}

// ---------- Tab bar ----------
/**
 * Bottom-tabs renders every icon twice (an active and an inactive copy) and cross-fades them;
 * `filled` says which copy this is, `active` whether the tab is really focused, so the pill
 * grows in each time the tab is selected.
 */
function TabIcon({ name, color, filled, active }: { name: string; color: string; filled: boolean; active: boolean }) {
  const p = useSharedValue(active ? 1 : 0);
  useEffect(() => {
    p.value = withTiming(active ? 1 : 0, { duration: motion.base, easing: EASE_OUT });
  }, [active, p]);
  const pill = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ scaleX: 0.5 + 0.5 * p.value }] }));
  return (
    <View style={s.tabIcon}>
      {filled ? <Animated.View style={[s.pill, pill]} /> : null}
      <Icon name={(filled ? name : `${name}-outline`) as IconName} color={color} size={22} />
    </View>
  );
}

const TAB_ICONS: Record<keyof TabParamList, string> = {
  Home: 'navigate-circle', Book: 'add-circle', Account: 'person-circle',
  Board: 'clipboard', Desk: 'scale', Shop: 'hardware-chip',
  Dashboard: 'stats-chart', Manage: 'construct', Insights: 'analytics',
};

function useTabOptions() {
  const insets = useSafeAreaInsets();
  return ({ route, navigation }: { route: { name: keyof TabParamList }; navigation: { isFocused(): boolean } }): BottomTabNavigationOptions => ({
    ...header,
    tabBarActiveTintColor: colors.primaryDark,
    tabBarInactiveTintColor: colors.textMuted,
    tabBarLabelStyle: { fontSize: 12, fontWeight: '700', marginTop: 2 },
    tabBarStyle: { height: 66 + insets.bottom, paddingTop: 6, borderTopColor: colors.border, backgroundColor: colors.card },
    tabBarIconStyle: { width: 64, height: 32 },
    // Android: the bar would sit on top of the keyboard; iOS covers it anyway.
    tabBarHideOnKeyboard: Platform.OS === 'android',
    animation: 'shift',
    transitionSpec: { animation: 'timing', config: { duration: 200, easing: Easing.out(Easing.cubic) } },
    tabBarIcon: ({ color, focused }) => (
      <TabIcon name={TAB_ICONS[route.name]} color={color} filled={focused} active={navigation.isFocused()} />
    ),
  });
}

function CustomerTabs() {
  const options = useTabOptions();
  return (
    <Tab.Navigator screenOptions={options}>
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: '57 Commercial Laundry', tabBarLabel: 'Track', headerRight: () => <HeaderActions /> }} />
      <Tab.Screen name="Book" component={BookScreen} options={{ title: 'Book laundry', tabBarLabel: 'Book' }} />
      <Tab.Screen name="Account" component={AccountScreen} options={{ title: 'My account', tabBarLabel: 'Account', headerRight: () => <HeaderActions /> }} />
    </Tab.Navigator>
  );
}

function StaffTabs() {
  const options = useTabOptions();
  return (
    <Tab.Navigator screenOptions={options}>
      <Tab.Screen name="Board" component={BoardScreen} options={{ title: 'Orders', tabBarLabel: 'Orders', headerRight: () => <HeaderActions scan profile /> }} />
      <Tab.Screen name="Desk" component={DeskScreen} options={{ title: 'New order / Weigh', tabBarLabel: 'New / Weigh', headerRight: () => <HeaderActions profile /> }} />
      <Tab.Screen name="Shop" component={MachinesScreen} options={{ title: 'Machines & supplies', tabBarLabel: 'Shop', headerRight: () => <HeaderActions profile /> }} />
    </Tab.Navigator>
  );
}

function AdminTabs() {
  const options = useTabOptions();
  return (
    <Tab.Navigator screenOptions={options}>
      <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ title: 'Today', tabBarLabel: 'Dashboard', headerRight: () => <HeaderActions /> }} />
      <Tab.Screen name="Board" component={BoardScreen} options={{ title: 'Orders', tabBarLabel: 'Orders', headerRight: () => <HeaderActions scan /> }} />
      <Tab.Screen name="Manage" component={ManageScreen} options={{ title: 'Manage shop', tabBarLabel: 'Manage' }} />
      <Tab.Screen name="Insights" component={InsightsScreen} options={{ title: 'Insights', tabBarLabel: 'Insights' }} />
    </Tab.Navigator>
  );
}

// ---------- Stack ----------
const stackOptions: NativeStackNavigationOptions = {
  ...header,
  contentStyle: { backgroundColor: colors.bg },
  animation: 'slide_from_right',
  animationDuration: 280, // iOS; Android uses the system duration
  gestureEnabled: true, // iOS swipe from the left edge to go back
  headerBackButtonDisplayMode: 'minimal',
};

export function RootNavigator() {
  const { status, me, error, retry } = useAuth();
  if (status === 'loading') return <LoadingState label="Starting 57 Commercial Laundry…" />;
  if (status === 'offline') return <ErrorState error={error} onRetry={() => void retry()} />;

  return (
    <Stack.Navigator screenOptions={stackOptions}>
      {status !== 'signedIn' || !me ? (
        <>
          <Stack.Screen name="SignIn" component={SignInScreen} options={{ headerShown: false, title: 'Sign in', animationTypeForReplace: 'pop' }} />
          <Stack.Screen name="SignUp" component={SignUpScreen} options={{ title: 'Create account' }} />
          <Stack.Screen name="Track" component={TrackScreen} options={{ title: 'Track an order' }} />
        </>
      ) : (
        // Keyed by user: switching accounts (demo role switcher) starts from a fresh Main screen.
        <Stack.Group navigationKey={me.id}>
          <Stack.Screen
            name="Main"
            component={me.role === 'Admin' ? AdminTabs : me.role === 'Staff' ? StaffTabs : CustomerTabs}
            options={{ headerShown: false, animation: 'fade' }}
          />
          <Stack.Screen name="OrderDetail" component={OrderDetailScreen} options={{ title: 'Order' }} />
          <Stack.Screen
            name="RecordPayment"
            component={RecordPaymentScreen}
            options={{ title: 'Payment', presentation: Platform.OS === 'ios' ? 'modal' : 'card', animation: 'slide_from_bottom' }}
          />
          <Stack.Screen name="Weigh" component={WeighScreen} options={{ title: 'Weigh & confirm bill' }} />
          <Stack.Screen name="Feedback" component={FeedbackScreen} options={{ title: 'Rate your order' }} />
          <Stack.Screen name="Scan" component={ScanScreen} options={{ title: 'Scan claim code' }} />
          <Stack.Screen name="Notifications" component={NotificationsScreen} options={{ title: 'Notifications' }} />
          <Stack.Screen name="AddressForm" component={AddressFormScreen} options={{ title: 'Address' }} />
          <Stack.Screen name="Rewards" component={RewardsScreen} options={{ title: 'Points & rewards' }} />
          <Stack.Screen name="OrderHistory" component={OrderHistoryScreen} options={{ title: 'Past orders' }} />
          <Stack.Screen name="Payments" component={PaymentsScreen} options={{ title: 'Verify payments' }} />
          <Stack.Screen name="Counter" component={CounterScreen} options={{ title: 'New counter order' }} />
          <Stack.Screen name="Inventory" component={MachinesScreen} options={{ title: 'Inventory & machines' }} />
          <Stack.Screen name="Pricing" component={PricingScreen} options={{ title: 'Services, prices & promos' }} />
          <Stack.Screen name="SupplyForm" component={SupplyFormScreen} options={{ title: 'Supply item' }} />
          <Stack.Screen name="ServiceForm" component={ServiceFormScreen} options={{ title: 'Service' }} />
          <Stack.Screen name="PromoForm" component={PromoFormScreen} options={{ title: 'New promo code' }} />
          <Stack.Screen name="Customers" component={CustomersScreen} options={{ title: 'Customers & loyalty' }} />
          <Stack.Screen name="FeedbackList" component={FeedbackListScreen} options={{ title: 'Feedback' }} />
          <Stack.Screen name="ActivityLog" component={ActivityLogScreen} options={{ title: 'Activity log' }} />
          <Stack.Screen name="Users" component={UsersScreen} options={{ title: 'Users & roles' }} />
          <Stack.Screen name="Profile" component={AccountScreen} options={{ title: 'My account' }} />
        </Stack.Group>
      )}
    </Stack.Navigator>
  );
}

const s = StyleSheet.create({
  headerButton: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  tabIcon: { width: 64, height: 32, alignItems: 'center', justifyContent: 'center' },
  pill: { position: 'absolute', width: 64, height: 32, borderRadius: 16, backgroundColor: colors.primarySoft },
});
