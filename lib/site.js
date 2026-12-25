// Shared by the Node server (server.js) and the Vercel functions (api/).
import QRCode from 'qrcode';

function iceServers(env) {
  const { STUN_URLS, TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL } = env;
  const split = (s) => s.split(',').map((u) => u.trim()).filter(Boolean);
  const servers = [
    { urls: split(STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478') },
  ];
  if (TURN_URLS) {
    servers.push({ urls: split(TURN_URLS), username: TURN_USERNAME, credential: TURN_CREDENTIAL });
  }
  return servers;
}

// Everything here is sent to visitors' browsers.
export function clientConfig(env = process.env) {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = env;
  return {
    iceServers: iceServers(env),
    supabase: SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY
      ? { url: SUPABASE_URL.trim().replace(/\/+$/, ''), key: SUPABASE_PUBLISHABLE_KEY.trim() }
      : null,
  };
}

// Returns null when the text can't be encoded.
export function qrCells(text) {
  if (!text || text.length > 300) return null;
  const { modules } = QRCode.create(text);
  return {
    size: modules.size,
    cells: Array.from(modules.data, (dark) => (dark ? '1' : '0')).join(''),
  };
}
