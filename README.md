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

1. A one-time, eight-character code that expires after five minutes pairs two browsers, through `server.js` or Supabase Realtime. Only WebRTC connection details pass through it.
2. The browsers open an encrypted data channel to each other.
3. The receiver accepts each file. The sender streams it in chunks, pausing when the receiver falls behind.
4. The receiver checks the size and SHA-256 hash before marking the file as received.

## Deploy

**Vercel and Supabase (both have free plans).** Vercel serves the pages and Supabase Realtime pairs the devices. No database tables are needed.

1. In a Supabase project, copy the project URL and the publishable key. Under Realtime settings, keep public access to channels allowed.
2. Import this repository in Vercel. `vercel.json` holds the build settings.
3. Add `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` as environment variables, then deploy.

Never use the Supabase secret or `service_role` key here: these values are sent to every visitor. Supabase pauses unused free projects, and pairing stops until you resume the project.

**Any Node host.** Run `npm start` as **one** instance on a host that supports WebSockets, over HTTPS. Pairing then uses this server's memory and Supabase isn't needed.

| Variable | Purpose |
| --- | --- |
| `PORT` | Port to listen on (default 3000) |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Pair through Supabase; required on Vercel |
| `STUN_URLS` | Comma-separated STUN servers (default Google and Cloudflare) |
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Optional relay for networks that block direct connections |

Without TURN, some company and mobile networks can't connect. TURN credentials are sent to every visitor's browser, so use ones with a quota. The relay forwards encrypted data and can't read it.

## Limits

- Both pages must stay open during a transfer; interrupted transfers start over.
- Chrome and Edge on a computer write files over 256 MB straight to disk, on HTTPS or localhost. Elsewhere the browser holds the file until it finishes.
- As with any web app, you trust whoever runs the server to serve honest code and pair you with the right device.
