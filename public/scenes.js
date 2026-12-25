// The objects on the site. Each one has a single orange part that does something.
import {
  ACCENT, box, circle, clamp, createScene, easeInOut, easeOut, hinge, linear, mix, prism, rect, wait,
} from './iso.js';

const FRONT = [0, 1, 0];
const TOP = [0, 0, 1];
const RIGHT = [1, 0, 0];

// Flat rectangles lying on a front, top or right face.
const onFront = (x0, z0, x1, z1, y, style) => ({ points: [[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]], normal: FRONT, closed: true, ...style });
const onTop = (x0, y0, x1, y1, z, style) => ({ points: [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], normal: TOP, closed: true, ...style });
const onRight = (y0, z0, y1, z1, x, style) => ({ points: [[x, y0, z0], [x, y1, z0], [x, y1, z1], [x, y0, z1]], normal: RIGHT, closed: true, ...style });

// A floor grid that fades out toward its edge.
function grid(radius, gap = 20, x = 0, y = 0) {
  const lines = [];
  const steps = Math.floor(radius / gap);
  for (let i = -steps; i <= steps; i++) {
    const reach = Math.sqrt(Math.max(0, radius ** 2 - (i * gap) ** 2));
    const cut = 3;
    for (let k = 0; k < cut; k++) {
      for (const side of [-1, 1]) {
        const [from, to] = [side * reach * (k / cut), side * reach * ((k + 1) / cut)];
        const alpha = (1 - k / cut) * (1 - Math.abs(i) / (steps + 1));
        const style = { stroke: '#cfcfd6', width: 0.8, alpha };
        lines.push({ points: [[x + i * gap, y + from, 0], [x + i * gap, y + to, 0]], ...style });
        lines.push({ points: [[x + from, y + i * gap, 0], [x + to, y + i * gap, 0]], ...style });
      }
    }
  }
  return lines;
}

// ---------- Laptop and phone ----------
// link: how much of the path is drawn. file: the file appears. ask: the phone's
// prompt. send: 0 on the laptop, 1 on the phone. ok: verified.

const COLUMNS = 6;
const ROWS = 7;
const CELL = 7;
const cubes = [];
for (let row = 0; row < ROWS; row++) {
  for (let column = 0; column < COLUMNS; column++) {
    const folded = (column === COLUMNS - 1 && row >= ROWS - 2) || (column === COLUMNS - 2 && row === ROWS - 1);
    if (folded) continue;
    const spread = Math.abs(Math.sin(row * 12.9 + column * 78.2) * 43758.5) % 1; // fixed, so replays match
    cubes.push({ column, row, delay: ((ROWS - 1 - row) / ROWS) * 0.5 + spread * 0.16, lift: 18 + spread * 34, side: (spread - 0.5) * 34 });
  }
}

