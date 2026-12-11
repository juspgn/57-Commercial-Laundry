import { describe, expect, it } from 'vitest';
import { bookingStepErrors, firstInvalidBookingStep, type BookingDraft } from '../src/booking';

const draft = (patch: Partial<BookingDraft> = {}): BookingDraft => ({
  fulfillment: 'Pickup & Delivery',
  addressId: null,
  address: { house_street: '12 Rizal St.', barangay: 'San Isidro', city: 'Antipolo City' },
  hasService: true,
  quantityErrors: 0,
  scheduleDate: '2026-12-14',
  timeSlot: '8–10 AM',
  paymentMethod: 'Cash',
  payNow: false,
  walletNumber: '',
  referenceNo: '',
  ...patch,
});

describe('booking step 1: fulfillment + address', () => {
  it('UT-BK01 walk-in needs no address', () => {
    expect(bookingStepErrors(1, draft({ fulfillment: 'Walk-in', address: { house_street: '', barangay: '', city: '' } }))).toEqual([]);
  });
  it('UT-BK02 pickup with a new address needs street, barangay and city', () => {
    expect(bookingStepErrors(1, draft({ address: { house_street: '1', barangay: '', city: ' ' } }))).toEqual([
      'Enter the house/unit no. and street.', 'Enter the barangay.', 'Enter the city or municipality.',
    ]);
  });
  it('UT-BK03 delivery only also needs the address', () => {
    expect(bookingStepErrors(1, draft({ fulfillment: 'Delivery Only', address: { house_street: '', barangay: 'X1', city: 'Antipolo' } })))
      .toEqual(['Enter the house/unit no. and street.']);
  });
  it('UT-BK04 a saved address skips the typed-address checks', () => {
    expect(bookingStepErrors(1, draft({ addressId: 'a1', address: { house_street: '', barangay: '', city: '' } }))).toEqual([]);
  });
});

describe('booking step 2: services + schedule', () => {
  it('UT-BK05 needs at least one service', () => {
    expect(bookingStepErrors(2, draft({ hasService: false }))).toContain('Choose at least one service.');
  });
  it('UT-BK06 flags bad quantities', () => {
    expect(bookingStepErrors(2, draft({ quantityErrors: 1 }))).toContain('Check the quantities you entered.');
  });
  it('UT-BK07 pickup & delivery needs a date AND a time slot', () => {
    expect(bookingStepErrors(2, draft({ timeSlot: null }))).toEqual(['Pick a pickup date and time slot.']);
    expect(bookingStepErrors(2, draft({ scheduleDate: null }))).toEqual(['Pick a pickup date and time slot.']);
  });
  it('UT-BK08 walk-in and delivery only may skip the schedule', () => {
    expect(bookingStepErrors(2, draft({ fulfillment: 'Walk-in', scheduleDate: null, timeSlot: null }))).toEqual([]);
    expect(bookingStepErrors(2, draft({ fulfillment: 'Delivery Only', scheduleDate: null, timeSlot: null }))).toEqual([]);
  });
});

describe('booking step 3: payment', () => {
  it('UT-BK09 cash and "pay after weighing" need no wallet details', () => {
    expect(bookingStepErrors(3, draft())).toEqual([]);
    expect(bookingStepErrors(3, draft({ paymentMethod: 'GCash', payNow: false }))).toEqual([]);
  });
  it('UT-BK10 paying now by GCash/Maya needs an 11-digit 09 number and an 8–13 digit reference', () => {
    expect(bookingStepErrors(3, draft({ paymentMethod: 'Maya', payNow: true, walletNumber: '0817123456', referenceNo: '1234567' }))).toEqual([
      'Maya number: Must start with 09.', 'Reference no.: Must be 8 to 13 digits (you entered 7).',
    ]);
    expect(bookingStepErrors(3, draft({ paymentMethod: 'GCash', payNow: true, walletNumber: '0917 123 4567', referenceNo: '1029384756' }))).toEqual([]);
  });
  it('UT-BK12 empty wallet details get plain "enter …" messages', () => {
    expect(bookingStepErrors(3, draft({ paymentMethod: 'GCash', payNow: true }))).toEqual([
      'Enter your GCash number.', 'Enter the reference no. from your receipt.',
    ]);
  });
});

describe('firstInvalidBookingStep', () => {
  it('UT-BK11 points to the earliest step with a problem', () => {
    expect(firstInvalidBookingStep(draft())).toBeNull();
    expect(firstInvalidBookingStep(draft({ hasService: false, payNow: true, paymentMethod: 'GCash' }))).toBe(2);
    expect(firstInvalidBookingStep(draft({ address: { house_street: '', barangay: '', city: '' }, hasService: false }))).toBe(1);
  });
});
