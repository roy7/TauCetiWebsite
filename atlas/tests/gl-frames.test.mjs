// The GL renderer's frame loop (atlas/src/gl/context.js, FrameLoop; DESIGN-V2-G3.md 8.2) in plain Node, with a stub
// requestAnimationFrame: two kinds of request, a top-only frame never losing a pending map request.
//   node --test atlas/tests/gl-frames.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
function loop() {
  const queued = [], c = vm.createContext({requestAnimationFrame: f => { queued.push(f); return queued.length; }, cancelAnimationFrame: h => { queued[h - 1] = null; }});
  c.window = c;
  vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/context.js'), 'utf8'), c);
  const drawn = [], L = new c.TauGL.FrameLoop(part => { drawn.push(part); L.drawn(part !== 'top'); });
  const tick = () => { const f = queued.shift(); if (f) f(); };
  return {L, drawn, tick, queued};
}

test('a map request draws the map; a top request only the top', () => {
  const {L, drawn, tick} = loop();
  L.request(); assert.ok(L.pending); tick(); assert.deepEqual(drawn, ['map']); assert.ok(!L.pending);
  L.request('top'); tick(); assert.deepEqual(drawn, ['map', 'top']);
});

test('a map request made while a top frame is queued is drawn in that same callback', () => {
  const {L, drawn, tick, queued} = loop();
  L.request('top'); L.request(); assert.equal(queued.length, 1, 'one frame asked for'); tick();
  assert.deepEqual(drawn, ['map']);
  L.request(); L.request('top'); tick(); assert.deepEqual(drawn, ['map', 'map']);
});

test('a top-only draw leaves a pending map request; a direct draw satisfies both', () => {
  const {L} = loop();
  L.request(); L.drawn(false); assert.ok(L.map, 'map still due'); assert.ok(!L.top);
  L.drawn(); assert.ok(!L.map && !L.top && !L.dirty);
  L.request('top'); assert.ok(!L.map && L.top);
});

test('stop cancels the frame and the requests; nothing is drawn after', () => {
  const {L, drawn, tick} = loop();
  L.request(); L.stop(); tick(); assert.deepEqual(drawn, []); assert.ok(!L.dirty);
  L.request(); tick(); assert.deepEqual(drawn, [], 'stopped: no frame asked for');
  // A request made while stopped is remembered: the first frame after start draws the map.
  L.start(); L.request('top'); tick(); assert.deepEqual(drawn, ['map']);
});

// ----- G3 review (SONNET-MEDIUM): the corners the mutants found -----
test('a map request asks for the top too; dirty follows either flag', () => {
  const {L, tick} = loop();
  assert.ok(!L.dirty);
  L.request(); assert.ok(L.map && L.top, 'map and top');
  tick(); assert.ok(!L.dirty);
  L.request('top'); assert.ok(L.dirty && !L.map, 'a top request alone is dirty');
  tick(); assert.ok(!L.dirty);
});

test('stop cancels the queued frame; a request while stopped asks for none; start lets requests through again', () => {
  const {L, drawn, tick, queued} = loop();
  L.request(); assert.equal(queued.length, 1);
  L.stop(); assert.equal(queued[0], null, 'cancelAnimationFrame called'); assert.ok(!L.pending);
  queued.length = 0;
  L.request(); L.request('top'); assert.equal(queued.length, 0, 'nothing asked for while stopped'); assert.ok(!L.pending);
  L.start(); L.request(); assert.equal(queued.length, 1); tick(); assert.deepEqual(drawn, ['map']);
});

test('a frame already handed out when stop came (its cancel too late) draws nothing', () => {
  const queued = [], c = vm.createContext({requestAnimationFrame: f => { queued.push(f); return queued.length; }, cancelAnimationFrame: () => {}});
  c.window = c;
  vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/context.js'), 'utf8'), c);
  const drawn = [], L = new c.TauGL.FrameLoop(part => drawn.push(part));
  // A request while stopped sets its flags (start draws them) but the late frame still draws nothing.
  L.request(); L.stop(); L.request(); assert.ok(L.map); queued.shift()();
  assert.deepEqual(drawn, []);
});

test('a top request then a map request while queued: one frame, the map; then a top request alone: the top', () => {
  const {L, drawn, tick, queued} = loop();
  L.request('top'); assert.ok(L.top && !L.map);
  L.request(); assert.equal(queued.length, 1); assert.ok(L.map && L.top);
  tick(); assert.deepEqual(drawn, ['map']); assert.ok(!L.pending && !L.dirty);
  L.request('top'); tick(); assert.deepEqual(drawn, ['map', 'top']);
});

// The map copy (context.js, mapCopy) against a stub WebGL2 context that records its calls: the quad by default on every
// platform (the blit onto the canvas copied nothing on ANGLE/Direct3D 11's top-only frames, with no error), the blit
// only when a check asks for it.
function copier(error) {
  const calls = [], c = vm.createContext({});
  c.window = c;
  vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/context.js'), 'utf8'), c);
  const gl = new Proxy({}, {get: (o, name) => typeof name !== 'string' ? undefined
    : /^[A-Z_0-9]+$/.test(name) ? name
    : (...args) => { calls.push(name); return name === 'getError' ? (calls.includes('blitFramebuffer') ? error : 'NO_ERROR') : name === 'isContextLost' ? false : {}; }});
  const copy = c.TauGL.mapCopy(gl), target = {width: 8, height: 4, fbo: {}, texture: {}};
  calls.length = 0;
  return {copy, target, calls};
}

test('the map copy: the quad by default, never a blit', () => {
  const {copy, target, calls} = copier('NO_ERROR');
  for (const how of [undefined, null, 'quad']) {
    calls.length = 0;
    assert.equal(copy.copy(target, how), 'quad');
    assert.ok(calls.includes('drawArrays') && !calls.includes('blitFramebuffer'), String(how));
  }
  calls.length = 0;
  assert.equal(copy.copy(target, 'linear'), 'quad');
  assert.ok(calls.includes('texParameteri') && !calls.includes('blitFramebuffer'));
});

test('the map copy: the blit when a check asks for it; a refused blit reported, not replaced', () => {
  let {copy, target, calls} = copier('NO_ERROR');
  assert.equal(copy.copy(target, 'blit'), 'blit');
  assert.ok(calls.includes('blitFramebuffer') && !calls.includes('drawArrays'));
  ({copy, target, calls} = copier('INVALID_OPERATION'));
  assert.equal(copy.copy(target, 'blit'), 'refused');
  calls.length = 0;
  assert.equal(copy.copy(target, 'blit'), 'refused');
  assert.ok(!calls.includes('blitFramebuffer') && !calls.includes('drawArrays'));
  assert.equal(copy.copy(target), 'quad');
});
