import type { Cart } from '../types';

/**
 * What the cart's products still lack to reach the shop's minimum order (shipping not counted),
 * measured as the backend does: the lines after the customer group's discount, before coupons.
 * 0 when there is no minimum, the cart buys gift cards, or the minimum is met.
 */
export function minimumOrderShortfall(cart: Cart | null | undefined, minimum: number | undefined): number {
  if (!cart || !minimum || minimum <= 0 || cart.isGiftCardPurchase) return 0;
  const products = cart.items.filter(i => !i.giftCard).reduce((sum, i) => sum + i.subtotal, 0);
  const missing = Math.round((minimum - products) * 100) / 100;
  return missing > 0 ? missing : 0;
}
