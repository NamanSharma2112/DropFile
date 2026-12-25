import { still, wait } from './iso.js';
import { fetchQr, particleQr } from './particles.js';
import * as scenes from './scenes.js';

const $ = (selector) => document.querySelector(selector);

$('#code-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = new FormData(event.target).get('code').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code) location.href = `/transfer#${code}`;
});

// The header lifts off the page once it has scrolled.
new IntersectionObserver(([entry]) => {
  $('header.top').classList.toggle('floating', !entry.isIntersecting);
}).observe($('#top'));

// ---------- Hero ----------

const captions = {
  offer: 'The phone sees the name and size, then accepts',
  send: 'Crossing in pieces, straight to the phone',
  check: 'Checking the fingerprint',
  done: 'Received and verified',
};
const stage = scenes.transferScene($('#stage'), (phase) => {
  const caption = document.createElement('span');
  caption.textContent = captions[phase];
  $('#stage-caption').replaceChildren(caption); // a new element, so its entrance plays
  $('#stage-bar').className = phase;
});
$('#stage-send').addEventListener('click', stage.send);
if (!still.matches) stage.arrived.then(() => wait(1500)).then(() => { if (!$('#stage-bar').className) stage.send(); });

// ---------- Steps ----------

const walk = scenes.stepsScene($('#walk'));
const steps = [...$('#steps').children];
walk.step(0);
// The step crossing the middle of the screen is the current one.
const current = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    steps.forEach((step) => step.classList.toggle('on', step === target));
    walk.step(steps.indexOf(target));
  }
}, { rootMargin: '-50% 0px -50% 0px' });
steps.forEach((step) => current.observe(step));

// ---------- Bento ----------

function replayButton(tile, label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'replay';
  button.setAttribute('aria-label', label);
  button.innerHTML = '<svg class="icon"><use href="#i-replay"/></svg>';
  button.addEventListener('click', () => {
    if (!still.matches) button.firstChild.animate({ transform: ['rotate(0)', 'rotate(-360deg)'] }, { duration: 500, easing: 'cubic-bezier(.19, 1, .22, 1)' });
    action();
  });
  tile.append(button);
}

// Each object runs once after it has been put together, then waits for the pointer.
for (const canvas of document.querySelectorAll('[data-scene]')) {
  const scene = scenes[`${canvas.dataset.scene}Scene`](canvas);
  scene.arrived.then(() => wait(900)).then(scene.replay);
  const tile = canvas.closest('.tile');
  replayButton(tile, `Replay: ${tile.querySelector('h3').textContent}`, scene.replay);
}

// The drawer and the comparison are one control.
const server = scenes.serverScene($('#server'));
const sync = () => server.set($('#view-server').checked);
$('.views').addEventListener('change', sync);
$('#server').addEventListener('click', () => {
  $($('#view-server').checked ? '#view-you' : '#view-server').checked = true;
  sync();
});

const carton = scenes.cartonScene($('#final'));
carton.arrived.then(() => wait(700)).then(carton.replay);

// A working QR code that opens this site on a phone. On localhost it uses the LAN address.
const config = await fetch('/config.json').then((response) => response.json()).catch(() => ({}));
const qr = await fetchQr(config.lanOrigin ?? location.origin)
  .then((data) => particleQr($('#site-qr'), data))
  .catch(() => null);
if (qr) {
  const pour = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    qr.form();
    pour.disconnect();
  }, { threshold: 0.6 });
  pour.observe($('.plate'));
  replayButton($('.pairing'), 'Replay: Scan to pair', qr.form);
}
