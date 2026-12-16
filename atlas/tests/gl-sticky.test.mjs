// The GL renderer's sticky focus (graph-gl.js, stickyFocus; on by default, off in the checks that compare GL with SVG)
// in plain Node:   node --test atlas/tests/gl-sticky.test.mjs
// (1) whose links are drawn and which object is held open (hover.js, linkOwner, linkOpen), with the option off equal to
// graph.js's active object; (2) the pick order: the object held open yields to its own links, which run uncut to its
// centre, while other marks and names keep their place (pick.js, linkOpen); (3) the hover machine picks a link out over
// the object held open (overHovered is not applied there).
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

test('link owner and open object: off as graph.js\'s active object; on, the selection (or the pinned list) holds', () => {
  const base = {isCoarse: false, focusHover: false, hoveredId: null, selectedId: null, selectedLinkId: null, linkPin: null};
  const cases = [
    // [state, owner off, owner on, open on]
    [{}, null, null, null],
    [{hoveredId: 'h'}, 'h', 'h', null],
    [{selectedId: 's'}, 's', 's', 's'],
    [{selectedId: 's', hoveredId: 'h'}, 'h', 's', 's'],                    // B: passing over another object keeps the selection's links
    [{selectedId: 's', hoveredId: 'h', isCoarse: true}, 's', 's', 's'],
    [{selectedId: 's', hoveredId: 'h', focusHover: true}, 'h', 'h', 's'],  // a keyboard stop's focus: as graph.js (Tab reaches its links)
    [{hoveredId: 'h2', selectedLinkId: 'star:1', linkPin: 'h'}, 'h2', 'h', 'h'],  // C: a link picked from a hover's list keeps that list
    [{hoveredId: 'h2', selectedLinkId: null, linkPin: 'h'}, 'h2', 'h2', null],     // the pin counts only while its link is selected
    [{selectedId: 's', hoveredId: 'h', selectedLinkId: 'star:1', linkPin: 's'}, 'h', 's', 's'],
  ];
  for (const [state, off, on, open] of cases) {
    const g = {...base, ...state};
    assert.equal(H.linkOwner({...g, stickyFocus: false}), off, JSON.stringify(state));
    assert.equal(H.linkOpen({...g, stickyFocus: false}), null);
    assert.equal(H.linkOwner({...g, stickyFocus: true}), on, JSON.stringify(state));
    assert.equal(H.linkOpen({...g, stickyFocus: true}), open, JSON.stringify(state));
  }
});

// A frame with one resolved roadmap r0 (r 20) and its links (links.js), cut as graph-gl.js cuts them.
function linkFrame(over = {}) {
  const nodes = [{id: 'r0', level: 'constellation', x: 0, y: 0, r: 20, resolved: true}, {id: 'r1', level: 'constellation', x: 600, y: 100, r: 10}, {id: 'r2', level: 'constellation', x: -300, y: 500, r: 5}];
  const u = {byId: new Map(nodes.map(n => [n.id, n])), constellationEdges: [{source: 'r0', target: 'r1'}, {source: 'r2', target: 'r0'}], starEdges: [], relatedEdges: [], artefactEdges: []};
  const k = 1, links = LK.list(u, LK.index(u), 'r0', k, false), hit = LK.hitLines(links, LK.level(k));
  const picks = links.map((l, i) => { const [s, t] = LK.cut(l, k, id => !!u.byId.get(id).resolved); return {id: l.id, source: l.source, target: l.target, c: l.c, poly: hit[i].poly, ts: hit[i].ts, cut: [s, t], box: LK.cutBox(l, hit[i], s, t)}; });
  const C = 5000, f = {camera: {x: C, y: C, k}, fit: {fit: 1, x: 0, y: 0}, box: [1e4, 1e4], coarse: false, lists: {roadmaps: [0], stars: [], artefacts: []},
    flags: Uint8Array.of(3, 0, 0, 0), offsets: {roadmaps: 0, stars: 1, artefacts: 1}, roadmaps: {x: [0], y: [0], r: [20], unmapped: [0], spacing: [400]},
    stars: {x: [], y: [], r: [], nearest: [], progress: []}, artefacts: {x: [], y: []}, ids: {roadmaps: ['r0'], stars: [], artefacts: []}, sun: null, disk: false, names: [], links: picks, live: null, ...over};
  return {f, links, picks, at: p => [p[0] + C, p[1] + C]};
}

