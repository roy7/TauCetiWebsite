// The GL renderer's Mathlib disk in plain Node, with no GL:
//   node --test atlas/tests/gl-disk.test.mjs
// disk.js's tween (easeCubicOut from what was drawn, interrupted mid-way, still, a restart to the same state), the
// rules' easing, the items drawn (collectDisk's filter) and their rings; scene.js's packDisk; graph.js's leanLabel and
// diskCoreWidth cut out of its source. With the fixture (record_gl_disk_fixture.py): the items drawn and the disk's name
// candidates against the SVG renderer's at its cameras.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = files => { const context = vm.createContext({}); context.window = context; files.forEach(f => vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), context)); return context; };
const G = load(['atlas/src/gl/context.js', 'atlas/src/gl/scene.js', 'atlas/src/gl/pass.js', 'atlas/src/gl/name-styles.js', 'atlas/src/gl/names.js', 'atlas/src/gl/disk.js']);
const D = G.TauGLDisk;
const close = (a, b, eps = 1e-12) => Math.abs(a - b) <= eps;
const plain = x => JSON.parse(JSON.stringify(x));  // out of the scripts' realm, for deepEqual

// graph.js's leanLabel and diskCoreWidth, cut out of its source.
function svgParts() {
  const src = readFileSync(join(ROOT, 'atlas/src/graph.js'), 'utf8');
  const cut = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
  return vm.runInNewContext(cut('  const leanLabel = name =>', '  // The disk\'s names') + cut('  const diskCoreWidth =', '\n') + '\n;({ leanLabel, diskCoreWidth })', {});
}

test('leanLabel and the core width are graph.js\'s', () => {
  const svg = svgParts();
  for (const name of ['Nat.Prime', 'MeasureTheory.MeasureSpace.ae_le_of_ae_lt', 'a', '', 'A.B.C.D.E.F.G.H.I.J.K.L', 'Very.Long.Component.Name.ThatGoesOnAndOnAndOnForeverAndEver', 'x.y']) assert.equal(D.leanLabel(name), svg.leanLabel(name), name);
  for (const d of [{ tier: 1, importance: 3 }, { tier: 1, importance: 12 }, { tier: 1, importance: -2 }, { tier: 2, importance: 5 }, { tier: 1, importance: 0 }]) {
    const disk = G.TauGLScene.packDisk({ core: { x: 0, y: 0, r: 60 }, disk: { inner: 150, outer: 1120, sectors: [], dust: [], items: [{ id: 'i', x: 1, y: 2, theorem: false, ...d }] } });
    for (const grow of [1, 1.7, 2.2]) for (const active of [null, 'i']) {
      const gl = disk.width[0] * grow * (active === 'i' ? 1.25 : 1);
      assert.ok(close(gl, svg.diskCoreWidth({ id: 'i', ...d }, grow, active), 1e-12), JSON.stringify([d, grow, active]));
    }
  }
});

test('the tween: easeCubicOut from what was drawn to the state\'s look, ending exactly there', () => {
  assert.deepEqual({ ...D.look('open') }, { s: 1, o: 1 });
  assert.deepEqual({ ...D.look('peek') }, { s: .42, o: .75 });
  assert.deepEqual({ ...D.look('closed') }, { s: 0, o: 1 });
  const tw = D.tween({ s: 0, o: 1 }, 'open', 1000, false);
  assert.equal(tw.duration, 450);
  for (const t of [0, .1, .25, .5, .9]) {
    const a = D.at('open', tw, 1000 + t * 450);
    const e = 1 - Math.pow(1 - t, 3);
    assert.ok(close(a.s, e), t + ' ' + a.s); assert.equal(a.o, 1); assert.equal(a.done, false);
  }
  const end = D.at('open', tw, 1450);
  assert.deepEqual([end.s, end.o, end.done], [1, 1, true]);
  assert.deepEqual([D.at('open', tw, 99999).s, D.at('open', tw, 0).s], [1, 0]);
  // Peek: 250 ms to .42 and .75.
  const peek = D.tween({ s: 0, o: 1 }, 'peek', 0, false);
  assert.equal(peek.duration, 250);
  const mid = D.at('peek', peek, 125), e = 1 - Math.pow(.5, 3);
  assert.ok(close(mid.s, .42 * e) && close(mid.o, 1 - .25 * e));
});

