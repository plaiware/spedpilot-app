// Offline test of checkout, portal and the Stripe webhook (fake Stripe + fake Supabase, no network).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';

Object.assign(process.env, { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc',
  STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_PRICE_PASS: 'price_pass', STRIPE_PRICE_MONTHLY: 'price_m', STRIPE_PRICE_ANNUAL: 'price_y', SITE_URL: 'https://spedpilot-app.vercel.app' });

const db = { profiles: { u1: { id: 'u1', plan: 'free', plan_source: null, plan_expires_at: null, stripe_customer_id: null, stripe_subscription_id: null, subscription_status: null } }, events: new Set() };
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url); const ok = b => ({ ok: true, status: 200, json: async () => b });
  if (u.host === 'db.test' && u.pathname === '/auth/v1/user') return init.headers.Authorization === 'Bearer good' ? ok({ id: 'u1', email: 'maria@example.com' }) : { ok: false, status: 401, json: async () => ({}) };
  if (u.host === 'db.test' && u.pathname === '/rest/v1/profiles') {
    const [col, val] = [...u.searchParams].find(([k]) => k !== 'select' && k !== 'limit'); const v = val.replace(/^eq\./, '');
    const rows = Object.values(db.profiles).filter(p => String(p[col]) === v);
    if (!init.method || init.method === 'GET') return ok(rows.slice(0, 1));
    const f = JSON.parse(init.body); rows.forEach(p => Object.assign(p, f)); return ok(rows);
  }
  if (u.host === 'db.test' && u.pathname === '/rest/v1/stripe_events') {
    if (init.method === 'DELETE') { db.events.delete(u.searchParams.get('id').replace('eq.', '')); return ok([]); }
    const { id } = JSON.parse(init.body); if (db.events.has(id)) return ok([]); db.events.add(id); return ok([{ id }]);
  }
  if (u.host === 'api.stripe.com') { calls.push({ path: u.pathname, body: new URLSearchParams(init.body) }); return ok({ url: 'https://checkout.stripe.com/c/test', id: 'cs_1' }); }
  throw new Error('unexpected fetch ' + url);
};
const mk = () => ({ s: 0, b: null, status(c) { this.s = c; return this; }, json(b) { this.b = b; return this; }, end() { return this; }, setHeader() {} });

const checkout = (await import('../api/checkout.js')).default;
const portal = (await import('../api/portal.js')).default;
const hook = (await import('../api/stripe-webhook.js')).default;

// checkout
let r = mk(); await checkout({ method: 'POST', headers: {}, body: { plan: 'monthly' } }, r); assert.equal(r.s, 401);
r = mk(); await checkout({ method: 'POST', headers: { authorization: 'Bearer good' }, body: { plan: 'gold' } }, r); assert.equal(r.s, 400);
r = mk(); await checkout({ method: 'POST', headers: { authorization: 'Bearer good', host: 'x' }, body: { plan: 'monthly' } }, r);
assert.equal(r.s, 200); assert.equal(r.b.url, 'https://checkout.stripe.com/c/test');
let c = calls.at(-1).body;
assert.equal(c.get('mode'), 'subscription'); assert.equal(c.get('line_items[0][price]'), 'price_m'); assert.equal(c.get('client_reference_id'), 'u1');
assert.equal(c.get('customer_email'), 'maria@example.com'); assert.equal(c.get('subscription_data[metadata][user_id]'), 'u1');
assert.equal(c.get('success_url'), 'https://spedpilot-app.vercel.app/?checkout=success');
r = mk(); await checkout({ method: 'POST', headers: { authorization: 'Bearer good' }, body: { plan: 'pass' } }, r);
c = calls.at(-1).body; assert.equal(c.get('mode'), 'payment'); assert.equal(c.get('customer_creation'), 'always'); assert.equal(c.get('line_items[0][price]'), 'price_pass');

// webhook helpers
const sign = (obj, secret = 'whsec_test', t = Math.floor(Date.now() / 1000)) => { const raw = JSON.stringify(obj); return { raw, sig: `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}` }; };
const send = async (obj, opts = {}) => { const { raw, sig } = sign(obj, opts.secret, opts.t); const req = Readable.from([Buffer.from(opts.tamper ? raw.replace('u1', 'u2') : raw)]); req.method = 'POST'; req.headers = { 'stripe-signature': sig }; const res = mk(); await hook(req, res); return res; };

