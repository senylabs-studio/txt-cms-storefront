import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CartPage from './CartPage';
import { ToastProvider } from '../../contexts/ToastContext';
import type { Cart } from '../../types';

const renderCartPage = () => render(<ToastProvider><CartPage /></ToastProvider>);

const mockSettings = vi.hoisted(() => ({ siteName: 'Shop', minimumOrderAmount: 0 }));
vi.mock('../../contexts/SiteSettingsContext', () => ({ useSiteSettings: () => mockSettings }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'es' } }),
}));

vi.mock('../../components/Layout/MainLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const navigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

const mockAuth = vi.hoisted(() => ({ isAuthenticated: true }));
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockAuth,
}));

const mockCart = vi.hoisted(() => ({
  cart: null as Cart | null,
  loading: false,
  fetchCart: vi.fn(),
  updateItem: vi.fn(),
  removeItem: vi.fn(),
  applyCoupon: vi.fn(),
  removeCoupon: vi.fn(),
  applyGiftCard: vi.fn(),
  removeGiftCard: vi.fn(),
  updateGiftCard: vi.fn(),
}));

const { getGiftCardConfig } = vi.hoisted(() => ({ getGiftCardConfig: vi.fn() }));
vi.mock('../../services/giftCardService', () => ({ getGiftCardConfig }));
vi.mock('../../contexts/CartContext', () => ({
  useCart: () => mockCart,
}));

const cartWithItems = (overrides: Partial<Cart> = {}): Cart => ({
  id: 1,
  expiresAt: '2099-01-01T00:00:00.000Z',
  discountPercent: 0, couponDiscountAmount: 0, recargoEquivalenciaPercent: 0, recargoEquivalenciaAmount: 0, isGiftCardPurchase: false, giftCardAvailable: 0, giftCardAmount: 0, amountDue: 0,
  total: 20,
  items: [
    { id: 1, productName: 'Tela azul', productCode: 'TA1', originalUnitPrice: 10, unitPrice: 10, quantity: 2, subtotal: 20, availableStock: 5, minQuantity: 0.3, quantityStep: 0.05 },
  ],
  ...overrides,
});

