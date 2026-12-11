// The GL renderer's names (DESIGN-V2-G2B.md 7.3) in plain Node, with no GL:
//   node --test atlas/tests/gl-names.test.mjs
// The lines: name-styles.js's wrapText and normalizeText against graph.js's own, taken from its source.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {existsSync} from 'node:fs';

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
const fixture = existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, 'utf8')) : null;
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
        assert.ok(area.size > 0);
      });
    }
  }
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
}

test('hitAt: the last box taking the pointer that holds the point', () => {
  const hits = [{x: 0, y: 0, w: 10, h: 10, id: 'a', takesPointer: true}, {x: 5, y: 5, w: 10, h: 10, id: 'b', takesPointer: false}, {x: 8, y: 8, w: 4, h: 4, id: 'c', takesPointer: true}];
  assert.equal(G.TauGLNames.hitAt(hits, 2, 2).id, 'a');
  assert.equal(G.TauGLNames.hitAt(hits, 9, 9).id, 'c');
  assert.equal(G.TauGLNames.hitAt(hits, 13, 13), null, 'b takes no pointer');
  assert.equal(G.TauGLNames.hitAt(hits, 20, 20), null);
  assert.equal(G.TauGLNames.hitAt([], 0, 0), null);
});
