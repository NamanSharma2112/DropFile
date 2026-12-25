import { fetchQr, particleQr } from './particles.js';
import { cartonScene, connectionScene } from './scenes.js';
import { Sha256 } from './sha256.js';
import { openSignaling } from './signaling.js';

const BLOCK = 1024 * 1024; // read from disk and acknowledged in 1 MB steps
const MAX_BUFFERED = 4 * BLOCK; // most data queued in the browser's send buffer
const MAX_UNACKED = 16 * BLOCK; // most data the receiver may still be writing
const DISK_THRESHOLD = 256 * BLOCK; // above this, write to disk if the browser can
const MAX_PENDING_OFFERS = 1000;
const CONNECT_TIMEOUT = 30_000;
const SIGNALING_LINGER = 15_000; // lets late network routes arrive before we hang up

const $ = (id) => document.getElementById(id);
const outgoing = new Map();
const incoming = new Map();
const link = connectionScene($('link'));
const carton = cartonScene($('carton'));
let config;
let signaling;
let pc;
let channel;
let connected = false;
let ended = false;
let expiryTimer;
let connectTimer;
let qr = null;
let scattering = Promise.resolve(); // the QR code breaking up once a device joins

// ---------- Views ----------

function show(view) {
  for (const name of ['pair', 'connecting', 'room', 'ended']) $(`view-${name}`).hidden = name !== view;
  $('link').hidden = view !== 'connecting' && view !== 'room';
  if (view === 'connecting') link.seek();
  if (view === 'room') link.linked();
}

function setStatus(text, on = false) {
  $('status').textContent = text;
  $('status').classList.toggle('on', on);
}

function end(title, text) {
  if (ended) return;
  ended = true;
  connected = false;
  clearInterval(expiryTimer);
  clearTimeout(connectTimer);
  for (const item of [...outgoing.values(), ...incoming.values()]) {
    if (!isFinal(item)) fail(item, 'Connection lost');
  }
  wake();
  signaling?.close();
  pc?.close();
  $('ended-title').textContent = title;
  $('ended-text').textContent = text;
  $('ended-list').append($('list')); // keep received files within reach
  setStatus('Not connected');
  show('ended');
}

// ---------- Signaling ----------

const cleanCode = (text) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function start() {
  if (!('RTCPeerConnection' in window)) {
    return end('This browser can’t connect', 'DropFile needs WebRTC. Try a current version of Chrome, Edge, Firefox or Safari.');
  }
  try {
    const response = await fetch('/config.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    config = await response.json();
  } catch {
    return end('Can’t reach DropFile', 'Check your internet connection, then try again.');
  }

  const code = cleanCode(location.hash);
  history.replaceState(null, '', '/transfer'); // codes work once, so a reload starts fresh

  let chain = Promise.resolve(); // signals must be applied in order
  signaling = openSignaling({
    supabase: config.supabase,
    code,
    onMessage(message) {
      chain = chain.then(() => onSignal(message)).catch((error) => {
        console.error(error);
        if (!connected) end('Couldn’t connect', 'Something went wrong while connecting the two devices.');
      });
    },
    onLost() {
      // Once the devices are linked they no longer need the server.
      if (!connected) end('Lost contact with DropFile', 'Check your internet connection, then try again.');
    },
  });
}

let earlyCandidates = [];

async function onSignal(message) {
  if (ended) return;
  if (message.type === 'created') return showPairing(message.code, message.ttl);
  if (message.type === 'joined') return createPeer();
  if (message.type === 'peer-joined') {
    createPeer();
    setupChannel(pc.createDataChannel('files'));
    await pc.setLocalDescription(await pc.createOffer());
    return signaling.send({ description: pc.localDescription });
  }
  if (message.type === 'peer-left') {
    if (!connected) end('The other device left', 'It closed the page before the connection was ready.');
    return;
  }
  if (message.type === 'error') {
    const text = {
      expired: ['This code has expired', 'Codes last five minutes. Start again to get a new one.'],
      'not-found': ['That code didn’t work', 'It may be mistyped, expired or already used. Get a new code from the other device.'],
      busy: ['DropFile is busy', 'Too many people are connecting right now. Try again in a minute.'],
    }[message.reason] ?? ['Couldn’t connect', 'Please try again.'];
    return end(...text);
  }
  if (message.type === 'signal' && pc) {
    const { description, candidate } = message.data;
    if (description) {
      await pc.setRemoteDescription(description);
      for (const early of earlyCandidates) await addCandidate(early);
      earlyCandidates = [];
      if (description.type === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer());
        signaling.send({ description: pc.localDescription });
      }
    } else if (candidate) {
      if (pc.remoteDescription) await addCandidate(candidate);
      else earlyCandidates.push(candidate);
    }
  }
}