function devices({ link = 1, file = 0, ask = 0, send = 0, ok = 0, okLeft = 0, seek = 0, hover = 0 }) {
  const laptop = -92;
  const phone = 92;
  const lid = hinge('x', -32, 6, 14);
  const lean = hinge('x', -4, 6, 9);
  const solids = [
    box(laptop, 0, 0, 118, 76, 6, {
      radius: 7, part: 0,
      marks: [
        ...[0, 1, 2, 3].map((i) => onTop(laptop - 48, -26 + i * 8, laptop + 48, -20.5 + i * 8, 6, { width: 0.8 })),
        onTop(laptop - 17, 11, laptop + 17, 31, 6, { width: 0.8 }),
      ],
    }),
    prism(rect(laptop, 44, 118, 76, 6), 'y', -36, -32, {
      part: 1, move: lid,
      marks: [onFront(laptop - 53, 12, laptop + 53, 76, -32, { fill: '#ffffff', width: 0.8 })],
    }),
    box(phone, -2, 0, 40, 34, 6, { radius: 9, part: 2 }),
    prism(rect(phone, 53, 50, 94, 9), 'y', -9, -3, {
      part: 3, move: lean,
      marks: [
        onFront(phone - 21, 12, phone + 21, 94, -3, { fill: '#ffffff', width: 0.8 }),
        onFront(phone - 6, 88, phone + 6, 90, -3, { fill: '#c9c9d0', stroke: null }),
      ],
    }),
  ];
  if (ask > 0.01) {
    const y = mix(0, 13, ask);
    const z = 58;
    solids.push(prism(rect(phone, z, 46, 24, 5), 'y', y, y + 3, {
      alpha: ask,
      marks: [
        onFront(phone - 17, z + 3, phone + 8, z + 5.5, y + 3, { fill: '#c9c9d0', stroke: null }),
        onFront(phone - 17, z - 7, phone - 1, z - 1, y + 3, { fill: ACCENT, stroke: null }),
        onFront(phone + 2, z - 7, phone + 17, z - 1, y + 3, { width: 0.8 }),
      ],
    }));
  }
  if (file > 0.01) {
    const gap = mix(0.9, 0.2, ok);
    for (const cube of cubes) {
      const travel = clamp((send * 1.02 - cube.delay) / 0.34);
      const moved = easeInOut(travel);
      const arc = Math.sin(travel * Math.PI);
      const float = (1 - moved) * (3 + hover * 4);
      const x = mix(laptop, phone, moved) + (cube.column - (COLUMNS - 1) / 2) * CELL;
      const y = mix(-8, 9, moved) + arc * cube.side;
      const z = 22 + float + cube.row * CELL + arc * cube.lift;
      const s = (CELL - gap) * (1 - arc * 0.25) * mix(0.5, 1, easeOut(file));
      solids.push(box(x, y, z, s, s, s, { tone: 'accent', alpha: file }));
    }
  }
  const floor = [];
  const start = laptop + 64;
  const end = phone - 26;
  if (link > 0.01) floor.push({ points: [[start, 14, 0], [mix(start, end, link), 14, 0]], stroke: ACCENT, width: 1.6, dash: [2, 5] });
  if (seek > 0) {
    const at = mix(start, end, easeInOut(seek));
    solids.push(box(at, 14, 0, 9, 9, 9, { tone: 'accent', alpha: clamp(Math.sin(seek * Math.PI) * 3) }));
  }
  const over = [];
  if (ok > 0.01) {
    const corner = [[-9, 0], [-3, -7], [10, 9]].map(([u, v]) => [mix(phone, laptop, okLeft) + u, mix(13.5, -3.5, okLeft), 22 + okLeft * 3 + (ROWS * CELL) / 2 + v]);
    const middle = clamp(ok / 0.35);
    const rest = clamp((ok - 0.35) / 0.65);
    const between = (p, q, n) => p.map((value, i) => mix(value, q[i], n));
    over.push({
      points: [corner[0], between(corner[0], corner[1], middle), ...(rest ? [between(corner[1], corner[2], rest)] : [])],
      normal: FRONT, stroke: '#fff', width: 4,
    });
  }
  return { floor, solids, over };
}

const DEVICE_VIEW = { build: devices, ground: grid(210, 21), size: [330, 238], look: [0, 0, 36], yaw: 34, pitch: 27 };

// Plays one whole transfer. `onPhase` hears each step's name.
export function transferScene(canvas, onPhase = () => {}) {
  const scene = createScene(canvas, { ...DEVICE_VIEW, values: { link: 1, file: 1, ask: 0, send: 0, ok: 0 } });
  const send = () => scene.play(async (live) => {
    scene.to('ok', 0, 150);
    scene.to('ask', 0, 150);
    if (scene.state.send > 0) {
      await scene.to('file', 0, 180);
      if (!live()) return;
      scene.to('send', 0, 0);
    }
    onPhase('offer');
    scene.to('file', 1, 350);
    await scene.to('ask', 1, 450);
    await wait(650);
    if (!live()) return;
    scene.to('ask', 0, 220);
    onPhase('send');
    await scene.to('send', 1, 2600, linear);
    if (!live()) return;
    onPhase('check');
    await scene.to('ok', 1, 450);
    if (live()) onPhase('done');
  });
  canvas.addEventListener('click', send);
  return { ...scene, send };
}

// The same pair of devices, set to one step of the explanation at a time.
export function stepsScene(canvas) {
  const scene = createScene(canvas, { ...DEVICE_VIEW, values: { link: 0, file: 0, ask: 0, send: 0, ok: 0 } });
  const steps = [
    { link: 1, file: 0, ask: 0, send: 0, ok: 0 },
    { link: 1, file: 1, ask: 1, send: 0, ok: 0 },
    { link: 1, file: 1, ask: 0, send: 1, ok: 0 },
    { link: 1, file: 1, ask: 0, send: 1, ok: 1 },
  ];
  return {
    ...scene,
    step(index) {
      for (const [name, value] of Object.entries(steps[index])) {
        scene.to(name, value, name === 'send' ? 2200 : 550, name === 'send' ? linear : easeOut);
      }
    },
  };
}

