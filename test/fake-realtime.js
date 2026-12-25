// A minimal stand-in for Supabase Realtime: channel joins, heartbeats and broadcasts.
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

export function createFakeRealtime() {
  const server = createServer();
  const wss = new WebSocketServer({ server });
  wss.on('connection', (socket) => {
    socket.topics = new Set();
    socket.on('message', (raw) => {
      const { topic, event, payload, ref } = JSON.parse(raw);
      if (event === 'phx_join' || event === 'heartbeat') {
        if (event === 'phx_join') socket.topics.add(topic);
        socket.send(JSON.stringify({ topic, event: 'phx_reply', payload: { status: 'ok', response: {} }, ref }));
      } else if (event === 'broadcast' && socket.topics.has(topic)) {
        for (const client of wss.clients) {
          if (client !== socket && client.topics.has(topic)) client.send(JSON.stringify({ topic, event, payload, ref: null }));
        }
      }
    });
  });
  server.stop = () => {
    for (const socket of wss.clients) socket.terminate();
    server.close();
  };
  return server;
}

// Run directly with a port to try the app against it. (The test runner also loads this file.)
if (process.argv[2]) createFakeRealtime().listen(Number(process.argv[2]));
