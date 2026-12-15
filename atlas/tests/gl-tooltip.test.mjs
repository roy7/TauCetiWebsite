// The GL renderer's tooltip rules (atlas/src/gl/tooltip.js; DESIGN-V2-G2C.md 6) in plain Node with a stand-in DOM and
// mocked timers: node --test atlas/tests/gl-tooltip.test.mjs
import {test, mock} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const node = () => ({style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; }, offsetWidth: 120, offsetHeight: 40, textContent: ''});
const made = [];
const document = {createElement: () => { const n = node(); made.push(n); return n; }, head: {appendChild() {}}, body: {appendChild() {}}, documentElement: {clientWidth: 1000, clientHeight: 800}};

function load() {
  mock.timers.enable({apis: ['setTimeout']});
  const context = vm.createContext({document, setTimeout, clearTimeout}); context.window = context;
  vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/tooltip.js'), 'utf8'), context);
  return context.TauGLTooltip;
}

test('the tooltip: 500 ms at rest, restarted by moves, put below the mouse, kept still, hidden by a change', () => {
  const T = load(), t = T.create();
  assert.equal(T.TOOLTIP_DELAY, 500);
  t.update('roadmap|r1', 'R1\nClick to open', true, 100, 100, false);
  mock.timers.tick(400);
  t.update('roadmap|r1', 'R1\nClick to open', true, 110, 100, false);  // restarts
  mock.timers.tick(400); assert.equal(t.state().shown, false);
  mock.timers.tick(100); assert.equal(t.state().shown, true);
  assert.deepEqual([...t.state().box], ['110px', '120px']);
  t.update('roadmap|r1', 'R1\nClick to open', true, 150, 130, false);  // stays put
  assert.deepEqual([...t.state().box], ['110px', '120px']);
  t.update('roadmap|r2', 'R2', false);  // a frame: another owner under the still mouse
  assert.equal(t.state().shown, false); assert.equal(t.state().pending, true);
  mock.timers.tick(500); assert.equal(t.state().shown, true); assert.equal(t.state().text, 'R2');
  t.update('name|g1', null, true, 150, 131, false);  // a name: none
  assert.equal(t.state().shown, false); mock.timers.tick(1000); assert.equal(t.state().shown, false);
  mock.timers.reset();
});

test('the tooltip: a press holds it until the next move; coarse never; out, hide; kept inside the viewport', () => {
  const T = load(), t = T.create();
  t.update('star|s1', 'S1', true, 100, 100, false); mock.timers.tick(500); assert.equal(t.state().shown, true);
  t.press(); assert.equal(t.state().shown, false);
  mock.timers.tick(1000); assert.equal(t.state().shown, false);
  t.update('star|s1', 'S1', true, 101, 100, false); mock.timers.tick(500); assert.equal(t.state().shown, true);
  t.hide(); assert.equal(t.state().shown, false);
  t.out(); t.update('star|s1', 'S1', true, 990, 790, true); mock.timers.tick(1000); assert.equal(t.state().shown, false, 'coarse');
  t.update('star|s2', 'S2', true, 990, 790, false); mock.timers.tick(500);
  assert.deepEqual([...t.state().box], ['880px', '746px'], 'kept inside the viewport (left of and above the mouse)');
  t.destroy(); assert.equal(t.state().shown, false);
  mock.timers.reset();
});

test('the tooltip: after a press, a frame\'s new owner starts no timer; the next move does', () => {
  const T = load(), t = T.create();
  t.update('star|s1', 'S1', true, 100, 100, false); mock.timers.tick(500); assert.equal(t.state().shown, true);
  t.press();
  t.update('star|s2', 'S2', false); assert.equal(t.state().pending, false, 'held: no timer on a frame');
  mock.timers.tick(1000); assert.equal(t.state().shown, false);
  t.update('star|s2', 'S2', true, 102, 100, false); assert.equal(t.state().pending, true);
  mock.timers.tick(500); assert.equal(t.state().shown, true); assert.equal(t.state().text, 'S2');
  t.destroy(); mock.timers.reset();
});

test('the tooltip: the same owner with no title hides it; hide stops a pending one; destroy removes its style', () => {
  made.length = 0;
  const T = load(), t = T.create();
  t.update('star|s1', 'S1', true, 100, 100, false); mock.timers.tick(500); assert.equal(t.state().shown, true);
  t.update('star|s1', null, false); assert.equal(t.state().shown, false, 'its title gone');
  t.update('star|s2', 'S2', true, 101, 100, false); assert.equal(t.state().pending, true);
  t.hide(); mock.timers.tick(1000); assert.equal(t.state().shown, false, 'hidden before it showed: no late show');
  t.destroy();
  assert.ok(made.length >= 2 && made.every(n => n.removed), 'the style and the element are removed');
  mock.timers.reset();
});
