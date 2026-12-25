import { dotField, fetchQr, particleQr, transferStage } from './particles.js';

const $ = (selector) => document.querySelector(selector);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

$('#code-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = new FormData(event.target).get('code').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code) location.href = `/transfer#${code}`;
});

// ---------- Hero ----------

const field = dotField($('#field'));
$('.hero').addEventListener('pointermove', (event) => field.move(event.clientX, event.clientY));
$('.hero').addEventListener('pointerleave', () => field.leave());
const start = $('.hero .button').getBoundingClientRect();
if (!still) setTimeout(() => field.ripple(start.left + start.width / 2, start.top + start.height / 2, 800), 350);

const captions = {
  offer: 'The phone sees the name and size, and accepts',
  send: 'Sent in pieces, straight across',
  check: 'Checking the fingerprint',
  done: 'Received and verified',
};
const stage = transferStage($('#stage'), (phase, sent, changed) => {
  $('#stage-bar').style.transform = `scaleX(${phase === 'offer' ? 0 : sent})`;
  if (!changed) return;
  const caption = document.createElement('span');
  caption.textContent = captions[phase];
  $('#stage-caption').replaceChildren(caption); // a new element, so its entrance plays
});
$('#stage-send').addEventListener('click', stage.send);

// ---------- Bento ----------

// A soft light follows the pointer across the tile it is over.
$('.bento').addEventListener('pointermove', (event) => {
  const tile = event.target.closest('.tile');
  if (!tile) return;
  const box = tile.getBoundingClientRect();
  tile.style.setProperty('--x', `${event.clientX - box.left}px`);
  tile.style.setProperty('--y', `${event.clientY - box.top}px`);
});

// A working QR code that opens this site on a phone. On localhost it uses the LAN address.
const config = await fetch('/config.json').then((response) => response.json()).catch(() => ({}));
const qr = await fetchQr(config.lanOrigin ?? location.origin)
  .then((data) => particleQr($('#site-qr'), data))
  .catch(() => null);

// Each demo plays once, when most of it is in view. Pointing at a tile replays it.
// Tiles start in their finished state, so nothing is hidden if this script never runs.
const play = (tile) => {
  tile.classList.add('play');
  tile.lastPlayed = performance.now();
  if (tile.matches('.pairing')) qr?.form();
};
if (still) {
  qr?.form();
} else {
  const played = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      play(target.closest('.tile'));
      played.unobserve(target);
    }
  }, { threshold: 0.6 });
  for (const art of document.querySelectorAll('.tile .art:not(.route-art)')) {
    const tile = art.closest('.tile');
    tile.classList.add('armed');
    played.observe(art);
    tile.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'mouse' || !tile.matches('.play')) return;
      if (performance.now() - tile.lastPlayed < 2200) return;
      tile.classList.remove('play');
      tile.getBoundingClientRect(); // applies the removal so the demo restarts
      play(tile);
    });
  }
  new IntersectionObserver(([entry]) => {
    entry.target.classList.toggle('offscreen', !entry.isIntersecting);
  }).observe($('.route-art'));
}
