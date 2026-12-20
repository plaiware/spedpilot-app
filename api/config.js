// GET /api/config — public settings for the browser. Only PUBLIC values go here
// (the Supabase anon key is designed to be public; Row Level Security protects the data).
export default function handler(req, res) {
  const cfg = {
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    aiReview: Boolean(process.env.GROQ_API_KEY || process.env.ANTHROPIC_API_KEY)
  };
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).send(`window.SPEDPILOT_CONFIG = ${JSON.stringify(cfg)};`);
}
