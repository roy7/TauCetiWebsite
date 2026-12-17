// The GL renderer's keyboard stops (atlas/src/gl/stops.js; DESIGN-V2-G2C.md 5) in plain Node:
//   node --test atlas/tests/gl-stops.test.mjs
// order: the SVG's Tab order (the sun, roadmaps, layers, papers, each in the scene's order) with their names; plan: the
// moves that bring a layer's children into a new order never move the focused one and reach the order exactly.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const context = vm.createContext({}); context.window = context;
vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/stops.js'), 'utf8'), context);
const S = context.TauGLStops;
const plain = v => JSON.parse(JSON.stringify(v));

const input = test => ({
  sun: {id: 'core', label: 'Open the Mathlib disk', title: 'Mathlib: ...', expanded: 'false'},
  ids: {roadmaps: ['r0', 'r1', 'r2', 'r3'], stars: ['s0', 's1', 's2'], artefacts: ['a0', 'a1']},
  lists: {roadmaps: [3, 0, 2], stars: [1, 2], artefacts: [0]},
  textsOf: id => ({label: id + '. Label', title: id + '\nClick to open'}), boxOf: id => ({x: 1, y: 2, r: 3}), test
});

test('order: the sun, then roadmaps, layers and papers, each in the list\'s order', () => {
  const out = plain(S.order(input()));
  assert.deepEqual(out.map(e => e.id), ['core', 'r3', 'r0', 'r2', 's1', 's2', 'a0']);
  assert.deepEqual(out.map(e => e.kind), ['core', 'constellation', 'constellation', 'constellation', 'star', 'star', 'artefact']);
  assert.equal(out[0].expanded, 'false'); assert.equal(out[1].expanded, null);
  assert.equal(out[1].label, 'r3. Label'); assert.equal(out[1].title, 'r3\nClick to open');
  const none = plain(S.order({...input(), sun: null, lists: {roadmaps: [], stars: [], artefacts: []}}));
  assert.deepEqual(none, []);
});

test('control: testStops.reversed changes the order', () => {
  assert.notDeepEqual(plain(S.order(input({reversed: true}))).map(e => e.id), plain(S.order(input())).map(e => e.id));
});

// The DOM as an array: each op moves (or adds) id before `before` (null: the end).
function apply(old, ops) {
  const list = old.slice();
  for (const [id, before] of ops) {
    const at = list.indexOf(id);
    if (at >= 0) list.splice(at, 1);
    if (before == null) list.push(id); else list.splice(list.indexOf(before), 0, id);
  }
  return list;
}

test('plan: any new order reached, the focused element never moved, few moves', () => {
  let seed = 7;
  const rand = n => (seed = seed * 16807 % 2147483647) % n;
  for (let trial = 0; trial < 3000; trial++) {
    const n = rand(14), pool = Array.from({length: 18}, (_, i) => 'x' + i);
    const old = pool.filter(() => rand(2)).slice(0, n), fresh = pool.filter(() => rand(3) > 0);
    for (let i = fresh.length - 1; i > 0; i--) { const j = rand(i + 1); [fresh[i], fresh[j]] = [fresh[j], fresh[i]]; }
    const kept = old.filter(id => fresh.includes(id));  // the absent ones removed first
    const focused = kept.length && rand(2) ? kept[rand(kept.length)] : null;
    const ops = plain(S.plan(kept, fresh, focused));
    assert.deepEqual(apply(kept, ops), fresh, `trial ${trial}`);
    if (focused) assert.ok(!ops.some(([id]) => id === focused), `trial ${trial}: the focused element moved`);
    const added = fresh.filter(id => !kept.includes(id)).length;
    assert.ok(ops.length >= added);
  }
  assert.deepEqual(plain(S.plan(['a', 'b', 'c'], ['a', 'b', 'c'], 'b')), [], 'the same order: no moves');
  assert.deepEqual(plain(S.plan(['a', 'b', 'c'], ['a', 'b', 'c', 'd'], null)), [['d', null]], 'one added at the end: one op');
  // The focused one stays where it is while all others go round it.
  const ops = plain(S.plan(['a', 'b', 'c', 'd'], ['d', 'c', 'b', 'a'], 'c'));
  assert.deepEqual(apply(['a', 'b', 'c', 'd'], ops), ['d', 'c', 'b', 'a']);
  assert.ok(!ops.some(([id]) => id === 'c'));
});

test('boxOf: a square of side 2r, at least 1 px; off the chart when not drawn', () => {
  assert.deepEqual(plain(S.boxOf({x: 10, y: 20, r: 4})), [6, 16, 8, 8]);
  assert.deepEqual(plain(S.boxOf({x: 10, y: 20, r: .2})), [9.8, 19.8, 1, 1]);
  assert.deepEqual(plain(S.boxOf(null)), [-2, -2, 1, 1]);
});