// One unusable candidate shouldn't end the attempt; the others may still work.
const addCandidate = (candidate) => pc.addIceCandidate(candidate).catch(console.warn);

function showPairing(code, ttl) {
  const invite = `${config.lanOrigin ?? location.origin}/transfer#${code}`;
  showCode(code);
  $('lan-note').hidden = !config.lanOrigin;
  const expires = Date.now() + ttl;
  const tick = () => {
    const seconds = Math.max(0, Math.round((expires - Date.now()) / 1000));
    $('expiry').textContent = `Expires in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  tick();
  expiryTimer = setInterval(tick, 1000);

  const button = $('share');
  if (navigator.share) button.textContent = 'Share invite link';
  button.onclick = async () => {
    if (navigator.share) return navigator.share({ title: 'DropFile', url: invite }).catch(() => {});
    if (await copy(invite)) button.textContent = 'Link copied';
    else prompt('Copy this link:', invite);
  };
  setStatus('Waiting for the other device');
  show('pair');
  // The code and link still work if the QR code can't load.
  fetchQr(invite).then((data) => {
    qr = particleQr($('qr'), data);
    if (!pc) qr.form();
  }).catch(console.warn);
}

// Each character rolls into place a beat after the last.
function showCode(code) {
  const text = `${code.slice(0, 4)}-${code.slice(4)}`;
  $('code').replaceChildren(...[...text].map((character, index) => {
    const span = element('span', '', character);
    span.style.animationDelay = `${500 + index * 45}ms`;
    return span;
  }));
  $('code').onclick = async () => {
    if (await copy(text)) {
      $('code-hint').textContent = 'Code copied';
      $('code').animate({ transform: ['scale(1)', 'scale(0.97)', 'scale(1)'] }, { duration: 180, easing: 'ease' });
    } else {
      getSelection().selectAllChildren($('code'));
      $('code-hint').textContent = 'Code selected, ready to copy';
    }
  };
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text); // missing on plain-http pages
    return true;
  } catch {
    return false;
  }
}

// ---------- Peer connection ----------

function createPeer() {
  clearInterval(expiryTimer);
  setStatus('Connecting');
  if (qr) scattering = qr.burst();
  scattering.then(() => { if (!connected && !ended) show('connecting'); });
  pc = new RTCPeerConnection({ iceServers: config.iceServers });
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) signaling.send({ candidate });
  };
  pc.ondatachannel = (event) => setupChannel(event.channel);
  const blocked = () => end('Couldn’t connect directly', 'One of the networks is blocking the connection. Try putting both devices on the same Wi-Fi.');
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') {
      if (connected) end('Connection lost', 'The link between the devices dropped. Start a new one to keep sending.');
      else blocked();
    } else if (connected) {
      const up = pc.connectionState === 'connected';
      setStatus(up ? 'Connected' : 'Reconnecting', up);
    }
  };
  connectTimer = setTimeout(() => { if (!connected) blocked(); }, CONNECT_TIMEOUT);
}

function setupChannel(newChannel) {
  channel = newChannel;
  channel.binaryType = 'arraybuffer';
  channel.bufferedAmountLowThreshold = MAX_BUFFERED / 2;
  channel.onbufferedamountlow = wake;
  channel.onmessage = ({ data }) => {
    if (typeof data === 'string') onControl(JSON.parse(data));
    else onChunk(data);
  };
  channel.onclose = () => end('The other device disconnected', 'Anything already received is still available below.');
  channel.onopen = onOpen;
  if (channel.readyState === 'open') onOpen();
}

function onOpen() {
  if (connected || ended) return;
  connected = true;
  clearTimeout(connectTimer);
  setTimeout(() => signaling.close(), SIGNALING_LINGER);
  control({ t: 'hello', name: deviceName() });
  setStatus('Connected', true);
  scattering.then(() => { if (!ended) show('room'); });
  describeRoute();
}

async function describeRoute() {
  let relayed = false;
  const stats = await pc.getStats().catch(() => new Map());
  stats.forEach((report) => {
    if (report.type !== 'candidate-pair' || report.state !== 'succeeded' || !report.nominated) return;
    relayed ||= [report.localCandidateId, report.remoteCandidateId]
      .some((id) => stats.get(id)?.candidateType === 'relay');
  });
  $('route').textContent = relayed
    ? 'Encrypted, through a relay because a direct route was blocked.'
    : 'Encrypted, directly between your browsers.';
}

function deviceName() {
  const ua = navigator.userAgent;
  const find = (pairs) => pairs.find(([pattern]) => pattern.test(ua))?.[1];
  const browser = find([[/Edg/, 'Edge'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]);
  const system = find([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/CrOS/, 'ChromeOS'], [/Mac/, 'Mac'], [/Linux/, 'Linux']]);
  return [browser ?? 'Browser', system && `on ${system}`].filter(Boolean).join(' ');
}

// ---------- Transfer protocol ----------
// One ordered channel carries JSON strings (control) and binary frames (file data).
// Binary frames always belong to the file named by the latest "start" message.
//   sender:   offer, start, <binary>, end      receiver: accept, ack, done
//   either:   hello, text, cancel (from: 'sender' | 'receiver')

const isFinal = (item) => ['done', 'failed'].includes(item.state);

function control(message) {
  if (channel?.readyState === 'open') channel.send(JSON.stringify(message));
}

function onControl(message) {
  const sent = outgoing.get(message.id);
  const received = incoming.get(message.id);
  switch (message.t) {
    case 'hello':
      $('peer-name').textContent = String(message.name).slice(0, 60);
      break;
    case 'text':
      addText(String(message.text), true);
      break;
    case 'offer':
      onOffer(message);
      break;
    case 'accept':
      if (sent?.state === 'offered') {
        sent.state = 'queued';
        render(sent);
        pump();
      }
      break;
    case 'ack':
      if (sent?.state === 'active') {
        sent.moved = message.bytes;
        renderSoon(sent);
        wake();
      }
      break;
    case 'done':
      if (sent && !isFinal(sent)) {
        sent.state = 'done';
        sent.moved = sent.size;
        render(sent);
      }
      break;
    case 'start':
      current = received?.state === 'queued' ? received : null;
      if (current) {
        current.state = 'active';
        render(current);
      }
      break;
    case 'end':
      if (received && received === current) {
        const item = current;
        current = null;
        item.work = item.work.then(() => finish(item, message.hash)).catch((error) => receiveError(item, error));
      }
      break;
    case 'cancel': {
      const item = message.from === 'sender' ? received : sent;
      if (item && !isFinal(item)) fail(item, String(message.reason).slice(0, 120));
      break;
    }
  }
}

function fail(item, reason) {
  item.state = 'failed';
  item.reason = reason;
  item.writable?.abort().catch(() => {}); // discards the partial file
  item.writable = null;
  item.parts = item.blobs = null;
  if (current === item) current = null;
  render(item);
  wake();
}

function cancel(item, reasonHere, reasonThere) {
  if (isFinal(item)) return;
  control({ t: 'cancel', id: item.id, from: item.incoming ? 'receiver' : 'sender', reason: reasonThere });
  fail(item, reasonHere);
}

// Lets the sender pause until an acknowledgement, a drained buffer, or a cancel.
let sleepers = [];
function wake() {
  const waiting = sleepers;
  sleepers = [];
  for (const resume of waiting) resume();
}
async function until(condition) {
  while (!condition()) await new Promise((resume) => sleepers.push(resume));
}

// ---------- Sending ----------

let nextId = 1;
let pumping = false;

function offerFiles(files) {
  for (const file of files) {
    const item = { id: nextId++, incoming: false, file, name: file.name, size: file.size, state: 'offered', moved: 0 };
    outgoing.set(item.id, item);
    addItem(item);
    control({ t: 'offer', id: item.id, name: item.name, size: item.size });
  }
}

async function pump() {
  if (pumping) return;
  pumping = true;
  let item;
  while ((item = [...outgoing.values()].find((candidate) => candidate.state === 'queued'))) {
    try {
      await sendFile(item);
    } catch (error) {
      console.error(error);
      cancel(item, 'Couldn’t read this file', 'The sender couldn’t read this file');
    }
  }
  pumping = false;
}

async function sendFile(item) {
  item.state = 'active';
  render(item);
  control({ t: 'start', id: item.id });
  const hash = new Sha256();
  const frame = Math.min(64 * 1024, pc.sctp?.maxMessageSize || 16 * 1024);
  const stopped = () => item.state !== 'active';

  for (let offset = 0; offset < item.size; offset += BLOCK) {
    await until(() => stopped() || offset - item.moved < MAX_UNACKED);
    if (stopped()) return;
    const block = new Uint8Array(await item.file.slice(offset, offset + BLOCK).arrayBuffer());
    hash.update(block);
    for (let i = 0; i < block.length; i += frame) {
      await until(() => stopped() || channel.bufferedAmount < MAX_BUFFERED);
      if (stopped()) return;
      channel.send(block.subarray(i, i + frame));
    }
  }
  if (stopped()) return;
  control({ t: 'end', id: item.id, hash: hash.hex() });
}

// ---------- Receiving ----------

let current = null; // the file that arriving binary frames belong to

function onOffer({ id, name, size }) {
  if (!Number.isSafeInteger(id) || incoming.has(id) || !Number.isSafeInteger(size) || size < 0) return;
  const pending = [...incoming.values()].filter((item) => item.state === 'offered').length;
  if (pending >= MAX_PENDING_OFFERS) {
    return control({ t: 'cancel', id, from: 'receiver', reason: 'Too many files waiting' });
  }
  const safeName = String(name).slice(0, 255)
    .replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/^\.+|[. ]+$/g, '') || 'file';
  const item = {
    id, incoming: true, name: safeName, size, state: 'offered', moved: 0, acked: 0,
    hash: new Sha256(), parts: [], partBytes: 0, blobs: [], writable: null, work: Promise.resolve(),
  };
  incoming.set(id, item);
  addItem(item);
}

const needsDisk = (item) => item.size > DISK_THRESHOLD && 'showSaveFilePicker' in window;

async function accept(item) {
  if (item.state !== 'offered') return;
  if (needsDisk(item)) {
    let writable;
    try {
      const handle = await showSaveFilePicker({ suggestedName: item.name });
      writable = await handle.createWritable();
    } catch (error) {
      if (error.name !== 'AbortError') showNotice('Couldn’t save there. Choose another folder.');
      return;
    }
    if (item.state !== 'offered') return writable.abort(); // cancelled while choosing
    item.writable = writable;
  }
  item.state = 'queued';
  render(item);
  control({ t: 'accept', id: item.id });
}

function onChunk(buffer) {
  const item = current;
  if (!item) return; // still in flight after a cancel
  item.work = item.work.then(() => store(item, buffer)).catch((error) => receiveError(item, error));
}

async function store(item, buffer) {
  if (item.state !== 'active') return;
  if (item.moved + buffer.byteLength > item.size) throw new Error('More data than offered');
  item.hash.update(new Uint8Array(buffer));
  if (item.writable) {
    await item.writable.write(buffer);
    if (item.state !== 'active') return;
  } else {
    item.parts.push(buffer);
    item.partBytes += buffer.byteLength;
    if (item.partBytes >= 16 * BLOCK) flush(item);
  }
  item.moved += buffer.byteLength;
  renderSoon(item);
  if (item.moved - item.acked >= BLOCK || item.moved === item.size) {
    item.acked = item.moved;
    control({ t: 'ack', id: item.id, bytes: item.moved });
  }
}

// Browsers can move Blobs out of memory, which they can't do with raw buffers.
function flush(item) {
  item.blobs.push(new Blob(item.parts));
  item.parts = [];
  item.partBytes = 0;
}

async function finish(item, expectedHash) {
  if (item.state !== 'active') return;
  if (item.moved !== item.size || item.hash.hex() !== expectedHash) {
    return cancel(item, 'Arrived damaged, so it was discarded', 'Arrived damaged');
  }
  if (item.writable) {
    await item.writable.close();
    item.writable = null;
    item.saved = true;
  } else {
    flush(item);
    item.url = URL.createObjectURL(new Blob(item.blobs, { type: 'application/octet-stream' }));
    item.blobs = null;
  }
  if (item.state !== 'active') return;
  item.state = 'done';
  control({ t: 'done', id: item.id });
  render(item);
  if (item.url) downloadLink(item).click();
}

function receiveError(item, error) {
  console.error(error);
  cancel(item, 'Couldn’t save this file. The device may be out of space.', 'The other device couldn’t save this file');
}

function downloadLink(item) {
  const link = element('a', 'button small', 'Save');
  link.href = item.url;
  link.download = item.name;
  return link;
}

// ---------- Transfer list ----------

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function tick() {
  const template = document.createElement('template');
  template.innerHTML = '<svg class="icon check" viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  return template.content.firstChild;
}

function button(text, onClick, quiet = false) {
  const node = element('button', `button small${quiet ? ' quiet' : ''}`, text);
  node.type = 'button';
  node.onclick = onClick;
  return node;
}

// Slides existing rows down to their new places instead of letting them jump.
// Rows added in the same frame move together, and only the first few are measured.
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let rowTops = null;
function insertRow(node) {
  const list = $('list');
  if (!rowTops && !reducedMotion.matches) {
    const top = (child) => child.getBoundingClientRect().top;
    rowTops = new Map([...list.children].slice(0, 12).map((child) => [child, top(child)]));
    requestAnimationFrame(() => {
      for (const [child, before] of rowTops) {
        child.slide?.cancel();
        const distance = before - top(child);
        if (distance) {
          child.slide = child.animate(
            { transform: [`translateY(${distance}px)`, 'none'] },
            { duration: 280, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
          );
        }
      }
      rowTops = null;
    });
  }
  list.prepend(node);
}

function row(name) {
  const node = element('li', 'item');
  const line = element('div', 'item-row');
  const main = element('div', 'item-main');
  const info = element('div', 'item-info');
  const actions = element('div', 'item-actions');
  main.append(element('div', 'item-name', name), info);
  line.append(tick(), main, actions);
  node.append(line);
  insertRow(node);
  return { node, info, actions };
}

function addItem(item) {
  item.view = row(item.name);
  item.view.progress = element('div', 'progress');
  item.view.progress.append(element('i'));
  item.view.progress.setAttribute('role', 'progressbar');
  item.view.progress.setAttribute('aria-label', `Progress of ${item.name}`);
  item.view.node.append(item.view.progress);
  render(item);
}

function addText(text, isIncoming) {
  const view = row(text);
  view.info.textContent = isIncoming ? 'Text received' : 'Text sent';
  if (!isIncoming) return;
  if (/^https?:\/\/\S+$/i.test(text.trim())) {
    const link = element('a', 'button small', 'Open link');
    link.href = text.trim();
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    view.actions.append(link);
  }
  const copyButton = button('Copy', async () => {
    if (await copy(text)) copyButton.textContent = 'Copied';
    else getSelection().selectAllChildren(view.node.querySelector('.item-name'));
  }, true);
  view.actions.append(copyButton);
}

function formatSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const power = bytes ? Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))) : 0;
  return `${(bytes / 1024 ** power).toFixed(power > 1 ? 1 : 0)} ${units[power]}`;
}

function formatTime(seconds) {
  if (seconds < 60) return `${Math.ceil(seconds)} s left`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} min left`;
  return `${(seconds / 3600).toFixed(1)} h left`;
}

function infoText(item) {
  const size = formatSize(item.size);
  if (item.state === 'offered') return item.incoming ? `${size}, wants to send you this` : `${size}, waiting for them to accept`;
  if (item.state === 'queued') return `${size}, next in line`;
  if (item.state === 'failed') return item.reason;
  if (item.state === 'done') {
    if (!item.incoming) return `${size}, delivered and verified`;
    return item.saved ? `${size}, verified and saved` : `${size}, received and verified`;
  }
  if (item.moved === item.size) return `${size}, checking`;
  const speed = item.speed ? `, ${formatSize(item.speed)}/s, ${formatTime((item.size - item.moved) / item.speed)}` : '';
  return `${formatSize(item.moved)} of ${size}${speed}`;
}

function setProgress(item) {
  const fraction = item.size ? item.moved / item.size : 0;
  item.view.progress.firstChild.style.transform = `scaleX(${fraction})`;
  item.view.progress.setAttribute('aria-valuenow', Math.round(fraction * 100));
}

function renderSoon(item) {
  const now = performance.now();
  item.sample ??= { time: now, moved: item.moved };
  const elapsed = now - item.sample.time;
  if (elapsed < 300 && item.moved < item.size) return;
  if (elapsed >= 300) {
    const speed = ((item.moved - item.sample.moved) / elapsed) * 1000;
    item.speed = item.speed ? item.speed * 0.7 + speed * 0.3 : speed;
    item.sample = { time: now, moved: item.moved };
  }
  item.view.info.textContent = infoText(item);
  setProgress(item);
  mirror(item);
}

// The illustration follows one file at a time.
let mirrored = null;
function mirror(item) {
  if (item.state === 'active' && (!mirrored || isFinal(mirrored))) mirrored = item;
  if (item !== mirrored) return;
  if (item.state === 'active') link.progress(item.size ? item.moved / item.size : 0, Boolean(item.incoming));
  else if (item.state === 'done') link.done();
  else if (item.state === 'failed') link.clear();
}

function render(item) {
  const { node, info, actions, progress } = item.view;
  node.className = `item ${item.state}`;
  info.textContent = infoText(item);
  progress.hidden = item.state !== 'active';
  setProgress(item);
  mirror(item);

  const cancelButton = () => button('Cancel', () => cancel(item, 'Cancelled', 'Cancelled by the other device'), true);
  if (item.state === 'offered' && item.incoming) {
    actions.replaceChildren(
      button('Accept', () => accept(item)),
      button('Decline', () => cancel(item, 'Declined', 'Declined'), true),
    );
  } else if (item.state === 'done' && item.url) actions.replaceChildren(downloadLink(item));
  else if (isFinal(item)) actions.replaceChildren();
  else actions.replaceChildren(cancelButton());

  const ready = acceptable();
  $('accept-all').hidden = ready.length < 2;
  $('accept-all').textContent = `Accept all ${ready.length} files`;
  updateWakeLock();
}

// Very large files each need their own save dialog, so they're accepted one by one.
const acceptable = () => [...incoming.values()].filter((item) => item.state === 'offered' && !needsDisk(item));

const busy = () => [...outgoing.values(), ...incoming.values()].some((item) => ['active', 'queued'].includes(item.state));

// Keep phones from sleeping mid-transfer, where the browser supports it.
let wakeLock = null;
async function updateWakeLock() {
  if (busy() && !wakeLock && navigator.wakeLock && document.visibilityState === 'visible') {
    wakeLock = navigator.wakeLock.request('screen').catch(() => null);
    const lock = await wakeLock;
    if (!lock) wakeLock = null;
    else lock.addEventListener('release', () => { wakeLock = null; });
  } else if (!busy() && wakeLock) {
    (await wakeLock)?.release();
  }
}

function showNotice(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

// ---------- Page events ----------

$('restart').onclick = () => location.reload();
$('accept-all').onclick = () => acceptable().forEach(accept);

$('join-form').onsubmit = (event) => {
  event.preventDefault();
  const code = cleanCode($('join-code').value);
  if (code) location.hash = code; // handled by hashchange
};
// The carton opens for a dragged file, and briefly when files are picked.
let closing;
function flashCarton() {
  clearTimeout(closing);
  carton.set(true);
  closing = setTimeout(() => carton.set(false), 1100);
}
$('drop').addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') carton.to('hover', 1, 350); });
$('drop').addEventListener('pointerleave', () => carton.to('hover', 0, 350));

addEventListener('hashchange', () => location.reload());

$('file-input').onchange = (event) => {
  showNotice('');
  if (event.target.files.length) flashCarton();
  offerFiles([...event.target.files]);
  event.target.value = ''; // allow picking the same file again
};

$('text-form').onsubmit = (event) => {
  event.preventDefault();
  const text = $('text-input').value;
  if (!text.trim()) return;
  control({ t: 'text', text });
  addText(text, false);
  $('text-input').value = '';
};

addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  document.body.classList.toggle('dragging', connected);
  if (connected) carton.set(true);
});
addEventListener('dragleave', (event) => {
  if (event.relatedTarget) return;
  document.body.classList.remove('dragging');
  carton.set(false);
});
addEventListener('drop', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  document.body.classList.remove('dragging');
  if (!connected) return;
  flashCarton();
  const entries = [...event.dataTransfer.items].filter((entry) => entry.kind === 'file');
  const files = entries.filter((entry) => !entry.webkitGetAsEntry?.()?.isDirectory).map((entry) => entry.getAsFile());
  showNotice(files.length < entries.length ? 'Folders can’t be sent. Zip the folder first, then send the zip.' : '');
  offerFiles(files.filter(Boolean));
});

document.addEventListener('visibilitychange', updateWakeLock);
addEventListener('beforeunload', (event) => {
  if (busy()) event.preventDefault();
});
addEventListener('pagehide', () => { // tells the other device right away
  signaling?.close();
  pc?.close();
});

start();
