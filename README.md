# DropFile

Send files and text from one device to another, browser to browser, over WebRTC. Files are never uploaded to a server.

## Run it

Needs Node.js 20 or newer.

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000. The QR code uses your computer's LAN address, so a phone on the same Wi-Fi can scan it.

`npm test` checks the hashing and the pairing server.

## How it works

1. `server.js` serves the pages and pairs two browsers using a one-time, eight-character code that expires after five minutes. It relays only WebRTC connection details, held in memory.
2. The browsers open an encrypted data channel to each other.
3. The receiver accepts each file. The sender streams it in chunks, pausing when the receiver falls behind.
4. The receiver checks the size and SHA-256 hash before marking the file as received.

## Deploy

Use a host that keeps **one** Node process running and supports WebSockets, such as Render, Railway, Fly.io or a VPS. Pairing state is in memory, so serverless hosts and multiple instances won't work. Serve it over HTTPS.

| Variable | Purpose |
| --- | --- |
| `PORT` | Port to listen on (default 3000) |
| `STUN_URLS` | Comma-separated STUN servers (default Google and Cloudflare) |
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Optional relay for networks that block direct connections |

Without TURN, some company and mobile networks can't connect. TURN credentials are sent to every visitor's browser, so use ones with a quota. The relay forwards encrypted data and can't read it.

## Limits

- Both pages must stay open during a transfer; interrupted transfers start over.
- Chrome and Edge on a computer write files over 256 MB straight to disk, on HTTPS or localhost. Elsewhere the browser holds the file until it finishes.
- As with any web app, you trust whoever runs the server to serve honest code and pair you with the right device.