// A stand-in DOM, just enough for create and refresh: elements keep their listeners (on), attributes and children.
const el = () => ({on: {}, addEventListener(type, fn) { this.on[type] = fn; },style: {}, attrs: {}, children: [], parentNode: null,
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, hasAttribute(k) { return k in this.attrs; }, removeAttribute(k) { delete this.attrs[k]; },
    appendChild(c) { return this.insertBefore(c, null); },
    cloneNode() { const c = el(); c.attrs = {...this.attrs}; c.style = {...this.style}; c.className = this.className; c.tabIndex = this.tabIndex; return c; },
    insertBefore(c, ref) { if (c.parentNode) c.parentNode.children = c.parentNode.children.filter(x => x !== c); const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); c.parentNode = this; return c; },
    remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter(x => x !== this); this.parentNode = null; } },
    get firstElementChild() { return this.children[0] || null; }, get nextSibling() { const p = this.parentNode; return p ? p.children[p.children.indexOf(this) + 1] || null : null; }, get nextElementSibling() { const p = this.parentNode; return p ? p.children[p.children.indexOf(this) + 1] || null : null; }});
function standIn() {
  const ctx = vm.createContext({document: {createElement: el, activeElement: null}}); ctx.window = ctx;
  vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/stops.js'), 'utf8'), ctx);
  return ctx.TauGLStops;
}

test('a stop\'s box is written again only when an edge moved 1 px or more', () => {
  const layer = standIn().create(el(), {});
  const entry = (x, y = 50, r = 4) => ({id: 'r1', kind: 'constellation', label: 'R', title: 'R', expanded: null, box: {x, y, r}});
  layer.refresh([entry(50)]);
  const node = layer.elements.get('r1'), box = () => [node.style.left, node.style.top, node.style.width, node.style.height].join(' ');
  let last = box();
  const expect = (e, written, what) => { layer.refresh([e]); const now = box(); if (written) assert.notEqual(now, last, what); else assert.equal(now, last, what); last = now; };
  expect(entry(50.9), false, 'x 0.9 px: not written');
  expect(entry(51), true, 'x 1 px: written');
  expect(entry(51, 50.9), false, 'y 0.9 px: not written');
  expect(entry(51, 51), true, 'y 1 px: written');
  // One edge at a time moved 1 px out, its opposite kept, the other two .5 px each: written every time.
  let [x, y, r] = [51, 51, 4];
  for (const [edge, dx, dy] of [['right', .5, 0], ['bottom', 0, .5], ['left', -.5, 0], ['top', 0, -.5]]) {
    x += dx; y += dy; r += .5;
    expect(entry(x, y, r), true, `the ${edge} edge alone 1 px: written`);
    expect(entry(x + dx * .8, y + dy * .8, r + .4), false, `the ${edge} edge alone .8 px: not written`);
  }
});

test('the layer: gone stops removed from the DOM, aria-expanded dropped when not given, blur and focus with the stop\'s id, destroy removes it', () => {
  const container = el(), seen = [];
  const layer = standIn().create(container, {focus: id => seen.push(['focus', id]), blur: id => seen.push(['blur', id]), key: () => {}});
  const entry = (id, expanded = null) => ({id, kind: 'constellation', label: id, title: id, expanded, box: {x: 10, y: 10, r: 4}});
  layer.refresh([entry('r1', 'false'), entry('r2')]);
  const r1 = layer.elements.get('r1');
  assert.equal(r1.getAttribute('aria-expanded'), 'false');
  layer.refresh([entry('r1')]);
  assert.equal(r1.hasAttribute('aria-expanded'), false, 'dropped');
  assert.deepEqual(layer.layer.children.map(c => c.__stop.id), ['r1'], 'r2 removed from the layer');
  // The layer listens for its stops' focus and blur (focusin, focusout bubble from a stop to it).
  layer.layer.on.focusin({target: r1}); layer.layer.on.focusout({target: r1});
  layer.layer.on.focusin({target: container});  // not a stop: nothing
  assert.deepEqual(seen, [['focus', 'r1'], ['blur', 'r1']]);
  layer.destroy();
  assert.equal(container.children.length, 0, 'the layer is gone');
});

// G3 (DESIGN-V2-G3.md 7): the links after the roadmaps and before the layers, with their names; rectangles as boxes.
test('links: provider between roadmaps and layers; boxOf takes rectangles; the linksFirst control moves them', () => {
  const links = [{id: 'roadmap:4', label: 'Prerequisite: A to B', box: {x: 10, y: 20, w: 30.5, h: .2}}, {id: 'related:1', label: 'Related plans: A to C', box: null}];
  const out = plain(S.order({...input(), links}));
  assert.deepEqual(out.map(e => e.id), ['core', 'r3', 'r0', 'r2', 'roadmap:4', 'related:1', 's1', 's2', 'a0']);
  assert.deepEqual(out.slice(4, 6).map(e => [e.kind, e.label, e.title]), [['link', 'Prerequisite: A to B', null], ['link', 'Related plans: A to C', null]]);
  assert.deepEqual(plain(S.boxOf({x: 10, y: 20, w: 30.5, h: .2})), [10, 20, 30.5, 1]);
  assert.deepEqual(plain(S.boxOf({x: 10, y: 20, r: 3})), [7, 17, 6, 6]);
  assert.deepEqual(plain(S.boxOf(null)), [-2, -2, 1, 1]);
  const first = plain(S.order({...input({linksFirst: true}), links}));
  assert.deepEqual(first.map(e => e.id).slice(0, 3), ['core', 'roadmap:4', 'related:1']);
});

