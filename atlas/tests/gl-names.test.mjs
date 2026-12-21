// The GL renderer's names in plain Node, with no GL:
//   node --test atlas/tests/gl-names.test.mjs
// The lines: name-styles.js's wrapText and normalizeText against graph.js's own, taken from its source.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (files, extra = {}) => { const context = vm.createContext({...extra}); context.window = context; files.forEach(f => vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), context)); return context; };
const {TauGLNameStyles} = load(['atlas/src/gl/name-styles.js']);

// graph.js's normalizeText, wrapLines and wrapText, cut out of its source as they are.
function svgWrap() {
  const src = readFileSync(join(ROOT, 'atlas/src/graph.js'), 'utf8');
  const cut = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
  const code = cut('  const normalizeText =', '\n') + '\n' + cut('  const wrappedTexts = new Map();', '\n  class TauGraph') + '\n;({ wrapText, normalizeText })';
  return vm.runInNewContext(code, {});
}

test('wrapText and normalizeText are graph.js\'s', () => {
  const svg = svgWrap(), gl = TauGLNameStyles;
  const texts = ['Number Theory', 'ALGEBRAIC GEOMETRY AND THE THEORY OF SCHEMES', 'linearAlgebra_moduleTheory', 'Supercalifragilisticexpialidocious and more',
    'a', '', '   ', 'x'.repeat(70), 'The Fundamental Theorem of Arithmetic, again.', 'Hölder–Brascamp–Lieb inequalities: the end-point case;',
    'Ends with a dash -', 'a b c d e f g h i j k l m n o p q r s t u v w x y z', 'Café über naïve résumé façade', 'ζ(s) and L-functions', 42, null, undefined];
  for (const text of texts) {
    assert.equal(gl.normalizeText(text), svg.normalizeText(text), String(text));
    for (const [chars, lines] of [[28, 2], [21, 2], [16, 1], [20, 2], [18, 2], [24, 2], [26, 2], [40, 3], [48, 1], [3, 2]]) {
      assert.deepEqual(Array.from(gl.wrapText(text, chars, lines)), Array.from(svg.wrapText(text, chars, lines)), `${text} ${chars}x${lines}`);
    }
  }
});

test('the style table: a row for every kind, rows by flags', () => {
  const {ROWS, ROW, rowOf} = TauGLNameStyles;
  for (const kind of ['core', 'field', 'galaxy', 'emptysector', 'disksector', 'constellation', 'star', 'artefact', 'mathlib', 'planet', 'card', 'moon', 'ring']) assert.ok(rowOf(kind, false, false, 1) >= 0, kind);
  assert.equal(ROWS[rowOf('galaxy', true)].name, 'galaxyField');
  assert.equal(ROWS[rowOf('mathlib', false, true)].name, 'mathlibLandmark');
  assert.equal(ROWS[rowOf('card', false, false, 0)].name, 'cardHead');
  assert.equal(ROWS[ROW.ring].opacity, .75);
  assert.equal(TauGLNameStyles.font(ROW.artefact, 10), "italic 500 10px " + TauGLNameStyles.FAMILY);
});

// ----- the fixture (record_gl_names_fixture.py): the SVG renderer's names at each camera -------------------------------
const FIXTURE = join(ROOT, 'atlas/tests/fixtures/gl/names.json');
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
test('the fixture is of the shape this test reads (version 1)', () => assert.equal(fixture.version, 1, 'fixture of another version: re-record with atlas/tests/record_gl_names_fixture.py'));
// The GL scripts the names read, in a context of their own (as the page loads them).
const G = load(['atlas/src/gl/context.js', 'atlas/src/gl/scene.js', 'atlas/src/gl/pass.js', 'atlas/src/gl/name-styles.js', 'atlas/src/gl/names.js']);

