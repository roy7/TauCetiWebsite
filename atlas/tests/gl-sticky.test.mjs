// The GL renderer's sticky focus (graph-gl.js, stickyFocus; on by default, off in the checks that compare GL with SVG)
// in plain Node:   node --test atlas/tests/gl-sticky.test.mjs
// (1) whose links are drawn (hover.js, linkOwner), with the option off equal to graph.js's active object; (2) the pick
// order: dots before links, areas after them (pick.js, TIERS_STICKY), and the links' ends cut by dots only (links.js,
// cut); (3) the hover machine picks a link out wherever it is (no overHovered rule); (4) the two-step choice; (5) the ride.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = files => { const context = vm.createContext({}); context.window = context; files.forEach(f => vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), context)); return context; };
const G = load(['atlas/src/gl/pass.js', 'atlas/src/gl/pick.js', 'atlas/src/gl/links.js', 'atlas/src/gl/hover.js']);
const P = G.TauGLPick, H = G.TauGLHover, LK = G.TauGLLinks;

test('link owner: off as graph.js\'s active object; on, the selection (or the pinned list) holds', () => {
  const base = {isCoarse: false, focusHover: false, hoveredId: null, selectedId: null, selectedLinkId: null, linkPin: null};
  const cases = [
    // [state, owner off, owner on]
    [{}, null, null],
    [{hoveredId: 'h'}, 'h', 'h'],
    [{selectedId: 's'}, 's', 's'],
    [{selectedId: 's', hoveredId: 'h'}, 'h', 's'],                    // passing over another object keeps the selection's links
    [{selectedId: 's', hoveredId: 'h', isCoarse: true}, 's', 's'],
    [{selectedId: 's', hoveredId: 'h', focusHover: true}, 'h', 'h'],  // a keyboard stop's focus: as graph.js (Tab reaches its links)
    [{hoveredId: 'h2', selectedLinkId: 'star:1', linkPin: 'h'}, 'h2', 'h'],  // a link picked from a hover's list keeps that list
    [{hoveredId: 'h2', selectedLinkId: null, linkPin: 'h'}, 'h2', 'h2'],     // the pin counts only while its link is selected
    [{selectedId: 's', hoveredId: 'h', selectedLinkId: 'star:1', linkPin: 's'}, 'h', 's'],
  ];
  for (const [state, off, on] of cases) {
    const g = {...base, ...state};
    assert.equal(H.linkOwner({...g, stickyFocus: false}), off, JSON.stringify(state));
    assert.equal(H.linkOwner({...g, stickyFocus: true}), on, JSON.stringify(state));
  }
});

// A frame: roadmap r0 (resolved, r 20, an area) with its links to r1 (a point, r 4) and from r2 (a point, r 5); a layer
// s0 of r0 off the links, and optionally marks over the first link. Cut as graph-gl.js cuts them (sticky or not).
function linkFrame(sticky, over = {}, k = 1) {
  const nodes = [{id: 'r0', level: 'constellation', x: 0, y: 0, r: 20, resolved: true}, {id: 'r1', level: 'constellation', x: 600, y: 100, r: 4}, {id: 'r2', level: 'constellation', x: -300, y: 500, r: 5}];
  const u = {byId: new Map(nodes.map(n => [n.id, n])), constellationEdges: [{source: 'r0', target: 'r1'}, {source: 'r2', target: 'r0'}], starEdges: [], relatedEdges: [], artefactEdges: []};
  const links = LK.list(u, LK.index(u), 'r0', k, false), hit = LK.hitLines(links, LK.level(k));
  const picks = links.map((l, i) => { const [s, t] = LK.cut(l, k, id => !!u.byId.get(id).resolved, null, 0, sticky, false); return {id: l.id, source: l.source, target: l.target, c: l.c, poly: hit[i].poly, ts: hit[i].ts, cut: [s, t], box: LK.cutBox(l, hit[i], s, t)}; });
  const C = 5000, f = {camera: {x: C, y: C, k}, fit: {fit: 1, x: 0, y: 0}, box: [1e4, 1e4], coarse: false, lists: {roadmaps: [0, 1, 2], stars: [], artefacts: []},
    flags: Uint8Array.of(3, 0, 1, 0, 1, 0), offsets: {roadmaps: 0, stars: 3, artefacts: 3}, roadmaps: {x: [0, 600, -300], y: [0, 100, 500], r: [20, 4, 5], unmapped: [0, 0, 0], spacing: [400, 400, 400]},
    stars: {x: [], y: [], r: [], nearest: [], progress: []}, artefacts: {x: [], y: []}, ids: {roadmaps: ['r0', 'r1', 'r2'], stars: [], artefacts: []}, sun: null, disk: false, names: [], links: picks, live: null, sticky, ...over};
  return {f, links, picks, at: p => [p[0] * k + C, p[1] * k + C]};
}
const unit = l => { const d = Math.hypot(l.c[4] - l.c[0], l.c[5] - l.c[1]); return [(l.c[4] - l.c[0]) / d, (l.c[5] - l.c[1]) / d]; };

