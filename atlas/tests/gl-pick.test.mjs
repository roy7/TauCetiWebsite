// The GL renderer's picking in plain Node, with no GL:
//   node --test atlas/tests/gl-pick.test.mjs
// pick.js's hit radii against graph.js's own formulas (cut out of its source), its tiers and order on made-up frames,
// and (with the fixture record_gl_pick_fixture.py writes) TauGLPick.at against the SVG page's pick at recorded points.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = files => { const context = vm.createContext({}); context.window = context; files.forEach(f => vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), context)); return context; };
const G = load(['atlas/src/gl/pass.js', 'atlas/src/gl/pick.js', 'atlas/src/gl/name-styles.js', 'atlas/src/gl/names.js', 'atlas/src/gl/links.js']);
const P = G.TauGLPick;

// graph.js's own radii (its top-level formulas), as text.
function svgFormulas() {
  const src = readFileSync(join(ROOT, 'atlas/src/graph.js'), 'utf8');
  const names = ['roadmapHitR', 'roadmapBeaconR', 'roadmapBeaconWidth', 'roadmapPointR', 'starHitR', 'starDotR'];
  const line = start => { const a = src.indexOf(start); assert.ok(a >= 0, start); return src.slice(a, src.indexOf('\n', a)); };
  return vm.runInNewContext(names.map(name => line(`  const ${name} =`)).join('\n') + `\n;({ ${names.join(', ')} })`, {});
}