// The recorded universe as the page has it (byId), its marks laid out and its names packed as the GL renderer does.
function world(f) {
  const u = {...f.universe, byId: new Map()};
  [u.fields, u.galaxies, u.constellations, u.stars, u.artefacts].forEach(list => (list || []).forEach(o => u.byId.set(o.id, o)));
  const marks = G.TauGLScene.layoutMarks(u), texts = [], ids = new Map();
  const intern = text => { let id = ids.get(text); if (id === undefined) { id = texts.length; ids.set(text, id); texts.push(text); } return id; };
  return {u, marks, names: G.TauGLScene.packNames(u, marks, intern), texts};
}
// The frame's pass and candidates at a recorded camera; st carried from the camera before on the same page.
function collectAt(w, camera, st) {
  const t = camera.transform, k = t.k, flags = new Uint8Array(w.marks.pass.total * 2);
  G.TauGLPass.run(w.marks.pass, {rect: camera.rect, k, resolve: camera.T.resolve}, flags);
  const W = camera.width, H = camera.height, rect = m => ({x: -t.x / k - W / k * m, y: -t.y / k - H / k * m, w: W / k * (1 + 2 * m), h: H / k * (1 + 2 * m)});
  const view = {k, x: t.x, y: t.y, width: W, height: H, near: rect(.15), chart: rect(0), T: camera.T, active: camera.active, core: w.u.core, sectors: w.u.layout === 'sectors', framed: i => camera.framed[i]};
  return G.TauGLNames.collect(w.names, w.marks.pass, w.marks, view, st);
}
// A candidate in a form both renderers' can be compared in (numbers as they are: compared to 1e-9 below).
const KINDS_NOW = new Set(['core', 'field', 'emptysector', 'galaxy', 'constellation', 'artefact', 'star']);
const spotOf = s => ({x: s.x, y: s.y, above: !!s.above, anchor: s.anchor ?? null, edge: s.edge ?? null});
const plain = l => ({id: l.id, nodeId: l.nodeId, kind: l.kind, lines: [...l.lines], font: l.font, priority: l.priority, active: !!l.active, anchor: l.anchor, above: !!l.above,
  field: l.kind === 'galaxy' ? !!l.field : null, sector: l.kind === 'galaxy' || l.kind === 'field' ? !!l.sector : null, own: spotOf({...l, edge: l.edge}), alternatives: (l.alternatives || []).map(spotOf)});
function near(a, b, path) {
  if (typeof a === 'number' && typeof b === 'number') { assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)), `${path}: ${a} against ${b}`); return; }
  if (a && typeof a === 'object') { assert.equal(typeof b, 'object', path); assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), path); for (const key of Object.keys(a)) near(a[key], b[key], path + '.' + key); return; }
  assert.equal(a, b, path);
}
// graph.js's order: priority descending, then the order collected (its sort is stable).
const ranked = list => list.map((l, i) => [l, i]).sort((a, b) => b[0].priority - a[0].priority || a[1] - b[1]).map(([l]) => l.id);

