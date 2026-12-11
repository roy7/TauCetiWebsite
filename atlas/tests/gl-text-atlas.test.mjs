// The names' text atlas allocator (atlas/src/gl/text-atlas.js; DESIGN-V2-G2B.md 2.3) in plain Node:
//   node --test atlas/tests/gl-text-atlas.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const window = {};
vm.runInNewContext(readFileSync(join(ROOT, 'atlas/src/gl/text-atlas.js'), 'utf8'), {window});
const {Allocator, CLASS} = window.TauGLTextAtlas;
const live = a => [...a.cells.values()];
// No two live cells overlap, and each lies on its page.
function sound(a) {
  const cells = live(a);
  for (const c of cells) assert.ok(c.page >= 0 && c.x >= 0 && c.y >= 0 && c.x + c.w <= a.width && c.y + c.h <= a.height, JSON.stringify([c.key, c.page, c.x, c.y]));
  for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
    const p = cells[i], q = cells[j];
    if (p.page === q.page) assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y, `${p.key} overlaps ${q.key}`);
  }
}

test('shelves by height class; an evicted shelf keeps its height', () => {
  const a = new Allocator({width: 100, height: 24, maxPages: 1});
  a.begin();
  const c1 = a.allocate('a', 40, 9), c2 = a.allocate('b', 40, 10), c3 = a.allocate('c', 40, 7);
  assert.equal(c1.y, c2.y, 'same class (12) shares a shelf');
  assert.equal(c3.y, 12, 'class 8 opens a shelf below');
  assert.deepEqual(Array.from(a.pages[0].shelves, s => s.h), [12, 8]);
  sound(a);
  a.begin();
  // Class 4 fits below the 20 rows (24 high): a new shelf. Then class 4 again, full width: the shelf of height 8 is the
  // least recently used tall enough... none is stale yet except both of frame 1.
  const d = a.allocate('d', 100, 4);
  assert.equal(d.y, 20);
  const e = a.allocate('e', 100, 3);
  // No room left: the least recently used stale shelf tall enough is evicted (stamps equal: the first found, height 12).
  assert.equal(e.y, 0); assert.equal(a.cells.has('a'), false); assert.equal(a.cells.has('b'), false); assert.equal(a.evicted, 2);
  assert.equal(c1.page, -1, 'an evicted cell is marked');
  assert.deepEqual(Array.from(a.pages[0].shelves, s => s.h), [12, 8, 4], 'the evicted shelf kept its height');
  assert.equal(a.pages[0].shelves[0].cls, 4);
  sound(a);
});

test('least recently used shelf first; a touched cell is never evicted', () => {
  const a = new Allocator({width: 100, height: 16, maxPages: 1});
  a.begin(); a.allocate('old', 100, 4);
  a.begin(); a.allocate('mid', 100, 4);
  a.begin(); a.allocate('new', 100, 4); a.allocate('x', 100, 4);  // the page is full: 4 shelves of 4
  a.begin();
  a.touch('old');  // phase 1: kept for this frame, although its shelf is the oldest and first in the page
  const c = a.allocate('y', 100, 4);
  assert.ok(a.cells.has('old'), 'touched: kept');
  assert.equal(a.cells.has('mid'), false, 'the least recently used of the stale shelves went');
  assert.equal(c.y, 4);
  sound(a);
});

test('only shorter stale shelves left: the page is reset and this frame\'s cells placed again', () => {
  const a = new Allocator({width: 100, height: 16, maxPages: 2});
  a.begin(); a.allocate('s1', 100, 4); a.allocate('s2', 100, 4);
  a.begin(); a.allocate('t1', 100, 8);  // rows 8-16
  a.begin();
  const t1 = a.touch('t1');
  const early = a.allocate('e', 60, 4);  // goes on a stale shelf of height 4 (rule 2): s1 evicted
  assert.equal(a.cells.has('s1'), false);
  // A 12-high cell: no room, no stale shelf tall enough (s2's is 4 high): the page is reset, t1 and e (this frame's)
  // placed again, then the new cell.
  const big = a.allocate('big', 100, 12);
  assert.ok(big, 'placed after the reset');
  assert.equal(a.pageResets, 1); assert.equal(a.cells.has('s2'), false);
  assert.ok(a.cells.has('t1') && a.cells.has('e'));
  assert.equal(a.pages.length, 2, 'what no longer fits page 0 went to a second page');
  for (const c of [t1, early, big]) assert.ok(a.fresh.includes(c), 'moved cells are rasterised again: ' + c.key);
  sound(a);
});