test('an interrupted tween starts from what was drawn; still is at once; the same state restarts', () => {
  const open = D.tween({ s: 0, o: 1 }, 'open', 0, false), drawn = D.at('open', open, 200);
  const closing = D.tween(drawn, 'closed', 200, false);
  assert.equal(closing.duration, 350);
  const first = D.at('closed', closing, 200);
  assert.ok(close(first.s, drawn.s) && first.done === false);
  assert.equal(D.at('closed', closing, 550).s, 0);
  // Reduced motion, restoreState, a selection: no tween, the state's look at once.
  assert.equal(D.tween(drawn, 'open', 0, true), null);
  assert.deepEqual({ ...D.at('peek', null, 0) }, { s: .42, o: .75, done: true });
  // A setDisk to the state it is in moves from its look to its look again, for its time (the names wait that long).
  const again = D.tween({ s: 1, o: 1 }, 'open', 0, false), during = D.at('open', again, 100);
  assert.equal(during.s, 1); assert.equal(during.done, false); assert.equal(D.at('open', again, 450).done, true);
});

test('the rules\' inner end: d3\'s default easing (cubic in and out)', () => {
  const tw = { from: 150, to: 1120, start: 0, duration: 450 };
  assert.equal(D.ruleAt(150, null, 5), 150);
  assert.equal(D.ruleAt(1120, tw, 0), 150);
  assert.equal(D.ruleAt(1120, tw, 450), 1120);
  const t = .3, e = ((t * 2) ** 3) / 2;
  assert.ok(close(D.ruleAt(1120, tw, 135), 150 + 970 * e, 1e-9));
  assert.ok(close(D.ruleAt(1120, tw, 225), 150 + 970 * .5, 1e-9));
});

// A small disk: landmarks and header items round the sun.
function smallDisk() {
  const items = [];
  let seed = 3;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 400; i++) {
    const a = random() * Math.PI * 2, r = 150 + random() * 970;
    items.push({ id: 'm' + i, level: 'mathlib', name: 'A.B' + i, title: 'Item ' + i, tier: i % 7 === 0 ? 1 : 2, importance: Math.floor(random() * 10), x: Math.cos(a) * r, y: Math.sin(a) * r, theorem: i % 2 === 0 });
  }
  return { core: { x: 0, y: 0, r: 60 }, disk: { inner: 150, outer: 1120, items, dust: [{ x: 1.04, y: 2.06, cls: 0 }, { x: 5, y: 6, cls: 2 }, { x: 3, y: 4, cls: 1 }],
    sectors: [{ id: 'disk:a', sectorId: 'a', label: 'Algebra', code: 'math.RA', a0: 0, a1: 2, items: 10 }, { id: 'disk:b', sectorId: 'math.NT', label: 'Number theory', code: 'math.NT', a0: 2.1, a1: 4, items: 0 },
      { id: 'disk:c', sectorId: 'c', short: 'Top', label: 'Topology', code: 'math.GN', a0: 4.05, a1: 6.2, items: 5 }] } };
}

// collectDisk's filter, as graph.js writes it.
function svgList(u, state, k, rect, width, height, active) {
  const disk = u.disk, open = state === 'open', scale = open ? 1 : .42;
  if (state === 'closed') return [];
  const fine = open && disk.outer * k >= Math.min(width, height) * 1.05;
  const inView = d => d.x * scale + 12 / k > rect.x && d.x * scale - 12 / k < rect.x + rect.w && d.y * scale + 12 / k > rect.y && d.y * scale - 12 / k < rect.y + rect.h;
  return disk.items.filter(d => (d.tier === 1 || fine || d.id === active) && inView(d)).map(d => d.id);
}

test('packDisk: places as the SVG writes them, the ranking, the dust by class, the rules', () => {
  const u = smallDisk(), p = G.TauGLScene.packDisk(u);
  assert.equal(p.n, 400);
  assert.equal(p.px[0], +u.disk.items[0].x.toFixed(2));
  const rank = u.disk.items.slice().sort((a, b) => a.tier - b.tier || b.importance - a.importance).map(d => d.id);
  assert.deepEqual(Array.from(p.ranking, i => p.ids[i]), rank);
  assert.deepEqual(Array.from({ length: 3 }, (_, i) => p.dust[i * 6 + 4]), [0, 1, 2]);
  assert.equal(p.dust[0] + p.dust[2], 1);
  assert.deepEqual(plain(p.rules.map(r => r.major)), [true, true, true]);
  assert.ok(close(p.rules[1].angle, (2 + 2.1) / 2));
  assert.ok(close(p.rules[0].angle, (6.2 - Math.PI * 2 + 0) / 2));
  assert.deepEqual(plain(p.sectors.map(s => s.lines)), [['ALGEBRA'], ['NUMBER THEORY', 'math.NT'], ['TOP']]);
  // A tier that is not a number: no ranking (collectDisk sorts then).
  const v = smallDisk(); v.disk.items[3].tier = undefined;
  assert.equal(G.TauGLScene.packDisk(v).ranking, null);
  assert.equal(G.TauGLScene.packDisk({ core: null, disk: v.disk }), null);
});

