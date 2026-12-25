import { clientConfig } from '../lib/site.js';

export default function handler(req, res) {
  const config = clientConfig();
  res.setHeader('Cache-Control', 'no-store');
  if (!config.supabase) {
    console.error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in the Vercel project, then redeploy.');
    return res.status(500).json({ error: 'Pairing is not configured' });
  }
  return res.status(200).json(config);
}