test('pick: inside the open roadmap\'s disc its links win; the far end stays cut; off, the roadmap wins', () => {
  const {f, links, picks, at} = linkFrame();
  const out = links.findIndex(l => l.source === 'r0'), into = links.findIndex(l => l.target === 'r0');
  for (const [i, u] of [[out, picks[out].cut[0] * .5], [into, 1 - (1 - picks[into].cut[1]) * .5]]) {
    const p = at(LK.point(links[i], u));
    assert.equal(P.at(f, ...p).tier, 'roadmap', 'off: the cut leaves the disc to the roadmap');
    const hit = P.at({...f, linkOpen: 'r0'}, ...p);
    assert.equal(hit.tier, 'link'); assert.equal(hit.id, links[i].id);
    assert.equal(P.at({...f, linkOpen: 'r1'}, ...p).tier, 'roadmap', 'another object held open: this end stays cut');
  }
  // The far end (r1, not held open): just inside its cut, nothing of this link.
  const far = picks[out].cut[1], q = at(LK.point(links[out], far + (1 - far) * .5));
  assert.notEqual((P.at({...f, linkOpen: 'r0'}, ...q) || {}).id, links[out].id);
});

test('pick: a layer held open yields to its links; other layers, papers and names keep their place over them', () => {
  const {f, links, at} = linkFrame();
  const l = links.find(x => x.source === 'r0'), mid = LK.point(l, .5), p0 = at(mid), u = [(l.c[4] - l.c[0]) / Math.hypot(l.c[4] - l.c[0], l.c[5] - l.c[1]), (l.c[5] - l.c[1]) / Math.hypot(l.c[4] - l.c[0], l.c[5] - l.c[1])];
  // A point on the link 8 units from the layer's centre: beyond its disc (radius 6), within its hit (10.8).
  const along = LK.point(l, .5 + 8 / l.chord), p = at(along);
  const star = id => ({...f, lists: {...f.lists, stars: [0]}, stars: {x: [mid[0]], y: [mid[1]], r: [6], nearest: [60], progress: [1]}, flags: Uint8Array.of(3, 0, 1, 0), offsets: {roadmaps: 0, stars: 1, artefacts: 2}, ids: {...f.ids, stars: [id]}});
  assert.equal(P.at(star('s1'), ...p).tier, 'star');
  assert.equal(P.at({...star('s1'), linkOpen: 's1'}, ...p).tier, 'link', 'the layer held open yields to its links');
  assert.equal(P.at({...star('s1'), linkOpen: 's2'}, ...p).tier, 'star', 'another layer keeps its place');
  const name = {...star('s1'), linkOpen: 's1', names: [{id: 'g1', kind: 'galaxy', x: p[0] - 10, y: p[1] - 5, w: 20, h: 10, takesPointer: true}]};
  assert.equal(P.at(name, ...p).tier, 'name', 'names stay over links');
  // On the layer's own disc (its radius) it keeps the pointer: it can still be clicked.
  const onDisc = [p0[0] + u[0] * 3, p0[1] + u[1] * 3];
  assert.equal(P.at({...star('s1'), linkOpen: 's1'}, ...onDisc).tier, 'star');
  // The layer away from its links still takes the pointer.
  const side = [p0[0] - u[1] * 9, p0[1] + u[0] * 9];
  assert.equal(P.at({...star('s1'), linkOpen: 's1'}, ...side).tier, 'star');
});

test('hover: over the object held open a link is picked out; off (or another object hovered), overHovered still drops it', () => {
  const L1 = {id: 'roadmap:0', kind: 'link', tier: 'link', index: 0, source: 'r0', target: 'r1'}, R0 = {id: 'r0', kind: 'constellation', tier: 'roadmap', index: 0};
  const run = linkOpen => {
    const m = H.create(), g = {hoveredId: null, hoveredLinkId: null, diskState: 'closed', isCoarse: false, pointerAtTravel: null, dragging: false, overHovered: () => true, linkOpen};
    for (const p of [R0, L1]) { const w = H.move(m, g, p, 50, 50, () => true); g.hoveredId = w.hoveredId; g.hoveredLinkId = w.hoveredLinkId; }
    return g;
  };
  assert.deepEqual([run(null).hoveredId, run(null).hoveredLinkId], ['r0', null], 'off: as graph.js');
  assert.deepEqual([run('r0').hoveredId, run('r0').hoveredLinkId], ['r0', 'roadmap:0']);
  assert.deepEqual([run('r9').hoveredId, run('r9').hoveredLinkId], ['r0', null]);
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
