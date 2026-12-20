// Runs on the 1st of each month (see "crons" in vercel.json): resets every account's monthly AI review count.
import { rpc } from '../../lib/supabase.js';

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  const auth = (req.headers && req.headers.authorization) || '';
  const ua = (req.headers && req.headers['user-agent']) || '';
  // With CRON_SECRET set, Vercel sends it as a Bearer token. Without it, accept only Vercel's cron caller.
  if (secret ? auth !== `Bearer ${secret}` : !/vercel-cron/i.test(ua)) return res.status(401).json({ error: 'unauthorized' });
  try { await rpc('reset_monthly_ai_reviews', {}); return res.status(200).json({ reset: true }); }
  catch (e) { console.error('reset', e.message); return res.status(500).json({ error: 'reset failed' }); }
}
