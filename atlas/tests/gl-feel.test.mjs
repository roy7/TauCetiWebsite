// The GL renderer's feel options in plain Node, with no GL:
//   node --test atlas/tests/gl-feel.test.mjs
// The pure parts: the eased wheel's maths (camera.js: ease, easeAt, wheelCamera, isNotch).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (...files) => { const c = vm.createContext({Math, Float32Array, Float64Array, Uint32Array, Int32Array, Map, Set, Array, Number, Object, String, JSON}); c.window = c; for (const f of files) vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), c); return c; };
const C = load('atlas/src/gl/camera.js').TauGLCamera;

// ----- 1. eased wheel -----
test('eased wheel: from rest the ease is the cubic ease-out and ends exactly at the target, at rest', () => {
  const st = C.ease(-2, 0, -1.36, 1000, 140);
  for (let t = 0; t <= 140; t += 7) {
    const at = C.easeAt(st, 1000 + t), s = t / 140, want = -2 + .64 * (1 - Math.pow(1 - s, 3));
    assert.ok(Math.abs(at.x - want) < 1e-12, `t ${t}: ${at.x} vs ${want}`);
  }
  const end = C.easeAt(st, 1140);
  assert.equal(end.x, -1.36); assert.equal(end.v, 0); assert.ok(end.done);
  assert.equal(C.easeAt(st, 5000).x, -1.36);
});

test('eased wheel: a notch during an ease keeps the speed (no restart from rest) and never passes the target', () => {
  const step = .64;
  for (const gap of [10, 20, 33, 50, 80, 120]) {
    for (const dir of [1, -1]) {
      let st = C.ease(0, 0, dir * step, 0, 140), target = dir * step;
      const before = C.easeAt(st, gap);
      target += dir * step;
      st = C.ease(before.x, before.v, target, gap, 140);
      const after = C.easeAt(st, gap);
      assert.ok(Math.abs(after.x - before.x) < 1e-12, 'continuous place');
      // The speed carries over (capped at the ease-out's slope, which is never below the present speed here).
      assert.ok(Math.abs(after.v) >= Math.abs(before.v) - 1e-12, `gap ${gap}: speed ${after.v} < ${before.v}`);
      let last = after.x;
      for (let t = gap; t <= gap + 140; t += 1) {
        const x = C.easeAt(st, t).x;
        assert.ok(dir * (x - last) >= -1e-12, 'monotone'); assert.ok(dir * (target - x) >= -1e-12, 'never past the target'); last = x;
      }
      assert.equal(C.easeAt(st, gap + 140).x, target);
    }
  }
});

test('eased wheel: runs of notches end on the product of the notches and keep up (under 50 ms behind the wheel)', () => {
  // Notches every gap ms (16: a free-spinning wheel); the target is the un-eased camera's scale at every notch.
  for (const gap of [16, 33, 60, 100]) {
    let st = null, target = 0, x = 0, v = 0, t = 0;
    for (let i = 0; i < 30; i++, t += gap) {
      if (st) { const at = C.easeAt(st, t); x = at.x; v = at.v; }
      // Behind the wheel, in its time: the notches not yet shown times their gap.
      assert.ok((target - x) / .64 * gap < 50, `gap ${gap}, notch ${i}: ${((target - x) / .64 * gap).toFixed(1)} ms behind`);
      target += .64; st = C.ease(x, v, target, t, C.easeTime(i ? gap : Infinity));
    }
    assert.equal(C.easeAt(st, t - gap + C.easeTime(gap)).x, target);
    assert.ok(Math.abs(target - 30 * .64) < 1e-9);
  }
  assert.equal(C.easeTime(Infinity), 140); assert.equal(C.easeTime(33), 99); assert.equal(C.easeTime(10), 70);
});