describe('CartPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.isAuthenticated = true;
    mockCart.cart = null;
    mockCart.loading = false;
    mockSettings.minimumOrderAmount = 0;
  });

  it('below the minimum order, says so and keeps checkout closed', () => {
    mockSettings.minimumOrderAmount = 30;
    mockCart.cart = cartWithItems();
    renderCartPage();
    expect(screen.getByText('cart.minimumOrder')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /cart.checkout/ })).toBeDisabled();
  });

  it('at the minimum order, checkout is open', () => {
    mockSettings.minimumOrderAmount = 20;
    mockCart.cart = cartWithItems();
    renderCartPage();
    expect(screen.queryByText('cart.minimumOrder')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /cart.checkout/ })).toBeEnabled();
  });

  it('shows a login prompt and does not fetch the cart when not authenticated', () => {
    mockAuth.isAuthenticated = false;
    renderCartPage();

    expect(screen.getByText('cart.loginRequired')).toBeInTheDocument();
    expect(mockCart.fetchCart).not.toHaveBeenCalled();
  });

  it('navigates to /login from the login prompt', () => {
    mockAuth.isAuthenticated = false;
    renderCartPage();

    fireEvent.click(screen.getByText('header.login'));
    expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/^\/login\?from=/)); // back here after logging in
  });

  it('fetches the cart on mount when authenticated', () => {
    renderCartPage();
    expect(mockCart.fetchCart).toHaveBeenCalled();
  });

  it('shows an empty-cart message and navigates to /catalog from it', () => {
    mockCart.cart = { id: 1, expiresAt: '2099-01-01T00:00:00.000Z', discountPercent: 0, couponDiscountAmount: 0, recargoEquivalenciaPercent: 0, recargoEquivalenciaAmount: 0, isGiftCardPurchase: false, giftCardAvailable: 0, giftCardAmount: 0, amountDue: 0, total: 0, items: [] };
    renderCartPage();

    expect(screen.getByText('cart.empty')).toBeInTheDocument();
    fireEvent.click(screen.getByText('cart.browseCatalog'));
    expect(navigate).toHaveBeenCalledWith('/catalog');
  });

  it('renders cart items, the discount line, and the total', () => {
    mockCart.cart = cartWithItems({ discountPercent: 10, total: 18 });
    renderCartPage();

    expect(screen.getByText('Tela azul')).toBeInTheDocument();
    expect(screen.getByText('cart.discount')).toBeInTheDocument();
    expect(screen.getByText('18,00 €')).toBeInTheDocument();
  });

  it('navigates to /checkout when the checkout button is clicked', () => {
    mockCart.cart = cartWithItems();
    renderCartPage();

    fireEvent.click(screen.getByText('cart.checkout'));
    expect(navigate).toHaveBeenCalledWith('/checkout');
  });

  it('changing the quantity input calls updateItem with the parsed value', () => {
    mockCart.cart = cartWithItems();
    renderCartPage();

    const input = screen.getByDisplayValue('2');
    fireEvent.change(input, { target: { value: '3' } });
    expect(mockCart.updateItem).not.toHaveBeenCalled(); // not on every keystroke
    fireEvent.blur(input);
    expect(mockCart.updateItem).toHaveBeenCalledWith(1, 3);
  });

  it('shows the backend error message when updateItem rejects with an axios error', async () => {
    mockCart.cart = cartWithItems();
    mockCart.updateItem.mockRejectedValue({ isAxiosError: true, response: { data: { message: 'Stock insuficiente' } } });
    renderCartPage();

    fireEvent.change(screen.getByDisplayValue('2'), { target: { value: '3' } });
    fireEvent.blur(screen.getByDisplayValue('3'));

    expect(await screen.findByText('Stock insuficiente')).toBeInTheDocument();
  });

  it('shows a generic error message when updateItem rejects without axios details', async () => {
    mockCart.cart = cartWithItems();
    mockCart.updateItem.mockRejectedValue(new Error('boom'));
    renderCartPage();

    fireEvent.change(screen.getByDisplayValue('2'), { target: { value: '3' } });
    fireEvent.blur(screen.getByDisplayValue('3'));

    expect(await screen.findByText('cart.updateError')).toBeInTheDocument();
  });

  it('shows an error message when removeItem rejects, and it can be dismissed', async () => {
    mockCart.cart = cartWithItems();
    mockCart.removeItem.mockRejectedValue({ isAxiosError: true, response: { data: { message: 'No se pudo eliminar' } } });
    renderCartPage();

    fireEvent.click(screen.getByRole('button', { name: 'cart.removeItem' }));

    const alert = await screen.findByText('No se pudo eliminar');
    expect(alert).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close alert' }));
    await waitFor(() => expect(screen.queryByText('No se pudo eliminar')).not.toBeInTheDocument());
  });

  it('shows an expired countdown with a refresh button that calls fetchCart', async () => {
    mockCart.cart = cartWithItems({ expiresAt: '2000-01-01T00:00:00.000Z' });
    renderCartPage();

    const refreshBtn = await screen.findByText('cart.refresh');
    fireEvent.click(refreshBtn);
    expect(mockCart.fetchCart).toHaveBeenCalledTimes(2);
  });

  it('applies a coupon code entered in the input', async () => {
    mockCart.cart = cartWithItems();
    mockCart.applyCoupon.mockResolvedValue(undefined);
    renderCartPage();

    fireEvent.change(screen.getByPlaceholderText('cart.couponPlaceholder'), { target: { value: 'save10' } });
    fireEvent.click(screen.getByText('cart.applyCoupon'));

    await waitFor(() => expect(mockCart.applyCoupon).toHaveBeenCalledWith('save10'));
  });

  it('shows the backend error message when applyCoupon rejects', async () => {
    mockCart.cart = cartWithItems();
    mockCart.applyCoupon.mockRejectedValue({ isAxiosError: true, response: { data: { message: 'Código no válido.' } } });
    renderCartPage();

    fireEvent.change(screen.getByPlaceholderText('cart.couponPlaceholder'), { target: { value: 'NOPE' } });
    fireEvent.click(screen.getByText('cart.applyCoupon'));

    expect(await screen.findByText('Código no válido.')).toBeInTheDocument();
  });

  it('shows the applied coupon and its discount instead of the input, with a remove button', () => {
    mockCart.cart = cartWithItems({ couponCode: 'SAVE10', couponDiscountAmount: 2, total: 18 });
    renderCartPage();

    expect(screen.getByText('SAVE10')).toBeInTheDocument();
    expect(screen.getByText('cart.couponDiscount')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('cart.couponPlaceholder')).not.toBeInTheDocument();
  });

  it('removes the applied coupon when the remove button is clicked', () => {
    mockCart.cart = cartWithItems({ couponCode: 'SAVE10', couponDiscountAmount: 2, total: 18 });
    renderCartPage();

    fireEvent.click(screen.getByText('cart.removeCoupon'));
    expect(mockCart.removeCoupon).toHaveBeenCalled();
  });

  it('shows the recargo de equivalencia line when the customer is subject to it', () => {
    mockCart.cart = cartWithItems({ recargoEquivalenciaPercent: 5.2, recargoEquivalenciaAmount: 1.04, total: 21.04 });
    renderCartPage();

    expect(screen.getByText('cart.recargoEquivalencia')).toBeInTheDocument();
    expect(screen.getByText('1,04 €')).toBeInTheDocument();
  });

  it('does not show a recargo de equivalencia line for a customer not subject to it', () => {
    mockCart.cart = cartWithItems(); // recargoEquivalenciaAmount: 0
    renderCartPage();

    expect(screen.queryByText('cart.recargoEquivalencia')).not.toBeInTheDocument();
  });

  it('shows the couponError surfaced by the cart', () => {
    mockCart.cart = cartWithItems({ couponError: 'Este código ha caducado.' });
    renderCartPage();

    expect(screen.getByText('Este código ha caducado.')).toBeInTheDocument();
  });

  it('applies a gift card code and shows what is left to pay', async () => {
    mockCart.cart = cartWithItems();
    mockCart.applyGiftCard.mockResolvedValue(undefined);
    renderCartPage();

    fireEvent.change(screen.getByLabelText('cart.giftCardPlaceholder'), { target: { value: 'abcd-efgh-jklm' } });
    fireEvent.click(screen.getByText('cart.giftCardApply'));
    await waitFor(() => expect(mockCart.applyGiftCard).toHaveBeenCalledWith('abcd-efgh-jklm'));
  });

  it('with a gift card applied, shows its part and the amount due', () => {
    mockCart.cart = cartWithItems({ giftCardCode: 'ABCD-EFGH-JKLM', giftCardAvailable: 5, giftCardAmount: 5, amountDue: 15 });
    renderCartPage();

    expect(screen.getByText('−5,00 €')).toBeInTheDocument();
    expect(screen.getByText('cart.amountDue')).toBeInTheDocument();
    expect(screen.getByText('15,00 €')).toBeInTheDocument();
  });

  it('a gift card being bought has no quantity box, coupon or gift card payment', () => {
    mockCart.cart = cartWithItems({
      isGiftCardPurchase: true, total: 45, amountDue: 45,
      items: [{ id: 2, productName: 'Tarjeta regalo', productCode: 'TARJETA-REGALO', originalUnitPrice: 45, unitPrice: 45, quantity: 1, subtotal: 45, availableStock: 1, minQuantity: 1, quantityStep: 1,
        giftCard: { recipientName: 'Ana', senderName: 'Luis', message: 'Feliz día' } }],
    });
    renderCartPage();

    expect(screen.getAllByText('giftCard.lineName').length).toBeGreaterThan(0);
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('cart.couponPlaceholder')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('cart.giftCardPlaceholder')).not.toBeInTheDocument();
  });

  it('edits a gift card in the cart without removing it', async () => {
    getGiftCardConfig.mockResolvedValue({ enabled: true, minAmount: 20, maxAmount: 500, amountStep: 5, validityMonths: 12 });
    mockCart.updateGiftCard.mockResolvedValue(undefined);
    mockCart.cart = cartWithItems({
      isGiftCardPurchase: true, total: 45, amountDue: 45,
      items: [{ id: 2, productName: 'Tarjeta regalo', productCode: 'TARJETA-REGALO', originalUnitPrice: 45, unitPrice: 45, quantity: 1, subtotal: 45, availableStock: 1, minQuantity: 1, quantityStep: 1,
        giftCard: { recipientName: 'Ana', senderName: 'Luis', message: 'Feliz día' } }],
    });
    renderCartPage();

    fireEvent.click(screen.getByText('giftCard.edit'));
    const recipient = await screen.findByLabelText('giftCard.recipientName');
    expect(recipient).toHaveValue('Ana');
    fireEvent.change(recipient, { target: { value: 'Ana María' } });
    fireEvent.change(screen.getByLabelText('giftCard.message'), { target: { value: 'Feliz santo' } });
    fireEvent.click(screen.getByRole('button', { name: 'giftCard.editSave' }));

    await waitFor(() => expect(mockCart.updateGiftCard).toHaveBeenCalledWith(2, {
      amount: 45, recipientName: 'Ana María', recipientEmail: undefined, senderName: 'Luis', message: 'Feliz santo',
    }));
  });
});
