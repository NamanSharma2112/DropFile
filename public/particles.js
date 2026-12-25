// Canvas effects. Positions are computed from elapsed time rather than simulated,
// so every effect ends in its exact resting state even if frames are dropped.

const still = matchMedia('(prefers-reduced-motion: reduce)');
const GREEN = '#4ade9f';
const INK = '#0e0e10';

const clamp = (n) => Math.min(1, Math.max(0, n));
const easeOut = (n) => 1 - (1 - n) ** 3;
const easeInOut = (n) => (n < 0.5 ? 4 * n ** 3 : 1 - (-2 * n + 2) ** 3 / 2);

// Matches the drawing buffer to the canvas's CSS size and returns a context in CSS pixels.
function fit(canvas) {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { context, width, height, ratio };
}

// ---------- QR code that pours in ----------
// The canvas sits over its parent, a white plate, and extends past it so modules
// can fall in from above. `qr` is { size, cells } with one '0' or '1' per module.

export function particleQr(canvas, qr) {
  const plate = canvas.parentElement;
  const quiet = 3; // blank modules around the code, which scanners need
  let view;
  let modules;
  let frame;

  function layout() {
    view = fit(canvas);
    const side = plate.clientWidth;
    const cell = Math.floor((side * view.ratio) / (qr.size + quiet * 2)) / view.ratio; // whole device pixels
    const inset = Math.round(((side - cell * qr.size) / 2) * view.ratio) / view.ratio;
    const left = -canvas.offsetLeft + inset;
    const top = -canvas.offsetTop + inset;
    Object.assign(view, { cell, plateTop: -canvas.offsetTop });
    modules = [];
    for (let i = 0; i < qr.cells.length; i++) {
      if (qr.cells[i] !== '1') continue;
      const column = i % qr.size;
      const line = Math.floor(i / qr.size);
      modules.push({
        x: left + column * cell,
        y: top + line * cell,
        // The bottom fills first, like sand.
        delay: (1 - line / qr.size) * 900 + Math.random() * 260,
        fall: 520 + Math.random() * 220,
        drift: (Math.random() - 0.5) * 150,
        from: -Math.random() * 50,
        angle: Math.random() * Math.PI * 2,
        speed: 60 + Math.random() * 190,
      });
    }
  }

  function drawStill() {
    const { context, width, height, cell } = view;
    context.clearRect(0, 0, width, height);
    context.globalAlpha = 1;
    context.fillStyle = INK;
    for (const { x, y } of modules) context.fillRect(x, y, cell, cell);
  }

  function animate(duration, draw, done) {
    cancelAnimationFrame(frame);
    const start = performance.now();
    const step = (now) => {
      const elapsed = Math.max(0, now - start);
      if (elapsed >= duration) return done();
      view.context.clearRect(0, 0, view.width, view.height);
      draw(elapsed);
      view.context.globalAlpha = 1;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  function form() {
    plate.classList.remove('gone');
    layout();
    if (still.matches) return drawStill();
    animate(1950, (elapsed) => {
      const { context, cell, plateTop } = view;
      for (const module of modules) {
        const progress = (elapsed - module.delay) / module.fall;
        if (progress <= 0) continue;
        if (progress >= 1) {
          context.globalAlpha = 1;
          context.fillStyle = INK;
          context.fillRect(module.x, module.y, cell, cell);
          continue;
        }
        const hit = 0.8; // lands here, then makes one small bounce
        const y = progress < hit
          ? module.from + (module.y - module.from) * (progress / hit) ** 2
          : module.y - Math.sin(((progress - hit) / (1 - hit)) * Math.PI) * cell * 1.2;
        const x = module.x + module.drift * (1 - easeOut(clamp(progress / hit)));
        const size = cell * (0.55 + 0.45 * clamp(progress / hit));
        context.globalAlpha = clamp(y / (plateTop * 0.6)); // fades in rather than appearing at the canvas edge
        context.fillStyle = y < plateTop ? GREEN : progress < hit ? '#128a58' : INK;
        context.fillRect(x + (cell - size) / 2, y + (cell - size) / 2, size, size);
      }
    }, drawStill);
  }

  // Scatters the code. Resolves on a timer because frames stop in background tabs.
  function burst() {
    if (still.matches) return Promise.resolve();
    const duration = 650;
    plate.classList.add('gone');
    animate(duration, (elapsed) => {
      const { context, cell } = view;
      const seconds = elapsed / 1000;
      const progress = elapsed / duration;
      context.fillStyle = GREEN;
      context.globalAlpha = 1 - progress;
      const size = cell * (1 - progress * 0.6);
      for (const { x, y, angle, speed } of modules) {
        context.fillRect(
          x + Math.cos(angle) * speed * seconds,
          y + (Math.sin(angle) * speed - 120) * seconds + 260 * seconds ** 2,
          size, size,
        );
      }
    }, () => view.context.clearRect(0, 0, view.width, view.height));
    return new Promise((resolve) => setTimeout(resolve, duration));
  }

  return { form, burst };
}

export async function fetchQr(text) {
  const response = await fetch(`/qr.json?text=${encodeURIComponent(text)}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

// ---------- Dot field ----------
// A dim grid that lights up and leans away from the pointer. It only runs while
// something is changing.

export function dotField(canvas, { gap = 24, reach = 130 } = {}) {
  let view;
  let dots = [];
  let pointer = null;
  let heat = 0; // eases the pointer's effect in and out
  let ripples = [];
  let frame = 0;

  function layout() {
    if (!canvas.clientWidth) return;
    view = fit(canvas);
    dots = [];
    const columns = Math.floor(view.width / gap);
    const lines = Math.floor(view.height / gap);
    const left = (view.width - (columns - 1) * gap) / 2;
    const top = (view.height - (lines - 1) * gap) / 2;
    for (let line = 0; line < lines; line++) {
      for (let column = 0; column < columns; column++) dots.push([left + column * gap, top + line * gap]);
    }
    draw(performance.now());
  }

  function draw(now) {
    const { context, width, height } = view;
    context.clearRect(0, 0, width, height);
    for (const [homeX, homeY] of dots) {
      let x = homeX;
      let y = homeY;
      let glow = 0;
      if (heat > 0.01 && pointer) {
        const dx = homeX - pointer.x;
        const dy = homeY - pointer.y;
        const distance = Math.hypot(dx, dy) || 1;
        if (distance < reach) {
          glow = (1 - distance / reach) ** 1.5 * heat;
          const push = (pointer.pull ? -16 : 11) * glow;
          x += (dx / distance) * push;
          y += (dy / distance) * push;
        }
      }
      for (const ripple of ripples) {
        const age = (now - ripple.start) / 1100;
        if (age < 0 || age > 1) continue;
        const dx = homeX - ripple.x;
        const dy = homeY - ripple.y;
        const distance = Math.hypot(dx, dy) || 1;
        const wave = Math.max(0, 1 - Math.abs(distance - easeOut(age) * ripple.radius) / 55) * (1 - age);
        glow = Math.max(glow, wave);
        x += (dx / distance) * wave * 8;
        y += (dy / distance) * wave * 8;
      }
      const size = 1.6 + glow * 2;
      context.globalAlpha = 0.16 + glow * 0.84;
      context.fillStyle = glow > 0.04 ? GREEN : '#fff';
      context.fillRect(x - size / 2, y - size / 2, size, size);
    }
    context.globalAlpha = 1;
  }

  function step(now) {
    frame = 0;
    const target = pointer?.active ? 1 : 0;
    heat += (target - heat) * 0.14;
    ripples = ripples.filter((ripple) => now - ripple.start < 1100);
    draw(now);
    if (ripples.length || Math.abs(target - heat) > 0.01) wake();
  }
  function wake() {
    if (view && !frame && !still.matches) frame = requestAnimationFrame(step);
  }
  const local = (clientX, clientY) => {
    const box = canvas.getBoundingClientRect();
    return { x: clientX - box.left, y: clientY - box.top };
  };

  new ResizeObserver(layout).observe(canvas); // also makes the first drawing

  return {
    move(clientX, clientY, pull = false) {
      if (!view) return; // not shown yet
      const { x, y } = local(clientX, clientY);
      const active = x > -reach && y > -reach && x < view.width + reach && y < view.height + reach;
      if (!active && !pointer?.active) return;
      pointer = { x, y, pull, active };
      wake();
    },
    leave() {
      if (pointer) pointer.active = false;
      wake();
    },
    ripple(clientX, clientY, radius = 420) {
      const { x, y } = local(clientX, clientY);
      ripples.push({ x, y, radius, start: performance.now() });
      wake();
    },
  };
}

// ---------- Hero: a file crossing from laptop to phone as particles ----------

const PHASES = { offer: 0, send: 1700, check: 5200, rest: 6300, reset: 8900, end: 9500 };

export function transferStage(canvas, onPhase) {
  let view;
  let grains = [];
  let clock = 0;
  let last = 0;
  let frame = 0;
  let visible = false;
  let phase = '';
  let pointer = null;

  // Samples a video-file icon into grid points.
  function sampleFile(width, height, gap) {
    const probe = document.createElement('canvas');
    probe.width = width;
    probe.height = height;
    const context = probe.getContext('2d', { willReadFrequently: true });
    const fold = width * 0.3;
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(width - fold, 0);
    context.lineTo(width, fold);
    context.lineTo(width, height);
    context.lineTo(0, height);
    context.fill();
    context.globalCompositeOperation = 'destination-out'; // play symbol
    context.beginPath();
    context.moveTo(width * 0.36, height * 0.4);
    context.lineTo(width * 0.72, height * 0.58);
    context.lineTo(width * 0.36, height * 0.76);
    context.fill();
    const { data } = context.getImageData(0, 0, width, height);
    const points = [];
    for (let y = gap / 2; y < height; y += gap) {
      for (let x = gap / 2; x < width; x += gap) {
        if (data[(Math.floor(y) * width + Math.floor(x)) * 4 + 3] > 128) points.push([x, y]);
      }
    }
    return points;
  }

  function layout() {
    if (!canvas.clientWidth) return; // hidden, or the page is going away
    view = fit(canvas);
    const { width, height } = view;
    const scale = Math.min(1, width / 760);
    const laptop = { w: 250 * scale, h: 162 * scale, x: width * (width < 600 ? 0.25 : 0.2) };
    const phone = { w: 116 * scale, h: 214 * scale, x: width * 0.82 };
    const file = { w: Math.round(84 * scale), h: Math.round(106 * scale) };
    const gap = scale < 0.7 ? 3 : 4;
    const middle = height / 2;
    Object.assign(view, { laptop, phone, file, gap, middle, scale });
    grains = sampleFile(file.w, file.h, gap).map(([x, y]) => ({
      x, y,
      delay: (y / file.h) * 1700 + Math.random() * 420, // the top of the file leaves first
      time: 1050 + Math.random() * 330,
      lift: (Math.random() - 0.5) * 150 * scale - 26 * scale,
      wobble: Math.random() * Math.PI * 2,
      dx: 0, dy: 0,
    }));
    draw(16);
  }

  function devices() {
    const { context, laptop, phone, middle, scale } = view;
    context.lineWidth = 1.5;
    context.strokeStyle = '#3f3f46';
    context.fillStyle = '#151517';
    const box = (x, y, w, h, r) => {
      context.beginPath();
      context.roundRect(x, y, w, h, r);
      context.fill();
      context.stroke();
    };
    box(laptop.x - laptop.w / 2, middle - laptop.h / 2, laptop.w, laptop.h, 10 * scale);
    box(laptop.x - laptop.w * 0.59, middle + laptop.h / 2 + 3, laptop.w * 1.18, 8 * scale, 4 * scale);
    box(phone.x - phone.w / 2, middle - phone.h / 2, phone.w, phone.h, 18 * scale);
    context.beginPath();
    context.moveTo(phone.x - 13 * scale, middle - phone.h / 2 + 11 * scale);
    context.lineTo(phone.x + 13 * scale, middle - phone.h / 2 + 11 * scale);
    context.stroke();
  }

  function draw(delta) {
    const { context, width, height, laptop, phone, file, gap, middle } = view;
    context.clearRect(0, 0, width, height);
    devices();
    const startX = laptop.x - file.w / 2;
    const endX = phone.x - file.w / 2;
    const top = middle - file.h / 2;
    const sweep = top + file.h * easeInOut(clamp((clock - PHASES.check) / 900));
    const checking = clock > PHASES.check && clock < PHASES.check + 900;
    const fade = clock > PHASES.reset
      ? 1 - clamp((clock - PHASES.reset) / 300)
      : clamp(clock / 350);

    for (const grain of grains) {
      const progress = clamp((clock - PHASES.send - grain.delay) / grain.time);
      const moved = easeInOut(progress);
      const arc = Math.sin(progress * Math.PI);
      const x = startX + grain.x + (endX - startX) * moved;
      const y = top + grain.y + arc * (grain.lift + Math.sin(progress * 9 + grain.wobble) * 7);

      // Grains near the pointer are pushed aside, then drift back.
      if (pointer) {
        const dx = x + grain.dx - pointer.x;
        const dy = y + grain.dy - pointer.y;
        const distance = Math.hypot(dx, dy) || 1;
        if (distance < 62) {
          const push = (1 - distance / 62) * 0.42 * delta;
          grain.dx += (dx / distance) * push;
          grain.dy += (dy / distance) * push;
        }
      }
      const settle = Math.exp(-delta / 210);
      grain.dx *= settle;
      grain.dy *= settle;

      const verified = progress === 1 && clock > PHASES.check && y <= sweep;
      context.fillStyle = verified || arc > 0.05 ? GREEN : '#f4f4f5';
      context.globalAlpha = fade;
      const size = gap - 1 + arc * 0.6;
      context.fillRect(x + grain.dx - size / 2, y + grain.dy - size / 2, size, size);
    }
    if (checking) {
      context.globalAlpha = 0.9;
      context.fillStyle = GREEN;
      context.fillRect(endX - 9, sweep, file.w + 18, 1.5);
    }
    context.globalAlpha = 1;

    const sent = clamp((clock - PHASES.send - 500) / (PHASES.check - PHASES.send - 600));
    const next = clock < PHASES.send ? 'offer' : clock < PHASES.check ? 'send' : clock < PHASES.check + 900 ? 'check' : 'done';
    onPhase(next, sent, next !== phase);
    phase = next;
  }

  function step(now) {
    frame = 0;
    const delta = Math.min(50, now - last);
    last = now;
    clock += delta;
    if (clock >= PHASES.end) clock = 0;
    draw(delta);
    run();
  }
  function run() {
    if (frame || !visible || still.matches) return;
    frame = requestAnimationFrame(step);
  }

  if (still.matches) clock = PHASES.rest; // rest on the finished transfer
  new ResizeObserver(layout).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    last = performance.now();
    run();
  }).observe(canvas);
  canvas.addEventListener('pointermove', (event) => { pointer = { x: event.offsetX, y: event.offsetY }; });
  canvas.addEventListener('pointerleave', () => { pointer = null; });

  return {
    send() {
      if (!still.matches) clock = PHASES.send;
    },
  };
}
