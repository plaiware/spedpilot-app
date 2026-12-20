// POST /api/portal -> {url} of the Stripe customer portal (cancel, change card, invoices).
import { getUser, getProfile, bearer } from '../lib/supabase.js';
import { stripe } from '../lib/stripe.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({ error: 'Billing isn’t set up yet.' });
  const user = await getUser(bearer(req));
  if (!user) return res.status(401).json({ error: 'Sign in first.' });
  const profile = await getProfile(`id=eq.${user.id}`).catch(() => null);
  if (!profile || !profile.stripe_customer_id) return res.status(404).json({ error: 'No billing account yet.' });
  const origin = process.env.SITE_URL || `https://${req.headers.host}`;
  try {
    const s = await stripe('billing_portal/sessions', { customer: profile.stripe_customer_id, return_url: `${origin}/` });
    return res.status(200).json({ url: s.url });
  } catch (e) {
    console.error('portal', e.message);
    return res.status(502).json({ error: 'Couldn’t open billing. Try again in a minute.' });
  }
}
