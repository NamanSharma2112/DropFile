import { qrCells } from '../lib/site.js';

export default function handler(req, res) {
  const qr = qrCells(new URL(req.url, 'http://internal').searchParams.get('text'));
  res.setHeader('Cache-Control', 'no-store');
  return qr ? res.status(200).json(qr) : res.status(400).json({ error: 'Bad request' });
}
