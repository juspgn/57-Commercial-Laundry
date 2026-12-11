// Step rules for the customer's 3-step booking flow (mobile) — kept here so they are unit
// tested. The API validates the whole order again with createOrderSchema when it is placed.
import type { Fulfillment, PaymentMethod } from './constants';
import { validateMobile, validateReference } from './validation';

export type BookingStep = 1 | 2 | 3;

export const BOOKING_STEP_TITLES: Record<BookingStep, string> = {
  1: 'Pickup or drop-off',
  2: 'Services & schedule',
  3: 'Promo, points & payment',
};

export interface BookingDraft {
  fulfillment: Fulfillment;
  /** A saved address id, or null when the customer types a new address. */
  addressId: string | null;
  address: { house_street: string; barangay: string; city: string };
  hasService: boolean;
  /** Number of service quantities that failed validation. */
  quantityErrors: number;
  scheduleDate: string | null;
  timeSlot: string | null;
  paymentMethod: PaymentMethod;
  /** E-wallet only: pay the estimated total now instead of after weighing. */
  payNow: boolean;
  walletNumber: string;
  referenceNo: string;
}

/** What stops the customer from leaving `step` (empty list = they may continue). */
export function bookingStepErrors(step: BookingStep, d: BookingDraft): string[] {
  const errors: string[] = [];
  if (step === 1) {
    if (d.fulfillment !== 'Walk-in' && !d.addressId) {
      // same minimums as addressSchema
      if (d.address.house_street.trim().length < 3) errors.push('Enter the house/unit no. and street.');
      if (d.address.barangay.trim().length < 2) errors.push('Enter the barangay.');
      if (d.address.city.trim().length < 2) errors.push('Enter the city or municipality.');
    }
  } else if (step === 2) {
    if (!d.hasService) errors.push('Choose at least one service.');
    if (d.quantityErrors > 0) errors.push('Check the quantities you entered.');
    if (d.fulfillment === 'Pickup & Delivery' && (!d.scheduleDate || !d.timeSlot)) errors.push('Pick a pickup date and time slot.');
  } else if (d.payNow && d.paymentMethod !== 'Cash') {
    const wallet = validateMobile(d.walletNumber);
    if (wallet) errors.push(/required/i.test(wallet) ? `Enter your ${d.paymentMethod} number.` : `${d.paymentMethod} number: ${wallet}.`);
    const ref = validateReference(d.referenceNo);
    if (ref) errors.push(/required/i.test(ref) ? 'Enter the reference no. from your receipt.' : `Reference no.: ${ref}.`);
  }
  return errors;
}

/** First step (1–3) that still has errors, or null when the whole booking is ready. */
export function firstInvalidBookingStep(d: BookingDraft): BookingStep | null {
  for (const step of [1, 2, 3] as const) if (bookingStepErrors(step, d).length > 0) return step;
  return null;
}