test('the items drawn: collectDisk\'s, for the state it goes to, at many cameras', () => {
  const u = smallDisk(), p = G.TauGLScene.packDisk(u), out = new Int32Array(p.n);
  let seed = 11, compared = 0;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let n = 0; n < 600; n++) {
    const state = ['closed', 'peek', 'open'][n % 3], k = Math.exp(random() * 8 - 5), width = 300 + random() * 1200, height = 300 + random() * 800;
    const cx = (random() - .5) * 2400, cy = (random() - .5) * 2400, w = width / k, h = height / k, rect = { x: cx - w * .65, y: cy - h * .65, w: w * 1.3, h: h * 1.3 };
    const active = random() < .5 ? 'm' + Math.floor(random() * 400) : null, ai = active ? p.index.get(active) : -1;
    const r = D.list(p, { state, k, rect, width, height, active: ai }, out);
    assert.deepEqual(Array.from(out.subarray(0, r.count), i => p.ids[i]), svgList(u, state, k, rect, width, height, active), JSON.stringify({ state, k, cx, cy }));
    compared += r.count;
  }
  assert.ok(compared > 1000, 'compared ' + compared);
});

test('the rings: the active and the selected item while drawn, in the list\'s order', () => {
  const listed = Int32Array.from([5, 9, 2, 7]);
  assert.deepEqual(plain(D.rings(listed, 4, -1, -1)), []);
  assert.deepEqual(plain(D.rings(listed, 4, 2, -1).map(r => [r.at, r.item])), [[2, 2]]);
  assert.deepEqual(plain(D.rings(listed, 4, 7, 9).map(r => [r.at, r.item])), [[1, 9], [3, 7]]);
  assert.deepEqual(plain(D.rings(listed, 4, 9, 9).map(r => [r.at, r.item])), [[1, 9]]);
  assert.deepEqual(plain(D.rings(listed, 4, 3, 1).map(r => [r.at, r.item])), []);
});

