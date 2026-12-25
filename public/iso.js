// A small 3D line renderer for the site's illustrations.
// x runs right, y toward the viewer and z up. Each solid is a convex prism, drawn
// back to front as filled faces with thin outlines.

export const still = matchMedia('(prefers-reduced-motion: reduce)');

export const INK = '#18181b';
export const ACCENT = '#ff6a1a';
const LINE = '#55555e';
const SOFT = '#a9a9b2';
const SHADES = { // top, front, side
  line: ['#fcfcfd', '#f6f6f8', '#eeeef1'],
  accent: ['#ff8a47', ACCENT, '#ea5508'],
};

export const clamp = (n) => Math.min(1, Math.max(0, n));
export const mix = (a, b, n) => a + (b - a) * n;
export const easeOut = (n) => 1 - (1 - n) ** 4;
export const easeInOut = (n) => (n < 0.5 ? 4 * n ** 3 : 1 - (-2 * n + 2) ** 3 / 2);
export const linear = (n) => n;

// ---------- Shapes ----------

const AXES = {
  z: (u, v, w) => [u, v, w],
  y: (u, v, w) => [u, w, v],
  x: (u, v, w) => [w, u, v],
};

// Extrudes a convex outline along an axis. `soft` corners get no edge line.
export function prism(outline, axis, from, to, options = {}) {
  const place = AXES[axis];
  const move = options.move ?? ((p) => p);
  return {
    a: outline.map(([u, v]) => move(place(u, v, from))),
    b: outline.map(([u, v]) => move(place(u, v, to))),
    soft: outline.soft ?? false,
    marks: (options.marks ?? []).map((mark) => ({ ...mark, points: mark.points.map(move) })),
    tone: options.tone ?? 'line',
    alpha: options.alpha ?? 1,
    part: options.part ?? 0,
  };
}

export function rect(u, v, width, height, radius = 0) {
  const [left, right, top, bottom] = [u - width / 2, u + width / 2, v - height / 2, v + height / 2];
  if (!radius) return [[left, top], [right, top], [right, bottom], [left, bottom]];
  const points = [];
  const corners = [[right - radius, top + radius, -90], [right - radius, bottom - radius, 0], [left + radius, bottom - radius, 90], [left + radius, top + radius, 180]];
  for (const [x, y, start] of corners) {
    for (let i = 0; i <= 4; i++) {
      const angle = ((start + i * 22.5) * Math.PI) / 180;
      points.push([x + Math.cos(angle) * radius, y + Math.sin(angle) * radius]);
    }
  }
  points.soft = true;
  return points;
}

export function circle(u, v, radius, steps = 28) {
  const points = Array.from({ length: steps }, (_, i) => {
    const angle = (i / steps) * Math.PI * 2;
    return [u + Math.cos(angle) * radius, v + Math.sin(angle) * radius];
  });
  points.soft = true;
  return points;
}

// A box from its centre on the floor plan, its base height and its size.
export const box = (x, y, z, w, d, h, options = {}) => prism(rect(x, y, w, d, options.radius), 'z', z, z + h, options);

// Turns points around a line through (u, v) that runs along an axis.
export function hinge(axis, u, v, degrees) {
  const cos = Math.cos((degrees * Math.PI) / 180);
  const sin = Math.sin((degrees * Math.PI) / 180);
  const [i, j] = { x: [1, 2], y: [0, 2], z: [0, 1] }[axis];
  return (point) => {
    const next = [...point];
    next[i] = u + (point[i] - u) * cos - (point[j] - v) * sin;
    next[j] = v + (point[i] - u) * sin + (point[j] - v) * cos;
    return next;
  };
}

// ---------- Drawing ----------

const minus = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const centre = (points) => [0, 1, 2].map((i) => points.reduce((sum, p) => sum + p[i], 0) / points.length);

