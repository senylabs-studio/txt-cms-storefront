import { describe, it, expect } from 'vitest';
import { minimumOrderShortfall } from './minimumOrder';
import type { Cart } from '../types';

const cart = (subtotals: number[], extra: Partial<Cart> = {}) =>
  ({ items: subtotals.map((subtotal, id) => ({ id, subtotal })), isGiftCardPurchase: false, ...extra }) as unknown as Cart;

describe('minimumOrderShortfall', () => {
  it('says what the products lack to reach the minimum', () => {
    expect(minimumOrderShortfall(cart([4, 3.5]), 10)).toBe(2.5);
  });

  it('is 0 once the minimum is reached exactly', () => {
    expect(minimumOrderShortfall(cart([6, 4]), 10)).toBe(0);
  });

  it('is 0 without a minimum or without a cart', () => {
    expect(minimumOrderShortfall(cart([1]), 0)).toBe(0);
    expect(minimumOrderShortfall(cart([1]), undefined)).toBe(0);
    expect(minimumOrderShortfall(null, 10)).toBe(0);
  });

  it('never applies to a gift card purchase', () => {
    expect(minimumOrderShortfall(cart([5], { isGiftCardPurchase: true }), 10)).toBe(0);
  });
});