// bad signatures are rejected
assert.equal((await send({ id: 'evt_x', type: 'x', data: { object: {} } }, { secret: 'wrong' })).s, 400);
assert.equal((await send({ id: 'evt_x', type: 'x', data: { object: { u: 'u1' } } }, { tamper: true })).s, 400);
assert.equal((await send({ id: 'evt_x', type: 'x', data: { object: {} } }, { t: Math.floor(Date.now() / 1000) - 3600 })).s, 400);

// Case Pass: 90 days of Pro; duplicate event doesn't extend twice; a second pass extends from the current end date
const pass = id => ({ id, type: 'checkout.session.completed', data: { object: { mode: 'payment', payment_status: 'paid', client_reference_id: 'u1', customer: 'cus_1', metadata: { user_id: 'u1', plan: 'pass' } } } });
r = await send(pass('evt_1')); assert.equal(r.s, 200); const p = db.profiles.u1;
assert.equal(p.plan, 'pro'); assert.equal(p.plan_source, 'case_pass'); assert.equal(p.stripe_customer_id, 'cus_1');
const end1 = new Date(p.plan_expires_at); assert.ok(Math.abs(end1 - Date.now() - 90 * 864e5) < 60e3);
r = await send(pass('evt_1')); assert.equal(r.b.duplicate, true); assert.equal(p.plan_expires_at, end1.toISOString());
await send(pass('evt_2')); assert.ok(Math.abs(new Date(p.plan_expires_at) - end1 - 90 * 864e5) < 60e3);

// Subscription: start, payment fails (keeps Pro), cancel -> Free
p.plan = 'free'; p.plan_source = null; p.plan_expires_at = null;
await send({ id: 'evt_3', type: 'checkout.session.completed', data: { object: { mode: 'subscription', payment_status: 'paid', client_reference_id: 'u1', customer: 'cus_1', subscription: 'sub_1', metadata: { user_id: 'u1', plan: 'annual' } } } });
assert.equal(p.plan, 'pro'); assert.equal(p.plan_source, 'annual'); assert.equal(p.plan_expires_at, null); assert.equal(p.stripe_subscription_id, 'sub_1');
await send({ id: 'evt_4', type: 'customer.subscription.updated', data: { object: { id: 'sub_1', status: 'past_due', metadata: { user_id: 'u1', plan: 'annual' } } } });
assert.equal(p.plan, 'pro'); assert.equal(p.subscription_status, 'past_due');
await send({ id: 'evt_5', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', status: 'canceled', metadata: {} } } });
assert.equal(p.plan, 'free'); assert.equal(p.subscription_status, 'canceled');

// Already subscribed -> checkout for another subscription is refused
p.subscription_status = 'active';
r = mk(); await checkout({ method: 'POST', headers: { authorization: 'Bearer good' }, body: { plan: 'monthly' } }, r); assert.equal(r.s, 409);

// Portal
r = mk(); await portal({ method: 'POST', headers: { authorization: 'Bearer good' } }, r); assert.equal(r.s, 200);
assert.equal(calls.at(-1).path, '/v1/billing_portal/sessions'); assert.equal(calls.at(-1).body.get('customer'), 'cus_1');

// Unpaid checkout (e.g. delayed bank payment) changes nothing
p.plan = 'free'; await send({ id: 'evt_6', type: 'checkout.session.completed', data: { object: { mode: 'payment', payment_status: 'unpaid', client_reference_id: 'u1', metadata: { plan: 'pass' } } } });
assert.equal(p.plan, 'free');

// config hides checkout until every Stripe value is set
const cfg = (await import('../api/config.js')).default; let out = ''; cfg({}, { setHeader() {}, status() { return this; }, send(b) { out = b; } });
assert.match(out, /"payments":true/); delete process.env.STRIPE_PRICE_ANNUAL; cfg({}, { setHeader() {}, status() { return this; }, send(b) { out = b; } }); assert.match(out, /"payments":false/);
console.log('billing selftest passed: checkout, portal, signature checks, Case Pass, subscription lifecycle, duplicates, config.');
