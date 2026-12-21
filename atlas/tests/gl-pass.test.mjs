// The GL renderer's per-frame pass (atlas/src/gl/pass.js) replayed in plain Node, with no GL:
//   node --test atlas/tests/gl-pass.test.mjs
// The fixture (atlas/tests/fixtures/gl/pass.json) holds the pass's inputs as the GL scene packs them and, at six
// cameras, what the SVG renderer's collectScene drew there; record_gl_pass_fixture.py records it from the SVG page.
// At every camera the pass must draw the same areas, roadmaps, resolved roadmaps, layers and papers, in the same order.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const window = {};
vm.runInNewContext(readFileSync(join(ROOT, 'atlas/src/gl/pass.js'), 'utf8'), {window});
const {run, SHOWN, RESOLVED, EDGE} = window.TauGLPass;
const fixture = JSON.parse(readFileSync(join(ROOT, 'atlas/tests/fixtures/gl/pass.json'), 'utf8'));
test('the fixture is of the shape this test reads (version 1)', () => assert.equal(fixture.version, 1, 'fixture of another version: re-record with atlas/tests/record_gl_pass_fixture.py'));

// The fixture's lists as the typed arrays scene.js's layoutMarks makes.
function inputs(f) {
  const f64 = a => Float64Array.from(a), i32 = a => Int32Array.from(a);
  const R = f.roadmaps.ids.length, S = f.stars.ids.length, A = f.artefacts.ids.length;
  return {
    areas: {x: f64(f.areas.x), y: f64(f.areas.y), reach: f64(f.areas.reach), first: i32(f.areas.first), count: i32(f.areas.count)},
    roadmaps: {x: f64(f.roadmaps.x), y: f64(f.roadmaps.y), r: f64(f.roadmaps.r), unmapped: Uint8Array.from(f.roadmaps.unmapped),
      starFirst: i32(f.roadmaps.starFirst), starCount: i32(f.roadmaps.starCount), artFirst: i32(f.roadmaps.artFirst), artCount: i32(f.roadmaps.artCount)},
    stars: {x: f64(f.stars.x), y: f64(f.stars.y), room: f64(f.stars.room)},
    artefacts: {x: f64(f.artefacts.x), y: f64(f.artefacts.y)},
    offsets: {roadmaps: 0, stars: R, artefacts: R + S}, total: R + S + A
  };
}

const f = fixture.inputs, pass = inputs(f), flags = new Uint8Array(pass.total * 2);
const ids = {areas: f.areas.ids, roadmaps: f.roadmaps.ids, resolved: f.roadmaps.ids, stars: f.stars.ids, artefacts: f.artefacts.ids};

for (const camera of fixture.cameras) {
  test(`the pass draws what the SVG renderer drew: ${camera.name}`, () => {
    const {lists} = run(pass, {rect: camera.rect, k: camera.k, resolve: fixture.resolve}, flags);
    for (const key of ['areas', 'roadmaps', 'resolved', 'stars', 'artefacts']) {
      // (Array.from: an array of this realm; the pass runs in a context of its own.)
      assert.deepEqual(Array.from(lists[key], i => ids[key][i]), camera[key], `${camera.name}: ${key}`);
    }
    // The flags say the same: each roadmap shown (and resolved), each layer and paper shown, and nothing else.
    const shown = new Set(lists.roadmaps), resolved = new Set(lists.resolved), stars = new Set(lists.stars), papers = new Set(lists.artefacts);
    for (let c = 0; c < f.roadmaps.ids.length; c++) assert.equal(flags[c * 2], shown.has(c) ? SHOWN | (resolved.has(c) ? RESOLVED : 0) : 0);
    for (let s = 0; s < f.stars.ids.length; s++) assert.equal(flags[(pass.offsets.stars + s) * 2], stars.has(s) ? SHOWN : 0);
    for (let a = 0; a < f.artefacts.ids.length; a++) assert.equal(flags[(pass.offsets.artefacts + a) * 2], papers.has(a) ? SHOWN : 0);
  });
}

test('the fixture covers the resolve threshold and deep zoom', () => {
  const by = Object.fromEntries(fixture.cameras.map(c => [c.name, c]));
  assert.equal(by['under the resolve threshold'].resolved.includes(fixture.subject), false);
  assert.equal(by['over the resolve threshold'].resolved.includes(fixture.subject), true);
  assert.ok(by['over the resolve threshold'].resolved.length > 0 && by['scale 900 on a layer'].stars.length > 0);
});

