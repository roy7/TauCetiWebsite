// The GL renderer's names (DESIGN-V2-G2B.md 7.3) in plain Node, with no GL:
//   node --test atlas/tests/gl-names.test.mjs
// The lines: name-styles.js's wrapText and normalizeText against graph.js's own, taken from its source.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (files, extra = {}) => { const window = {}, context = vm.createContext({window, ...extra}); files.forEach(f => vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), context)); return window; };
const {TauGLNameStyles} = load(['atlas/src/gl/name-styles.js']);

// graph.js's normalizeText, wrapLines and wrapText, cut out of its source as they are.
function svgWrap() {
  const src = readFileSync(join(ROOT, 'atlas/src/graph.js'), 'utf8');
  const cut = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
  const code = cut('  const normalizeText =', '\n') + '\n' + cut('  const wrappedTexts = new Map();', '\n  class TauGraph') + '\n;({ wrapText, normalizeText })';
  return vm.runInNewContext(code, {});
}

test('wrapText and normalizeText are graph.js\'s', () => {
  const svg = svgWrap(), gl = TauGLNameStyles;
  const texts = ['Number Theory', 'ALGEBRAIC GEOMETRY AND THE THEORY OF SCHEMES', 'linearAlgebra_moduleTheory', 'Supercalifragilisticexpialidocious and more',
    'a', '', '   ', 'x'.repeat(70), 'The Fundamental Theorem of Arithmetic, again.', 'Hölder–Brascamp–Lieb inequalities: the end-point case;',
    'Ends with a dash -', 'a b c d e f g h i j k l m n o p q r s t u v w x y z', 'Café über naïve résumé façade', 'ζ(s) and L-functions', 42, null, undefined];
  for (const text of texts) {
    assert.equal(gl.normalizeText(text), svg.normalizeText(text), String(text));
    for (const [chars, lines] of [[28, 2], [21, 2], [16, 1], [20, 2], [18, 2], [24, 2], [26, 2], [40, 3], [48, 1], [3, 2]]) {
      assert.deepEqual(Array.from(gl.wrapText(text, chars, lines)), Array.from(svg.wrapText(text, chars, lines)), `${text} ${chars}x${lines}`);
    }
  }
});

test('the style table: a row for every kind, rows by flags', () => {
  const {ROWS, ROW, rowOf} = TauGLNameStyles;
  for (const kind of ['core', 'field', 'galaxy', 'emptysector', 'disksector', 'constellation', 'star', 'artefact', 'mathlib', 'planet', 'card', 'moon', 'ring']) assert.ok(rowOf(kind, false, false, 1) >= 0, kind);
  assert.equal(ROWS[rowOf('galaxy', true)].name, 'galaxyField');
  assert.equal(ROWS[rowOf('mathlib', false, true)].name, 'mathlibLandmark');
  assert.equal(ROWS[rowOf('card', false, false, 0)].name, 'cardHead');
  assert.equal(ROWS[ROW.ring].opacity, .75);
  assert.equal(TauGLNameStyles.font(ROW.artefact, 10), "italic 500 10px " + TauGLNameStyles.FAMILY);
});
