// The GL renderer's link card (atlas/src/gl/card.js; DESIGN-V2-G3.md 4) in plain Node, on a few stub DOM elements:
//   node --test atlas/tests/gl-card.test.mjs
// Its kept rect is relative to the box (true after a scroll or a layout shift above the box: G3 review); its content
// is made again when any part of it changes, the source end's prefix included.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// A stub element: attributes, children, a class query, a client rect given by the test (at: () => rect).
function element(tag) {
  const e = {tag, attrs: {}, children: [], style: {}, parent: null, listeners: 0, textContent: '',
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
    appendChild(c) { c.parent = this; this.children.push(c); return c; },
    remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; },
    get firstChild() { return this.children[0] || null; },
    addEventListener() { this.listeners++; },
    getComputedTextLength() { return this.textContent.length * 7; },
    querySelector(sel) { const cls = sel.replace(/^\./, ''); const walk = n => { for (const c of n.children) { if ((c.attrs.class || '') === cls) return c; const f = walk(c); if (f) return f; } return null; }; return walk(this); },
    getBoundingClientRect() { return this.at ? this.at() : {left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0}; },
    contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }};
  return e;
}
function load() {
  const made = [], c = vm.createContext({document: {createElementNS: (ns, tag) => { const e = element(tag); made.push(e); return e; }}});
  c.window = c;
  vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/card.js'), 'utf8'), c);
  return {C: c.TauGLCard, made};
}
const content = (pre0 = '', pre1 = '→ ') => ({linkId: 'roadmap:1', coarse: false, caption: 'Roadmap prerequisite', ends: [['a', pre0, 'Alpha'], ['b', pre1, 'Beta']]});

test('rect: relative to the box, and still true after the page scrolls (box and card move together)', () => {
  const {C, made} = load(), box = element('div');
  let scroll = 0;
  box.at = () => ({left: 50, top: 200 - scroll, right: 850, bottom: 800 - scroll});
  const card = C.create(box, () => {});
  card.view(800, 600); card.update(content(), 1); card.place(100, 40);
  const rectEl = made.find(e => e.attrs.class === 'tau-link-card-box');
  rectEl.at = () => ({left: 150, top: 240 - scroll, right: 330, bottom: 300 - scroll});
  assert.deepEqual({...card.rect()}, {left: 100, top: 40, right: 280, bottom: 100});
  // The page scrolls by 120 px: the kept rect (not read again) is still the card's place in the box.
  scroll = 120;
  const kept = card.rect();
  assert.deepEqual({...kept}, {left: 100, top: 40, right: 280, bottom: 100});
  // Kept, not read again: the layout is not asked while the card stays (a changed layout read is not seen until a move).
  rectEl.at = () => ({left: 0, top: 0, right: 1, bottom: 1});
  assert.deepEqual({...card.rect()}, {left: 100, top: 40, right: 280, bottom: 100});
  // Read afresh after a move: the same, relative to the box.
  card.place(101, 40); rectEl.at = () => ({left: 151, top: 240 - scroll, right: 331, bottom: 300 - scroll});
  assert.deepEqual({...card.rect()}, {left: 101, top: 40, right: 281, bottom: 100});
});

test('update: made again when the source end\'s prefix changes (the content key has every part)', () => {
  const {C} = load(), box = element('div'), card = C.create(box, () => {});
  card.view(800, 600);
  card.update(content(), 1);
  const g = box.children[0].children.find(c => c.attrs.class === 'tau-link-card'), first = g.children[2];
  card.update(content(), 1);
  assert.equal(g.children[2], first, 'same content: kept');
  card.update(content('x '), 1);
  assert.notEqual(g.children[2], first, 'source prefix changed: made again');
  const label = g.children[2].children.find(c => c.tag === 'text');
  assert.equal(label.textContent, 'x Alpha');
  card.update(content('x ', '↔ '), 1);
  assert.equal(g.children[3].children.find(c => c.tag === 'text').textContent, '↔ Beta');
});