// Mirrors the real connection on the transfer page. It draws at a lower rate to
// leave the processor to the transfer.
export function connectionScene(canvas) {
  const scene = createScene(canvas, { ...DEVICE_VIEW, fps: 24, values: { link: 0, file: 0, send: 0, ok: 0, okLeft: 0, seek: 0 } });
  let incoming = false;
  return {
    seek: () => scene.play(async (live) => {
      scene.to('link', 1, 700);
      for (let i = 0; live() && i < 30; i++) {
        scene.to('seek', 0, 0);
        await scene.to('seek', 1, 1300, linear);
        await wait(300);
      }
      scene.to('seek', 0, 0);
    }),
    linked: () => scene.play(async () => {
      scene.to('seek', 0, 0);
      await scene.to('link', 1, 700);
    }),
    // This device is always the laptop, so a file being received travels leftward.
    progress(fraction, isIncoming) {
      scene.play(() => {}); // stops the end of the last file from clearing this one
      if (isIncoming !== incoming || scene.state.ok > 0 || scene.state.file === 0) {
        incoming = isIncoming;
        scene.to('ok', 0, 0);
        scene.to('okLeft', incoming ? 1 : 0, 0);
        scene.to('send', incoming ? 1 : 0, 0);
        scene.to('file', 1, 300);
      }
      scene.to('send', incoming ? 1 - fraction : fraction, 400, linear);
    },
    done: () => scene.play(async (live) => {
      await scene.to('send', incoming ? 0 : 1, 500, linear);
      if (live()) await scene.to('ok', 1, 450);
      await wait(1600);
      if (!live()) return;
      await scene.to('file', 0, 300);
      if (live()) scene.to('ok', 0, 0);
    }),
    clear: () => scene.play(() => scene.to('file', 0, 250)),
  };
}

// ---------- Objects that toggle ----------
// hover wakes the orange part, act runs it.

function toggling(canvas, { clickable = true, ...options }, duration = 700, ease = easeInOut) {
  const scene = createScene(canvas, { yaw: 36, pitch: 28, values: { act: 0 }, ...options });
  const set = (on, time = duration) => scene.to('act', on ? 1 : 0, time, ease);
  const replay = () => scene.play(async (live) => {
    if (scene.state.act > 0) await set(false, 320);
    if (live()) await set(true);
  });
  if (clickable) canvas.addEventListener('click', replay);
  return { ...scene, set, replay };
}

// A plug that closes the gap between two sockets.
export const plugScene = (canvas) => toggling(canvas, {
  ground: grid(150, 20), size: [270, 130], look: [0, 0, 14],
  build({ act, hover }) {
    const gap = mix(58 - hover * 16, 0, act);
    const x = 5.5 - gap;
    const tip = Math.min(x + 19, 6); // the prongs disappear into the socket
    return {
      floor: [
        { points: [[-150, 0, 1], [-92, 0, 1]].concat([[x - 34, 0, 14]]), stroke: '#55555e', width: 3 },
        { points: [[74, 0, 14], [96, 0, 1], [150, 0, 1]], stroke: '#55555e', width: 3 },
      ],
      solids: [
        box(40, 0, 0, 68, 50, 28, {
          radius: 8,
          marks: [onFront(16, 9, 30, 12, 25, { fill: '#c9c9d0', stroke: null }), onFront(34, 9, 64, 12, 25, { width: 0.8 })],
        }),
        prism(rect(-9, 14, 5, 8), 'x', x, tip, { part: 2 }),
        prism(rect(9, 14, 5, 8), 'x', x, tip, { part: 2 }),
        prism(rect(0, 14, 36, 20, 6), 'x', x - 30, x, { tone: 'accent', part: 1 }),
        prism(circle(0, 14, 6, 16), 'x', x - 40, x - 30, { part: 1 }),
      ],
    };
  },
}, 520);

// A barrier that lifts to let one parcel through.
export const gateScene = (canvas) => toggling(canvas, {
  ground: grid(100, 17), size: [190, 158], look: [0, 0, 36], yaw: 42,
  build({ act, hover }) {
    const lift = Math.max(hover * 14, 68 * easeOut(clamp(act * 3)) * (1 - easeInOut(clamp((act - 0.72) / 0.28))));
    const x = mix(-46, 48, easeInOut(clamp((act - 0.2) / 0.55)));
    const raise = hinge('x', -34, 28, lift);
    return {
      solids: [
        box(0, -36, 0, 16, 16, 34, { radius: 4 }),
        prism(rect(0, 28, 6, 6), 'y', -27, 34, {
          tone: 'accent', part: 1, move: raise,
          marks: [0, 1, 2].map((i) => onRight(-14 + i * 17, 25, -7 + i * 17, 31, 3, { fill: '#fff', stroke: null })),
        }),
        box(0, 38, 0, 8, 6, 22, { part: 1 }),
        box(x, 4, 0, 26, 26, 20, { part: 2, marks: [onTop(x - 3, -9, x + 3, 17, 20, { width: 0.8 }), onFront(x - 3, 12, x + 3, 20, 17, { width: 0.8 })] }),
      ],
    };
  },
}, 2100, linear);