// ----- the fixture (record_gl_disk_fixture.py): the SVG renderer's items and disk names at its cameras ------------------
const FIXTURE = join(ROOT, 'atlas/tests/fixtures/gl/disk.json');
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
test('the fixture is of the shape this test reads (version 1)', () => assert.equal(fixture.version, 1, 'fixture of another version: re-record with atlas/tests/record_gl_disk_fixture.py'));
test('the items drawn and the disk\'s name candidates are the SVG renderer\'s (fixture)', () => {
  const u = { core: fixture.core, disk: fixture.disk }, p = G.TauGLScene.packDisk(u), out = new Int32Array(p.n);
  const texts = [], ids = new Map(), intern = t => { let id = ids.get(t); if (id === undefined) { id = texts.length; ids.set(t, id); texts.push(t); } return id; };
  const lines = new Array(p.n), linesOf = i => lines[i] || (lines[i] = Int32Array.from(p.items[i].tier === 1 ? G.TauGLNameStyles.wrapText(p.items[i].title, 28, 2) : [D.leanLabel(p.items[i].name)], intern));
  const emptyNames = { core: null, fields: [], empty: [], areas: [], roadmaps: { labelId: [], spacing: new Float64Array(0), lines: { first: new Int32Array(0), count: new Int8Array(0), ids: new Int32Array(0) } },
    stars: { labelId: [], r: new Float64Array(0), nearest: new Float64Array(0), topFalse: new Uint8Array(0), planets: new Uint8Array(0), wide: null, narrow: null }, artefacts: { labelId: [], lines: null } };
  const pass = { areas: {}, roadmaps: {}, stars: { x: [] }, artefacts: {}, seen: new Uint8Array(0), offsets: {}, kept: { lists: { areas: [] } } };
  let candidates = 0;
  for (const c of fixture.cameras) {
    const active = c.active != null && p.index.has(c.active) ? p.index.get(c.active) : -1, selected = c.selected != null && p.index.has(c.selected) ? p.index.get(c.selected) : -1;
    const r = D.list(p, { state: c.state, k: c.k, rect: c.rect, width: c.width, height: c.height, active }, out);
    assert.deepEqual(Array.from(out.subarray(0, r.count), i => p.ids[i]), c.items, c.name + ': items');
    const st = G.TauGLNames.state(emptyNames);
    const disk = { packed: p, stamp: new Uint32Array(p.n), stamped: new Uint32Array(1), named: new Int32Array(184), labelIds: new Array(p.n), sectorLines: p.sectors.map(s => Int32Array.from(s.lines, intern)), linesOf,
      ownBase: 1, open: c.state === 'open', animating: !!c.animating, list: out, count: r.count, active, selected };
    G.TauGLNames.collect(emptyNames, pass, { roadmaps: [], stars: [], artefacts: [] }, { k: c.k, x: c.x, y: c.y, width: c.width, height: c.height, near: c.rect, chart: c.chart, T: c.T, active: c.activeId, core: null, sectors: false, framed: () => 1, disk }, st);
    const gl = [];
    for (let i = 0; i < st.count; i++) gl.push(JSON.parse(JSON.stringify(G.TauGLNames.asLabel(st, st.records[i], texts))));
    const svg = c.labels.map(l => { const o = { ...l }; delete o.row; return o; });
    assert.deepEqual(gl.map(l => l.id), svg.map(l => l.id), c.name + ': names');
    gl.forEach((l, i) => { const s = svg[i]; for (const key of ['nodeId', 'kind', 'lines', 'font', 'anchor', 'above', 'priority', 'active']) assert.deepEqual(l[key], s[key], c.name + ' ' + l.id + ' ' + key);
      if (l.kind === 'mathlib') { assert.equal(l.landmark, !!s.landmark, l.id); assert.equal(l.chosen, !!s.chosen, l.id); }
      assert.ok(close(l.x, s.x, 1e-9) && close(l.y, s.y, 1e-9), l.id);
      assert.deepEqual(l.alternatives.map(a => [a.above, a.anchor]), s.alternatives.map(a => [a.above, a.anchor]), l.id);
      // (The other spots' places as the name's own: the last digit of a sum may round apart.)
      assert.ok(l.alternatives.every((a, j) => close(a.x, s.alternatives[j].x, 1e-9) && close(a.y, s.alternatives[j].y, 1e-9)), l.id); });
    candidates += gl.length;
  }
  assert.ok(fixture.cameras.length >= 10 && candidates > 200, fixture.cameras.length + ' cameras, ' + candidates + ' candidates');
});

// ----- picking ------------------------------------------------------------------------------------------------------------
const PK = load(['atlas/src/gl/pass.js', 'atlas/src/gl/pick.js']).TauGLPick;
// A frame with the disk's items drawn (no marks), the sun at the centre; camera: k, the map's origin at (C, C) in the box.
function diskFrame({ s = 1, k = 1, sticky = false, fit = 1, links = [], items }) {
  const C = 500, n = items.length, list = Int32Array.from(items.map((d, i) => i)), where = Int32Array.from(items.map((d, i) => i + 1));
  return { camera: { x: C, y: C, k }, fit: { fit, x: 0, y: 0 }, box: [1000, 1000], coarse: false, lists: { roadmaps: [], stars: [], artefacts: [] }, flags: new Uint8Array(0), offsets: { roadmaps: 0, stars: 0, artefacts: 0 },
    roadmaps: { x: [], y: [], r: [], unmapped: [], spacing: [] }, stars: { x: [], y: [], r: [], nearest: [], progress: [] }, artefacts: { x: [], y: [] }, ids: { roadmaps: [], stars: [], artefacts: [] },
    sun: { id: 'core', x: 0, y: 0, r: 20 }, disk: true, names: [], links, live: null, sticky,
    diskItems: { list, count: n, x: Float64Array.from(items, d => d.x), y: Float64Array.from(items, d => d.y), s, ids: items.map(d => d.id), where } };
}