if (fixture) {
  // Each page's cameras in the order recorded, with the state carried over as on that page.
  const pages = [];
  for (const camera of fixture.cameras) {
    const key = camera.width + 'x' + camera.height;
    if (!pages.length || pages[pages.length - 1].key !== key) pages.push({key, cameras: []});
    pages[pages.length - 1].cameras.push(camera);
  }
  for (const page of pages) {
    const w = world(fixture);
    let st = G.TauGLNames.state(w.names);
    for (const camera of page.cameras) {
      test(`collect gives the SVG renderer's candidates: ${camera.name}`, () => {
        collectAt(w, camera, st);
        const gl = [], svg = camera.labels.filter(l => KINDS_NOW.has(l.kind));
        for (let i = 0; i < st.count; i++) gl.push(G.TauGLNames.asLabel(st, st.records[i], w.texts));
        assert.ok(svg.length > 0);
        assert.deepEqual(gl.map(l => l.id), svg.map(l => l.id), 'the same names in the same order');
        gl.forEach((l, i) => near(plain(l), plain(svg[i]), l.id));
        assert.deepEqual(ranked(gl), ranked(svg), 'placement order');
        // The flags written this frame (the fields', and those of the areas, roadmaps and layers in view).
        const f = camera.flags, lists = w.marks.pass.kept.lists;
        f.labelVisible.forEach((v, i) => assert.equal(!!st.labelVisible[i], !!v, 'labelVisible ' + i));
        const area = new Map(fixture.universe.galaxies.map((g, i) => [g.id, i]));
        lists.areas.forEach(g => assert.equal(!!st.headingVisible[g], !!f.headingVisible[g], 'headingVisible ' + fixture.universe.galaxies[g].id));
        const roadmapAt = new Map(fixture.universe.constellations.map((c, i) => [c.id, i]));
        lists.roadmaps.forEach(c => assert.equal(!!st.nameVisible[c], !!f.nameVisible[roadmapAt.get(w.marks.roadmaps[c].id)], 'nameVisible ' + w.marks.roadmaps[c].id));
        // The layers named this frame (the SVG's nameVisible on its stars, recorded as the ids of those named).
        const named = new Set(camera.starNamed);
        lists.stars.forEach(s => assert.equal(!!st.starNameVisible[s], named.has(w.marks.stars[s].id), 'starNameVisible ' + w.marks.stars[s].id));
        assert.ok(area.size > 0);
        // Each record's own solid (the recorded cameras never put a name over its own mark, so placing does not tell).
        const nStars = w.marks.pass.stars.x.length;
        for (let i = 0; i < st.count; i++) { const r = st.records[i]; assert.equal(r.own, r.kind === 'core' ? 0 : r.kind === 'star' ? 1 + r.node : r.kind === 'constellation' ? 1 + nStars + r.node : -1, 'own ' + r.id); }
        // collect's own records placed (own, area and members as collect sets them) give the SVG's placement.
        const widths = camera.widths, texts = w.texts;
        const widthOf = r => Math.max(...r.lines.map(line => widths[r.font + 'n|' + texts[line]] ?? texts[line].length * r.font * .62));
        const t = camera.transform, out = G.TauGLNames.place(st, {k: t.k, x: t.x, y: t.y, width: camera.width, height: camera.height, names: w.names, pass: w.marks.pass, overlays: camera.overlays, widthOf, holding: false}, null, G.TauGLNames.placer());
        samePlacement(camera, st, out);
      });
    }
  }
  // Papers: the recorder frames the roadmap with most papers when there is one; the data so far homes none (neither
  // renderer names a paper), so their path is covered only once papers appear.
  test('the cameras name layers (their path is covered), and papers where the data has any', () => {
    const kinds = new Set(fixture.cameras.flatMap(c => c.labels.map(l => l.kind)));
    assert.ok(kinds.has('star'), [...kinds].join());
    assert.equal(kinds.has('artefact'), (fixture.universe.artefacts || []).length > 0 && fixture.cameras.some(c => c.name === 'papers'), [...kinds].join());
    assert.ok(fixture.cameras.some(c => c.starNamed.length > 0));
  });
}