// A seeded random source (mulberry32), so that a failure can be replayed.
function random(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('hit radii: pick.js equals graph.js on 10,000 random inputs', () => {
  const svg = svgFormulas(), rnd = random(20261211);
  for (let i = 0; i < 10000; i++) {
    const r = Math.exp(rnd() * 8 - 4), k = Math.exp(rnd() * 11 - 4.2), coarse = rnd() < .5, resolved = rnd() < .5, unmapped = rnd() < .3;
    const spacing = rnd() < .2 ? 0 : Math.exp(rnd() * 8 - 3), nearest = rnd() < .2 ? 0 : Math.exp(rnd() * 8 - 4);
    const d = {r, resolved, unmapped, spacing: spacing || undefined, nearest: nearest || undefined};
    assert.equal(P.roadmapHitR(r, spacing, resolved, k, coarse), svg.roadmapHitR(d, k, coarse), JSON.stringify({d, k, coarse}));
    assert.equal(P.roadmapBeaconR(r, unmapped, resolved, k), svg.roadmapBeaconR(d, k), JSON.stringify({d, k}));
    assert.equal(P.starHitR(r, nearest, k, coarse), svg.starHitR(d, k, coarse), JSON.stringify({d, k, coarse}));
    assert.equal(P.starDotR(r, nearest, k, coarse), svg.starDotR(d, k, coarse), JSON.stringify({d, k, coarse}));
    assert.equal(P.roadmapPointR(r, spacing, unmapped, resolved, k, coarse), svg.roadmapPointR(d, k, coarse), JSON.stringify({d, k, coarse}));
  }
});

// A made-up frame: two roadmaps (one resolved), two layers and two papers of the resolved one, the sun, a name.
function frame(over = {}) {
  const flags = new Uint8Array(2 * 7);
  const RESOLVED = 2, SHOWN = 1;
  flags[0] = SHOWN; flags[2] = SHOWN | RESOLVED; [2, 3, 4, 5].forEach(i => { flags[i * 2] = SHOWN; });
  return {
    camera: {x: 0, y: 0, k: 1}, fit: {fit: 1, x: 0, y: 0}, box: [1000, 1000], coarse: false,
    lists: {roadmaps: [0, 1], stars: [0, 1], artefacts: [0, 1]}, flags, offsets: {roadmaps: 0, stars: 2, artefacts: 4},
    roadmaps: {x: [100, 400], y: [100, 400], r: [5, 60], unmapped: [0, 0], spacing: [200, 400]},
    stars: {x: [380, 420], y: [400, 400], r: [4, 4], nearest: [40, 40], progress: [1, 0]},
    artefacts: {x: [400, 405], y: [470, 470]},
    ids: {roadmaps: ['c:a', 'c:b'], stars: ['s:1', 's:2'], artefacts: ['a:1', 'a:2']},
    sun: {id: 'core', x: 800, y: 800, r: 20}, disk: true,
    names: [{x: 90, y: 60, w: 40, h: 14, fit: 1, id: 'g:1', kind: 'galaxy', takesPointer: true}, {x: 90, y: 80, w: 40, h: 14, fit: 1, id: 'g:2', kind: 'galaxy', takesPointer: false}],
    ...over
  };
}

test('tiers: a name over a roadmap, a layer over its roadmap, a paper over a layer; the background is null', () => {
  const f = frame();
  assert.deepEqual({...P.at(f, 100, 100)}, {id: 'c:a', kind: 'constellation', tier: 'roadmap', index: 0, dot: true});
  assert.equal(P.at(f, 110, 67).id, 'g:1', 'the name over the roadmap');
  assert.equal(P.at(f, 110, 87), null, 'a name that takes no pointer');
  assert.equal(P.at(f, 380, 400).id, 's:1', 'a layer over its resolved roadmap');
  assert.equal(P.at(f, 400, 440).id, 'c:b', 'the resolved roadmap between its layers');
  assert.equal(P.at(f, 402, 470).id, 'a:2', 'the paper drawn last wins where two overlap');
  assert.equal(P.at(f, 800, 840).id, 'core');
  assert.equal(P.at(f, 600, 600), null);
  assert.equal(P.at(f, -1, 5), null, 'outside the box');
  assert.equal(P.at(frame({disk: false}), 800, 840), null, 'no disk, no sun');
});

test('hit edges: the stroke band of half a user unit, the dashed rim, the coarse sizes', () => {
  const f = frame();
  // A layer at k = 1: hitR = min(max(7.2, 10), max(4.8, 19.2)) = 10, plus .5.
  assert.equal(P.at(f, 380 - 10.49, 400).id, 's:1');
  assert.equal(P.at(f, 380 - 10.51, 400).id, 'c:b', 'past the layer\'s hit: its resolved roadmap');
  assert.equal(P.at(frame({test: {band: 0}}), 380 - 10.2, 400).id, 'c:b', 'band 0 (a control)');
  // A paper: 10 px (+ .5) at fit 1, 14 coarse.
  assert.equal(P.at(f, 405 + 10.49, 470).id, 'a:2');
  assert.equal(P.at(f, 405 + 10.51, 470), null);
  assert.equal(P.at(frame({coarse: true}), 405 + 14.49, 470).id, 'a:2');
  // An unresolved roadmap of r 5 at k 1: hit min(max(5, 11), max(3, 96)) = 11, plus .5.
  assert.equal(P.at(f, 100 + 11.49, 100).id, 'c:a');
  assert.equal(P.at(f, 100 + 11.51, 100), null);
  // The sun: 2.1 r + .5.
  assert.equal(P.at(f, 800 + 42.49, 800).id, 'core');
  assert.equal(P.at(f, 800 + 42.51, 800), null);
  // Under 160 px (fit .5, offset 10): the paper's 10.5 chart px are 5.25 box px.
  const small = frame({fit: {fit: .5, x: 10, y: 0}});
  assert.equal(P.at(small, 10 + 405 * .5 + 5.24, 470 * .5).id, 'a:2');
  assert.equal(P.at(small, 10 + 405 * .5 + 5.26, 470 * .5), null);
});

test('controls change answers: radius, firstWins, order', () => {
  assert.equal(P.at(frame({test: {radius: 1.05}}), 380 - 10.8, 400).id, 's:1');
  assert.equal(P.at(frame({test: {firstWins: true}}), 402, 470).id, 'a:1');
  assert.equal(P.at(frame({test: {order: ['roadmap', 'star']}}), 380, 400).id, 'c:b');
});

test('touch adjustment (Blink\'s): a tap that picks nothing goes to the best-scoring object within 10 px', () => {
  // A lone paper at 700, 700 (coarse: its hit 14 px, its box 28 px wide).
  const f = frame({coarse: true, artefacts: {x: [400, 700], y: [470, 700]}});
  assert.equal(P.at(f, 714.75, 700), null, '.75 px outside the paper\'s hit');
  const a = P.adjust(f, 714.75, 700);
  assert.equal(a.hit.id, 'a:2');
  assert.deepEqual([a.x, a.y], [709, 700], 'its events land at the middle of the box\'s part in the 20 px square');
  assert.equal(P.adjust(f, 714 + 9.5, 700).hit.id, 'a:2', '9.5 px from its box');
  assert.equal(P.adjust(f, 714 + 10.5, 700), null, '10.5 px from its box: the square misses it');
  assert.equal(P.adjust(frame({coarse: true, artefacts: {x: [400, 700], y: [470, 700]}, test: {touchSize: 18}}), 714 + 9.5, 700), null, 'a control: an 18 px square');
  assert.deepEqual([P.adjust(f, 705, 700).x, P.adjust(f, 705, 700).y], [705, 700], 'in its box: the events stay where they are');
  // The score, not the distance alone: a resolved roadmap's box 1 px away but mostly outside the square loses to a
  // small roadmap's box 1.7 px away, nearly all inside it.
  const two = over => frame({roadmaps: {x: [494, 565.8], y: [494, 500], r: [5, 60], unmapped: [0, 0], spacing: [10, 400]}, ...over});
  assert.equal(P.at(two(), 500, 500), null);
  assert.equal(P.adjust(two(), 500, 500).hit.id, 'c:a');
  assert.equal(P.adjust(two({test: {touchNearest: true}}), 500, 500).hit.id, 'c:b', 'a control: the distance alone picks the nearer box');
});

test('edges and order, exactly: the box\'s width, each disc tier at its radius, names over papers, the last name wins', () => {
  // The box's right edge is outside it.
  const edge = frame({artefacts: {x: [400, 1000], y: [470, 500]}});
  assert.equal(P.at(edge, 999.9, 500).id, 'a:2'); assert.equal(P.at(edge, 1000, 500), null, 'x == width');
  assert.equal(P.at(edge, 500, 1000), null, 'y == height');
  const top = frame({artefacts: {x: [400, 500], y: [470, 0]}});
  assert.equal(P.at(top, 500, 0).id, 'a:2'); assert.equal(P.at(top, 500, -.1), null, 'y < 0');
  // A name's band is half a unit of the box's fit: 1 px at fit 2.
  const wide = frame({names: [{x: 600, y: 100, w: 40, h: 14, fit: 2, id: 'g:9', kind: 'galaxy', takesPointer: true}]});
  assert.equal(P.at(wide, 640.9, 107).id, 'g:9'); assert.equal(P.at(wide, 641.1, 107), null);
  // A paper: exactly 10.5 px from it is in (<=).
  assert.equal(P.at(frame(), 405 + 10.5, 470).id, 'a:2');
  // A layer whose drawn rim reaches past its hit circle: r .5, nearest .1, no progress (rim 1.3 px): hitR .6 + .5 = 1.1,
  // the rim .5 + .65 = 1.15; with progress (rim 1 px) 1.1 wins.
  const rim = progress => frame({lists: {roadmaps: [], stars: [0], artefacts: []}, stars: {x: [600, 0], y: [100, 0], r: [.5, 1], nearest: [.1, 1], progress: [progress, 0]}, disk: false, names: []});
  assert.equal(P.at(rim(0), 600 + 1.12, 100).id, 's:1', 'no progress: the 1.3 px rim');
  assert.equal(P.at(rim(1), 600 + 1.12, 100), null, 'with progress: the 1 px rim');
  assert.equal(P.at(rim(1), 600 + 1.08, 100).id, 's:1');
  // The layer at its hit radius exactly (10 + .5).
  assert.equal(P.at(frame(), 380 - 10.5, 400).id, 's:1');
  // The sun: 2.1 r + .5, exactly (r 10: 21.5).
  const sun = frame({sun: {id: 'core', x: 800, y: 800, r: 10}});
  assert.equal(P.at(sun, 800, 821.5).id, 'core'); assert.equal(P.at(sun, 800, 821.6), null);
  // An unmapped roadmap's point: its dashed beacon's edge, max(2.4, min(r, 3)) + 1/2 at k 1 (not 1.1/2), which reaches past
  // its hit (1.8), plus the band: r 3, spacing 1.
  const beacon = frame({lists: {roadmaps: [0], stars: [], artefacts: []}, roadmaps: {x: [300, 0], y: [300, 0], r: [3, 1], unmapped: [1, 0], spacing: [1, 1]}, disk: false, names: []});
  assert.equal(P.at(beacon, 303.98, 300).id, 'c:a'); assert.equal(P.at(beacon, 304.02, 300), null);
  // A name over a paper; the right edge of a name's band is in (<=); of two names over each other the last wins.
  const names = [{x: 395, y: 460, w: 20, h: 14, fit: 1, id: 'g:1', kind: 'galaxy', takesPointer: true}, {x: 405, y: 462, w: 20, h: 14, fit: 1, id: 'g:2', kind: 'galaxy', takesPointer: true}];
  assert.equal(P.at(frame({names}), 400, 470).id, 'g:1', 'the name over the paper');
  assert.equal(P.at(frame({names}), 410, 470).id, 'g:2', 'the last name wins');
  assert.equal(P.at(frame({names: names.slice(0, 1)}), 415.5, 466).id, 'g:1', 'x at the band\'s edge');
  assert.equal(P.at(frame({names: names.slice(0, 1), artefacts: {x: [0, 0], y: [0, 0]}}), 415.6, 466), null);
});

test('touch adjustment: ties go to the object drawn last (papers, then layers, then roadmaps, each from its list\'s end); the sun only with a disk; the coarse layer size; the box\'s fit', () => {
  const none = {lists: {roadmaps: [], stars: [], artefacts: []}, disk: false, names: []};
  // Two papers at one place: the one drawn last.
  const papers = frame({...none, lists: {roadmaps: [], stars: [], artefacts: [0, 1]}, artefacts: {x: [600, 600], y: [600, 600]}});
  assert.equal(P.adjust(papers, 600, 615).hit.id, 'a:2');
  // Two layers at one place, two roadmaps at one place: likewise.
  const layers = frame({...none, lists: {roadmaps: [], stars: [0, 1], artefacts: []}, stars: {x: [600, 600], y: [600, 600], r: [4, 4], nearest: [40, 40], progress: [1, 1]}});
  assert.equal(P.adjust(layers, 600, 615).hit.id, 's:2');
  const roadmaps = frame({...none, lists: {roadmaps: [0, 1], stars: [], artefacts: []}, roadmaps: {x: [600, 600], y: [600, 600], r: [5, 5], unmapped: [0, 0], spacing: [200, 200]}, flags: Uint8Array.from([1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0])});
  assert.equal(P.adjust(roadmaps, 600, 616).hit.id, 'c:b');
  // A paper and a layer with the same box (10 px): the paper.
  const mixed = frame({...none, lists: {roadmaps: [], stars: [0], artefacts: [0]}, stars: {x: [600, 0], y: [600, 0], r: [4, 4], nearest: [40, 40], progress: [1, 1]}, artefacts: {x: [600, 0], y: [600, 0]}});
  assert.equal(P.adjust(mixed, 600, 615).hit.id, 'a:1');
  // The sun: a candidate only with a disk.
  const sun = frame({...none, sun: {id: 'core', x: 600, y: 600, r: 10}});
  assert.equal(P.adjust({...sun, disk: true}, 600, 625).hit.id, 'core');
  assert.equal(P.adjust(sun, 600, 625), null);
  // A layer on a coarse pointer: its hit circle 14 px (box 28): a tap 20 px from its middle reaches it, 25 does not.
  const coarseLayer = frame({...none, coarse: true, lists: {roadmaps: [], stars: [0], artefacts: []}, stars: {x: [600, 0], y: [600, 0], r: [4, 4], nearest: [80, 80], progress: [1, 1]}});
  assert.equal(P.adjust(coarseLayer, 600, 622).hit.id, 's:1'); assert.equal(P.adjust(coarseLayer, 600, 625), null);
  // Under 160 px the box is scaled and offset (fit): the paper at map 100, 100 is drawn at 10 + 50, 5 + 50.
  const small = frame({...none, fit: {fit: .5, x: 10, y: 5}, lists: {roadmaps: [], stars: [], artefacts: [0]}, artefacts: {x: [100, 0], y: [100, 0]}});
  assert.equal(P.adjust(small, 60, 69).hit.id, 'a:1'); assert.equal(P.adjust(small, 40, 55), null);
  // The distance term's weight (¼ of the square's diagonal squared): two papers, one overlapping the square more, the
  // other nearer; at half that weight the other would win (found by search).
  const weigh = frame({...none, lists: {roadmaps: [], stars: [], artefacts: [0, 1]}, artefacts: {x: [606, 588], y: [590, 598]}});
  assert.equal(P.at(weigh, 600, 600), null);
  assert.equal(P.adjust(weigh, 600, 600).hit.id, 'a:1');
});

test('touch adjustment: live stars (visible, nominal radius) and links (cut box grown by 7 px) are candidates', () => {
  // A live star at 900, 200 (box px, r 5.5); a tap 3 px outside its disc picks nothing and goes to it.
  const live = (visible = true) => ({stars: [{key: 'k1', x: 900, y: 200, r: 5.5, url: 'u'}], keys: new Set(['k1']), visible: () => visible});
  const f = frame({live: live()});
  assert.equal(P.at(f, 900, 208.5), null);
  assert.equal(P.adjust(f, 900, 208.5).hit.id, 'k1');
  assert.equal(P.adjust(frame({live: live(false)}), 900, 208.5), null, 'a faded star is no candidate');
  assert.equal(P.adjust(frame({live: live(), test: {touchNoLive: true}}), 900, 208.5), null, 'a control: no live candidates');
  // A link whose cut box is 600..700 x 300..302 (grown: 293..309): a tap at 308, inside the grown box, stays there.
  const links = [{id: 'roadmap:1', source: 'c:a', target: 'c:b', box: [600, 300, 700, 302]}];
  const a = P.adjust(frame({links}), 650, 308);
  assert.equal(a.hit.id, 'roadmap:1'); assert.deepEqual([a.x, a.y], [650, 308]);
  const b = P.adjust(frame({links, test: {touchLinkPad: 0}}), 650, 311);
  assert.equal(b.hit.id, 'roadmap:1', 'pad 0: the 20 px square still meets the curve box');
  assert.deepEqual([b.x, b.y], [650, 302], 'pad 0: its events land at the middle of the box\'s part in the square');
  assert.equal(P.adjust(frame({links, test: {touchNoLinks: true}}), 650, 308), null, 'a control: no link candidates');
});

test('present: the removal rule reads the frame', () => {
  const f = frame(), hit = P.at(f, 100, 100);
  assert.ok(P.present(f, hit));
  const gone = frame(); gone.flags[0] = 0;
  assert.ok(!P.present(gone, hit));
  assert.ok(P.present(f, P.at(f, 110, 67)));
  assert.ok(!P.present(frame({names: []}), P.at(f, 110, 67)));
  assert.ok(!P.present(frame({disk: false}), P.at(f, 800, 800)));
});

test('the name tier agrees with names.js hitAt, band included', () => {
  const f = frame(), rnd = random(7);
  for (let i = 0; i < 2000; i++) {
    const x = 80 + rnd() * 60, y = 50 + rnd() * 50, a = P.at({...f, lists: {roadmaps: [], stars: [], artefacts: []}, disk: false}, x, y), b = G.TauGLNames.hitAt(f.names, x, y, P.BAND);
    assert.equal(a ? a.id : null, b ? b.id : null, `${x},${y}`);
  }
});

test('present: each tier\'s shown flag and id, a name\'s kind and pointer', () => {
  const f = frame(), star = P.at(f, 380, 400), paper = P.at(f, 402, 470), name = P.at(f, 110, 67);
  assert.ok(P.present(f, star) && P.present(f, paper));
  const hidden = frame(); hidden.flags[(2 + star.index) * 2] = 0;
  assert.ok(!P.present(hidden, star), 'a layer no longer shown');
  assert.ok(!P.present(f, {...paper, id: 'a:other'}), 'a paper index now another paper');
  assert.ok(!P.present(f, {...name, kind: 'field'}), 'a name of another kind');
  assert.ok(!P.present(frame({names: [{...f.names[0], takesPointer: false}]}), name), 'a name that no longer takes the pointer');
});

test('labels and titles as graph.js writes them', () => {
  const m = G.TauGLNameStyles.normalizeText;
  assert.equal(P.labelOf({level: 'constellation', label: 'R'}, 40.6, undefined, m), 'R. Roadmap, 41% of layers complete', 'rounded');
  assert.equal(P.labelOf({level: 'constellation', label: 'R'}, 150, undefined, m), 'R. Roadmap, 100% of layers complete', 'clamped');
  assert.equal(P.titleOf({level: 'artefact', label: 'P'}, 50, '3 of 4', m), 'P\n3 of 4\nClick to read about the paper');
  const n = G.TauGLNameStyles.normalizeText;
  assert.equal(P.labelOf({level: 'constellation', label: 'Roadmap A'}, 40, undefined, n), 'Roadmap A. Roadmap, 40% of layers complete');
  assert.equal(P.labelOf({level: 'constellation', label: 'X', unmapped: true}, 40, undefined, n), 'X. Area without a roadmap');
  assert.equal(P.labelOf({level: 'star', label: 'L'}, null, ' half ', n), 'L. Layer, half');
  assert.equal(P.labelOf({level: 'artefact', label: 'P'}, 50, '3 of 4', n), 'P. Paper, 3 of 4');
  assert.equal(P.titleOf({level: 'constellation', label: 'R'}, 0, undefined, n), 'R\n0% of layers complete\nClick to open');
  assert.equal(P.titleOf({level: 'star', label: 'L'}, undefined, undefined, n), 'L\nClick to open its planets');
  assert.equal(P.titleOf({level: 'artefact', label: 'P'}, 50, '', n), 'P\nClick to read about the paper');
});

// ----- the fixture: the SVG page's pick at grid and edge points, at the picking cameras ------------------------------
const FIXTURE = join(ROOT, 'atlas/tests/fixtures/gl/pick.json');
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
test('the fixture is of the shape this test reads (version 1)', () => assert.equal(fixture.version, 1, 'fixture of another version: re-record with atlas/tests/record_gl_pick_fixture.py'));

// A recorded camera's frame as pick.js reads it, from the recorded lists by id and the marks' fields.
function inputOf(c) {
  const arrays = (list, keys) => Object.fromEntries(keys.map(k => [k, Float64Array.from(list, o => +o[k] || 0)]));
  const R = c.marks.roadmaps, S = c.marks.stars, A = c.marks.artefacts;
  const flags = new Uint8Array(2 * (R.length + S.length + A.length)), off = {roadmaps: 0, stars: R.length, artefacts: R.length + S.length};
  const index = list => new Map(list.map((o, i) => [o.id, i]));
  const ri = index(R), si = index(S), ai = index(A), resolved = new Set(c.resolved);
  const lists = {roadmaps: c.lists.roadmaps.map(id => ri.get(id)), stars: c.lists.stars.map(id => si.get(id)), artefacts: c.lists.artefacts.map(id => ai.get(id))};
  lists.roadmaps.forEach((i, n) => { flags[(off.roadmaps + i) * 2] = 1 | (resolved.has(c.lists.roadmaps[n]) ? 2 : 0); });
  lists.stars.forEach(i => { flags[(off.stars + i) * 2] = 1; });
  lists.artefacts.forEach(i => { flags[(off.artefacts + i) * 2] = 1; });
  return {
    camera: c.camera, fit: c.fit, box: c.box, coarse: c.coarse, lists, flags, offsets: off,
    roadmaps: {...arrays(R, ['x', 'y', 'r', 'spacing']), unmapped: Uint8Array.from(R, o => o.unmapped ? 1 : 0)},
    stars: {...arrays(S, ['x', 'y', 'r', 'nearest']), progress: Uint8Array.from(S, o => o.progress ? 1 : 0)},
    artefacts: arrays(A, ['x', 'y']), ids: {roadmaps: R.map(o => o.id), stars: S.map(o => o.id), artefacts: A.map(o => o.id)},
    sun: c.sun, disk: c.disk, names: c.names
  };
}

test('fixture: TauGLPick.at equals the SVG page\'s pick at every recorded point', () => {
  let points = 0;
  for (const c of fixture.cameras) {
    const input = inputOf(c), wrong = [];
    for (const [x, y, want] of c.points) {
      const hit = P.at(input, x, y), got = hit ? [hit.id, hit.tier] : null;
      points++;
      // The SVG pick of a point under something outside the chart (the page's controls) is null: the fixture keeps those
      // points out (record_gl_pick_fixture.py), so the geometry alone is compared.
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push({x, y, want, got});
    }
    assert.deepEqual(wrong.slice(0, 5), [], `${c.name}: ${wrong.length} of ${c.points.length} points differ`);
  }
  assert.ok(points > 1000, `only ${points} points recorded`);
});

test('fixture controls: radius 1.05, firstWins, order each change some recorded answer', () => {
  for (const [control, test] of [['radius', {radius: 1.05}], ['firstWins', {firstWins: true}], ['order', {order: ['roadmap', 'star']}], ...(P.BAND ? [['band', {band: 0}]] : [])]) {
    let changed = 0;
    for (const c of fixture.cameras) {
      const input = {...inputOf(c), test};
      for (const [x, y, want] of c.points) { const hit = P.at(input, x, y); if (JSON.stringify(hit ? [hit.id, hit.tier] : null) !== JSON.stringify(want)) changed++; }
    }
    assert.ok(changed > 0, `${control}: no recorded point changed`);
  }
});

// ----- the touch fixture: the SVG phone page's taps (record_gl_touch_fixture.py) ------------------------------------
// Each tap as graph-gl.js's eventPick takes it: the pick at the tap; where that is nothing, Blink's adjustment (adjust)
// and the pick where the tap's events land, nothing where the page's controls lie there. Taps on the page's controls
// are not the map's (left out). Against the object the SVG page's click landed on.
const TOUCH_FIXTURE = join(ROOT, 'atlas/tests/fixtures/gl/touch.json');
const touch = JSON.parse(readFileSync(TOUCH_FIXTURE, 'utf8'));
test('the touch fixture is of the shape this test reads (version 1)', () => assert.equal(touch.version, 1, 'fixture of another version: re-record with atlas/tests/record_gl_touch_fixture.py'));
// The taps where GL and the SVG page differ (declared differences): knife-edge choices
// between near boxes in the overview's dense middle (1 px snap offsets), a tap Blink moved off one mark onto another or
// onto nothing, a tap it moved onto a field's name (names are not targets here); at the roadmap, taps inside a resolved
// roadmap's drawn disc that Blink scores by the group's DOM box (disc and select ring) and re-hit-tests at the tap
// (nothing), and one between two papers.
const TOUCH_KNOWN = {
  overview: ['177,457', '105,497', '121,521', '129,529', '121,545', '193,553', '233,553', '265,553', '161,561', '257,561'],
  roadmap: ['217,388', '289,424', '85,448', '289,520', '205,604', '193,616', '205,616', '205,628']
};
function touchReplay(c, test) {
  const input = {...inputOf(c), ...(test ? {test} : {})}, rows = new Map(c.cover);
  const covered = (x, y) => (rows.get(Math.floor(y)) || []).some(([a, b]) => x >= a && x < b);
  const name = h => h ? (h.tier === 'name' ? 'name:' + h.id : h.tier === 'core' ? 'core' : h.id) : null;
  const differ = [];
  let compared = 0;
  for (const [cx, cy, got] of c.taps) {
    const x = cx - c.left, y = cy - c.top;
    if (covered(x, y)) continue;
    compared++;
    let hit = P.at(input, x, y);
    if (!hit) { const a = P.adjust(input, x, y); hit = a && !covered(a.x, a.y) ? P.at(input, a.x, a.y) : null; }
    if (name(hit) !== (got === 'NOCLICK' ? null : got)) differ.push(cx + ',' + cy);
  }
  return {compared, differ};
}

test('touch fixture: the SVG phone page\'s taps, as GL adjusts them, land where Blink\'s did but for the declared ones', () => {
  const counts = {};
  for (const c of touch.cameras) {
    const {compared, differ} = touchReplay(c);
    counts[c.name] = [compared - differ.length, compared];
    assert.deepEqual(differ, TOUCH_KNOWN[c.name], `${c.name}: the taps that differ`);
  }
  assert.deepEqual(counts, {overview: [503, 513], roadmap: [737, 745]});
});

test('touch fixture controls: an 18 or 22 px square, the distance alone, each change some tap', () => {
  for (const test of [{touchSize: 18}, {touchSize: 22}, {touchNearest: true}]) {
    const changed = touch.cameras.reduce((n, c) => n + touchReplay(c, test).differ.filter(t => !TOUCH_KNOWN[c.name].includes(t)).length, 0);
    assert.ok(changed > 0, JSON.stringify(test));
  }
});

// ----- the link tier -----
const LK = G.TauGLLinks;
// A frame with the links of a made-up roadmap (links.js, list), its hit polylines at the scale's level and cuts.
function linkFrame(k, fit = 1, test) {
  const nodes = [{id: 'r0', level: 'constellation', x: 0, y: 0, r: 20, resolved: true}, {id: 'r1', level: 'constellation', x: 600, y: 100, r: 10}, {id: 'r2', level: 'constellation', x: -300, y: 500, r: 5}, {id: 'r3', level: 'constellation', x: 200, y: -400, r: 8}];
  const u = {byId: new Map(nodes.map(n => [n.id, n])), constellationEdges: [{source: 'r0', target: 'r1'}, {source: 'r2', target: 'r0'}, {source: 'r0', target: 'r3'}], starEdges: [], relatedEdges: [{source: 'r0', target: 'r2'}], artefactEdges: []};
  const links = LK.list(u, LK.index(u), 'r0', k, true), lvl = LK.level(k * fit), hit = LK.hitLines(links, lvl);
  const picks = links.map((l, i) => { const [s, t] = LK.cut(l, k, id => !!u.byId.get(id).resolved); return {id: l.id, source: l.source, target: l.target, c: l.c, poly: hit[i].poly, ts: hit[i].ts, cut: [s, t], box: LK.cutBox(l, hit[i], s, t)}; });
  const f = frame({camera: {x: 5e6, y: 5e6, k}, fit: {fit, x: 0, y: 0}, box: [1e8, 1e8], lists: {roadmaps: [], stars: [], artefacts: []}, names: [], sun: null, links: picks, test});
  return {f, links, picks};
}
// The distance (box px) from a box point to a link's hit curve cut at [s, t] (fine samples of the quadratic), and
// whether the point lies beyond a butt end (its projection before point(s) or after point(t)).
function exact(f, link, cut, x, y) {
  const t = f.camera, fit = f.fit.fit, mx = ((x - f.fit.x) / fit - t.x) / t.k, my = ((y - f.fit.y) / fit - t.y) / t.k;
  const N = 4000, dist = u => { const p = LK.point(link, u); return Math.hypot(p[0] - mx, p[1] - my); };
  let best = Infinity, at = 0;
  for (let i = 0; i <= N; i++) { const d = dist(cut[0] + (cut[1] - cut[0]) * i / N); if (d < best) { best = d; at = i; } }
  // Refined by golden section between the neighbouring samples.
  let lo = cut[0] + (cut[1] - cut[0]) * Math.max(0, at - 1) / N, hi = cut[0] + (cut[1] - cut[0]) * Math.min(N, at + 1) / N;
  for (let i = 0; i < 80; i++) { const a = lo + (hi - lo) * .382, b = lo + (hi - lo) * .618; if (dist(a) < dist(b)) hi = b; else lo = a; }
  best = Math.min(best, dist((lo + hi) / 2));
  const end = (u, v) => { const p = LK.point(link, u), q = LK.point(link, v); return (mx - p[0]) * (q[0] - p[0]) + (my - p[1]) * (q[1] - p[1]); };
  const beyond = end(cut[0], cut[0] + 1e-6) < 0 || end(cut[1], cut[1] - 1e-6) < 0;
  return {px: best * t.k * fit, beyond};
}

test('link tier: within 7 px of the cut hit curve with butt ends, on 4,000 random points at three scales', () => {
  const rnd = random(31);
  let hits = 0, near = 0;
  for (const [k, fit] of [[1, 1], [3.7, .6], [140, 1]]) {
    const {f, links, picks} = linkFrame(k, fit);
    for (let n = 0; n < 1400; n++) {
      const i = Math.floor(rnd() * links.length), l = links[i], [s, t] = picks[i].cut, u = s - .05 + rnd() * (t - s + .1), p = LK.point(l, Math.max(0, Math.min(1, u)));
      const ang = rnd() * 2 * Math.PI, off = rnd() * 10 / (k * fit), mx = p[0] + Math.cos(ang) * off, my = p[1] + Math.sin(ang) * off;
      const x = f.fit.x + (mx * k + f.camera.x) * fit, y = f.fit.y + (my * k + f.camera.y) * fit;
      // What the SVG would find: the topmost link whose cut curve is within 7 px, not beyond a butt end.
      let want = null, unsure = false;
      for (let j = links.length - 1; j >= 0; j--) {
        const e = exact(f, links[j], picks[j].cut, x, y);
        if (Math.abs(e.px - 7) < .1) { unsure = true; break; }
        if (e.px <= 7 && !e.beyond) { want = links[j].id; break; }
      }
      if (unsure) { near++; continue; }
      const got = P.at(f, x, y);
      assert.equal(got ? got.id : null, want, `k ${k} fit ${fit} link ${l.id} at ${x},${y}`);
      if (got) { hits++; assert.equal(got.tier, 'link'); assert.equal(got.source, links.find(q => q.id === got.id).source); }
    }
  }
  assert.ok(hits > 1000, 'hits ' + hits);
});

test('link tier: under names and the dots (layers, roadmaps drawn as points), over opened roadmaps; present while listed; controls change answers', () => {
  const {f, links, picks} = linkFrame(1);
  const l = links[0], mid = LK.point(l, .5), x = mid[0] + f.camera.x, y = mid[1] + f.camera.y;
  assert.equal(P.at(f, x, y).id, l.id);
  // At the link's middle: an opened roadmap's disc lies under the link, a roadmap's point and a layer's dot over it.
  const withRoadmap = {...f, lists: {...f.lists, roadmaps: [0]}, roadmaps: {x: [mid[0]], y: [mid[1]], r: [5], unmapped: [0], spacing: [200]}, flags: Uint8Array.of(3, 0), ids: {...f.ids, roadmaps: ['c:z']}, offsets: {roadmaps: 0, stars: 1, artefacts: 1}};
  assert.equal(P.at(withRoadmap, x, y).tier, 'link');
  assert.equal(P.at({...withRoadmap, flags: Uint8Array.of(1, 0)}, x, y).tier, 'roadmap', 'a point');
  const withStar = {...f, lists: {...f.lists, stars: [0]}, stars: {x: [mid[0]], y: [mid[1]], r: [4], nearest: [40], progress: [1]}, flags: Uint8Array.of(0, 0, 1, 0), ids: {...f.ids, stars: ['s:z']}, offsets: {roadmaps: 0, stars: 1, artefacts: 2}};
  assert.equal(P.at(withStar, x, y).tier, 'star');
  assert.equal(P.at({...withRoadmap, test: {order: ['roadmap', 'link']}}, x, y).tier, 'roadmap', 'control: link under roadmaps');
  assert.ok(P.present(f, {tier: 'link', id: l.id})); assert.ok(!P.present(f, {tier: 'link', id: 'roadmap:99'}));
  // The band: 6.9 px across hits, 7.1 not; band 6.5 (a control) misses at 6.9.
  const d = l.dir, nx = -d[1], ny = d[0], q = LK.point(l, .5), tan = [l.c[4] - l.c[0], l.c[5] - l.c[1]], tl = Math.hypot(...tan), n2 = [-tan[1] / tl, tan[0] / tl];
  const tq = (() => { const u = .5, a = [2 * (1 - u) * (l.c[2] - l.c[0]) + 2 * u * (l.c[4] - l.c[2]), 2 * (1 - u) * (l.c[3] - l.c[1]) + 2 * u * (l.c[5] - l.c[3])], m = Math.hypot(...a); return [-a[1] / m, a[0] / m]; })();
  assert.equal(P.at(f, q[0] + tq[0] * 6.9 + f.camera.x, q[1] + tq[1] * 6.9 + f.camera.y).id, l.id);
  assert.notEqual((P.at(f, q[0] + tq[0] * 7.1 + f.camera.x, q[1] + tq[1] * 7.1 + f.camera.y) || {}).id, l.id);
  assert.notEqual((P.at({...f, test: {linkBand: 6.5}}, q[0] + tq[0] * 6.9 + f.camera.x, q[1] + tq[1] * 6.9 + f.camera.y) || {}).id, l.id);
  // Butt ends: .3 px beyond the cut's end misses, .3 px before hits; round ends (a control) and the untrimmed curve hit beyond.
  // (At the far roadmap's end: the opened one's does not cut its links, which all begin at its centre.)
  const [, s] = picks[0].cut, a = LK.point(l, s), b = LK.point(l, s - 1e-3), u = [(a[0] - b[0]), (a[1] - b[1])], ul = Math.hypot(...u), out = [a[0] + u[0] / ul * .3 + f.camera.x, a[1] + u[1] / ul * .3 + f.camera.y];
  assert.notEqual((P.at(f, ...out) || {}).id, l.id);
  assert.equal(P.at(f, a[0] - u[0] / ul * .3 + f.camera.x, a[1] - u[1] / ul * .3 + f.camera.y).id, l.id);
  assert.equal(P.at({...f, test: {roundEnds: true}}, ...out).id, l.id);
  assert.equal(P.at({...f, test: {untrimmed: true}}, ...out).id, l.id);
});

// The SVG page's picks along, across and beyond each recorded link (record_gl_links_fixture.py).
const LINKS_FIXTURE = join(ROOT, 'atlas/tests/fixtures/gl/links.json');
test('fixture: the link tier equals the SVG page\'s picks at the recorded points', () => {
  const fx = JSON.parse(readFileSync(LINKS_FIXTURE, 'utf8')), u = fx.universe;
  u.byId = new Map(u.nodes.map(n => [n.id, n]));
  const index = LK.index(u);
  let checked = 0, knife = 0;
  fx.cases.forEach(c => {
    const links = LK.list(u, index, c.active, c.k, c.showReferences), resolved = new Set(c.resolved), cam = c.camera, fit = c.fit || {fit: 1, x: 0, y: 0};
    const hit = LK.hitLines(links, LK.level(c.k * fit.fit));
    const picks = links.map((l, i) => { const [s, t] = LK.cut(l, c.k, id => resolved.has(id), c.coarse); return {id: l.id, source: l.source, target: l.target, c: l.c, poly: hit[i].poly, ts: hit[i].ts, cut: [s, t], box: LK.cutBox(l, hit[i], s, t)}; });
    const f = frame({camera: {x: cam.x, y: cam.y, k: cam.k}, fit, box: [1e6, 1e6], lists: {roadmaps: [], stars: [], artefacts: []}, names: [], sun: null, links: picks});
    // Left out: points the SVG page found covered (fourth element: its controls or a phone's sheet over the chart; pick()
    // is null there for that alone), and knife-edge points, within .06 px of the 7 px band's edge of a link the two
    // answers differ on (Blink's stroke hit test and the hit polyline, sag <= .05 px, are each that close to the exact
    // curve; counted, at most 1% of the points).
    const edge = (id, x, y) => { const i = links.findIndex(l => l.id === id); if (i < 0) return false; const [s, t] = picks[i].cut, l = links[i], X = q => [fit.x + (q[0] * cam.k + cam.x) * fit.fit, fit.y + (q[1] * cam.k + cam.y) * fit.fit];
      const d = u => { const q = X(LK.point(l, u)); return Math.hypot(q[0] - x, q[1] - y); }, N = 2000;
      let j0 = 0; for (let j = 1; j <= N; j++) if (d(s + (t - s) * j / N) < d(s + (t - s) * j0 / N)) j0 = j;
      // Refined by ternary search between the neighbouring samples (a quadratic's distance has one minimum there).
      let lo = s + (t - s) * Math.max(0, j0 - 1) / N, hi = s + (t - s) * Math.min(N, j0 + 1) / N;
      for (let n = 0; n < 100; n++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; if (d(a) < d(b)) hi = b; else lo = a; }
      const u = (lo + hi) / 2;
      if (Math.abs(d(u) - 7) < .06) return true;
      // At a butt end: how far the point is from that end's cap line (an opened roadmap's links all begin at its centre,
      // so that a point .3 px past one's end can lie on another's cap line).
      if (u - s > 1e-6 && t - u > 1e-6) return false;
      const at = u - s <= 1e-6 ? s : t, p = X(LK.point(l, at)), q = X(LK.point(l, at + (at === s ? 1e-4 : -1e-4))), tl = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
      return Math.abs(((x - p[0]) * (p[0] - q[0]) + (y - p[1]) * (p[1] - q[1])) / tl) < .06; };
    c.picks.forEach(([x, y, want, covered]) => { if (covered || (want && want[1] !== 'link')) return; const got = P.at(f, x, y), g = got ? got.id : null, w = want ? want[0] : null;
      checked++;
      if (g !== w && ((g && edge(g, x, y)) || (w && edge(w, x, y)))) { knife++; return; }
      assert.equal(g, w, `${c.name} at ${x},${y}`); });
  });
  assert.ok(checked > 100, 'checked ' + checked);
  assert.ok(knife <= checked / 100, `knife-edge points ${knife} of ${checked}`);
});

test('card: present while a card is shown', () => {
  assert.ok(P.present(frame({card: true}), {tier: 'card', id: null}));
  assert.ok(!P.present(frame({card: false}), {tier: 'card', id: 'r1'}));
});

// ----- the live tier -----
test('live tier: the halo\'s nominal radius, visible at the pick\'s time, under papers; the last placed wins; present by clock', () => {
  const shown = new Set(['k0', 'k1', 'k2']);
  const live = {stars: [{key: 'k0', x: 405, y: 470, r: 5.5, url: 'u0'}, {key: 'k1', x: 705, y: 670, r: 5.5, url: 'u1'}, {key: 'k2', x: 708, y: 670, r: 5.5, url: 'u2'}, {key: 'k3', x: 600, y: 600, r: 11, url: 'u3'}], keys: new Set(['k0', 'k1', 'k2', 'k3']), visible: k => shown.has(k)};
  const f = frame({live});
  assert.equal(P.at(f, 405, 470).tier, 'artefact', 'the paper lies over the star (#66)');
  assert.deepEqual({...P.at(f, 705, 670)}, {id: 'k2', kind: 'live', tier: 'live', index: 2, url: 'u2'}, 'the later star wins');
  assert.equal(P.at(f, 705 - 5.4, 670).id, 'k1');
  assert.equal(P.at(f, 600 + 10.9, 600), null, 'a faded star is passed over');
  shown.add('k3');
  assert.equal(P.at(f, 600 + 10.9, 600).id, 'k3');
  assert.equal(P.at(f, 600 + 11.1, 600), null, 'no band');
  assert.equal(P.at(frame({live, test: {liveRadius: 1.05}}), 600 + 11.3, 600).id, 'k3', 'control: radius 1.05');
  assert.ok(P.present(f, {tier: 'live', id: 'k3'})); assert.ok(!P.present(f, {tier: 'live', id: 'k9'}));
});

// The frame's hit polylines made on first need and only for a region round the view (graph-gl.js, linkLine): the same
// picks as with whole polylines, on a grid over the box, at several scales.
test('links: picks with hit polylines made on need for the view\'s region equal those with whole ones', () => {
  for (const k of [.5, 3, 40, 300]) {
    const {f, links, picks} = linkFrame(k);
    const t = f.camera, w = 1200, h = 800, cx = -t.x / t.k, cy = -t.y / t.k;
    // The camera looks at the first link's middle: the view is the box round it.
    const mid = LK.point(links[0], .5), cam = {x: w / 2 - mid[0] * k, y: h / 2 - mid[1] * k, k};
    const g = Math.max(w, h) / 2 / k + 32 / k, region = {x0: mid[0] - w / 2 / k - g, y0: mid[1] - h / 2 / k - g, x1: mid[0] + w / 2 / k + g, y1: mid[1] + h / 2 / k + g};
    const hitN = LK.counts(links, LK.level(k), LK.HIT_SAG), made = [];
    const lazy = picks.map((p, i) => { const q = {...p, line: () => { made.push(i); const ww = LK.windowOf(links[i], region, [0, 1]); return ww ? LK.hitLine(links[i], hitN[i], ww[0], ww[1]) : {poly: [], ts: []}; }}; delete q.poly; delete q.ts; return q; });
    const A = frame({...f, camera: cam, box: [w, h], links: picks}), B = frame({...f, camera: cam, box: [w, h], links: lazy});
    let hits = 0;
    for (let y = 1; y < h; y += 3) for (let x = 1; x < w; x += 3) {
      const a = P.at(A, x, y), b = P.at(B, x, y);
      assert.equal(b ? b.id : null, a ? a.id : null, `k ${k} at ${x},${y}`);
      if (a) hits++;
    }
    assert.ok(hits > 50, `k ${k}: ${hits} grid points on a link`);
  }
});
