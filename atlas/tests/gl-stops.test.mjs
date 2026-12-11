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
