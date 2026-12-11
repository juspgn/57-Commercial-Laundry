import { describe, expect, it } from 'vitest';
import {
  createOrderSchema, createPromoSchema, createServiceSchema, feedbackSchema, issuesToFieldErrors, normalizeClaimCode,
  recordPaymentSchema, validateMobile, validateReference,
} from '../src/validation';
import { nextStatuses, primaryNextStatus, statusTimeline } from '../src/constants';
import { formatMobile, formatQty, peso } from '../src/format';

const SERVICE = 'b0000000-0000-4000-8000-000000000001';

describe('mobile / GCash / Maya numbers (11 digits starting with 09)', () => {
  it.each(['09171234567', '0917 123 4567', '0917-123-4567'])('UT-V01 accepts %s', (v) => {
    expect(validateMobile(v)).toBeNull();
  });
  it.each([
    ['', 'Mobile number is required'],
    ['9171234567', 'Must start with 09'],
    ['08171234567', 'Must start with 09'],
    ['0917123456', 'Must be 11 digits (you entered 10)'],
    ['091712345678', 'Must be 11 digits (you entered 12)'],
    ['0917abc4567', 'Use digits only'],
  ])('UT-V02 rejects "%s" → %s', (v, msg) => {
    expect(validateMobile(v)).toBe(msg);
  });
});

describe('e-wallet reference numbers (8–13 digits)', () => {
  it.each(['12345678', '1012345678901', '5012 3456 78'])('UT-V03 accepts %s', (v) => {
    expect(validateReference(v)).toBeNull();
  });
  it.each([
    ['1234567', 'Must be 8 to 13 digits (you entered 7)'],
    ['12345678901234', 'Must be 8 to 13 digits (you entered 14)'],
    ['12345678A', 'Use digits only'],
    ['', 'Reference no. is required'],
  ])('UT-V04 rejects "%s" → %s', (v, msg) => {
    expect(validateReference(v)).toBe(msg);
  });
});

describe('claim codes', () => {
  it.each([
    ['LND-0142', 'LND-0142'], ['lnd-142', 'LND-0142'], ['142', 'LND-0142'], ['lnd 0163', 'LND-0163'], ['LND-12345', 'LND-12345'],
  ])('UT-V05 normalizes %s → %s', (input, out) => {
    expect(normalizeClaimCode(input)).toBe(out);
  });
  it.each(['ABC', '', 'LND-', 'LND-01A2'])('UT-V06 rejects "%s"', (input) => {
    expect(normalizeClaimCode(input)).toBeNull();
  });
});

describe('request schemas', () => {
  it('UT-V07 pickup & delivery requires street, barangay and city', () => {
    const r = createOrderSchema.safeParse({ fulfillment: 'Pickup & Delivery', items: [{ service_id: SERVICE, qty: 8 }] });
    expect(r.success).toBe(false);
    expect(issuesToFieldErrors(r.error!.issues)).toHaveProperty('address');
  });

  it('UT-V08 rejects a blank barangay inside the address', () => {
    const r = createOrderSchema.safeParse({
      fulfillment: 'Delivery Only', items: [{ service_id: SERVICE, qty: 8 }],
      address: { house_street: '45 Mabini St.', barangay: ' ', city: 'Antipolo City' },
    });
    expect(issuesToFieldErrors(r.error!.issues)).toHaveProperty(['address.barangay']);
  });

  it('UT-V09 walk-in orders need no address; promo codes are upper-cased', () => {
    const r = createOrderSchema.safeParse({ fulfillment: 'Walk-in', items: [{ service_id: SERVICE, qty: 7.5 }], promo_code: 'suki10' });
    expect(r.success && r.data.promo_code).toBe('SUKI10');
  });

  it('UT-V10 rejects quantities with more than 2 decimals or above 500', () => {
    expect(createOrderSchema.safeParse({ fulfillment: 'Walk-in', items: [{ service_id: SERVICE, qty: 7.555 }] }).success).toBe(false);
    expect(createOrderSchema.safeParse({ fulfillment: 'Walk-in', items: [{ service_id: SERVICE, qty: 501 }] }).success).toBe(false);
  });

  it('UT-V11 GCash/Maya payments need a valid number and reference; cash does not', () => {
    expect(recordPaymentSchema.safeParse({ method: 'Cash', amount: 230 }).success).toBe(true);
    const bad = recordPaymentSchema.safeParse({ method: 'GCash', amount: 230, wallet_number: '0917123', reference_no: '123' });
    expect(Object.keys(issuesToFieldErrors(bad.error!.issues)).sort()).toEqual(['reference_no', 'wallet_number']);
    expect(recordPaymentSchema.safeParse({ method: 'Maya', amount: 230, wallet_number: '09285550198', reference_no: '8812345678' }).success).toBe(true);
  });

  it('UT-V12 promo percent cannot exceed 100% and codes must be 3–20 letters/digits', () => {
    expect(createPromoSchema.safeParse({ code: 'PASKO15', kind: 'percent', value: 15 }).success).toBe(true);
    expect(createPromoSchema.safeParse({ code: 'PASKO', kind: 'percent', value: 150 }).success).toBe(false);
    expect(createPromoSchema.safeParse({ code: 'P!', kind: 'fixed', value: 10 }).success).toBe(false);
  });

  it('UT-V13 ratings are whole stars from 1 to 5', () => {
    expect(feedbackSchema.safeParse({ rating: 5, comment: 'Mabango!' }).success).toBe(true);
    for (const rating of [0, 6, 4.5]) expect(feedbackSchema.safeParse({ rating }).success).toBe(false);
  });

  it('UT-V14 add-ons are priced per order, services per kg/pc/pair', () => {
    expect(createServiceSchema.safeParse({ name: 'Curtains', unit: 'kg', price: 60 }).success).toBe(true);
    expect(createServiceSchema.safeParse({ name: 'Express', kind: 'addon', unit: 'kg', price: 80 }).success).toBe(false);
  });
});

describe('status machine and formatting', () => {
  it('UT-T01 releases walk-ins to Ready for Pickup and others to Out for Delivery', () => {
    expect(nextStatuses('Folding', 'Walk-in')).toEqual(['Ready for Pickup']);
    expect(nextStatuses('Folding', 'Pickup & Delivery')).toEqual(['Out for Delivery']);
    expect(nextStatuses('Booked', 'Walk-in')).toEqual(['Received', 'Cancelled']);
    expect(nextStatuses('Completed', 'Walk-in')).toEqual([]);
    expect(primaryNextStatus('Booked', 'Walk-in')).toBe('Received');
    expect(statusTimeline('Delivery Only')).toContain('Out for Delivery');
  });

  it('UT-F01 formats pesos, mobiles and quantities for display', () => {
    expect(peso(1234.5)).toBe('₱1,234.50');
    expect(peso('302')).toBe('₱302.00');
    expect(peso(-5)).toBe('-₱5.00');
    expect(formatMobile('09171234567')).toBe('0917 123 4567');
    expect(formatQty(7.5, 'kg')).toBe('7.5 kg');
    expect(formatQty(2, 'pc')).toBe('2 pcs');
    expect(formatQty(1, 'pair')).toBe('1 pair');
  });
});
