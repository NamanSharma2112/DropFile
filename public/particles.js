// The QR code that pours in as particles. Positions are computed from elapsed time rather than simulated,
// so it always ends as an exact, scannable code even if frames are dropped.
import { ACCENT, INK, clamp, easeOut, still } from './iso.js';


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
        context.fillStyle = y < plateTop ? ACCENT : progress < hit ? '#c2410c' : INK;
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
      context.fillStyle = ACCENT;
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
