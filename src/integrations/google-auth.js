// Autenticación Google: OAuth 2.0 (refresh token; obligatorio para AdSense) o
// cuenta de servicio (JWT RS256; válida para GA4 y Search Console).
import crypto from 'node:crypto';
import { getSecretJson } from '../lib/crypto.js';
import { NotConfiguredError, NonRetryableError } from '../lib/errors.js';
import { config } from '../config.js';

export const SCOPES = {
  ga4: 'https://www.googleapis.com/auth/analytics.readonly',
  gsc: 'https://www.googleapis.com/auth/webmasters',
  adsense: 'https://www.googleapis.com/auth/adsense.readonly',
};

/** En pruebas, WF_GOOGLE_BASE redirige todas las llamadas a un servidor simulado. */
export function gurl(url) {
  const base = config.isTest ? process.env.WF_GOOGLE_BASE : null;
  if (!base) return url;
  const u = new URL(url);
  return base.replace(/\/$/, '') + '/' + u.host + u.pathname + u.search;
}

const cache = new Map();

function b64url(buf) { return Buffer.from(buf).toString('base64url'); }

async function tokenRequest(body) {
  const r = await fetch(gurl('https://oauth2.googleapis.com/token'), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = `Google OAuth: ${j.error || r.status} ${j.error_description || ''}`.trim();
    if (r.status === 400 || r.status === 401) throw new NonRetryableError(msg);
    throw new Error(msg);
  }
  return j;
}

export async function getAccessToken(scope) {
  const hit = cache.get(scope);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const oauth = getSecretJson('google.oauth');
  const sa = getSecretJson('google.service_account');
  let j;
  if (oauth?.refresh_token && (oauth.scopes || []).includes(scope)) {
    j = await tokenRequest({ client_id: oauth.client_id, client_secret: oauth.client_secret, refresh_token: oauth.refresh_token, grant_type: 'refresh_token' });
  } else if (sa?.private_key && scope !== SCOPES.adsense) {
    const now = Math.floor(Date.now() / 1000);
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = b64url(JSON.stringify({ iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
    const sig = crypto.createSign('RSA-SHA256').update(`${header}.${claim}`).sign(sa.private_key);
    j = await tokenRequest({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claim}.${b64url(sig)}` });
  } else {
    throw new NotConfiguredError(scope === SCOPES.adsense
      ? 'AdSense requiere conectar una cuenta Google mediante OAuth (Integraciones → Google)'
      : 'Google no configurado: conecte OAuth o cargue una cuenta de servicio');
  }
  cache.set(scope, { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 });
  return j.access_token;
}

export function clearTokenCache() { cache.clear(); }

export async function gfetch(scope, url, { method = 'GET', body } = {}) {
  const token = await getAccessToken(scope);
  const r = await fetch(gurl(url), {
    method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000),
  });
  const text = await r.text();
  const j = text ? (() => { try { return JSON.parse(text); } catch { return { raw: text }; } })() : {};
  if (!r.ok) {
    const msg = `Google API ${r.status}: ${j.error?.message || text.slice(0, 300)}`;
    if ([400, 401, 403, 404].includes(r.status)) throw new NonRetryableError(msg);
    throw new Error(msg);
  }
  return j;
}

/** URL de autorización OAuth (acceso offline para obtener refresh token). */
export function oauthAuthUrl({ clientId, redirectUri, state }) {
  const p = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', scope: Object.values(SCOPES).join(' '), state });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export async function oauthExchange({ clientId, clientSecret, code, redirectUri }) {
  return tokenRequest({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri, grant_type: 'authorization_code' });
}