// ----- the solver (names.js, place) on the SVG's own candidates and widths -------------------------------------------
const SIDE = {left: 0, right: 1, top: 2, bottom: 3};
const ANCHORS = {start: 0, middle: 1, end: 2};
// The SVG's candidates as collect's records (st), in their collection order, with SVG's line strings kept for widths.
function fromLabels(w, labels) {
  const st = {records: [], spots: new Float64Array(5 * 4096), count: 0, spotCount: 0};
  const starAt = new Map(w.marks.stars.map((s, i) => [s.id, i])), roadmapAt = new Map(w.marks.roadmaps.map((c, i) => [c.id, i])), areaAt = new Map(w.u.galaxies.map((g, i) => [g.id, i]));
  const nStars = w.marks.stars.length;
  const put = s => { const o = st.spotCount++ * 5; st.spots[o] = s.x; st.spots[o + 1] = s.y; st.spots[o + 2] = s.above ? 1 : 0; st.spots[o + 3] = s.anchor === undefined ? -1 : ANCHORS[s.anchor];
    st.spots[o + 4] = s.edge === undefined ? -1 : SIDE[s.edge.replace(/\d+$/, '')] * 5 + +s.edge.match(/\d+$/)[0]; };
  labels.forEach((l, i) => {
    const r = {order: i, kind: l.kind, id: l.id, nodeId: l.nodeId, font: l.font, priority: l.priority, active: !!l.active, field: !!l.field, sector: !!l.sector, lines: l.lines,
      x: l.x, y: l.y, anchor: ANCHORS[l.anchor], above: !!l.above, spot: st.spotCount, spots: 1 + (l.alternatives || []).length, follows: -1, chosen: l.chosen || 0, landmark: !!l.landmark,
      own: l.kind === 'core' ? 0 : l.kind === 'star' ? 1 + starAt.get(l.nodeId) : l.kind === 'constellation' ? 1 + nStars + roadmapAt.get(l.nodeId) : -1,
      area: l.kind === 'galaxy' ? areaAt.get(l.nodeId) : -1, members: l.members ? new Set(l.members.map(id => areaAt.get(id))) : null};
    put({x: l.x, y: l.y, above: l.above, anchor: l.anchor, edge: l.edge});
    (l.alternatives || []).forEach(put);
    st.records.push(r); st.count++;
  });
  return st;
}
function solveAt(w, camera, memory, holding) {
  const t = camera.transform, flags = new Uint8Array(w.marks.pass.total * 2);
  G.TauGLPass.run(w.marks.pass, {rect: camera.rect, k: t.k, resolve: camera.T.resolve}, flags);
  const st = fromLabels(w, camera.labels), widths = camera.widths;
  const widthOf = r => Math.max(...r.lines.map(line => widths[r.font + 'n|' + line] ?? line.length * r.font * .62));
  const out = G.TauGLNames.place(st, {k: t.k, x: t.x, y: t.y, width: camera.width, height: camera.height, names: w.names, pass: w.marks.pass, overlays: camera.overlays, widthOf, holding}, memory, G.TauGLNames.placer());
  return {st, out};
}
function samePlacement(camera, st, out) {
  const ANCHOR = ['start', 'middle', 'end'];
  // Recorded after renderLabels sorted its list in place: matched by id.
  const at = new Map(st.records.slice(0, st.count).map((r, i) => [r.id, i]));
  assert.equal(camera.placed.length, st.count);
  camera.placed.forEach(p => {
    const i = at.get(p.id);
    assert.ok(i !== undefined, p.id);
    assert.equal(!!out.shown[i], p.shown, p.id + ' shown');
    assert.equal(!!out.fallback[i], p.fallback, p.id + ' fallback');
    if (!p.shown) return;
    near(Array.from(out.box.subarray(i * 4, i * 4 + 4)), [p.box.x, p.box.y, p.box.w, p.box.h], p.id + ' box');
    near([out.x[i], out.y[i]], [p.x, p.y], p.id + ' at');
    assert.equal(ANCHOR[out.anchor[i]], p.anchor, p.id + ' anchor'); assert.equal(!!out.above[i], p.above, p.id + ' above');
  });
}
const memoryOf = m => m && {k: m.k, width: m.width, height: m.height, spots: new Map(m.spots)};
if (fixture) {
  const w = world(fixture);
  for (const camera of fixture.cameras) {
    test(`place gives the SVG renderer's placement: ${camera.name}`, () => {
      const {st, out} = solveAt(w, camera, null, false);
      samePlacement(camera, st, out);
    });
  }
  test('the camera with a fallback name, and its drag', () => {
    assert.ok(fixture.drag, 'some camera has a fallback name');
    let chained = null;
    fixture.drag.frames.forEach((frame, index) => {
      const {st, out} = solveAt(w, frame, memoryOf(frame.before), true);
      samePlacement(frame, st, out);
      assert.deepEqual([...out.memory.spots].map(([id, v]) => [id, {...v}]), frame.memory.spots, 'memory after frame ' + index);
      if (chained) assert.deepEqual([...chained.spots].map(([id, v]) => [id, {...v}]), frame.before.spots, 'the memory carried from the frame before');
      chained = out.memory;
      assert.equal(out.heldUsed, true);
    });
  });
  // Live names (graph-gl.js, liveNames): every solve holds, at rest as during a drag, so a solve at rest after the
  // release (or one a hover or the page's controls start) must place the names as the last frame of the drag did: a solve
  // that holds is a fixed point at its camera, given its own memory. And with no memory (a camera set without a gesture,
  // a new scale) it is the fresh choice.
  test('live names: a solve holding its own memory at the same camera changes nothing (the release, a solve at rest)', () => {
    // The names shown (a hidden name's box is drawn nowhere), in drawing order.
    const view = out => out.order.filter(i => out.shown[i]).map(i => [i, out.fallback[i], ...out.box.subarray(i * 4, i * 4 + 4), out.x[i], out.y[i], out.anchor[i], out.above[i]]);
    for (const camera of fixture.cameras) {
      const fresh = solveAt(w, camera, null, true).out, again = solveAt(w, camera, fresh.memory, true).out;
      assert.deepEqual(view(fresh), view(solveAt(w, camera, null, false).out), camera.name + ': no memory, the fresh choice');
      assert.deepEqual(view(again), view(fresh), camera.name + ': again with its own memory');
    }
    let chained = memoryOf(fixture.drag.frames[0].before), held = 0;
    fixture.drag.frames.forEach((frame, index) => {
      const during = solveAt(w, frame, chained, true).out, rest = solveAt(w, frame, during.memory, true).out;
      assert.deepEqual(view(rest), view(during), 'frame ' + index + ': the solve after it at the same camera');
      held += during.memory.spots.size;
      chained = during.memory;
    });
    assert.ok(held > 0, 'the drag holds a fallback name');
  });
}