test('cuts (sticky): only by an end\'s dot; a resolved roadmap\'s area and a paper\'s end not at all; off as graph.js', () => {
  const l = {chord: 1000, ends: [{r: 20, roadmap: true}, {r: 4, roadmap: true}], source: 'a', target: 'b'};
  const resolved = id => id === 'a';
  assert.deepEqual(Array.from(LK.cut(l, 1, resolved, null, 0, true, false)), [0, 1 - 11 / 1000], 'resolved: uncut; a point: its 11 px');
  assert.deepEqual(Array.from(LK.cut(l, 1, resolved, null, 0, true, true)), [0, 1 - 14 / 1000], 'coarse: 14 px');
  assert.deepEqual(Array.from(LK.cut(l, 1, resolved, null, 0, false)), [20 * 1.08 / 1000, 1 - 12 / 1000], 'off: graph.js');
  const star = {chord: 1000, ends: [{r: 30, star: true}, {r: 0}], source: 's', target: 'p'};
  assert.deepEqual(Array.from(LK.cut(star, 1, () => false, null, 0, true, false)), [30 / 1000, 1], 'a layer: its radius (>= 10 px); a paper: uncut');
  assert.deepEqual(Array.from(LK.cut(star, 10, () => false, null, 0, true, false)), [30 / 1000, 1]);
  assert.deepEqual(Array.from(LK.cut({...star, ends: [{r: .5, star: true}, {r: 0}]}, 1, () => false, null, 0, true, false)), [10 / 1000, 1]);
});

test('pick (P3): a link ending at a resolved roadmap is picked inside its area, to its centre; off, the area wins', () => {
  for (const sticky of [true, false]) {
    const {f, links, at} = linkFrame(sticky);
    for (const l of links) {
      const toR0 = l.source === 'r0' ? 0 : 1, p = at(LK.point(l, toR0 === 0 ? .03 : .97));  // 3 % of the chord (18 px) from r0's centre: inside its disc (20)
      const hit = P.at(f, ...p);
      if (sticky) { assert.equal(hit.tier, 'link'); assert.equal(hit.id, l.id); } else assert.equal(hit.tier, 'roadmap');
    }
  }
});

test('pick (P1, P2): a roadmap drawn as a point is picked before links (its whole hit, >= 11 px); off, links win over it', () => {
  // r1 is a point at the first link's end; at k 1 its hit is 11 px. A point 6 px from it on the link.
  const {f, links, at} = linkFrame(true), l = links.find(x => x.target === 'r1'), u = unit(l), p = at([600 - u[0] * 6, 100 - u[1] * 6]);
  assert.equal(P.at(f, ...p).id, 'r1');
  // 14 px out: the link.
  assert.equal(P.at(f, ...at([600 - u[0] * 14, 100 - u[1] * 14])).tier, 'link');
  // A roadmap point under the middle of a link (another roadmap's, P2): sticky picks the roadmap.
  const mid = LK.point(l, .5), withDot = {...f, lists: {...f.lists, roadmaps: [0, 1, 2, 3]}, roadmaps: {x: [0, 600, -300, mid[0]], y: [0, 100, 500, mid[1]], r: [20, 4, 5, 3], unmapped: [0, 0, 0, 0], spacing: [400, 400, 400, 400]},
    flags: Uint8Array.of(3, 0, 1, 0, 1, 0, 1, 0), offsets: {roadmaps: 0, stars: 4, artefacts: 4}, ids: {...f.ids, roadmaps: ['r0', 'r1', 'r2', 'rz']}};
  assert.equal(P.at(withDot, ...at(mid)).id, 'rz');
  assert.equal(P.at({...withDot, sticky: false}, ...at(mid)).tier, 'link');
});

