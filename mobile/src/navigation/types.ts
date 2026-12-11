import type { NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

/** Every tab route across the three role-based tab bars (each role mounts its own subset). */
export type TabParamList = {
  // Customer
  Home: undefined;
  Book: undefined;
  Rewards: undefined;
  // Staff + Admin
  Board: { status?: string } | undefined;
  Counter: undefined;
  Payments: undefined;
  Machines: undefined;
  // Admin
  Dashboard: undefined;
  Pricing: undefined;
  More: undefined;
  // Everyone
  Account: undefined;
};

export type RootStackParamList = {
  // Signed out
  SignIn: undefined;
  SignUp: undefined;
  Track: { code?: string } | undefined;
  // Signed in
  Main: NavigatorScreenParams<TabParamList> | undefined;
  OrderDetail: { id?: string; code?: string };
  RecordPayment: { orderId: string; claimCode: string; balance: number };
  Weigh: { orderId: string };
  Feedback: { orderId: string; claimCode: string };
  Scan: undefined;
  Notifications: undefined;
  AddressForm: { id?: string } | undefined;
  SupplyForm: { id?: string } | undefined;
  ServiceForm: { id?: string } | undefined;
  PromoForm: undefined;
  Customers: undefined;
  FeedbackList: undefined;
  ActivityLog: undefined;
  Users: undefined;
  Profile: undefined;
};

export type RootScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;

declare global {
  // Types useNavigation() app-wide, so navigate('OrderDetail', { id }) is checked everywhere.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
