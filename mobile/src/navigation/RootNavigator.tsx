// Navigation: signed-out stack, or one bottom-tab bar per role (Customer / Staff / Admin)
// plus shared stack screens (order detail, payment, weighing, forms) pushed above the tabs.
import { createBottomTabNavigator, type BottomTabNavigationOptions } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackNavigationOptions } from '@react-navigation/native-stack';
import { Pressable, View } from 'react-native';
import { Icon, LoadingState, ErrorState, type IconName } from '../components/ui';
import { useAuth } from '../lib/auth';
import { AccountScreen } from '../screens/account/AccountScreen';
import { AddressFormScreen } from '../screens/account/AddressFormScreen';
import { NotificationsScreen } from '../screens/account/NotificationsScreen';
import {
  ActivityLogScreen, CustomersScreen, FeedbackListScreen, MoreScreen, UsersScreen,
} from '../screens/admin/AdminListsScreens';
import { DashboardScreen } from '../screens/admin/DashboardScreen';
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
import { RewardsScreen } from '../screens/customer/RewardsScreen';
import { OrderDetailScreen } from '../screens/orders/OrderDetailScreen';
import { RecordPaymentScreen } from '../screens/orders/RecordPaymentScreen';
import { BoardScreen } from '../screens/staff/BoardScreen';
import { CounterScreen } from '../screens/staff/CounterScreen';
import { MachinesScreen } from '../screens/staff/MachinesScreen';
import { PaymentsScreen } from '../screens/staff/PaymentsScreen';
import { ScanScreen } from '../screens/staff/ScanScreen';
import { WeighScreen } from '../screens/staff/WeighScreen';
import { colors } from '../theme';
import type { RootStackParamList, TabParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

const header = {
  headerStyle: { backgroundColor: colors.primary },
  headerTintColor: colors.white,
  headerTitleStyle: { fontWeight: '700' as const },
};

function HeaderButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8}
      style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={24} color={colors.white} />
    </Pressable>
  );
}

function tabOptions(icons: Partial<Record<keyof TabParamList, IconName>>) {
  return ({ route }: { route: { name: keyof TabParamList } }): BottomTabNavigationOptions => ({
    ...header,
    tabBarActiveTintColor: colors.primary,
    tabBarInactiveTintColor: colors.textMuted,
    tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
    tabBarStyle: { minHeight: 60, paddingTop: 4 },
    tabBarIcon: ({ color, focused }) => (
      <Icon name={(icons[route.name] ?? 'ellipse') + (focused ? '' : '-outline') as IconName} color={color} size={24} />
    ),
  });
}

function NotificationsButton() {
  const nav = useNavigation();
  return <HeaderButton icon="notifications-outline" label="Notifications" onPress={() => nav.navigate('Notifications')} />;
}
function ScanButton() {
  const nav = useNavigation();
  return (
    <View style={{ flexDirection: 'row' }}>
      <HeaderButton icon="qr-code-outline" label="Scan claim code" onPress={() => nav.navigate('Scan')} />
      <HeaderButton icon="notifications-outline" label="Notifications" onPress={() => nav.navigate('Notifications')} />
    </View>
  );
}

function CustomerTabs() {
  return (
    <Tab.Navigator screenOptions={tabOptions({ Home: 'home', Book: 'add-circle', Rewards: 'gift', Account: 'person-circle' })}>
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'LabaHub', tabBarLabel: 'Home', headerRight: () => <NotificationsButton /> }} />
      <Tab.Screen name="Book" component={BookScreen} options={{ title: 'Book laundry', tabBarLabel: 'Book' }} />
      <Tab.Screen name="Rewards" component={RewardsScreen} options={{ title: 'Points & rewards', tabBarLabel: 'Points' }} />
      <Tab.Screen name="Account" component={AccountScreen} options={{ title: 'My account', tabBarLabel: 'Account' }} />
    </Tab.Navigator>
  );
}

function StaffTabs() {
  return (
    <Tab.Navigator screenOptions={tabOptions({ Board: 'clipboard', Counter: 'add-circle', Payments: 'wallet', Machines: 'hardware-chip', Account: 'person-circle' })}>
      <Tab.Screen name="Board" component={BoardScreen} options={{ title: 'Order board', tabBarLabel: 'Orders', headerRight: () => <ScanButton /> }} />
      <Tab.Screen name="Counter" component={CounterScreen} options={{ title: 'New counter order', tabBarLabel: 'New order' }} />
      <Tab.Screen name="Payments" component={PaymentsScreen} options={{ title: 'Verify payments', tabBarLabel: 'Payments' }} />
      <Tab.Screen name="Machines" component={MachinesScreen} options={{ title: 'Machines & supplies', tabBarLabel: 'Machines' }} />
      <Tab.Screen name="Account" component={AccountScreen} options={{ title: 'My account', tabBarLabel: 'Account' }} />
    </Tab.Navigator>
  );
}

