// POST /api/audit — AI reading of an ALREADY-REDACTED IEP.
// Requires a signed-in Pro account. Stores nothing and never logs document text.
//
// Env: ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
//      optional: SPEDPILOT_MODEL, AI_MONTHLY_LIMIT (default 10), ALLOWED_ORIGIN
import { extractIEP, DEFAULT_MODEL } from '../lib/extract.js';
import { residualPII } from '../public/lib/redact.js';
import { getUser, rpc, bearer, updateProfile } from '../lib/supabase.js';

const MAX_CHARS = 120000;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.ALLOWED_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN);
    res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'AI review isn’t set up on this server yet.' });

  // 1. Who is asking, and are they Pro?
  const user = await getUser(bearer(req)).catch(() => null);
  if (!user) return res.status(401).json({ error: 'Sign in to use AI review.' });
  let pro = false;
  try { pro = await rpc('is_pro', { uid: user.id }); } catch (e) { console.error('plan_check_failed'); return res.status(502).json({ error: 'Couldn’t check your plan. Try again in a minute.' }); }
  if (pro !== true) return res.status(402).json({ error: 'AI review is part of SpedPilot Pro.' });

  // 2. Is the text OK to send?
  const text = req.body && typeof req.body.text === 'string' ? req.body.text : '';
  if (!text.trim()) return res.status(400).json({ error: 'No document text was sent.' });
  if (text.length > MAX_CHARS) return res.status(413).json({ error: 'This document is too long to review in one pass. Try just the goals and services pages.' });
  const leaks = residualPII(text);
  if (leaks.length) return res.status(422).json({ error: 'The text still contains personal details (' + leaks.join(', ') + '). Nothing was sent to the AI.' });

  // 3. Monthly limit (protects your API budget)
  const limit = Number(process.env.AI_MONTHLY_LIMIT || 10);
  let used = 0;
  try { used = await rpc('count_ai_review', { uid: user.id }); } catch (e) { console.error('count_failed'); }
  // Count only real reviews: refund the slot when we refuse or the AI call fails.
  const refund = async (to) => { try { await updateProfile(`id=eq.${user.id}`, { ai_reviews_month: Math.max(0, to) }); } catch (e) { console.error('refund_failed'); } };
  if (used > limit) { await refund(limit); return res.status(429).json({ error: `You’ve used all ${limit} AI reviews for this month. They reset on the 1st. The standard scan still works.` }); }

  // 4. Read the document
  try {
    const out = await extractIEP(text, { apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.SPEDPILOT_MODEL || DEFAULT_MODEL });
    return res.status(200).json({ data: out.data, model: out.model, usedThisMonth: used, limit });
  } catch (e) {
    const msg = e && e.message ? String(e.message) : 'unknown';
    console.error('audit_failed', msg.slice(0, 200));
    if (used > 0) await refund(used - 1);
    // Tell the parent something useful, and give the site owner the reason (no document text is included).
    const why = /credit balance|billing|payment/i.test(msg) ? 'billing'
      : /\b401\b|invalid x-api-key|authentication/i.test(msg) ? 'api_key'
      : /max_tokens|maximum allowed|too many tokens|prompt is too long/i.test(msg) ? 'limits'
      : /\b404\b|not_found|model[^.]{0,40}(not found|does not exist|invalid|not available)|(invalid|unknown) model/i.test(msg) ? 'model'
      : /\b(429|529)\b|overloaded|rate/i.test(msg) ? 'busy'
      : /abort|timed? ?out/i.test(msg) ? 'timeout'
      : /cut off|max_tokens/i.test(msg) ? 'too_long' : 'other';
    const text = { billing: 'The AI review is paused: the site’s Claude API account is out of credits.', api_key: 'The AI review isn’t set up correctly (the Claude API key was rejected).',
      model: 'The AI review isn’t set up correctly (the AI model name wasn’t recognized).', busy: 'The AI service is busy right now. Try again in a minute.',
      limits: 'The AI review isn’t set up correctly (a length setting is too high for this AI model).',
      timeout: 'The AI took too long to read this document. Try again, or paste just the goals and services pages.', too_long: 'This document is too long for one AI pass. Paste just the goals and services pages.',
      other: 'The AI review is unavailable right now.' }[why];
    return res.status(502).json({ error: text + ' The standard scan still works.', reason: why, detail: msg.replace(/sk-ant-[\w-]+/g, '[key]').slice(0, 160) });
  }
}