test('hitAt: the last box taking the pointer that holds the point', () => {
  const hits = [{x: 0, y: 0, w: 10, h: 10, id: 'a', takesPointer: true}, {x: 5, y: 5, w: 10, h: 10, id: 'b', takesPointer: false}, {x: 8, y: 8, w: 4, h: 4, id: 'c', takesPointer: true}];
  assert.equal(G.TauGLNames.hitAt(hits, 2, 2).id, 'a');
  assert.equal(G.TauGLNames.hitAt(hits, 9, 9).id, 'c');
  assert.equal(G.TauGLNames.hitAt(hits, 13, 13), null, 'b takes no pointer');
  assert.equal(G.TauGLNames.hitAt(hits, 20, 20), null);
  assert.equal(G.TauGLNames.hitAt([], 0, 0), null);
  // The stroke band: half a chart px round each box, times the box's fit.
  assert.equal(G.TauGLNames.hitAt(hits, -.4, 5), null, 'no band by default');
  assert.equal(G.TauGLNames.hitAt(hits, -.4, 5, .5).id, 'a');
  assert.equal(G.TauGLNames.hitAt(hits, -.6, 5, .5), null);
  assert.equal(G.TauGLNames.hitAt(hits, 12.45, 12.45, .5).id, 'c');
  assert.equal(G.TauGLNames.hitAt(hits, 12.55, 12.45, .5), null);
});