function AdminTabs() {
  return (
    <Tab.Navigator screenOptions={tabOptions({ Dashboard: 'stats-chart', Board: 'clipboard', Machines: 'cube', Pricing: 'pricetags', More: 'menu' })}>
      <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ title: 'Dashboard', headerRight: () => <NotificationsButton /> }} />
      <Tab.Screen name="Board" component={BoardScreen} options={{ title: 'Order board', tabBarLabel: 'Orders', headerRight: () => <ScanButton /> }} />
      <Tab.Screen name="Machines" component={MachinesScreen} options={{ title: 'Inventory & machines', tabBarLabel: 'Inventory' }} />
      <Tab.Screen name="Pricing" component={PricingScreen} options={{ title: 'Pricing & promos', tabBarLabel: 'Pricing' }} />
      <Tab.Screen name="More" component={MoreScreen} options={{ title: 'More' }} />
      {/* Reachable from More / dashboard shortcuts; hidden from the tab bar to keep 5 tabs. */}
      <Tab.Screen name="Payments" component={PaymentsScreen} options={{ title: 'Verify payments', tabBarButton: () => null, tabBarItemStyle: { display: 'none' } }} />
      <Tab.Screen name="Counter" component={CounterScreen} options={{ title: 'New counter order', tabBarButton: () => null, tabBarItemStyle: { display: 'none' } }} />
    </Tab.Navigator>
  );
}

const stackOptions: NativeStackNavigationOptions = { ...header, contentStyle: { backgroundColor: colors.bg } };

export function RootNavigator() {
  const { status, me, error, retry } = useAuth();
  if (status === 'loading') return <LoadingState label="Starting LabaHub…" />;
  if (status === 'offline') return <ErrorState error={error} onRetry={() => void retry()} />;

  return (
    <Stack.Navigator screenOptions={stackOptions}>
      {status !== 'signedIn' || !me ? (
        <>
          <Stack.Screen name="SignIn" component={SignInScreen} options={{ headerShown: false, title: 'Sign in' }} />
          <Stack.Screen name="SignUp" component={SignUpScreen} options={{ title: 'Create account' }} />
          <Stack.Screen name="Track" component={TrackScreen} options={{ title: 'Track an order' }} />
        </>
      ) : (
        <>
          <Stack.Screen
            name="Main"
            component={me.role === 'Admin' ? AdminTabs : me.role === 'Staff' ? StaffTabs : CustomerTabs}
            options={{ headerShown: false }}
          />
          <Stack.Screen name="OrderDetail" component={OrderDetailScreen} options={{ title: 'Order' }} />
          <Stack.Screen name="RecordPayment" component={RecordPaymentScreen} options={{ title: 'Payment', presentation: 'modal' }} />
          <Stack.Screen name="Weigh" component={WeighScreen} options={{ title: 'Weigh & confirm bill' }} />
          <Stack.Screen name="Feedback" component={FeedbackScreen} options={{ title: 'Rate your order' }} />
          <Stack.Screen name="Scan" component={ScanScreen} options={{ title: 'Scan claim code' }} />
          <Stack.Screen name="Notifications" component={NotificationsScreen} options={{ title: 'Notifications' }} />
          <Stack.Screen name="AddressForm" component={AddressFormScreen} options={{ title: 'Address' }} />
          <Stack.Screen name="SupplyForm" component={SupplyFormScreen} options={{ title: 'Supply item' }} />
          <Stack.Screen name="ServiceForm" component={ServiceFormScreen} options={{ title: 'Service' }} />
          <Stack.Screen name="PromoForm" component={PromoFormScreen} options={{ title: 'New promo code' }} />
          <Stack.Screen name="Customers" component={CustomersScreen} options={{ title: 'Customers' }} />
          <Stack.Screen name="FeedbackList" component={FeedbackListScreen} options={{ title: 'Feedback' }} />
          <Stack.Screen name="ActivityLog" component={ActivityLogScreen} options={{ title: 'Activity log' }} />
          <Stack.Screen name="Users" component={UsersScreen} options={{ title: 'Users & roles' }} />
          <Stack.Screen name="Profile" component={AccountScreen} options={{ title: 'My account' }} />
        </>
      )}
    </Stack.Navigator>
  );
}
