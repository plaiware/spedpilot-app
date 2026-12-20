// POST /api/stripe-webhook — Stripe tells us about payments; we update the parent's plan.
import { verifyWebhook, PLANS } from '../lib/stripe.js';
import { getProfile, updateProfile, claimEvent, releaseEvent } from '../lib/supabase.js';

// Read the raw stream. Don't touch req.body: on Vercel that parses the JSON and the signature check needs the exact bytes.
async function rawBody(req) {
  const chunks = []; for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString('utf8');
}

const ACTIVE = ['active', 'trialing', 'past_due']; // past_due: keep Pro while Stripe retries the card

export async function applyEvent(event) {
  const o = event.data && event.data.object || {};
  if (event.type === 'checkout.session.completed') {
    if (o.payment_status && o.payment_status !== 'paid' && o.payment_status !== 'no_payment_required') return 'unpaid';
    const uid = o.client_reference_id || (o.metadata && o.metadata.user_id);
    const planId = o.metadata && o.metadata.plan;
    if (!uid || !PLANS[planId]) return 'ignored';
    const fields = { stripe_customer_id: o.customer || undefined };
    if (o.mode === 'payment') {
      const prof = await getProfile(`id=eq.${uid}`);
      // Already on an active subscription: the pass adds nothing (we only keep the customer id).
      if (!(prof && prof.plan === 'pro' && !prof.plan_expires_at && ACTIVE.includes(prof.subscription_status))) {
        const base = prof && prof.plan === 'pro' && prof.plan_expires_at && new Date(prof.plan_expires_at) > new Date() ? new Date(prof.plan_expires_at) : new Date();
        Object.assign(fields, { plan: 'pro', plan_source: 'case_pass', plan_expires_at: new Date(base.getTime() + PLANS.pass.days * 864e5).toISOString() });
      }
    } else {
      Object.assign(fields, { plan: 'pro', plan_source: PLANS[planId].source, plan_expires_at: null, stripe_subscription_id: o.subscription, subscription_status: 'active' });
    }
    await updateProfile(`id=eq.${uid}`, fields);
    return 'plan updated';
  }
  if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const uid = o.metadata && o.metadata.user_id;
    const filter = uid ? `id=eq.${uid}` : `stripe_subscription_id=eq.${o.id}`;
    const prof = await getProfile(filter);
    if (!prof) return 'no profile';
    if (prof.stripe_subscription_id && prof.stripe_subscription_id !== o.id && event.type === 'customer.subscription.deleted') return 'old subscription';
    const status = event.type === 'customer.subscription.deleted' ? 'canceled' : o.status;
    const fields = { stripe_subscription_id: o.id, subscription_status: status };
    const planId = o.metadata && o.metadata.plan;
    if (ACTIVE.includes(status)) Object.assign(fields, { plan: 'pro', plan_source: PLANS[planId] ? PLANS[planId].source : prof.plan_source, plan_expires_at: null });
    else if (!(prof.plan_source === 'case_pass' || prof.plan_source === 'manual' || prof.plan_source === 'scholarship')) Object.assign(fields, { plan: 'free', plan_expires_at: null });
    await updateProfile(filter, fields);
    return 'subscription ' + status;
  }
  return 'ignored';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  let event;
  try { event = verifyWebhook(await rawBody(req), req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET); }
  catch (e) { return res.status(400).json({ error: 'Invalid signature' }); }
  try {
    if (!(await claimEvent(event.id, event.type))) return res.status(200).json({ received: true, duplicate: true });
    const result = await applyEvent(event);
    return res.status(200).json({ received: true, result });
  } catch (e) {
    console.error('webhook', event.type, e.message);
    await releaseEvent(event.id).catch(() => {}); // let Stripe's retry run it again
    return res.status(500).json({ error: 'retry' }); // Stripe retries on 5xx
  }
}