// A stamp that leaves a check mark.
export const stampScene = (canvas) => toggling(canvas, {
  ground: grid(95, 17), size: [170, 152], look: [0, 0, 34], yaw: 40,
  build({ act, hover }) {
    const press = act < 0.4 ? easeInOut(act / 0.4) : 1 - easeInOut(clamp((act - 0.5) / 0.5));
    const z = mix(48 - hover * 10, 26.4, press);
    const x = act > 0.5 ? mix(0, -30, easeInOut((act - 0.5) * 2)) : 0;
    const y = x;
    const drawn = act >= 0.4;
    return {
      solids: [
        box(0, 0, 0, 74, 62, 26, {
          radius: 5,
          marks: [
            onFront(-30, 6, -8, 9, 31, { fill: '#c9c9d0', stroke: null }),
            ...(drawn ? [
              { points: circle(8, 4, 15).map(([u, v]) => [u, v, 26]), closed: true, stroke: ACCENT, width: 2 },
              { points: [[0, 4, 26], [6, 10, 26], [16, -3, 26]], stroke: ACCENT, width: 2.6 },
            ] : []),
          ],
        }),
        prism(circle(8 + x, 4 + y, 18), 'z', z, z + 8, { tone: 'accent', part: 1 }),
        prism(circle(8 + x, 4 + y, 6, 18), 'z', z + 8, z + 24, { part: 2 }),
        prism(circle(8 + x, 4 + y, 10, 22), 'z', z + 24, z + 33, { part: 3 }),
      ],
    };
  },
}, 1100, linear);

// A note that rises out of its holder.
export const noteScene = (canvas) => toggling(canvas, {
  ground: grid(90, 17), size: [160, 138], look: [0, 0, 38], yaw: 34,
  build({ act, hover }) {
    const z = 8 + hover * 9 + act * 34;
    const line = (from, to, at) => onFront(from, z + at, to, z + at + 3, 2, { fill: '#fff', stroke: null });
    return {
      solids: [
        box(0, 0, 0, 86, 34, 6, { radius: 5 }),
        prism(rect(0, 24, 78, 36, 3), 'y', -13, -8, { part: 1 }),
        prism(rect(0, z + 24, 64, 48, 4), 'y', -2, 2, { tone: 'accent', part: 2, marks: [line(-24, 8, 36), line(-24, 20, 28), line(-24, 14, 20)] }),
        prism(rect(0, 18, 78, 24, 3), 'y', 8, 13, { part: 1, marks: [onFront(-10, 14, 10, 22, 13, { width: 0.8 })] }),
      ],
    };
  },
}, 600);

// A server whose drawer holds only a small tag.
export const serverScene = (canvas) => toggling(canvas, {
  clickable: false, ground: grid(140, 20), size: [230, 206], look: [6, 14, 52], yaw: 32, pitch: 30,
  build({ act, hover }) {
    const out = 7 * hover * (1 - act) + 48 * act;
    const units = [0, 1, 3];
    const front = 32 + out;
    const solids = [
      box(0, 0, 0, 96, 74, 6, { radius: 4 }),
      ...units.map((i) => box(0, 0, 8 + i * 25, 88, 64, 22, {
        radius: 3, part: i + 1,
        marks: [
          onFront(-36, 8 + i * 25 + 13, -8, 8 + i * 25 + 15, 32, { fill: '#c9c9d0', stroke: null }),
          onFront(-36, 8 + i * 25 + 7, -16, 8 + i * 25 + 9, 32, { fill: '#c9c9d0', stroke: null }),
          onFront(28, 8 + i * 25 + 9, 34, 8 + i * 25 + 14, 32, { width: 0.8 }),
        ],
      })),
    ];
    const z = 58;
    // The slot's walls, then the drawer inside them.
    solids.push(
      box(0, -28, z, 88, 8, 22, { part: 3 }),
      box(-42.5, 4, z, 3, 56, 22, { part: 3 }),
      box(42.5, 4, z, 3, 56, 22, { part: 3 }),
      box(0, out + 2, z + 1, 80, 52, 2, { part: 3 }),
      box(-39, out + 2, z + 3, 2, 52, 12, { part: 3 }),
      box(39, out + 2, z + 3, 2, 52, 12, { part: 3 }),
      box(0, front, z, 88, 5, 22, {
        tone: 'accent', part: 3,
        marks: [onFront(-12, z + 9, 12, z + 13, front + 2.5, { fill: '#fff', stroke: null })],
      }),
    );
    if (act > 0.3) solids.push(box(0, out + 4, z + 3, 26, 16, 1.5, { alpha: clamp((act - 0.3) * 3), marks: [onTop(-8, out + 1, 8, out + 3, z + 4.5, { fill: '#a9a9b2', stroke: null }), onTop(-8, out + 5, 3, out + 7, z + 4.5, { fill: '#a9a9b2', stroke: null })] }));
    return { solids };
  },
}, 650);

