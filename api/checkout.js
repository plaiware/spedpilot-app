// POST /api/checkout {plan: 'pass'|'monthly'|'annual'} -> {url} of a Stripe Checkout page.
import { getUser, getProfile, bearer } from '../lib/supabase.js';
import { stripe, PLANS, paymentsConfigured } from '../lib/stripe.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!paymentsConfigured(process.env)) return res.status(503).json({ error: 'Checkout isn’t set up yet.' });
  const user = await getUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'Sign in first.' });
  const plan = PLANS[(req.body && req.body.plan) || ''];
  if (!plan) return res.status(400).json({ error: 'Unknown plan.' });

  const origin = process.env.SITE_URL || `https://${req.headers.host}`;
  const profile = await getProfile(`id=eq.${user.id}`).catch(() => null);
  if (plan.mode === 'subscription' && profile && profile.stripe_subscription_id && ['active', 'trialing', 'past_due'].includes(profile.subscription_status))
    return res.status(409).json({ error: 'You already have a subscription. Use “Manage billing” to change it.' });

  const planId = req.body.plan;
  const params = {
    mode: plan.mode,
    line_items: [{ price: process.env[plan.env], quantity: 1 }],
    client_reference_id: user.id,
    metadata: { user_id: user.id, plan: planId },
    success_url: `${origin}/?checkout=success`,
    cancel_url: `${origin}/?checkout=cancel`,
    allow_promotion_codes: 'true'
  };
  if (profile && profile.stripe_customer_id) params.customer = profile.stripe_customer_id;
  else { params.customer_email = user.email; if (plan.mode === 'payment') params.customer_creation = 'always'; }
  if (plan.mode === 'subscription') params.subscription_data = { metadata: { user_id: user.id, plan: planId } };
  else params.payment_intent_data = { metadata: { user_id: user.id, plan: planId } };
  if (process.env.STRIPE_AUTOMATIC_TAX === 'true') params.automatic_tax = { enabled: 'true' };

  try {
    const s = await stripe('checkout/sessions', params);
    return res.status(200).json({ url: s.url });
  } catch (e) {
    console.error('checkout', e.message);
    return res.status(502).json({ error: 'Couldn’t start checkout. Try again in a minute.' });
  }
}
