// Minimal Supabase helpers for Vercel functions (no SDK needed).
const URL_ = () => (process.env.SUPABASE_URL || '').replace(/\/$/, '');

/** Verify a parent's access token and return the user, or null. */
export async function getUser(accessToken) {
  if (!accessToken || !URL_()) return null;
  const r = await fetch(`${URL_()}/auth/v1/user`, { headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}

/** Call a Postgres function with the service-role key (server only — never expose this key). */
export async function rpc(name, args) {
  const r = await fetch(`${URL_()}/rest/v1/rpc/${name}`, {
    method: 'POST',
    // apikey alone works with both the new secret keys (sb_secret_…) and the legacy service_role JWT.
    headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify(args || {})
  });
  if (!r.ok) throw new Error(`supabase rpc ${name} failed: ${r.status}`);
  return r.json();
}

export function bearer(req) {
  const h = req.headers && (req.headers.authorization || req.headers.Authorization) || '';
  const m = /^Bearer\s+(.+)$/i.exec(h); return m ? m[1] : null;
}

const svcHeaders = extra => ({ apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, 'content-type': 'application/json', ...(extra || {}) });

/** Read one profile row (server only). */
export async function getProfile(filter) {
  const r = await fetch(`${URL_()}/rest/v1/profiles?${filter}&select=*&limit=1`, { headers: svcHeaders() });
  if (!r.ok) throw new Error(`supabase profile read failed: ${r.status}`);
  const rows = await r.json(); return rows[0] || null;
}

/** Update profile rows matching a PostgREST filter, e.g. "id=eq.<uuid>" (server only). */
export async function updateProfile(filter, fields) {
  const r = await fetch(`${URL_()}/rest/v1/profiles?${filter}`, {
    method: 'PATCH', headers: svcHeaders({ Prefer: 'return=representation' }),
    body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() })
  });
  if (!r.ok) throw new Error(`supabase profile update failed: ${r.status}`);
  return r.json();
}

/** Record a Stripe event id once. Returns false if it was already processed. */
export async function claimEvent(id, type) {
  const r = await fetch(`${URL_()}/rest/v1/stripe_events`, {
    method: 'POST', headers: svcHeaders({ Prefer: 'resolution=ignore-duplicates,return=representation' }),
    body: JSON.stringify({ id, type })
  });
  if (!r.ok) throw new Error(`supabase event insert failed: ${r.status}`);
  const rows = await r.json(); return rows.length > 0;
}

export async function releaseEvent(id) {
  await fetch(`${URL_()}/rest/v1/stripe_events?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: svcHeaders() });
}