// Back to front. Two solids that a plane can separate have a certain order; the
// rest fall back to the depth of their centres.
function sorted(solids, view) {
  for (const solid of solids) {
    const all = [...solid.a, ...solid.b];
    solid.low = [0, 1, 2].map((i) => Math.min(...all.map((p) => p[i])) + 0.4);
    solid.high = [0, 1, 2].map((i) => Math.max(...all.map((p) => p[i])) - 0.4);
    solid.depth = dot(centre(all), view);
    solid.behind = [];
  }
  const inFront = (p, q) => [0, 1, 2].some((i) => (view[i] > 0 ? p.low[i] >= q.high[i] : p.high[i] <= q.low[i]));
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const [p, q] = [solids[i], solids[j]];
      const first = inFront(p, q);
      const second = inFront(q, p);
      if (first && second) continue;
      if (first || (!second && p.depth > q.depth)) p.behind.push(q);
      else q.behind.push(p);
    }
  }
  const order = [];
  const seen = new Set();
  const visit = (solid) => {
    if (seen.has(solid)) return;
    seen.add(solid);
    solid.behind.forEach(visit);
    order.push(solid);
  };
  [...solids].sort((p, q) => p.depth - q.depth).forEach(visit);
  return order;
}

function drawSolid(context, solid, project, view) {
  const { a, b, soft, tone, marks, alpha } = solid;
  const middle = centre([...a, ...b]);
  const facing = (points) => {
    let normal = cross(minus(points[1], points[0]), minus(points[2], points[0]));
    if (dot(normal, minus(centre(points), middle)) < 0) normal = normal.map((n) => -n);
    return { shown: dot(normal, view) > 1e-6, normal };
  };
  const shade = (normal) => {
    const length = Math.hypot(...normal) || 1;
    if (normal[2] / length > 0.6) return SHADES[tone][0];
    return SHADES[tone][Math.abs(normal[1]) >= Math.abs(normal[0]) ? 1 : 2];
  };
  const trace = (points) => {
    context.beginPath();
    points.forEach((point, i) => context[i ? 'lineTo' : 'moveTo'](...project(point)));
  };
  const line = tone === 'accent' ? '#9a3500' : LINE;
  context.globalAlpha = alpha;
  context.lineWidth = 1.1;

  const count = a.length;
  const sides = a.map((_, i) => {
    const next = (i + 1) % count;
    const points = [a[i], a[next], b[next], b[i]];
    return { points, ...facing(points) };
  });
  for (const { points, shown, normal } of sides) {
    if (!shown) continue;
    trace(points);
    context.closePath();
    context.fillStyle = shade(normal);
    context.strokeStyle = context.fillStyle; // hides hairlines between neighbouring faces
    context.fill();
    context.stroke();
  }
  context.strokeStyle = line;
  sides.forEach(({ points, shown }, i) => {
    const before = sides[(i + count - 1) % count].shown;
    if (shown || before) {
      if (!soft || shown !== before) { trace([a[i], b[i]]); context.stroke(); }
    }
    if (shown) {
      trace([points[0], points[1]]); context.stroke();
      trace([points[2], points[3]]); context.stroke();
    }
  });
  for (const cap of [a, b]) {
    const { shown, normal } = facing(cap);
    if (!shown) continue;
    trace(cap);
    context.closePath();
    context.fillStyle = shade(normal);
    context.fill();
    context.stroke();
  }
  // Details lie on a face and hide when it turns away.
  for (const mark of marks) {
    if (mark.normal && dot(mark.normal, view) <= 0.02) continue;
    drawMark(context, mark, project, alpha);
  }
  context.globalAlpha = 1;
}

function drawMark(context, { points, fill, stroke = SOFT, width = 1, dash = [], closed = Boolean(fill), alpha = 1 }, project, base = 1) {
  context.globalAlpha = base * alpha;
  context.beginPath();
  points.forEach((point, i) => context[i ? 'lineTo' : 'moveTo'](...project(point)));
  if (closed) context.closePath();
  if (fill) { context.fillStyle = fill; context.fill(); }
  if (stroke) {
    context.strokeStyle = stroke;
    context.lineWidth = width;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.setLineDash(dash);
    context.stroke();
    context.setLineDash([]);
  }
}