// ----- the hold rules on hand-made candidates (names.js, place: placeNames, holdFallbacks, searchFallbacks) -----------
// A 300 × 300 chart at scale 1, no areas, no layers: sector names (kind galaxy) 40 px wide (48 with padding), one line
// of 10 px (16 high), anchored at the middle below their point; roadmap points (solids, 3.9 px) where asked.
function handMade(labels, points = []) {
  const n = points.length, names = {areas: [], stars: {r: new Float64Array(0)}, core: null};
  const pass = {kept: {lists: {areas: [], stars: [], roadmaps: points.map((p, i) => i)}}, seen: new Uint8Array(n + 1), offsets: {roadmaps: 0},
    stars: {x: new Float64Array(0), y: new Float64Array(0)}, roadmaps: {x: Float64Array.from(points, p => p[0]), y: Float64Array.from(points, p => p[1]), r: new Float64Array(n).fill(1)}};
  const st = {records: [], spots: new Float64Array(5 * 64), count: 0, spotCount: 0};
  labels.forEach((l, i) => {
    st.records.push({order: i, kind: 'galaxy', id: l.id, nodeId: l.id, font: 10, priority: l.priority ?? 10 - i, active: false, field: false, sector: l.sector ?? true, lines: [0],
      x: l.spots[0][0], y: l.spots[0][1], anchor: 1, above: false, spot: st.spotCount, spots: l.spots.length, follows: -1, chosen: 0, landmark: false, own: -1, area: -1, members: null});
    l.spots.forEach(([x, y]) => { const o = st.spotCount++ * 5; st.spots.set([x, y, 0, 1, -1], o); });
    st.count++;
  });
  return {st, names, pass};
}
const keyOf = (x, y) => `${x},${y},middle,false`;
function placeMade(labels, points, {rooms = 3, memory = null, width} = {}) {
  const {st, names, pass} = handMade(labels, points);
  const out = G.TauGLNames.place(st, {k: 1, x: 0, y: 0, width: 300, height: 300, names, pass, overlays: [], widthOf: r => width ?? 40, holding: !!memory, rooms},
    memory && {k: 1, width: 300, height: 300, spots: new Map(memory)}, G.TauGLNames.placer());
  const by = id => st.records.findIndex(r => r.id === id);
  return {out, shown: id => !!out.shown[by(id)], fallback: id => !!out.fallback[by(id)], at: id => [out.x[by(id)], out.y[by(id)]], held: id => out.memory.spots.get(id)};
}

test('nearName: names 2 px apart in x or 1 px in y both show; closer, the second does not', () => {
  // a's box: x 76-124, y 90-106 (point 100, 100). b's 48 px box starts 2 px (1.5 px) to the right of a's.
  assert.ok(placeMade([{id: 'a', spots: [[100, 100]]}, {id: 'b', spots: [[150, 100]], sector: false}]).shown('b'), '2 px in x');
  assert.ok(!placeMade([{id: 'a', spots: [[100, 100]]}, {id: 'b', spots: [[149.5, 100]], sector: false}]).shown('b'), '1.5 px in x');
  // b's box starts 1 px (0.5 px) below a's.
  assert.ok(placeMade([{id: 'a', spots: [[100, 100]]}, {id: 'b', spots: [[100, 117]], sector: false}]).shown('b'), '1 px in y');
  assert.ok(!placeMade([{id: 'a', spots: [[100, 100]]}, {id: 'b', spots: [[100, 116.5]], sector: false}]).shown('b'), '0.5 px in y');
});

