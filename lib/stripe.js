// Minimal Stripe helpers for Vercel functions (no SDK needed).
import crypto from 'node:crypto';

const API = 'https://api.stripe.com/v1';

/** Flatten nested params into Stripe's form encoding: a[b][0][c]=x */
export function formEncode(obj, prefix, out = []) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.join('&');
}

export async function stripe(path, params, { method = 'POST', key = process.env.STRIPE_SECRET_KEY, fetchImpl = fetch } = {}) {
  const r = await fetchImpl(`${API}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : formEncode(params)
  });
  const body = await r.json();
  if (!r.ok) { const e = new Error((body.error && body.error.message) || `stripe ${path} failed`); e.status = r.status; throw e; }
  return body;
}

/** Verify the Stripe-Signature header against the raw request body. Returns the parsed event or throws. */
export function verifyWebhook(rawBody, header, secret, toleranceSec = 300, now = Math.floor(Date.now() / 1000)) {
  if (!header || !secret) throw new Error('missing signature');
  const parts = Object.fromEntries(header.split(',').map(p => p.split('=')).filter(p => p.length === 2).map(([k, v]) => [k.trim(), v]));
  const sigs = header.split(',').filter(p => p.startsWith('v1=')).map(p => p.slice(3));
  const t = Number(parts.t);
  if (!t || !sigs.length) throw new Error('bad signature header');
  if (Math.abs(now - t) > toleranceSec) throw new Error('signature too old');
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const ok = sigs.some(s => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  if (!ok) throw new Error('signature mismatch');
  return JSON.parse(rawBody);
}

export const PLANS = {
  pass:    { mode: 'payment',      env: 'STRIPE_PRICE_PASS',    source: 'case_pass', days: 90 },
  monthly: { mode: 'subscription', env: 'STRIPE_PRICE_MONTHLY', source: 'monthly' },
  annual:  { mode: 'subscription', env: 'STRIPE_PRICE_ANNUAL',  source: 'annual' }
};
export const paymentsConfigured = env => Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && Object.values(PLANS).every(p => env[p.env]));