test('pick: a layer\'s dot (its radius, >= 10 px) before links, its hit beyond it after them; names stay over links', () => {
  const {f, links, at} = linkFrame(true), l = links.find(x => x.source === 'r0'), mid = LK.point(l, .5), u = unit(l);
  const star = (r, extra = {}) => ({...f, lists: {...f.lists, stars: [0]}, stars: {x: [mid[0]], y: [mid[1]], r: [r], nearest: [60], progress: [1]},
    flags: Uint8Array.of(3, 0, 1, 0, 1, 0, 1, 0), offsets: {roadmaps: 0, stars: 3, artefacts: 4}, ids: {...f.ids, stars: ['s1']}, ...extra});
  const on = d => at([mid[0] + u[0] * d, mid[1] + u[1] * d]);
  // A small layer (r 2): its dot is 10 px; its hit 10 px too.
  assert.equal(P.at(star(2), ...on(8)).tier, 'star');
  assert.equal(P.at(star(2), ...on(12)).tier, 'link');
  // A large layer (r 12): dot 12, hit 21.6. 15 px out on the link: the link (sticky), the layer (off).
  assert.equal(P.at(star(12), ...on(15)).tier, 'link');
  assert.equal(P.at(star(12, {sticky: false}), ...on(15)).tier, 'star');
  assert.equal(P.at(star(12), ...on(10)).tier, 'star', 'on its disc');
  // Off the link but within the hit: the layer.
  assert.equal(P.at(star(12), ...at([mid[0] - u[1] * 18, mid[1] + u[0] * 18])).tier, 'star');
  // Names over links.
  const p = on(15), named = star(12, {names: [{id: 'g1', kind: 'galaxy', x: p[0] - 10, y: p[1] - 5, w: 20, h: 10, takesPointer: true}]});
  assert.equal(P.at(named, ...p).tier, 'name');
});

test('hover: sticky picks a link out wherever it is (no overHovered rule); off, overHovered drops it', () => {
  const L1 = {id: 'roadmap:0', kind: 'link', tier: 'link', index: 0, source: 'r0', target: 'r1'}, R0 = {id: 'r0', kind: 'constellation', tier: 'roadmap', index: 0};
  const run = sticky => {
    const m = H.create(), g = {hoveredId: null, hoveredLinkId: null, diskState: 'closed', isCoarse: false, pointerAtTravel: null, dragging: false, overHovered: () => true, sticky};
    for (const p of [R0, L1]) { const w = H.move(m, g, p, 50, 50, () => true); g.hoveredId = w.hoveredId; g.hoveredLinkId = w.hoveredLinkId; }
    return [g.hoveredId, g.hoveredLinkId];
  };
  assert.deepEqual(run(false), ['r0', null], 'off: as graph.js');
  assert.deepEqual(run(true), ['r0', 'roadmap:0']);
});

test('two-step choice: sticky, a first click (or Enter) only selects; on the selected object it opens; off, always opens', () => {
  const C = H.chooseAction;
  assert.equal(C(true, 'r1', null, true), 'pick', 'nothing selected: select where the camera is');
  assert.equal(C(true, 'r2', 'r1', true), 'pick', 'another object selected: select the new one, no travel');
  assert.equal(C(true, 'r1', 'r1', true), 'select', 'the selected object: open it (travel)');
  assert.equal(C(true, 'r1', null, false), 'select', 'a page without onPick: as before');
  assert.equal(C(false, 'r1', null, true), 'select', 'off: as graph.js');
  assert.equal(C(false, 'r2', 'r1', true), 'select');
});