test('hold: a held spot with points under it is kept only while there is room', () => {
  // s's own spot under two points; its alternative clear. Held at the own spot with 2 points (memory), room left: kept.
  const spots = [[100, 100], [200, 200]], points = [[95, 98], [105, 98]];
  const kept = placeMade([{id: 's', spots}], points, {rooms: 1, memory: [['s', {key: keyOf(100, 100), points: 2}]]});
  assert.deepEqual(kept.at('s'), [100, 100]); assert.ok(kept.fallback('s')); assert.equal(kept.held('s').points, 2, 'the points when first held');
  // No room: the held spot over points is let go; the name searches again and takes the clear spot.
  const moved = placeMade([{id: 's', spots}], points, {rooms: 0, memory: [['s', {key: keyOf(100, 100), points: 2}]]});
  assert.deepEqual(moved.at('s'), [200, 200]); assert.ok(!moved.fallback('s'));
  // Held clear (0 points) and still clear, no room: kept, though another clear spot comes first.
  const first = [[100, 100], [200, 200], [150, 250]];
  const still = placeMade([{id: 's', spots: first}], [[95, 98]], {rooms: 0, memory: [['s', {key: keyOf(200, 200), points: 0}]]});
  assert.deepEqual(still.at('s'), [200, 200]);
  // Held clear at 2 points before (room 0): not taken even with no points under it now; the search takes the first clear spot.
  const firstClear = placeMade([{id: 's', spots: [[100, 100], [150, 250], [200, 200]]}], [[95, 98]], {rooms: 0, memory: [['s', {key: keyOf(200, 200), points: 2}]]});
  assert.deepEqual(firstClear.at('s'), [150, 250]);
  // Held clear (0 points), a point under it now, no room: not kept over the point; the search takes the clear spot.
  const covered = placeMade([{id: 's', spots: [[100, 100], [200, 200]]}], [[95, 98]], {rooms: 0, memory: [['s', {key: keyOf(100, 100), points: 0}]]});
  assert.deepEqual(covered.at('s'), [200, 200]); assert.ok(!covered.fallback('s'));
});

test('hold: a held name whose spot was lost may take a clear spot with no room; an unheld one may not', () => {
  const spots = [[100, 100], [200, 200]], points = [[95, 98]];
  // Held at a spot it no longer has (the key matches none of its spots), its own spot under a point, no room.
  const lost = placeMade([{id: 's', spots}], points, {rooms: 0, memory: [['s', {key: 'edge:left0', points: 1}]]});
  assert.ok(lost.shown('s'), 'held and lost, no room: a clear spot'); assert.deepEqual(lost.at('s'), [200, 200]); assert.ok(!lost.fallback('s'));
  // Not held, both spots blocked by a name of higher priority, no room: not shown.
  const blocked = placeMade([{id: 'a', spots: [[100, 100]], sector: false}, {id: 's', spots: [[100, 100], [100, 104]]}], [], {rooms: 0});
  assert.ok(!blocked.shown('s'));
  // Not held, its own spot under a point, its alternative clear, no room: placeNames takes the clear alternative.
  assert.deepEqual(placeMade([{id: 's', spots}], points, {rooms: 0}).at('s'), [200, 200]);
  // Not held, every spot under points, no room: not shown (a fallback needs room).
  assert.ok(!placeMade([{id: 's', spots}], [[95, 98], [195, 198]], {rooms: 0}).shown('s'));
});

test('hold: a held spot is let go when points under it reach twice its first count and five more', () => {
  const spots = [[100, 100], [200, 200]];
  // Held at 1 point; 7 points under it now (the limit, 1·2 + 5): let go, the search takes the spot under fewer (2).
  const seven = Array.from({length: 7}, (_, i) => [80 + i * 6, 98]), two = [[195, 198], [205, 198]];
  const over = placeMade([{id: 's', spots}], [...seven, ...two], {rooms: 1, memory: [['s', {key: keyOf(100, 100), points: 1}]]});
  assert.deepEqual(over.at('s'), [200, 200]); assert.equal(over.held('s').points, 2);
  // 6 points: under the limit, kept.
  const six = placeMade([{id: 's', spots}], [...seven.slice(0, 6), ...two], {rooms: 1, memory: [['s', {key: keyOf(100, 100), points: 1}]]});
  assert.deepEqual(six.at('s'), [100, 100]); assert.equal(six.held('s').points, 1);
});