test('a disk item\'s hit: within 7 px of its dot at the scale drawn, the item drawn last wins, under the sun\'s hit', () => {
  const items = [{ id: 'a', x: 200, y: 0 }, { id: 'b', x: 205, y: 0 }, { id: 'c', x: 0, y: 30 }];
  const f = diskFrame({ items });
  const pick = (x, y, frame = f) => { const p = PK.at(frame, x, y); return p ? p.id + '/' + p.tier : null; };
  assert.equal(pick(500 + 205, 500), 'b/disk');
  assert.equal(pick(500 + 199, 500), 'b/disk', 'the later item wins where both reach');
  assert.equal(pick(500 + 194, 500), 'a/disk');
  assert.equal(pick(500 + 200, 507), 'a/disk', '7 px');
  assert.equal(pick(500 + 200, 507.2), null);
  assert.equal(pick(500, 530), 'core/core', 'the sun lies over an item in its hit');
  // At the peek's scale the dots are drawn at .42 of their places.
  const peek = diskFrame({ items, s: .42 });
  assert.equal(pick(500 + 78, 500, peek), 'a/disk');
  // The box's fit (under 160 px): the places scale, the hit's radius does not (a non-scaling stroke).
  const small = diskFrame({ items, fit: .5 });
  assert.equal(pick(250 + 100, 250 + 6.9, small), 'a/disk');
  assert.equal(pick(250 + 100, 250 + 7.2, small), null);
  // A large core's halo (3.4 times its width across) takes the pointer beyond 7 px (its stroke is painted).
  const big = diskFrame({ items: [{ id: 'a', x: 200, y: 0 }] });
  big.diskItems.width = Float64Array.of(2.7); big.diskItems.grow = Math.sqrt(3); big.diskItems.active = -1;
  assert.equal(pick(500 + 200, 507.9, big), 'a/disk', 'a halo of radius 7.95');
  assert.equal(pick(500 + 200, 508.0, big), null);
  assert.equal(pick(500 + 200, 507.9, { ...big, test: { diskNoHalo: true } }), null, 'a control: no halo');
  // present: an item while the frame lists it.
  const p = PK.at(f, 705, 500);
  assert.equal(PK.present(f, p), true);
  const gone = { ...f, diskItems: { ...f.diskItems, where: Int32Array.of(1, 0, 3) } };
  assert.equal(PK.present(gone, p), false);
});

test('sticky: an item over a link wins; never inside the sun\'s hit; the tiers\' order', () => {
  assert.deepEqual(plain(PK.TIERS_STICKY), ['card', 'name', 'artefact', 'planet', 'starDot', 'roadmapDot', 'live', 'diskDot', 'link', 'star', 'roadmap', 'core']);
  const items = [{ id: 'a', x: 200, y: 0 }, { id: 'c', x: 0, y: 30 }];
  // A straight link along y = 0 through the item a.
  const link = { id: 'star:0', source: 's', target: 't', c: [-400, 0, 0, 0, 400, 0], poly: [-400, 0, 400, 0], ts: [0, 1], cut: [0, 1], box: [-400, 0, 400, 0] };
  const on = diskFrame({ items, sticky: true, links: [link] }), off = diskFrame({ items, sticky: false, links: [link] });
  assert.equal(PK.at(on, 700, 500).tier, 'disk', 'sticky: the item');
  assert.equal(PK.at(off, 700, 500).tier, 'link', 'off: the link, as graph.js');
  assert.equal(PK.at(on, 500, 530).tier, 'core', 'the sun over an item in its hit');
  assert.equal(PK.at(on, 500 + 100, 500).tier, 'link');
});

test('touch adjustment: an item near a tap draws it', () => {
  const f = diskFrame({ items: [{ id: 'a', x: 200, y: 0 }] });
  const adj = PK.adjust(f, 700 + 12, 500);
  assert.ok(adj && adj.hit.id === 'a' && adj.hit.tier === 'disk', JSON.stringify(adj));
  assert.equal(PK.adjust({ ...f, test: { touchNoDisk: true } }, 712, 500), null);
});

test('stops: the disk\'s items first, in its list\'s order, then the sun and the marks', () => {
  const S = load(['atlas/src/gl/stops.js']).TauGLStops;
  const out = S.order({ disk: [{ id: 'm1', label: 'A. Mathlib theorem', box: { x: 1, y: 2, r: 1 } }, { id: 'm2', label: 'B. Mathlib definition', box: null }],
    sun: { id: 'core', label: 'Close the Mathlib disk', title: 't', expanded: 'true' }, ids: { roadmaps: ['r0'], stars: [], artefacts: [] }, lists: { roadmaps: [0], stars: [], artefacts: [] },
    textsOf: () => ({ label: 'R. Roadmap', title: 'R' }), boxOf: () => null });
  assert.deepEqual(plain(out.map(s => [s.id, s.kind, s.label])), [['m1', 'mathlib', 'A. Mathlib theorem'], ['m2', 'mathlib', 'B. Mathlib definition'], ['core', 'core', 'Close the Mathlib disk'], ['r0', 'constellation', 'R. Roadmap']]);
  const PK2 = load(['atlas/src/gl/pass.js', 'atlas/src/gl/pick.js', 'atlas/src/gl/name-styles.js']);
  assert.equal(PK2.TauGLPick.diskLabel({ title: 'primeFactors_prod', theorem: true }, PK2.TauGLNameStyles.normalizeText), 'prime Factors prod. Mathlib theorem');
});

