import type { NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

/**
 * Every tab route across the three role-based tab bars (each role mounts its own subset):
 * Customer: Home ("Track"), Book, Account · Staff: Board ("Orders"), Desk ("New / Weigh"), Shop
 * Admin: Dashboard, Board ("Orders"), Manage, Insights.
 */
export type TabParamList = {
  // Customer
  Home: undefined;
  Book: undefined;
  Account: undefined;
  // Staff + Admin
  Board: { status?: string } | undefined;
  // Staff
  Desk: { mode?: 'new' | 'weigh' } | undefined;
  Shop: undefined;
  // Admin
  Dashboard: undefined;
  Manage: undefined;
  Insights: undefined;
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
  Feedback: { orderId: string; claimCode: string; rating?: number };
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
  Payments: undefined;
  Counter: undefined;
  Inventory: undefined;
  Pricing: undefined;
  Rewards: undefined;
  OrderHistory: undefined;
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