test('eased wheel: the direction reversed mid-ease turns smoothly and ends on the new target', () => {
  let st = C.ease(0, 0, .64, 0, 140);
  const at = C.easeAt(st, 30);
  st = C.ease(at.x, at.v, 0, 30, 140);
  const now = C.easeAt(st, 30);
  assert.ok(Math.abs(now.v - at.v) < 1e-12, 'speed continuous');
  assert.equal(C.easeAt(st, 170).x, 0);
});

test('eased wheel: the point under a still pointer stays under it at every scale of the ease', () => {
  const p = [412.5, 233.25], m = [-1834.2, 977.13];
  for (const x of [-6, -3.3, 0, 2.5, 9.8]) {
    const c = C.wheelCamera(x, {p, m}, [0, 0], .4);
    assert.ok(Math.abs(c.x + m[0] * c.k - p[0]) < 1e-6 && Math.abs(c.y + m[1] * c.k - p[1]) < 1e-6);
  }
  // A pointer moved between notches leaves an offset that the ease takes out: none left at its end.
  const c = C.wheelCamera(1, {p, m}, [30, -12], 1);
  assert.ok(Math.abs(c.x + m[0] * c.k - p[0]) < 1e-9 && Math.abs(c.y + m[1] * c.k - p[1]) < 1e-9);
  const half = C.wheelCamera(1, {p, m}, [30, -12], 0);
  assert.ok(Math.abs(half.x + m[0] * half.k - p[0] - 30) < 1e-9);
});

test('eased wheel: notches (Chrome 100/120 px, Firefox lines) eased; trackpad steps and pinches direct', () => {
  assert.ok(C.isNotch({deltaMode: 0, deltaY: 100})); assert.ok(C.isNotch({deltaMode: 0, deltaY: -120})); assert.ok(C.isNotch({deltaMode: 0, deltaY: 53}));
  assert.ok(C.isNotch({deltaMode: 1, deltaY: 3})); assert.ok(C.isNotch({deltaMode: 2, deltaY: 1}));
  assert.ok(!C.isNotch({deltaMode: 0, deltaY: 4.000244140625})); assert.ok(!C.isNotch({deltaMode: 0, deltaY: -1.5})); assert.ok(!C.isNotch({deltaMode: 0, deltaY: 12, ctrlKey: true}));
  // Review N1: an integer notch with no sideways part is a notch; a pinch (ctrl), a fractional trackpad step however
  // large, and a scroll with a sideways part are not.
  assert.ok(C.isNotch({deltaMode: 0, deltaX: 0, deltaY: 100, ctrlKey: false}));
  assert.ok(!C.isNotch({deltaMode: 0, deltaX: 0, deltaY: 100, ctrlKey: true}));
  assert.ok(!C.isNotch({deltaMode: 0, deltaX: 0, deltaY: -64, ctrlKey: true}));
  assert.ok(!C.isNotch({deltaMode: 0, deltaX: 0, deltaY: 57.5}));
  assert.ok(!C.isNotch({deltaMode: 0, deltaX: 0, deltaY: -143.25}));
  assert.ok(!C.isNotch({deltaMode: 0, deltaX: 3, deltaY: 100}));
  assert.ok(!C.isNotch({deltaMode: 0, deltaX: -48, deltaY: 0}));
  assert.ok(!C.isNotch({deltaMode: 1, deltaX: 0, deltaY: 3, ctrlKey: true}));
  assert.ok(C.isNotch({deltaMode: 1, deltaX: 0, deltaY: -3}));
});