test('sticky: an item\'s click selects it where the camera is (onPick), a second only selects again; the sun\'s click toggles the disk', () => {
  const H = load(['atlas/src/gl/hover.js']).TauGLHover, item = { id: 'mathlib:X', kind: 'mathlib', tier: 'disk', index: 3 }, sun = { id: 'core', kind: 'core', tier: 'core', index: -1 };
  assert.deepEqual(plain(H.clickAction(item, item, false)), { select: 'mathlib:X' });
  assert.equal(H.chooseAction(true, 'mathlib:X', null, true), 'pick');
  assert.equal(H.chooseAction(true, 'mathlib:X', 'mathlib:X', true), 'select', 'the selected item: onSelect (app.js: a Mathlib item only selects again)');
  assert.deepEqual(plain(H.clickAction(sun, sun, false)), { toggleDisk: true });
  // The background (inside the disk or out): the selection cleared, nothing else (the camera and the disk stay).
  assert.deepEqual(plain(H.clickAction(null, null, false)), { clear: true });
  // An item hovered, then left for nothing: unhovered; the peek's sun left: the disk closes.
  const m = H.create(), g = { hoveredId: null, diskState: 'peek', isCoarse: false };
  let w = H.move(m, g, item, 10, 10, () => true); assert.equal(w.hoveredId, 'mathlib:X');
  w = H.move(m, { ...g, hoveredId: 'mathlib:X' }, null, 40, 10, () => true); assert.equal(w.hoveredId, null);
  H.move(m, g, sun, 5, 5, () => true); w = H.move(m, g, null, 90, 90, () => true); assert.equal(w.disk, 'closed');
});

// ----- a phone's taps over the open disk (fixtures/gl/disk-taps.json: 926 taps recorded on the SVG page) ------------------
const TAPS = join(ROOT, 'atlas/tests/fixtures/gl/disk-taps.json');
const taps = JSON.parse(readFileSync(TAPS, 'utf8'));
test('the taps fixture is of the shape this test reads (version 1)', () => assert.equal(taps.version, 1, 'fixture of another version: record it again as its source note says'));
test('a phone\'s taps over the open disk land where Blink\'s touch adjustment put them on the SVG page (fixture)', () => {
  const items = taps.items, n = items.length, top = taps.top;
  const input = { camera: { x: 0, y: 0, k: 1 }, fit: { fit: 1, x: 0, y: 0 }, box: [390, 734], coarse: true, lists: { roadmaps: [], stars: [], artefacts: [] }, flags: new Uint8Array(0), offsets: { roadmaps: 0, stars: 0, artefacts: 0 },
    roadmaps: { x: [], y: [], r: [], unmapped: [], spacing: [] }, stars: { x: [], y: [], r: [], nearest: [], progress: [] }, artefacts: { x: [], y: [] }, ids: { roadmaps: [], stars: [], artefacts: [] },
    sun: { id: 'core', x: taps.sun[0], y: taps.sun[1] - top, r: taps.sun[2] / 2.1 }, disk: true, names: [], links: null, live: null,
    diskItems: { list: Int32Array.from(items.map((d, i) => i)), count: n, x: Float64Array.from(items, d => d[1]), y: Float64Array.from(items, d => d[2] - top), s: 1, ids: items.map(d => d[0]),
      where: Int32Array.from(items.map((d, i) => i + 1)), width: Float64Array.from(items, d => d[3] * 2), grow: 1, active: -1 } };
  const run = test => { let ids = 0, points = 0; for (const [tap, svg, click] of taps.taps) { const t = PK.tap({ ...input, test }, tap[0], tap[1] - top), id = t.hit ? (t.hit.tier === 'core' ? 'core' : t.hit.id) : null;
    ids += id === svg; points += !!click && t.x === click[0] && t.y + top === click[1]; } return [ids, points]; };
  assert.deepEqual(run(undefined), [taps.taps.length, taps.taps.length], 'every tap: its object and the point its click landed on');
  // Controls: each change loses taps.
  for (const test of [{ touchNoDisk: true }, { touchNearest: true }, { touchSize: 22 }]) assert.ok(run(test)[0] < taps.taps.length * .97, JSON.stringify(test));
});
