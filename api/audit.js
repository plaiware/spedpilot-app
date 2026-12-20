// POST /api/audit — AI reading of an ALREADY-REDACTED IEP.
// Requires a signed-in Pro account. Stores nothing and never logs document text.
//
// Env: GROQ_API_KEY and/or ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
//      optional: AI_PROVIDER (groq|anthropic), GROQ_MODEL, SPEDPILOT_MODEL, AI_MONTHLY_LIMIT (default 30), ALLOWED_ORIGIN
import { extractWithEnv, providerFromEnv } from '../lib/extract.js';
import { residualPII } from '../public/lib/redact.js';
import { getUser, rpc, bearer } from '../lib/supabase.js';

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
  if (!providerFromEnv(process.env)) return res.status(503).json({ error: 'AI review isn’t set up on this server yet.' });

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
  const limit = Number(process.env.AI_MONTHLY_LIMIT || 30);
  let used = 0;
  try { used = await rpc('count_ai_review', { uid: user.id }); } catch (e) { console.error('count_failed'); }
  if (used > limit) return res.status(429).json({ error: `You’ve used this month’s ${limit} AI reviews. The standard review still works.` });

  // 4. Read the document
  try {
    const out = await extractWithEnv(text, process.env);
    return res.status(200).json({ data: out.data, model: out.model, usedThisMonth: used, limit });
  } catch (e) {
    if (e && e.status === 429) return res.status(503).json({ error: 'The AI review is busy right now (free-tier limit reached). Try again later — the standard review still works.' });
    console.error('audit_failed', e && e.message ? e.message.slice(0, 160) : 'unknown');
    return res.status(502).json({ error: 'The AI review is unavailable right now. The standard review still works.' });
  }
}