// A notch at a fractional display scale or page zoom: Chrome sends 100 (or 120) device px a notch as deltaY / ratio in
// CSS px (66.67 at 150%, 57.14 at 175%, 90.91 at 110%), in double or float precision. Each such notch is one at its ratio;
// a trackpad's stream of small or fractional steps and a pinch never are, at any ratio.
test('eased wheel: a notch at every display scale (1, 1.1, 1.25, 1.5, 1.75, 2); a trackpad stream and a pinch at none', () => {
  const trackpad = [4.000244140625, 1.5, -2.25, 57.5, -143.25, 0.5, 4, 12.75];
  for (const r of [1, 1.1, 1.25, 1.5, 1.75, 2]) {
    for (const size of [100, -100, 120, -200]) {
      assert.ok(C.isNotch({deltaMode: 0, deltaY: size / r}, r), `${size}/${r}`);
      assert.ok(C.isNotch({deltaMode: 0, deltaY: Math.fround(size / r)}, r), `${size}/${r} as a float`);
    }
    assert.ok(C.isNotch({deltaMode: 1, deltaY: 3}, r), `lines at ${r}`);
    for (const y of trackpad) assert.ok(!C.isNotch({deltaMode: 0, deltaY: y}, r), `trackpad ${y} at ${r}`);
    assert.ok(!C.isNotch({deltaMode: 0, deltaY: 100 / r, ctrlKey: true}, r), `pinch at ${r}`);
    assert.ok(!C.isNotch({deltaMode: 0, deltaX: 2, deltaY: 100 / r}, r), `sideways at ${r}`);
  }
  // Without a ratio (1): as before.
  assert.ok(C.isNotch({deltaMode: 0, deltaY: 100})); assert.ok(!C.isNotch({deltaMode: 0, deltaY: 100 / 1.5}));
});

// ----- 2. travel timed by distance -----
const D3 = (() => { const c = vm.createContext({}); c.self = c; c.window = c; vm.runInContext(readFileSync(join(ROOT, 'atlas/vendor/d3.v5.15.0.min.js'), 'utf8'), c); return c.d3; })();
const cam = (cx, cy, k, w = 1204, h = 782) => ({x: w / 2 - cx * k, y: h / 2 - cy * k, k});

test('timed travel: the path length is d3.interpolateZoom\'s, on d3-zoom\'s view (the box\'s centre, its larger side)', () => {
  const w = 1204, h = 782, rnd = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(7);
  for (let i = 0; i < 200; i++) {
    const a = cam((rnd() - .5) * 8000, (rnd() - .5) * 8000, Math.exp((rnd() - .5) * 12)), b = i % 7 ? cam((rnd() - .5) * 8000, (rnd() - .5) * 8000, Math.exp((rnd() - .5) * 12)) : {...a, k: a.k * 3};
    const p = [w / 2, h / 2], side = Math.max(w, h), A = [(p[0] - a.x) / a.k, (p[1] - a.y) / a.k, side / a.k], B = [(p[0] - b.x) / b.k, (p[1] - b.y) / b.k, side / b.k];
    const want = D3.interpolateZoom(A, B).duration / 1000, got = C.zoomPathLength(a, b, w, h);
    assert.ok(Math.abs(got - want) < 1e-6 * Math.max(1, want), `${got} vs ${want}`);
  }
});

test('timed travel: short hops keep 240 ms, the time grows with the distance and the zoom, at most 1 s', () => {
  const w = 1204, h = 782, k = 2;
  assert.equal(C.travelTime(cam(0, 0, k), cam(0, 0, k), w, h), 240);
  assert.equal(C.travelTime(cam(0, 0, k), cam(100, 50, k), w, h), 240);           // a fifth of the view
  assert.equal(C.travelTime(cam(0, 0, k), cam(0, 0, k * 2), w, h), 240);          // zoom by 2
  let last = 0;
  for (const views of [.5, 1, 2, 4, 8, 16, 64]) {
    const t = C.travelTime(cam(0, 0, k), cam(views * w / k, 0, k), w, h);
    assert.ok(t >= last, `${views} views: ${t} < ${last}`); last = t;
  }
  assert.ok(C.travelTime(cam(0, 0, k), cam(w / k, 0, k), w, h) < 500, 'one view across: under half a second');
  assert.equal(C.travelTime(cam(0, 0, .1), cam(3000, 2000, 20), w, h), 1000);    // the overview to a roadmap
  let lastZ = 0;
  for (const f of [1.5, 3, 10, 30, 100]) { const t = C.travelTime(cam(0, 0, 1), cam(0, 0, f), w, h); assert.ok(t >= lastZ); lastZ = t; }
  assert.equal(C.travelTime(cam(0, 0, 1), cam(0, 0, 1e6), w, h), 1000);
});