// Crates that keep piling up.
export const stackScene = (canvas) => toggling(canvas, {
  ground: grid(100, 17), size: [160, 170], look: [0, 0, 44], yaw: 42,
  build({ act, hover }) {
    const crates = [];
    let index = 0;
    for (let level = 0; level < 3; level++) {
      for (const [x, y] of [[-17, -17], [17, -17], [-17, 17], [17, 17]]) {
        if (level === 2 && (x > 0 || y > 0)) continue;
        const progress = level === 0 ? 1 : easeOut(clamp(act * 1.6 - (index - 4) * 0.12));
        const last = level === 2;
        const z = 7 + level * 31 + (1 - progress) * 46 + (last ? hover * 7 : 0);
        crates.push(box(x, y, z, 31, 31, 29, {
          tone: last ? 'accent' : 'line', alpha: clamp(progress * 2), part: level === 0 ? 1 : 0,
          marks: [onTop(x - 3, y - 15.5, x + 3, y + 15.5, z + 29, { width: 0.8, stroke: last ? '#fff' : '#a9a9b2' })],
        }));
        index++;
      }
    }
    return { solids: [box(0, 0, 0, 80, 80, 5, { radius: 3 }), ...crates] };
  },
}, 1100, linear);

// A carton whose flaps open, with a file inside. Also the transfer page's drop zone.
export const cartonScene = (canvas) => toggling(canvas, {
  ground: grid(125, 18), size: [220, 170], look: [0, 0, 36], yaw: 40, pitch: 32,
  build({ act, hover }) {
    const [w, d, h] = [84, 64, 46];
    const open = mix(118, 226, clamp(hover * 0.22 + act)) - 90; // 0 lies flat across the top
    const flap = (axis, side) => {
      const reach = d / 2 - 1;
      const edge = axis === 'x' ? (side * d) / 2 : (side * w) / 2;
      const move = hinge(axis, edge, h, side * open);
      return axis === 'x'
        ? prism(rect(0, edge - (side * reach) / 2, w - 2, reach), 'z', h, h + 1.6, { move, part: 2 })
        : prism(rect(edge - (side * reach) / 2, 0, reach, d - 4), 'z', h, h + 1.6, { move, part: 2 });
    };
    const z = mix(4, 34, act) + hover * 6 * act;
    const lines = [30, 22, 14].map((at, i) => onFront(-13, z + at, [6, 13, 9][i], z + at + 3, 2, { fill: '#fff', stroke: null }));
    return {
      solids: [
        box(0, 0, 0, w, d, 2),
        box(0, -d / 2 + 1, 2, w, 2, h - 2, { part: 1 }),
        box(-w / 2 + 1, 0, 2, 2, d - 4, h - 2, { part: 1 }),
        prism([[-19, z], [19, z], [19, z + 36], [9, z + 46], [-19, z + 46]], 'y', -2, 2, { tone: 'accent', part: 2, marks: lines, alpha: clamp(act * 4) }),
        box(w / 2 - 1, 0, 2, 2, d - 4, h - 2, { part: 1 }),
        box(0, d / 2 - 1, 2, w, 2, h - 2, { part: 1, marks: [onFront(-30, 10, -12, 13, d / 2, { fill: '#c9c9d0', stroke: null }), onFront(-30, 17, -4, 20, d / 2, { fill: '#c9c9d0', stroke: null })] }),
        flap('x', -1), flap('y', -1), flap('y', 1), flap('x', 1),
      ],
    };
  },
}, 750);
