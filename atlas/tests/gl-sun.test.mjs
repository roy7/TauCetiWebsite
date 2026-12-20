// The sun's granule grid (atlas/src/gl/program-sun.js, bin) replayed in plain Node, with no GL:
//   node --test atlas/tests/gl-sun.test.mjs
// A (sub)pixel narrow enough for the grid (1.2 w <= MARGIN) must find in its cell every granule that covers any of it,
// so that the grid's picture is the full loop's: the granules' layer worked out both ways at many points agrees.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const window = {TauGL: {CAMERA_GLSL: '', CAMERA_UNIFORMS: [], COVERAGE_GLSL: ''}};
for (const file of ['program-sun.js', 'scene.js']) vm.runInNewContext(readFileSync(join(ROOT, 'atlas/src/gl', file), 'utf8'), {window});
const {bin, GRID, MARGIN} = window.TauGLSun;
const sun = window.TauGLScene.packSun({id: 'core', x: 0, y: 0, r: 60});
const grid = bin(sun.granules);

// context.js, COVERAGE_GLSL's discCover.
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const discCover = (d, r) => { const e = Math.max(r, .75); return clamp(Math.sqrt(e * e - 1 / 12) - d + .5, 0, 1) * (r * r) / (e * e); };
// The cell the shader reads for q (float maths, as the GPU's).
const cellOf = (x, y) => { const f = v => clamp(Math.floor(Math.fround(Math.fround(v + 1) * (GRID / 2))), 0, GRID - 1); return f(x) + GRID * f(y); };
// The granules' layer (one colour): its opacity, laid over nothing, with the granules given.
const layer = (x, y, w, list) => { let keep = 1; for (const i of list) { const g = sun.granules.subarray(i * 4, i * 4 + 4), cover = discCover(Math.hypot(x - g[0], y - g[1]) / w, g[2] / w); if (cover > 0) keep *= 1 - g[3] * cover; } return 1 - keep; };
const all = [...Array(90).keys()];

let seed = 7;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;

test('the grid: few granules a cell, every one in the cells its edge reaches', () => {
  assert.equal(grid.cells.length, GRID * GRID);
  assert.ok(grid.slots <= 8, 'slots ' + grid.slots);
  assert.equal(new Set(grid.cells.flat()).size, 90);
});

test('every granule covering a narrow (sub)pixel is in its cell, and the layer is the full loop\'s', () => {
  let checked = 0, covered = 0;
  for (let n = 0; n < 200000; n++) {
    const w = MARGIN / 1.2 * (random() < .3 ? 1 : random()), x = random() * 2.2 - 1.1, y = random() * 2.2 - 1.1;
    if (Math.hypot(x, y) >= .96 + 1.5 * w) continue;
    checked++;
    const cell = grid.cells[cellOf(x, y)];
    for (const i of all) {
      const g = sun.granules.subarray(i * 4, i * 4 + 4);
      if (discCover(Math.hypot(x - g[0], y - g[1]) / w, g[2] / w) > 0) { covered++; assert.ok(cell.includes(i), `granule ${i} missing at (${x}, ${y}), w ${w}`); }
    }
    assert.ok(Math.abs(layer(x, y, w, cell) - layer(x, y, w, all)) < 1e-9);
  }
  assert.ok(checked > 100000 && covered > 10000, `${checked} points, ${covered} covered`);
});

test('the table: each cell\'s granules in its row, radius 0 after the last', () => {
  grid.cells.forEach((list, c) => {
    for (let s = 0; s < grid.slots; s++) {
      const at = (c * grid.slots + s) * 4, row = Array.from(grid.data.subarray(at, at + 4));
      assert.deepEqual(row, s < list.length ? Array.from(sun.granules.subarray(list[s] * 4, list[s] * 4 + 4)) : [0, 0, 0, 0]);
    }
  });
});
