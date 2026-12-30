// Storefront web server (Azure: startup command `node /home/site/wwwroot/server.mjs`).
// Serves the built site from ./dist like `pm2 serve --spa` did, but every page (index.html) goes
// out with its own title/description/image for share previews — see meta.mjs.
// No dependencies: plain Node 22.

import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMeta, injectMeta, safeDecode, createJsonCache, NOT_FOUND, requestHost, categoryRedirect, legacyAnswer, pickEncoding, canonicalPath, etagFor, isNotModified, ALT_LANGUAGES, requestLanguage, languageUrl, languageAlternates, sitemapWithLanguages } from './meta.mjs';
import { isEnabled, bypassSecret, maintenanceDecision, maintenanceHtml, previewCookie, withoutPreview } from './maintenance.mjs';
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
// Deployed next to dist/ (Azure package root); in the repo it lives in server/, beside ../dist.
const DIST = resolve(here, existsSync(join(here, 'dist')) ? 'dist' : '../dist');
const PORT = Number(process.env.PORT) || 8080;
const config = JSON.parse(await readFile(join(DIST, 'server-config.json'), 'utf8').catch(() => '{}'));
// API_URL (app setting) wins; else the VITE_API_URL the site was built with.
const API_URL = (process.env.API_URL || config.apiUrl || '').replace(/\/$/, '');
const indexHtml = await readFile(join(DIST, 'index.html'), 'utf8');
// The shop's real host (app setting, e.g. www.tejidospulido.com): requests on any other host (the
// azurewebsites address, the bare domain) get a 301 there — one origin for sessions and carts,
// one copy for search engines. Unset (test environment): no redirect.
const CANONICAL_HOST = (process.env.CANONICAL_HOST || '').trim().toLowerCase();
const API_ORIGIN = API_URL ? new URL(API_URL).origin : '';
// Without CANONICAL_HOST this is the test environment (azurewebsites): kept out of search
// engines, which could otherwise index the test shop until D-day.
const noIndex = CANONICAL_HOST ? {} : { 'X-Robots-Tag': 'noindex, nofollow' };
// Maintenance page (see maintenance.mjs): switched on/off with the MAINTENANCE_MODE app setting
// (changing it restarts the app). MAINTENANCE_BYPASS: the ?preview= secret for staff.
const MAINTENANCE = isEnabled(process.env.MAINTENANCE_MODE);
const MAINTENANCE_SECRET = bypassSecret(process.env.MAINTENANCE_BYPASS);
if (MAINTENANCE) console.log(`Maintenance mode ON${MAINTENANCE_SECRET ? '' : ' (no valid MAINTENANCE_BYPASS: nobody can preview)'}`);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.xml': 'application/xml; charset=utf-8', '.webmanifest': 'application/manifest+json',
};

// API answers cached a few minutes: a shared link is often opened by many crawlers/people at once.
// One cache per language: the API answers names and descriptions in the X-Language asked for.
const jsonLoader = (lang) => async (path) => {
  if (!API_URL) return null;
  const headers = { Accept: 'application/json', ...(lang ? { 'X-Language': lang } : {}) };
  const res = await fetch(API_URL + path, { signal: AbortSignal.timeout(5000), headers });
  if (res.ok) return res.json();
  return res.status === 404 ? NOT_FOUND : null;
};
const getJson = createJsonCache(jsonLoader(null));
const getJsonIn = Object.fromEntries(ALT_LANGUAGES.map(lng => [lng, createJsonCache(jsonLoader(lng))]));
// The shop's settings (name, logo…) are in every page and preview: fetched at start and kept fresh,
// so a page asked while the API is waking up still has them. The home blocks too.
const SITE_PATHS = ['/storefront/site-settings', '/storefront/home'];
const refreshSite = (caches = [getJson]) => Promise.all(caches.flatMap(cache =>
  SITE_PATHS.map(path => cache(path, { refresh: true }).catch(() => {}))));
refreshSite();
setInterval(refreshSite, 4 * 60 * 1000).unref();
// A CMS change shows in the page copies at once instead of within a few minutes: the app asks for
// this when the API's answer differs from the copy it got (src/utils/pageData.ts). Anyone can ask,
// so at most every 30 s, and all it does is read the API again.
const REFRESH_EVERY_MS = 30 * 1000;
let lastRefreshAt = 0;
const refreshNow = () => {
  if (Date.now() - lastRefreshAt < REFRESH_EVERY_MS) return;
  lastRefreshAt = Date.now();
  refreshSite([getJson, ...Object.values(getJsonIn)]);
};

