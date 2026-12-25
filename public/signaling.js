// Introduces two browsers to each other. Both versions report the same messages:
//   created {code, ttl}, joined, peer-joined, signal {data}, peer-left, error {reason}
// and return { send(data), close() }.

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O or 1/I
const CODE_TTL = 5 * 60_000;
const JOIN_TIMEOUT = 8000;
const HEARTBEAT = 25_000;

export function openSignaling({ supabase, code, onMessage, onLost }) {
  return supabase
    ? viaSupabase({ ...supabase, code, onMessage, onLost })
    : viaServer({ code, onMessage, onLost });
}

// Our own Node server (server.js) keeps the codes.
function viaServer({ code, onMessage, onLost }) {
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/signal`);
  const send = (message) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  socket.onopen = () => send(code ? { type: 'join', code } : { type: 'create' });
  socket.onmessage = (event) => onMessage(JSON.parse(event.data));
  socket.onclose = onLost;
  return { send: (data) => send({ type: 'signal', data }), close: () => socket.close() };
}

const randomText = (length) => Array.from(
  crypto.getRandomValues(new Uint8Array(length)),
  (byte) => ALPHABET[byte % ALPHABET.length], // 32 letters, so this is unbiased
).join('');

// Supabase Realtime Broadcast: a channel named after the code, with nothing stored.
// The device that made the code enforces its rules: it admits one device, and
// leaves the channel once the code expires.
// Protocol: https://supabase.com/docs/guides/realtime/protocol
export function viaSupabase({ url, key, code, onMessage, onLost, ttl = CODE_TTL, joinTimeout = JOIN_TIMEOUT }) {
  const hosting = !code;
  const room = code || randomText(8);
  const topic = `realtime:dropfile-${room}`;
  const me = randomText(16);
  let peer = null;
  let closed = false;
  let timer;
  let heartbeat;
  let ref = 0;

  const socket = new WebSocket(
    `${url.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(key)}&vsn=1.0.0`,
  );
  const push = (to, event, payload) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    ref += 1;
    socket.send(JSON.stringify({ topic: to, event, payload, ref: String(ref), join_ref: '1' }));
  };
  const broadcast = (kind, to, data) => push(topic, 'broadcast', {
    type: 'broadcast', event: kind, payload: { from: me, to, data },
  });

  function close() {
    if (closed) return;
    if (peer) broadcast('bye', peer);
    closed = true;
    clearTimeout(timer);
    clearInterval(heartbeat);
    socket.close();
  }
  function stop(reason) {
    if (closed) return;
    close();
    onMessage({ type: 'error', reason });
  }

  function onJoined() {
    if (hosting) {
      timer = setTimeout(() => stop('expired'), ttl);
      onMessage({ type: 'created', code: room, ttl });
    } else {
      timer = setTimeout(() => stop('not-found'), joinTimeout); // nobody is there to answer
      broadcast('join');
    }
  }

  function onBroadcast(kind, { from, to, data } = {}) {
    if (hosting && kind === 'join') {
      if (peer) return broadcast('refused', from);
      peer = from;
      clearTimeout(timer);
      broadcast('welcome', peer);
      return onMessage({ type: 'peer-joined' });
    }
    if (to !== me) return;
    if (!hosting && !peer) {
      if (kind === 'refused') return stop('not-found');
      if (kind !== 'welcome') return;
      peer = from;
      clearTimeout(timer);
      return onMessage({ type: 'joined' });
    }
    if (from !== peer) return;
    if (kind === 'signal') onMessage({ type: 'signal', data });
    if (kind === 'bye') onMessage({ type: 'peer-left' });
  }

  socket.onopen = () => {
    push(topic, 'phx_join', {
      config: { broadcast: { ack: false, self: false }, presence: { enabled: false }, postgres_changes: [], private: false },
    });
    heartbeat = setInterval(() => push('phoenix', 'heartbeat', {}), HEARTBEAT);
  };
  socket.onmessage = (event) => {
    if (closed) return;
    const message = JSON.parse(event.data);
    if (message.topic !== topic) return;
    if (message.event === 'phx_reply' && message.ref === '1') {
      if (message.payload.status === 'ok') onJoined();
      else {
        console.error('Supabase refused the channel', message.payload.response);
        stop('busy');
      }
    } else if (message.event === 'broadcast') {
      onBroadcast(message.payload.event, message.payload.payload);
    } else if (message.event === 'phx_error' || message.event === 'phx_close') {
      close();
      onLost();
    }
  };
  socket.onclose = () => {
    if (closed) return;
    close();
    onLost();
  };

  return { send: (data) => broadcast('signal', peer, data), close };
}
