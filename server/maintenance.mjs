// Maintenance page for D-day (or any long job on the shop): with the app setting
// MAINTENANCE_MODE=1 every visitor gets a short "we'll be back soon" page (503 + Retry-After, so
// search engines keep the old pages instead of indexing this one). Staff can still see the real
// shop: opening any page with ?preview=<MAINTENANCE_BYPASS> sets a cookie that lets that browser
// through. The secret lives only in the app setting (this repo is public). The API is untouched,
// so the CMS keeps working, and payment notifications still reach it.
import { timingSafeEqual } from 'node:crypto';

export const PREVIEW_COOKIE = 'tp_preview';
const MIN_SECRET_LENGTH = 16;

export const isEnabled = (value) => ['1', 'true', 'on', 'yes'].includes(String(value ?? '').trim().toLowerCase());

/** The bypass secret, or null when unset or too short to be safe to rely on. */
export const bypassSecret = (value) => {
  const secret = String(value ?? '').trim();
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
};

const sameSecret = (a, b) => {
  if (!a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const cookieValue = (cookieHeader, name) => {
  for (const part of String(cookieHeader ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
};

/**
 * What to do with a request: 'serve' (the normal shop), 'grant' (valid ?preview=: set the cookie
 * and reload without it) or 'maintenance' (the maintenance page).
 */
export function maintenanceDecision({ enabled, secret, url, cookieHeader }) {
  if (!enabled) return 'serve';
  // The API asks for this after a CMS change; harmless, and keeps the copies fresh for reopening.
  if (url.pathname === '/__refresh') return 'serve';
  if (secret && sameSecret(url.searchParams.get('preview'), secret)) return 'grant';
  if (secret && sameSecret(cookieValue(cookieHeader, PREVIEW_COOKIE), secret)) return 'serve';
  return 'maintenance';
}

/** Set-Cookie for a browser that gave the right ?preview= (12 h, this site only, not readable by scripts). */
export const previewCookie = (secret) =>
  `${PREVIEW_COOKIE}=${secret}; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax`;

/** Where to send a browser after granting: the same page, without ?preview=. */
export const withoutPreview = (url) => {
  const next = new URL(url.href);
  next.searchParams.delete('preview');
  return next.pathname + next.search;
};

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The page itself: self-contained (no app, no API call), in Spanish, Catalan and English. */
export function maintenanceHtml(site = {}) {
  const name = escapeHtml(site.siteName || 'Tejidos Pulido');
  const color = /^#[0-9a-f]{3,8}$/i.test(site.brandColor ?? '') ? site.brandColor : '#06b773';
  const logo = /^https:\/\//.test(site.logoUrl ?? '') ? `<img class="logo" src="${escapeHtml(site.logoUrl)}" alt="${name}">` : '';
  const email = site.companyEmail ? `<a href="mailto:${escapeHtml(site.companyEmail)}">${escapeHtml(site.companyEmail)}</a>` : '';
  const phone = site.companyPhone ? `<a href="tel:${escapeHtml(String(site.companyPhone).replace(/[^\d+]/g, ''))}">${escapeHtml(site.companyPhone)}</a>` : '';
  const contact = [email, phone].filter(Boolean).join(' · ');
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${name} — Volvemos enseguida</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
    font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#212529;background:#f8f9fa}
  main{max-width:560px;width:100%;text-align:center;background:#fff;border-top:6px solid ${color};
    border-radius:12px;padding:40px 28px;box-shadow:0 4px 24px rgba(0,0,0,.06)}
  .logo{max-width:120px;max-height:120px;margin-bottom:16px}
  h1{font-size:1.5rem;margin:0 0 8px}
  p{margin:0 0 6px;line-height:1.5;color:#495057}
  .alt{margin-top:22px;padding-top:18px;border-top:1px solid #e9ecef}
  .alt h2{font-size:1rem;margin:12px 0 4px}
  .alt p{font-size:.92rem}
  .contact{margin-top:24px;font-size:.95rem}
  a{color:color-mix(in srgb,${color} 70%,black)}
</style>
</head>
<body>
<main>
  ${logo}
  <h1>Estamos renovando nuestra tienda online</h1>
  <p>Volvemos en unas horas con la web nueva. Gracias por tu paciencia.</p>
  <div class="alt">
    <h2 lang="ca">Estem renovant la nostra botiga en línia</h2>
    <p lang="ca">Tornem d'aquí a unes hores amb la web nova. Gràcies per la paciència.</p>
    <h2 lang="en">We're renewing our online shop</h2>
    <p lang="en">We'll be back in a few hours with our new website. Thank you for your patience.</p>
  </div>
  ${contact ? `<p class="contact">${contact}</p>` : ''}
</main>
</body>
</html>`;
}