// Text goes compressed (audit 2026-10-14: ~950 KB of JS/CSS went raw on a first visit; Azure
// passes Node's responses through as they are). Files never change while the server runs, so
// each is compressed once and kept; pages (index.html with their own meta) on the fly, fast.
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.xml', '.webmanifest']);
const compressedFiles = new Map();
const etags = new Map();
const compress = (body, encoding, quality) => encoding === 'br'
  ? brotliCompressSync(body, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: quality } })
  : gzipSync(body, { level: quality >= 9 ? 9 : 6 });

/** Sends body, compressed when the client takes it and it's text worth compressing. */
function sendBody(req, res, status, headers, body, { cacheKey = null, extension = '.html' } = {}) {
  const encoding = COMPRESSIBLE.has(extension) && body.length > 1024 ? pickEncoding(req.headers['accept-encoding']) : null;
  if (!encoding) {
    res.writeHead(status, { ...headers, Vary: 'Accept-Encoding' });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  let out = cacheKey ? compressedFiles.get(`${encoding}:${cacheKey}`) : undefined;
  if (!out) {
    out = compress(body, encoding, cacheKey ? 11 : 4);
    if (cacheKey) compressedFiles.set(`${encoding}:${cacheKey}`, out);
  }
  res.writeHead(status, { ...headers, 'Content-Encoding': encoding, Vary: 'Accept-Encoding' });
  res.end(req.method === 'HEAD' ? undefined : out);
}

async function sendFile(req, res, file) {
  const body = await readFile(file);
  const hashedAsset = file.startsWith(join(DIST, 'assets') + '/');
  const extension = extname(file).toLowerCase();
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': TYPES[extension] || 'application/octet-stream',
    'Cache-Control': hashedAsset ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
  };
  // Files never change while the server runs: each tag is computed once.
  if (!hashedAsset) {
    let etag = etags.get(file);
    if (!etag) etags.set(file, etag = etagFor(body));
    headers.ETag = etag;
    if (isNotModified(req.headers['if-none-match'], etag)) {
      res.writeHead(304, { ...headers, Vary: 'Accept-Encoding' });
      return res.end();
    }
  }
  sendBody(req, res, 200, headers, body, { cacheKey: file, extension });
}

// Audit 2026-10-08: no one may frame the shop (clickjacking), sniff files as another type or
// read full URLs (reset links) from the Referer. A full script CSP is left out on purpose: the
// PayPal SDK loads its scripts dynamically.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

// 301 (cached an hour) only for a known answer; a temporary one (302, not cached) when the API
// couldn't be asked — browsers and search engines would otherwise keep "moved to the home page".
const redirect = (res, location, permanent = true) => {
  res.writeHead(permanent ? 301 : 302, { ...SECURITY_HEADERS, Location: location, 'Cache-Control': permanent ? 'public, max-age=3600' : 'no-store' });
  res.end();
};



// robots.txt: the sitemap on this host (below), and the private screens kept out of the index.
const robotsTxt = (origin) => [
  'User-agent: *',
  'Disallow: /account', 'Disallow: /checkout', 'Disallow: /cart', 'Disallow: /board', 'Disallow: /favorites',
  'Disallow: /login', 'Disallow: /register', 'Disallow: /forgot-password', 'Disallow: /reset-password', 'Disallow: /guest-access',
  'Allow: /',
  '',
  `Sitemap: ${origin}/sitemap.xml`,
  '',
].join('\n');