test('timed travel: the ease is graph.js\'s cubic ease-out for a short travel, monotone from 0 to 1 for every time', () => {
  const short = C.travelEase(240);
  for (let t = 0; t <= 1; t += .05) assert.ok(Math.abs(short(t) - D3.easeCubicOut(t)) < 1e-12);
  for (const d of [240, 400, 700, 1000]) {
    const e = C.travelEase(d); let last = -1;
    assert.equal(e(0), 0); assert.ok(Math.abs(e(1) - 1) < 1e-12);
    for (let t = 0; t <= 1.0001; t += .01) { const v = e(Math.min(1, t)); assert.ok(v >= last - 1e-12); last = v; }
  }
  for (let t = 0; t <= 1; t += .05) assert.ok(Math.abs(C.travelEase(1000)(t) - D3.easeCubicInOut(t)) < 1e-12);
});

// ----- 8. speck spread -----
const G = load('atlas/src/gl/context.js').TauGL;

test('speck spread: the hash is spread evenly, so the specks\' mean area (their light) is unchanged per class', () => {
  // Places as the dust's are: float32 map units, clustered within areas; and a fine regular grid (no pattern may show).
  const rnd = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(11), f = Math.fround;
  const sets = {random: [], grid: []};
  for (let i = 0; i < 60000; i++) { const a = rnd() * Math.PI * 2, r = 200 + rnd() * 1800; sets.random.push([f(Math.cos(a) * r), f(Math.sin(a) * r)]); }
  for (let i = 0; i < 250; i++) for (let j = 0; j < 240; j++) sets.grid.push([f(-500 + i * .37), f(300 + j * .37)]);
  for (const [name, pts] of Object.entries(sets)) {
    const sums = [0, 0, 0], counts = [0, 0, 0], bins = new Array(10).fill(0);
    pts.forEach(([x, y], i) => { const w = G.speckWidth(x, y), c = i % 3; sums[c] += w * w; counts[c]++; bins[Math.min(9, Math.floor(((w * w) - .35) / 1.3 * 10))]++; });
    sums.forEach((s, c) => assert.ok(Math.abs(s / counts[c] - 1) < .01, `${name} class ${c}: mean area ${s / counts[c]}`));
    bins.forEach(b => assert.ok(Math.abs(b / pts.length - .1) < .01, `${name}: bins ${bins}`));
  }
  // Deterministic, within .35..1.65 of the area, the same speck the same width every time.
  assert.equal(G.speckWidth(f(12.5), f(-3.25)), G.speckWidth(f(12.5), f(-3.25)));
  for (const [x, y] of sets.random.slice(0, 1000)) { const w = G.speckWidth(x, y); assert.ok(w * w >= .35 && w * w <= 1.65 && w <= G.SPREAD_MAX); }
});