// The links' names against graph.js's aria-label template (links.js, label), on the provider's entries.
test('links: the stops\' names are graph.js\'s aria-labels', () => {
  const c = vm.createContext({}); c.window = c;
  vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/links.js'), 'utf8'), c);
  const src = readFileSync(join(ROOT, 'atlas/src/graph.js'), 'utf8'), aria = /\.attr\('aria-label', d => (`[^`]*`)\)/.exec(src);
  const svgLabel = vm.runInNewContext('(d, name) => ' + aria[1]);
  const L = c.TauGLLinks, byId = new Map([['a', {id: 'a', level: 'constellation', x: 0, y: 0, r: 1, label: 'Alpha'}], ['b', {id: 'b', level: 'constellation', x: 9, y: 0, r: 1, title: 'Beta'}], ['p', {id: 'p', level: 'artefact', x: 5, y: 5, r: 1}]]);
  const u = {byId, constellationEdges: [{source: 'a', target: 'b'}], relatedEdges: [{source: 'b', target: 'a'}], starEdges: [], artefactEdges: [{source: 'a', target: 'p'}]};
  const name = id => { const n = byId.get(id); return (n && (n.label || n.title)) || id; };
  const all = [...L.list(u, L.index(u), 'a', 1, true), ...L.list(u, L.index(u), 'p', 1, false)];
  assert.equal(all.length, 3);
  const entries = plain(S.order({...input(), links: all.map(l => ({id: l.id, label: L.label(l, name), box: null}))}));
  all.forEach(l => assert.equal(entries.find(e => e.id === l.id).label, svgLabel(l, name)));
});

// The refresh in steps (sliceStops): refreshes dropped part way, any number of them, leave a layer that the next one,
// whole or in steps, brings to its entries; the focused element is never moved; each step says whether it changed the
// layer's elements (made, removed, ordered, renamed) or only placed one.
test('steps: refreshes dropped part way, then one run to its end: the layer is its entries, in order', () => {
  const S = standIn(), container = el(), layer = S.create(container, {});
  let seed = 11;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const ids = Array.from({length: 60}, (_, i) => 'r' + i);
  const pick = () => ids.filter(() => random() < .5).sort(() => random() - .5).map(id => ({id, kind: 'constellation', label: id + ' ' + Math.floor(random() * 3), title: id, expanded: null, box: {x: random() * 500, y: random() * 500, r: 4}}));
  for (let round = 0; round < 40; round++) {
    for (let partial = Math.floor(random() * 4); partial > 0; partial--) {
      const steps = layer.steps(pick()), n = Math.floor(random() * 80);
      for (let i = 0; i < n && !steps.next().done; i++);
    }
    const entries = pick();
    const steps = layer.steps(entries), flags = [];
    let step;
    while (!(step = steps.next()).done) flags.push(step.value);
    assert.deepEqual(layer.layer.children.map(c => c.__stop.id), entries.map(e => e.id), 'round ' + round);
    entries.forEach(e => assert.equal(layer.elements.get(e.id).getAttribute('aria-label'), e.label));
    assert.equal(layer.elements.size, entries.length);
    assert.ok(flags.every(f => typeof f === 'boolean'));
  }
});

test('steps: the focused element stays in place through a refresh in steps; a whole refresh is the steps run out', () => {
  const ctx = vm.createContext({document: {createElement: el, activeElement: null}}); ctx.window = ctx;
  vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/stops.js'), 'utf8'), ctx);
  const layer = ctx.TauGLStops.create(el(), {});
  const entry = id => ({id, kind: 'constellation', label: id, title: id, expanded: null, box: {x: 10, y: 10, r: 4}});
  layer.refresh(['a', 'b', 'c', 'd', 'e'].map(entry));
  const c = layer.elements.get('c');
  ctx.document.activeElement = c;
  const moved = [], insert = layer.layer.insertBefore;
  layer.layer.insertBefore = function (x, ref) { moved.push(x.__stop.id); return insert.call(this, x, ref); };
  const steps = layer.steps(['e', 'd', 'c', 'b', 'a', 'f'].map(entry)), flags = [];
  for (let s = steps.next(); !s.done; s = steps.next()) flags.push(s.value);
  assert.ok(!moved.includes('c'), 'the focused stop not moved: ' + moved);
  assert.deepEqual(layer.layer.children.map(x => x.__stop.id), ['e', 'd', 'c', 'b', 'a', 'f']);
  // Five kept unchanged (no change), f made (a change), then the moves (each a change).
  assert.deepEqual(flags.slice(0, 6), [false, false, false, false, false, true]);
  assert.ok(flags.slice(6).every(f => f === true) && flags.length > 6);
});