test('ride: the far end chosen (both in view: not the owner; else the farther); the camera dips only partly and ends at the same scale', () => {
  const A = {id: 'a', x: 0, y: 0}, B = {id: 'b', x: 1000, y: 0}, view = {x0: -100, y0: -100, x1: 100, y1: 100};
  assert.equal(LK.rideEnd([A, B], view, [0, 0], 'a').id, 'b', 'one end out of view: the farther');
  assert.equal(LK.rideEnd([A, B], view, [900, 0], 'b').id, 'a');
  const wide = {x0: -10, y0: -10, x1: 1010, y1: 10};
  assert.equal(LK.rideEnd([A, B], wide, [990, 0], 'a').id, 'b', 'both in view: not the owner, even when nearer');
  assert.equal(LK.rideEnd([A, B], wide, [990, 0], 'b').id, 'a');
  assert.equal(LK.rideEnd([A, B], wide, [990, 0], 'z').id, 'a', 'neither is the owner: the farther');
  // A long ride: 10 boxes at k 2 on a 500 px box -> the dip stops at k / 4; 1.8 s at most.
  const long = LK.ridePath([0, 0], [2500, 0], 2, 500);
  assert.equal(long.kMid, .5); assert.equal(long.duration, 1800);
  // A short ride (under 1.2 boxes): no dip at all, .6-1 s.
  const short = LK.ridePath([0, 0], [100, 0], 2, 500);
  assert.equal(short.kMid, 2); assert.ok(short.duration >= 600 && short.duration <= 1000, String(short.duration));
  // The interpolator: starts and ends where asked (the same width: the same scale), dips at the middle by k / kMid.
  const w = 500 / 2, i = long.interpolate([0, 0, w], [2500, 0, w]);
  assert.deepEqual(Array.from(i(0)), [0, 0, w]);
  const end = i(1); assert.ok(Math.abs(end[0] - 2500) < 1e-9 && Math.abs(end[2] - w) < 1e-9);
  const mid = i(.5); assert.ok(Math.abs(mid[2] - w * 4) < 1e-9 && Math.abs(mid[0] - 1250) < 1e-9, JSON.stringify(Array.from(mid)));
});

test('pick: dots before open pull requests\' stars; a star beside a dot, or over a link or an area, is the star; off, the star wins', () => {
  const {f, links, at} = linkFrame(true), l = links.find(x => x.target === 'r1'), mid = LK.point(l, .5);
  const live = (x, y) => ({stars: [{key: 'pr@r1', x, y, r: 5.5, url: 'u'}], keys: new Set(['pr@r1']), visible: () => true});
  const dot = at([600, 100]);  // r1, a roadmap drawn as a point (hit 11 px)
  assert.equal(P.at({...f, live: live(...dot)}, ...dot).id, 'r1', 'a star on the dot: the dot');
  assert.equal(P.at({...f, sticky: false, live: live(...dot)}, ...dot).tier, 'live', 'off: the star (graph.js)');
  const beside = [dot[0] + 16, dot[1]];
  assert.equal(P.at({...f, live: live(...beside)}, ...beside).tier, 'live', 'beside the dot: the star');
  const onLink = at(mid);
  assert.equal(P.at({...f, live: live(...onLink)}, ...onLink).tier, 'live', 'over a link: the star');
  const inArea = at([5, 5]);
  assert.equal(P.at({...f, live: live(...inArea)}, ...inArea).tier, 'live', 'in a resolved roadmap\'s area: the star');
  // A layer's dot and a paper before the star as well.
  const withStar = {...f, lists: {...f.lists, stars: [0]}, stars: {x: [5], y: [5], r: [2], nearest: [60], progress: [1]}, flags: Uint8Array.of(3, 0, 1, 0, 1, 0, 1, 0), offsets: {roadmaps: 0, stars: 3, artefacts: 4}, ids: {...f.ids, stars: ['s1']}, live: live(...inArea)};
  assert.equal(P.at(withStar, ...inArea).tier, 'star');
  const withPaper = {...f, lists: {...f.lists, artefacts: [0]}, artefacts: {x: [5], y: [5]}, flags: Uint8Array.of(3, 0, 1, 0, 1, 0, 1, 0), offsets: {roadmaps: 0, stars: 3, artefacts: 3}, ids: {...f.ids, artefacts: ['a1']}, live: live(...inArea)};
  assert.equal(P.at(withPaper, ...inArea).tier, 'artefact');
});