test('timed travel: a key stops a travel, but not a held key\'s repeat, a modifier alone, composing, or typing in a field', () => {
  const k = (key, extra = {}) => ({key, repeat: false, isComposing: false, target: {tagName: 'BODY', isContentEditable: false}, ...extra});
  assert.ok(C.stopsTravel(k('Enter'))); assert.ok(C.stopsTravel(k('ArrowLeft'))); assert.ok(C.stopsTravel(k('Escape'))); assert.ok(C.stopsTravel(k('a', {target: null})));
  assert.ok(!C.stopsTravel(k('Enter', {repeat: true})));
  for (const m of ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']) assert.ok(!C.stopsTravel(k(m)), m);
  assert.ok(!C.stopsTravel(k('a', {isComposing: true})));
  for (const tag of ['INPUT', 'input', 'TEXTAREA', 'SELECT']) assert.ok(!C.stopsTravel(k('a', {target: {tagName: tag}})), tag);
  assert.ok(!C.stopsTravel(k('a', {target: {tagName: 'DIV', isContentEditable: true}})));
});

// ----- disk name fade (disk.js, nameFade) -----
test('disk name fade: 0 at the opening\'s end, linear to 1 over 180 ms, 1 with no fade', () => {
  const D = load('atlas/src/gl/disk.js').TauGLDisk;
  assert.equal(D.NAME_FADE_MS, 180);
  assert.equal(D.nameFade(null, 5000), 1);
  assert.equal(D.nameFade(1000, 1000), 0);
  assert.equal(D.nameFade(1000, 990), 0);
  assert.equal(D.nameFade(1000, 1090), .5);
  assert.equal(D.nameFade(1000, 1180), 1);
  assert.equal(D.nameFade(1000, 9000), 1);
  let last = -1;
  for (let t = 0; t <= 200; t += 5) { const a = D.nameFade(0, t); assert.ok(a >= last && a >= 0 && a <= 1); last = a; }
});

// ----- tap reveal (camera.js, revealShift) -----
test('tap reveal: an item under a lower sheet or near its edge is brought to the band above it; else no pan', () => {
  const canvas = {left: 0, top: 84, right: 390, bottom: 760};
  const sheet = {left: 0, top: 480, right: 390, bottom: 844};      // over the map's lower part
  const open = 480 - 84, band = open * C.REVEAL_BAND;            // 396, 99
  // Under the sheet, on its edge, and within the margin: to edge - band.
  for (const y of [700, 600, 480, 470]) assert.equal(y + C.revealShift(y, canvas, sheet), 480 - band, `y ${y}`);
  // Clear of the margin (and above the map): stays.
  for (const y of [455, 300, 90, 40]) assert.equal(C.revealShift(y, canvas, sheet), 0, `y ${y}`);
  // The phone's layout: the map's box shrinks above the sheet (the item past the box's bottom, the sheet under it).
  const shrunk = {left: 0, top: 84, right: 390, bottom: 450}, below = {left: 0, top: 476, right: 390, bottom: 844};
  assert.equal(640 + C.revealShift(640, shrunk, below), 450 - (450 - 84) * C.REVEAL_BAND);
  assert.equal(C.revealShift(400, shrunk, below), 0);
  // A panel beside the map (wide screens), one over its right part, none, or one with no size: no pan.
  assert.equal(C.revealShift(700, {left: 216, top: 84, right: 900, bottom: 760}, {left: 900, top: 44, right: 1240, bottom: 800}), 0);
  assert.equal(C.revealShift(700, {left: 200, top: 84, right: 800, bottom: 760}, {left: 420, top: 44, right: 800, bottom: 800}), 0);
  assert.equal(C.revealShift(700, canvas, null), 0);
  assert.equal(C.revealShift(700, canvas, {left: 0, top: 480, right: 0, bottom: 480}), 0);
  // A panel from the map's top (covering it all) or leaving under four margins: no pan.
  assert.equal(C.revealShift(700, canvas, {left: 0, top: 84, right: 390, bottom: 844}), 0);
  assert.equal(C.revealShift(150, canvas, {left: 0, top: 170, right: 390, bottom: 844}), 0);
  // The band: at least two margins, at most half the uncovered height.
  const small = {left: 0, top: 200, right: 390, bottom: 844}, smallOpen = 200 - 84;
  assert.equal(300 + C.revealShift(300, canvas, small), 200 - Math.min(smallOpen / 2, Math.max(2 * C.REVEAL_MARGIN, smallOpen * C.REVEAL_BAND)));
  // The smallest pan: an item just inside the margin moves only up to the band's middle.
  const y = 480 - C.REVEAL_MARGIN + 1, shift = C.revealShift(y, canvas, sheet);
  assert.ok(shift < 0 && shift === 480 - band - y);
});