test('a cell of this frame dropped in a page reset leaves fresh; texels kept as cells come and go', () => {
  // Hard to reach with a fixed page (cells placed again pack at least as tightly): the page is made shorter by hand
  // between the cell and the reset, so this frame's fresh cell e finds no place again.
  const a = new Allocator({width: 100, height: 24, maxPages: 1});
  a.begin(); a.allocate('s1', 100, 4); a.allocate('s2', 100, 4);
  assert.equal(a.texels, 800);
  a.begin();
  const e = a.allocate('e', 60, 12);  // rows 8-20, fresh
  assert.ok(e && a.fresh.includes(e)); assert.equal(a.texels, 1520);
  a.height = 10;
  const big = a.allocate('big', 100, 8);  // no room, no stale shelf tall enough: reset; e (12 high) finds no place, big does
  assert.ok(big); assert.equal(a.pageResets, 1); assert.equal(a.cells.has('e'), false); assert.equal(e.page, -1); assert.equal(a.dropped, 1);
  assert.ok(!a.fresh.includes(e), 'a dropped cell is not rasterised (it would go to textures[-1])');
  assert.ok(a.fresh.every(c => c.page >= 0));
  assert.equal(a.texels, 800);
});

test('a second page only when the frame\'s own cells fill the first', () => {
  const a = new Allocator({width: 100, height: 8, maxPages: 2});
  a.begin(); a.allocate('a', 100, 4); a.allocate('b', 100, 4);
  a.begin(); a.allocate('c', 100, 4);
  assert.equal(a.pages.length, 1, 'a stale shelf is reused before a page is made');
  a.allocate('d', 100, 4);
  assert.equal(a.pages.length, 1);
  const e = a.allocate('e', 100, 4);
  assert.equal(a.pages.length, 2); assert.equal(e.page, 1);
  assert.equal(a.allocate('f', 100, 4).page, 1);
  assert.equal(a.allocate('g', 100, 4), null, 'both pages full of this frame\'s cells: dropped');
  assert.equal(a.dropped, 1);
  sound(a);
});

test('atlas reset and generation; a cell wider than a page is dropped', () => {
  const a = new Allocator({width: 64, height: 64});
  a.begin(); const c = a.allocate('a', 10, 10); const g = a.generation;
  a.reset();
  assert.equal(a.generation, g + 1); assert.equal(a.cells.size, 0); assert.equal(c.page, -1);
  a.begin(); assert.equal(a.touch('a'), null);
  assert.equal(a.allocate('wide', 65, 4), null); assert.equal(a.allocate('tall', 4, 65), null); assert.equal(a.dropped, 2);
  assert.equal(CLASS, 4);
});

test('many frames of random lines: never overlapping, this frame\'s cells always kept', () => {
  let seed = 7; const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const a = new Allocator({width: 256, height: 128, maxPages: 2});
  for (let frame = 0; frame < 400; frame++) {
    a.begin();
    const want = Array.from({length: 1 + Math.floor(random() * 12)}, () => Math.floor(random() * 60));
    const got = new Map();
    want.forEach(key => { const c = a.touch(key); if (c) got.set(key, c); });
    want.forEach(key => { if (!got.has(key)) { const c = a.allocate(key, 20 + key * 3, 8 + (key % 5) * 5); if (c) got.set(key, c); } });
    for (const [key, c] of got) assert.ok(a.cells.get(key) === c && c.page >= 0, 'frame ' + frame + ' key ' + key);
    assert.ok(a.fresh.every(c => c.page >= 0 && a.cells.get(c.key) === c), 'frame ' + frame + ': fresh cells live');
    assert.equal(a.texels, live(a).reduce((s, c) => s + c.w * c.h, 0), 'frame ' + frame + ': texels');
    sound(a);
  }
  assert.ok(a.evicted > 0);
});