// The beacons within reach of the canvas's edge (view.inner: the canvas less that reach) are flagged EDGE and drawn as
// quads, with the resolved roadmaps; the others stay points. The same lists as without it.
test('edge beacons: flagged and among the quads, the lists unchanged', () => {
  const camera = fixture.cameras.find(c => c.name === 'over the resolve threshold'), r = camera.rect;
  const inner = {x0: r.x + r.w * .3, y0: r.y + r.h * .3, x1: r.x + r.w * .7, y1: r.y + r.h * .7};
  const {lists, runs} = run(pass, {rect: r, k: camera.k, resolve: fixture.resolve, inner}, flags);
  assert.deepEqual(Array.from(lists.roadmaps, i => ids.roadmaps[i]), camera.roadmaps);
  const resolved = new Set(lists.resolved), edge = new Set(lists.edge), quads = new Set();
  for (let i = 0; i < runs.quads.length; i += 2) for (let c = runs.quads[i]; c < runs.quads[i] + runs.quads[i + 1]; c++) quads.add(c);
  assert.ok(edge.size > 0 && edge.size < lists.roadmaps.length - resolved.size);
  for (const c of lists.roadmaps) {
    const x = pass.roadmaps.x[c], y = pass.roadmaps.y[c], outside = !(x > inner.x0 && x < inner.x1 && y > inner.y0 && y < inner.y1);
    assert.equal(edge.has(c), !resolved.has(c) && outside);
    assert.equal(quads.has(c), resolved.has(c) || edge.has(c));
    assert.equal(flags[c * 2], SHOWN | (resolved.has(c) ? RESOLVED : 0) | (edge.has(c) ? EDGE : 0));
  }
});

// The runs cut at the active mark, its ring drawn between; every instance once, in order.
test('split: runs cut at an instance keep every instance once, in order', () => {
  const {split} = window.TauGLPass, expand = runs => { const out = []; for (let i = 0; i < runs.length; i += 2) for (let j = 0; j < runs[i + 1]; j++) out.push(runs[i] + j); return out; };
  const runs = [0, 3, 5, 4, 12, 1, 20, 6];
  for (let at = -1; at < 28; at++) {
    const [before, after] = split(runs, at), b = expand(before), a = expand(after);
    assert.deepEqual([...b, ...a], expand(runs), `at ${at}`);
    assert.ok(b.every(i => i <= at) && a.every(i => i > at), `at ${at}`);
  }
});

// debugState's resolved flags (pass.resolved): graph.js writes c.resolved onto each roadmap collectScene culls in, and a
// roadmap out of the cull keeps its last value (false if never in). A travel from the overview to a roadmap and out to
// an area, replayed with the SVG page's own lists: after the travel the roadmaps out of view stay false in SVG, though
// their radius on screen is over the threshold (debugState once said r * k >= 18 for every roadmap: the equivalence checker's failures).
test('resolved flags as graph.js leaves them on the universe: kept for roadmaps out of the cull', () => {
  const fresh = inputs(f), bytes = new Uint8Array(fresh.total * 2), R = f.roadmaps.ids.length, index = new Map(f.roadmaps.ids.map((id, i) => [id, i]));
  const svg = new Uint8Array(R);
  let formulaDiffers = false;
  for (const name of ['overview', 'roadmap', 'area', 'over the resolve threshold', 'scale 900 on a layer', 'overview']) {
    const camera = fixture.cameras.find(c => c.name === name), resolved = new Set(camera.resolved);
    camera.roadmaps.forEach(id => { svg[index.get(id)] = resolved.has(id) ? 1 : 0; });
    run(fresh, {rect: camera.rect, k: camera.k, resolve: fixture.resolve}, bytes);
    assert.deepEqual(Array.from(fresh.resolved), Array.from(svg), `after ${name}`);
    for (let c = 0; c < R; c++) if ((fresh.roadmaps.r[c] * camera.k >= fixture.resolve && !fresh.roadmaps.unmapped[c]) !== !!svg[c]) formulaDiffers = true;
  }
  assert.ok(formulaDiffers, 'the replay reaches a camera where r * k >= 18 is not what graph.js leaves');
});