// ---------- Scenes ----------
// `build(values)` returns { floor, solids, over } and `ground` never changes. Values change only through
// `to()`, so a scene draws only while something moves and rests otherwise.

export function createScene(canvas, { build, ground = [], fps = 0, size, look = [0, 0, 0], yaw = 38, pitch = 30, values = {}, hover = true, assemble = true }) {
  const state = { hover: 0, ...values };
  const tweens = new Map();
  let turn = 0; // degrees added by dragging
  let velocity = 0;
  let tilt = 0; // a slight lean toward the pointer
  let tiltTarget = 0;
  let view;
  let sheet = null; // the ground, redrawn only when the angle changes
  let frame = 0;
  let last = 0;
  let visible = false;
  let born = null; // when assembly began
  let drag = null;
  let run = 0;

  function layout() {
    if (!canvas.clientWidth) return; // hidden, or the page is going away
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    view = { context, width, height, ratio, scale: Math.min(width / size[0], height / size[1]) };
    sheet = null;
    draw(performance.now());
  }

  function draw(now) {
    const { context, width, height, scale } = view;
    const angle = ((yaw + turn + tilt) * Math.PI) / 180;
    const lift = (pitch * Math.PI) / 180;
    const [cosA, sinA, cosL, sinL] = [Math.cos(angle), Math.sin(angle), Math.cos(lift), Math.sin(lift)];
    const flat = ([x, y, z]) => [x * cosA - y * sinA, (x * sinA + y * cosA) * sinL - z * cosL];
    const [lookX, lookY] = flat(look);
    const project = (point) => {
      const [x, y] = flat(point);
      return [width / 2 + (x - lookX) * scale, height / 2 + (y - lookY) * scale];
    };
    const toViewer = [sinA * cosL, cosA * cosL, sinL];

    context.clearRect(0, 0, width, height);
    if (sheet?.angle !== angle) {
      sheet ??= { canvas: Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height }) };
      sheet.angle = angle;
      const paper = sheet.canvas.getContext('2d');
      paper.setTransform(view.ratio, 0, 0, view.ratio, 0, 0);
      paper.clearRect(0, 0, width, height);
      ground.forEach((mark) => drawMark(paper, mark, project));
    }
    context.drawImage(sheet.canvas, 0, 0, width, height);
    const { floor = [], solids, over = [] } = build(state);
    floor.forEach((mark) => drawMark(context, mark, project));
    // Parts settle into place in order, the base first.
    const age = born === null ? 0 : now - born;
    const ready = [];
    for (const solid of solids) {
      if (solid.alpha <= 0.01) continue;
      const progress = assemble && !still.matches ? clamp((age - solid.part * 110) / 620) : 1;
      if (progress <= 0) continue;
      if (progress < 1) {
        const rise = (1 - easeOut(progress)) * 34;
        const raise = ([x, y, z]) => [x, y, z + rise];
        solid.a = solid.a.map(raise);
        solid.b = solid.b.map(raise);
        solid.marks = solid.marks.map((mark) => ({ ...mark, points: mark.points.map(raise) }));
        solid.alpha *= clamp(progress * 2.5);
      }
      ready.push(solid);
    }
    for (const solid of sorted(ready, toViewer)) drawSolid(context, solid, project, toViewer);
    for (const mark of over) {
      if (!mark.normal || dot(mark.normal, toViewer) > 0.02) drawMark(context, mark, project);
    }
    context.globalAlpha = 1;
    return assemble && !still.matches && age < Math.max(0, ...solids.map((solid) => solid.part)) * 110 + 620;
  }

  function step(now) {
    frame = 0;
    if (fps && !drag && now - last < 900 / fps) return wake();
    const delta = Math.min(50, now - last);
    last = now;
    for (const [name, tween] of tweens) {
      const progress = clamp((now - tween.start) / tween.duration);
      state[name] = mix(tween.from, tween.target, tween.ease(progress));
      if (progress === 1) {
        tweens.delete(name);
        tween.done();
      }
    }
    if (!drag && Math.abs(velocity) > 0.002) {
      turn += velocity * delta;
      velocity *= Math.exp(-delta / 260);
    } else if (!drag) velocity = 0;
    tilt += (tiltTarget - tilt) * (1 - Math.exp(-delta / 120));
    if (Math.abs(tiltTarget - tilt) < 0.02) tilt = tiltTarget;
    const assembling = draw(now);
    if (assembling || tweens.size || drag || velocity || tilt !== tiltTarget) wake();
  }
  function wake() {
    if (frame || !view || !visible) return;
    if (performance.now() - last > 100) last = performance.now();
    frame = requestAnimationFrame(step);
  }

  // Moves a value from wherever it is now, so motion can be redirected at any time.
  function to(name, target, duration = 500, ease = easeOut) {
    const current = tweens.get(name);
    if (current?.target === target) return current.finished; // already on its way
    const finished = new Promise((done) => {
      current?.done();
      tweens.delete(name);
      if (still.matches || duration === 0) {
        state[name] = target;
        if (view) draw(performance.now());
        return done();
      }
      if (state[name] !== target) tweens.set(name, { from: state[name], target, start: performance.now(), duration, ease, done });
      else done();
      wake();
    });
    if (tweens.has(name)) tweens.get(name).finished = finished;
    return finished;
  }

  new ResizeObserver(layout).observe(canvas); // also makes the first drawing
  let arrive;
  const arrived = new Promise((resolve) => { arrive = resolve; });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible && born === null && entry.intersectionRatio > 0.3) {
      born = last = performance.now();
      arrive();
    }
    if (visible) wake();
    else if (frame) { cancelAnimationFrame(frame); frame = 0; }
  }, { threshold: [0, 0.35] }).observe(canvas);

  canvas.style.touchAction = 'pan-y'; // sideways turns the object, up and down still scrolls
  canvas.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'mouse' && hover && !still.matches) to('hover', 1, 420);
  });
  canvas.addEventListener('pointerleave', () => {
    tiltTarget = 0;
    if (hover) to('hover', 0, 420);
    wake();
  });
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    drag = { x: event.clientX, at: event.clientX, time: event.timeStamp, moved: false };
    velocity = 0;
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag) {
      if (event.pointerType === 'mouse' && !still.matches) tiltTarget = (event.offsetX / canvas.clientWidth - 0.5) * -7;
      return wake();
    }
    if (!drag.moved && Math.abs(event.clientX - drag.x) < 5) return;
    if (!drag.moved) canvas.setPointerCapture(event.pointerId);
    drag.moved = true;
    const change = (event.clientX - drag.at) * -0.35;
    turn += change;
    velocity = still.matches ? 0 : change / Math.max(8, event.timeStamp - drag.time);
    drag.at = event.clientX;
    drag.time = event.timeStamp;
    wake();
  });
  const release = (event) => {
    if (!drag) return;
    if (event.timeStamp - drag.time > 80) velocity = 0; // held still before letting go
    canvas.dragged = drag.moved;
    drag = null;
    wake();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('click', (event) => { // a drag isn't a click
    if (canvas.dragged) event.stopImmediatePropagation();
    canvas.dragged = false;
  });

  return {
    state,
    to,
    arrived,
    // Runs an async sequence, dropping any earlier one. `live()` turns false when replaced.
    play(sequence) {
      const id = ++run;
      return sequence(() => id === run);
    },
  };
}

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, still.matches ? 0 : ms));