let sitemapCache = { body: null, until: 0 };
async function sitemapXml() {
  if (sitemapCache.body && sitemapCache.until > Date.now()) return sitemapCache.body;
  try {
    const r = await fetch(`${API_ORIGIN}/sitemap.xml`, { signal: AbortSignal.timeout(10000) });
    // Every page in Spanish, Catalan and English, with their hreflang alternates.
    if (r.ok) sitemapCache = { body: sitemapWithLanguages(await r.text()), until: Date.now() + 60 * 60 * 1000 };
  } catch { /* keep the last good copy */ }
  return sitemapCache.body;
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const host = requestHost(req.headers);
    if (CANONICAL_HOST && host && host !== CANONICAL_HOST)
      return redirect(res, `https://${CANONICAL_HOST}${url.pathname}${url.search}`);
    const origin = `https://${CANONICAL_HOST || host}`;

    const maintenance = maintenanceDecision({ enabled: MAINTENANCE, secret: MAINTENANCE_SECRET, url, cookieHeader: req.headers.cookie });
    if (maintenance === 'grant') {
      res.writeHead(302, { ...SECURITY_HEADERS, 'Set-Cookie': previewCookie(MAINTENANCE_SECRET), Location: withoutPreview(url), 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (maintenance === 'maintenance') {
      const site = await getJson('/storefront/site-settings').catch(() => null);
      return sendBody(req, res, 503, {
        ...SECURITY_HEADERS, 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store',
        'Retry-After': '3600', 'X-Robots-Tag': 'noindex',
      }, maintenanceHtml(site && site !== NOT_FOUND ? site : {}));
    }

    if (url.pathname === '/__refresh') {
      if (req.method !== 'POST') { res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'POST' }); return res.end(); }
      refreshNow();
      res.writeHead(204, { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (url.pathname === '/robots.txt') {
      // Cached only when the host is the configured one, not whatever the request said.
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': TYPES['.txt'], 'Cache-Control': CANONICAL_HOST ? 'public, max-age=3600' : 'no-cache' });
      return res.end(robotsTxt(origin));
    }
    // Served from the shop's own host: a sitemap on the API's host only counts if both hosts
    // are verified in Search Console.
    if (url.pathname === '/sitemap.xml') {
      const xml = await sitemapXml();
      if (!xml) { res.writeHead(503, SECURITY_HEADERS); return res.end(); }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': TYPES['.xml'], 'Cache-Control': 'public, max-age=3600' });
      return res.end(xml);
    }
    // Old shop (ePages) links: /epages/<shop>.sf/<lang>/?ObjectPath=/Shops/<id>/… → where it lives now.
    if (url.pathname.startsWith('/epages/')) {
      const objectPath = url.searchParams.get('ObjectPath') || url.searchParams.get('ViewObjectPath') || '';
      const target = objectPath ? await getJson(`/storefront/legacy-redirect?objectPath=${encodeURIComponent(objectPath)}`) : undefined;
      const answer = legacyAnswer(objectPath, target);
      if (!answer.gone) return redirect(res, answer.redirect, answer.permanent);
      // Gone: the shop's own "not found" page, as 410 so search engines drop it for good.
      const meta = await buildMeta('/gone/old/link', getJson); // an unknown shape: the not-found meta
      return sendBody(req, res, 410, { ...SECURITY_HEADERS, ...noIndex, 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' },
        Buffer.from(injectMeta(indexHtml, meta, null)));
    }
    // Categories used to answer at /pages/<slug> too: one URL each (audit 2026-10-14).
    const category = categoryRedirect(url.pathname, url.search);
    if (category) return redirect(res, category);

    const filePath = normalize(join(DIST, safeDecode(url.pathname)));
    if (filePath.startsWith(DIST + '/') && filePath !== join(DIST, 'index.html')) {
      const info = await stat(filePath).catch(() => null);
      if (info?.isFile()) return await sendFile(req, res, filePath);
      // A missing hashed asset (old tab after a deploy) is a real 404, not the app.
      if (url.pathname.startsWith('/assets/')) { res.writeHead(404); return res.end(); }
    }
    // One URL per page: /Cortinas/ → /cortinas (query kept).
    const canonical = canonicalPath(url.pathname);
    if (canonical) return redirect(res, canonical + url.search);
    // ?lng=ca|en: the same page in that language (title and description from the API in it), its
    // own canonical URL, and hreflang alternates to the other two so each is indexed in its language.
    const lng = requestLanguage(url.searchParams);
    const meta = await buildMeta(url.pathname, lng ? getJsonIn[lng] : getJson);
    const hasOrigin = Boolean(host || CANONICAL_HOST);
    const pageUrl = hasOrigin ? languageUrl(origin, url.pathname, lng) : null;
    const alternates = hasOrigin ? languageAlternates(origin, url.pathname) : [];
    // The home's blocks go in the page (cached here, refreshed every few minutes): it paints
    // without waiting for the app to ask the API.
    const getInLanguage = lng ? getJsonIn[lng] : getJson;
    const homeBlocks = url.pathname === '/' ? await getInLanguage('/storefront/home').catch(() => null) : null;
    // And the shop's settings on every page: the header paints with the logo, name and colour.
    const siteSettings = await getInLanguage('/storefront/site-settings').catch(() => null);
    // A page that doesn't exist answers 404 (still the app, which shows its own message).
    sendBody(req, res, meta.notFound ? 404 : 200, { ...SECURITY_HEADERS, ...noIndex, 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' },
      Buffer.from(injectMeta(indexHtml, meta, pageUrl, { lang: lng ?? 'es', alternates, homeBlocks: Array.isArray(homeBlocks) ? homeBlocks : null, siteSettings })));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(PORT, () => console.log(`storefront on :${PORT}, API ${API_URL || '(none)'}`));
