import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { Sha256 } from '../public/sha256.js';
import { createApp } from '../server.js';
import { clientConfig } from '../lib/site.js';
import configHandler from '../api/config.js';
import qrHandler from '../api/qr.js';
import { viaSupabase } from '../public/signaling.js';
import { createFakeRealtime } from './fake-realtime.js';

globalThis.WebSocket ??= WebSocket; // built in from Node 22

test('SHA-256 matches Node for sizes around block boundaries', () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 128, 1000, 70_001]) {
    const data = randomBytes(size);
    const hash = new Sha256();
    for (let i = 0; i < size; i += 37) hash.update(data.subarray(i, i + 37));
    assert.equal(hash.hex(), createHash('sha256').update(data).digest('hex'), `size ${size}`);
  }
});

async function listen(t, options) {
  const { server, wss } = createApp(options);
  server.listen(0);
  await once(server, 'listening');
  t.after(() => {
    for (const socket of wss.clients) socket.terminate();
    server.close();
  });
  return async () => {
    const socket = new WebSocket(`ws://localhost:${server.address().port}/signal`);
    const inbox = [];
    const waiting = [];
    socket.on('message', (raw) => {
      const message = JSON.parse(raw);
      if (waiting.length) waiting.shift()(message);
      else inbox.push(message);
    });
    await once(socket, 'open');
    return {
      send: (message) => socket.send(JSON.stringify(message)),
      next: () => (inbox.length ? Promise.resolve(inbox.shift()) : new Promise((resolve) => waiting.push(resolve))),
      close: () => socket.close(),
    };
  };
}

test('pairs two devices, relays signals and keeps a third out', async (t) => {
  const connect = await listen(t);
  const [host, guest, stranger] = [await connect(), await connect(), await connect()];
  host.send({ type: 'create' });
  const { code } = await host.next();
  assert.match(code, /^[2-9A-HJ-NP-Z]{8}$/);

  guest.send({ type: 'join', code });
  assert.equal((await guest.next()).type, 'joined');
  assert.equal((await host.next()).type, 'peer-joined');

  stranger.send({ type: 'join', code });
  assert.equal((await stranger.next()).reason, 'not-found');

  host.send({ type: 'signal', data: { hello: 1 } });
  assert.deepEqual(await guest.next(), { type: 'signal', data: { hello: 1 } });

  guest.close();
  assert.equal((await host.next()).type, 'peer-left');
});

test('unused codes expire', async (t) => {
  const connect = await listen(t, { roomTtlMs: 30 });
  const [host, guest] = [await connect(), await connect()];
  host.send({ type: 'create' });
  const { code } = await host.next();
  assert.equal((await host.next()).reason, 'expired');
  guest.send({ type: 'join', code });
  assert.equal((await guest.next()).reason, 'not-found');
});

async function supabase(t) {
  const server = createFakeRealtime();
  server.listen(0);
  await once(server, 'listening');
  t.after(() => server.stop());
  return (options = {}) => {
    const inbox = [];
    const waiting = [];
    const onMessage = (message) => (waiting.length ? waiting.shift()(message) : inbox.push(message));
    const link = viaSupabase({
      url: `http://localhost:${server.address().port}`, key: 'test', onMessage, onLost: () => onMessage({ type: 'lost' }), ...options,
    });
    t.after(link.close);
    return { ...link, next: () => (inbox.length ? Promise.resolve(inbox.shift()) : new Promise((resolve) => waiting.push(resolve))) };
  };
}

test('Supabase: pairs two devices, relays signals and keeps a third out', async (t) => {
  const connect = await supabase(t);
  const host = connect();
  const { code } = await host.next();
  assert.match(code, /^[2-9A-HJ-NP-Z]{8}$/);
  const guest = connect({ code });
  assert.equal((await guest.next()).type, 'joined');
  assert.equal((await host.next()).type, 'peer-joined');

  const stranger = connect({ code });
  assert.equal((await stranger.next()).reason, 'not-found');

  host.send({ hello: 1 });
  assert.deepEqual(await guest.next(), { type: 'signal', data: { hello: 1 } });
  guest.send({ hello: 2 });
  assert.deepEqual(await host.next(), { type: 'signal', data: { hello: 2 } });

  guest.close();
  assert.equal((await host.next()).type, 'peer-left');
});

test('Supabase: codes expire, and unknown codes are refused', async (t) => {
  const connect = await supabase(t);
  const host = connect({ ttl: 30 });
  const { code } = await host.next();
  assert.equal((await host.next()).reason, 'expired');
  assert.equal((await connect({ code, joinTimeout: 60 }).next()).reason, 'not-found');
});

test('Vercel functions return the config and QR code', () => {
  const call = (handler, url) => {
    const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    return handler({ url }, res);
  };
  const env = { SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_PUBLISHABLE_KEY: 'k' };
  assert.deepEqual(clientConfig(env).supabase, { url: 'https://x.supabase.co', key: 'k' });
  assert.equal(clientConfig({}).supabase, null);
  Object.assign(process.env, env);
  assert.equal(call(configHandler, '/api/config').code, 200);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  const { body } = call(qrHandler, '/api/qr?text=hello');
  assert.equal(body.cells.length, body.size ** 2);
  assert.equal(call(qrHandler, '/api/qr').code, 400);
});
