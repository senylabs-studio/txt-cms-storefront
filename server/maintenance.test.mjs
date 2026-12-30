import { describe, it, expect } from 'vitest';
import { isEnabled, bypassSecret, maintenanceDecision, maintenanceHtml, previewCookie, withoutPreview, PREVIEW_COOKIE } from './maintenance.mjs';

const SECRET = 'abcdefghijklmnop1234';
const decide = (path, { enabled = true, secret = SECRET, cookie } = {}) =>
  maintenanceDecision({ enabled, secret, url: new URL(path, 'https://shop.test'), cookieHeader: cookie });

describe('maintenance mode', () => {
  it('reads the switch and the bypass secret from app settings', () => {
    expect(isEnabled('1')).toBe(true);
    expect(isEnabled('true')).toBe(true);
    expect(isEnabled('0')).toBe(false);
    expect(isEnabled(undefined)).toBe(false);
    expect(bypassSecret('short')).toBeNull();
    expect(bypassSecret(` ${SECRET} `)).toBe(SECRET);
  });

  it('serves the shop normally when off', () => {
    expect(decide('/', { enabled: false })).toBe('serve');
  });

  it('shows the maintenance page to everyone else when on', () => {
    expect(decide('/')).toBe('maintenance');
    expect(decide('/variant/42')).toBe('maintenance');
    expect(decide('/?preview=wrong-secret-xxxxxxxx')).toBe('maintenance');
    expect(decide('/', { cookie: `${PREVIEW_COOKIE}=wrong` })).toBe('maintenance');
  });

  it('lets staff through with the right ?preview=, then by cookie', () => {
    expect(decide(`/cart?preview=${SECRET}`)).toBe('grant');
    expect(decide('/cart', { cookie: `other=1; ${PREVIEW_COOKIE}=${SECRET}` })).toBe('serve');
  });

  it('never lets anyone through without a valid secret configured', () => {
    expect(decide('/?preview=', { secret: null })).toBe('maintenance');
    expect(decide('/', { secret: null, cookie: `${PREVIEW_COOKIE}=` })).toBe('maintenance');
  });

  it('keeps the API refresh hook working', () => {
    expect(decide('/__refresh')).toBe('serve');
  });

  it('sets a secure cookie and drops ?preview= from the address', () => {
    expect(previewCookie(SECRET)).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect(withoutPreview(new URL(`https://shop.test/cart?preview=${SECRET}&lng=ca`))).toBe('/cart?lng=ca');
  });

  it('builds a self-contained page with the shop name, logo and contact, escaped', () => {
    const html = maintenanceHtml({ siteName: 'Tejidos <Pulido>', logoUrl: 'https://cdn/logo.png', companyEmail: 'info@example.com', brandColor: '#123456' });
    expect(html).toContain('Tejidos &lt;Pulido&gt;');
    expect(html).toContain('src="https://cdn/logo.png"');
    expect(html).toContain('mailto:info@example.com');
    expect(html).toContain('#123456');
    expect(html).toContain('Estamos renovando');
    expect(html).toContain('Estem renovant');
    expect(html).toContain("We're renewing");
  });

  it('falls back to safe defaults for odd settings', () => {
    const html = maintenanceHtml({ brandColor: 'red;} body{display:none', logoUrl: 'javascript:alert(1)' });
    expect(html).toContain('#06b773');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('Tejidos Pulido');
  });
});
