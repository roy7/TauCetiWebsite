// The GL renderer's hover, click and press rules in plain Node:
//   node --test atlas/tests/gl-hover.test.mjs
// (1) a hand-made table per rule of graph.js's handlers, on fine and coarse pointers; (2) the SVG page's
// recorded mouse path (record_gl_pick_fixture.py) replayed through the machine with the SVG's own picks; (3) the press's
// bookkeeping. Each mutation of the machine (its test hooks) must make (1) or (2) fail.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const context = vm.createContext({}); context.window = context;
vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/hover.js'), 'utf8'), context);
const RAW = context.TauGLHover;
// Plain objects from the vm context (its Object prototype differs), so that deepStrictEqual compares values.
const plain = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const H = {...RAW, clickAction: (...a) => plain(RAW.clickAction(...a)), click: (...a) => plain(RAW.click(...a))};

const pick = (tier, id, extra = {}) => ({id, tier, kind: {roadmap: 'constellation', star: 'star', artefact: 'artefact', core: 'core', name: 'galaxy', link: 'link'}[tier], index: 0, ...extra});
const R1 = pick('roadmap', 'r1'), R2 = pick('roadmap', 'r2'), S1 = pick('star', 's1'), A1 = pick('artefact', 'a1'), C = pick('core', 'core');
const N1 = pick('name', 'g1'), N2 = pick('name', 'g2'), NF = pick('name', 'f1', {kind: 'field'}), L1 = pick('link', 'star:3', {source: 'r1', target: 'r9'}), LG = pick('link', 'star:4', {source: 'g1', target: 'r9'});
const always = () => true;

// One case: the graph's state g, the machine's `under` to start from, then steps; the graph's state after each step is
// what the machine returned (as graph-gl.js applies it). Returns the state at the end.
function run(steps, start = {}, mtest) {
  const m = H.create(mtest), g = {hoveredId: null, hoveredLinkId: null, diskState: 'closed', isCoarse: false, pointerAtTravel: null, dragging: false, focusHover: false, ...start.g};
  m.under = start.under || null; m.lastMouse = start.lastMouse || null;
  for (const [kind, ...a] of steps) {
    let w = null;
    if (kind === 'move') w = H.move(m, g, a[0], a[1] ?? 50, a[2] ?? 50, a[3] || always);
    else if (kind === 'out') w = H.out(m, g, a[0]);
    else if (kind === 'frame') w = H.frame(m, g, a[0], a[1] || always);
    else if (kind === 'reset') H.reset(m, a[0]);
    if (w) { g.hoveredId = w.hoveredId; g.hoveredLinkId = w.hoveredLinkId; if (w.focusHover !== undefined) g.focusHover = w.focusHover; if (w.disk) g.diskState = w.disk; }
  }
  return {g, m};
}

// The rule table: [description, steps, start, expected { hoveredId?, diskState?, hoveredLinkId?, under? }].
const RULES = [
  ['fine: entering a roadmap hovers it', [['move', R1]], {}, {hoveredId: 'r1'}],
  ['fine: roadmap to roadmap, leave then enter', [['move', R1], ['move', R2]], {}, {hoveredId: 'r2'}],
  ['fine: off a roadmap clears', [['move', R1], ['move', null]], {}, {hoveredId: null}],
  ['fine: a layer and a paper hover too', [['move', S1], ['move', A1]], {}, {hoveredId: 'a1'}],
  ['coarse: entering hovers nothing', [['move', R1]], {g: {isCoarse: true}}, {hoveredId: null}],
  ['coarse: leaving keeps the hover', [['move', null]], {g: {isCoarse: true, hoveredId: 'r1'}, under: R1}, {hoveredId: 'r1'}],
  ['resting: no enter within 1.5 px of the travel\'s point', [['move', R1, 10.5, 10]], {g: {pointerAtTravel: [10, 10]}}, {hoveredId: null}],
  ['resting: a 2 px move enters', [['move', R1, 12, 10]], {g: {pointerAtTravel: [10, 10]}}, {hoveredId: 'r1'}],
  ['resting: a frame under the resting mouse enters nothing', [['frame', R2]], {g: {pointerAtTravel: [10, 10]}, lastMouse: [10, 10]}, {hoveredId: null, under: 'r2'}],
  ['resting: a move within the same roadmap is no new enter', [['move', R2, 13, 10]], {g: {pointerAtTravel: [10, 10]}, under: R2, lastMouse: [10, 10]}, {hoveredId: null}],
  ['keepsHover: onto the hovered roadmap\'s link keeps it', [['move', L1]], {g: {hoveredId: 'r1'}, under: R1}, {hoveredId: 'r1'}],
  ['keepsHover: onto another roadmap\'s link clears it', [['move', pick('link', 'x', {source: 'r7', target: 'r8'})]], {g: {hoveredId: 'r1'}, under: R1}, {hoveredId: null}],
  ['keepsHover: onto the sun clears the roadmap and peeks', [['move', C]], {g: {hoveredId: 'r1'}, under: R1}, {hoveredId: null, diskState: 'peek'}],
  ['names: entering an area\'s name hovers its area', [['move', N1]], {}, {hoveredId: 'g1'}],
  ['names: entering a field\'s name hovers its field', [['move', NF]], {}, {hoveredId: 'f1'}],
  ['names: a name\'s leave has no keepsHover', [['move', LG]], {g: {hoveredId: 'g1'}, under: N1}, {hoveredId: null}],
  ['names: coarse, a name\'s leave keeps the hover', [['move', null]], {g: {isCoarse: true, hoveredId: 'g1'}, under: N1}, {hoveredId: 'g1'}],
  ['names: name to name', [['move', N1], ['move', N2]], {}, {hoveredId: 'g2'}],
  ['names: resting, no enter', [['move', N1, 10, 10]], {g: {pointerAtTravel: [10, 10]}}, {hoveredId: null}],
  ['sun: entering peeks a closed disk', [['move', C]], {}, {diskState: 'peek', hoveredId: null}],
  ['sun: leaving closes a peek', [['move', C], ['move', null]], {}, {diskState: 'closed'}],
  ['sun: resting does not stop the peek', [['move', C, 10, 10]], {g: {pointerAtTravel: [10, 10]}}, {diskState: 'peek'}],
  ['sun: coarse, no peek', [['move', C]], {g: {isCoarse: true}}, {diskState: 'closed'}],
  ['sun: coarse, leaving closes a peek (no coarse test)', [['move', null]], {g: {isCoarse: true, diskState: 'peek'}, under: C}, {diskState: 'closed'}],
  ['sun: an open disk neither peeks nor closes', [['move', C], ['move', null]], {g: {diskState: 'open'}}, {diskState: 'open'}],
  ['sun: the sun to a roadmap, closed then hovered', [['move', C], ['move', R1]], {}, {diskState: 'closed', hoveredId: 'r1'}],
  ['out: leaving the box leaves what was under', [['move', R1], ['out', true]], {}, {hoveredId: null, under: null}],
  ['out: onto a control over the map leaves too', [['move', N1], ['out', false]], {}, {hoveredId: null}],
  ['removal: a hovered roadmap dropped from the frame gets no leave', [['frame', null, p => p.id !== 'r1']], {g: {hoveredId: 'r1'}, under: R1, lastMouse: [50, 50]}, {hoveredId: 'r1', under: null}],
  ['removal: then what is there is entered', [['frame', R2, p => p.id !== 'r1']], {g: {hoveredId: 'r1'}, under: R1, lastMouse: [50, 50]}, {hoveredId: 'r2'}],
  ['removal: a move off a removed roadmap is no leave', [['move', null, 60, 60, p => p.id !== 'r1']], {g: {hoveredId: 'r1'}, under: R1, lastMouse: [50, 50]}, {hoveredId: 'r1'}],
  ['reset: a re-made mark under the mouse is entered again at the next frame', [['reset', ['roadmap']], ['frame', R1]], {g: {hoveredId: null}, under: R1, lastMouse: [50, 50]}, {hoveredId: 'r1'}],
  ['reset: other tiers keep theirs', [['reset', ['roadmap']], ['frame', N1]], {g: {hoveredId: null}, under: N1, lastMouse: [50, 50]}, {hoveredId: null}],
  ['frame: without a mouse position nothing happens', [['frame', R1]], {}, {hoveredId: null}],
  ['link: its move picks it out away from the hovered node', [['move', L1]], {g: {hoveredId: 'r1'}, under: R1}, {hoveredLinkId: 'star:3', hoveredId: 'r1'}],
  ['link: leaving it for elsewhere clears both', [['move', null]], {g: {hoveredId: 'r1', hoveredLinkId: 'star:3'}, under: L1}, {hoveredLinkId: null, hoveredId: null}],
  ['link: leaving it for its hovered roadmap keeps the roadmap', [['move', R1]], {g: {hoveredId: 'r1', hoveredLinkId: 'star:3'}, under: L1}, {hoveredLinkId: null, hoveredId: 'r1'}],
  ['focus: the mouse entering the object a stop\'s focus hovers makes the hover the mouse\'s', [['move', R1]], {g: {hoveredId: 'r1', focusHover: true}}, {hoveredId: 'r1', focusHover: false}],
  ['focus: a move that enters nothing leaves the stop\'s hover', [['move', null]], {g: {hoveredId: 'r1', focusHover: true}}, {hoveredId: 'r1', focusHover: true}],
  ['focus: onto a link of the object it keeps it', [['move', L1]], {g: {hoveredId: 'r1', focusHover: true}, under: R1}, {hoveredId: 'r1', focusHover: true}],
  ['link: resting after a travel, no pick-out', [['move', L1, 10, 10]], {g: {hoveredId: 'r1', pointerAtTravel: [10, 10]}, under: R1}, {hoveredLinkId: null}],
  ['link: coarse, its move does nothing and its leave keeps', [['move', L1], ['move', null]], {g: {isCoarse: true, hoveredId: 'r1'}, under: R1}, {hoveredLinkId: null, hoveredId: 'r1'}],
  ['link: a removed link under the mouse is no leave', [['frame', null, p => p.tier !== 'link']], {g: {hoveredId: 'r1', hoveredLinkId: 'star:3'}, under: L1, lastMouse: [50, 50]}, {hoveredLinkId: 'star:3', hoveredId: 'r1'}],
  ['card: from a link onto the hovered roadmap\'s card end keeps the roadmap', [['move', pick('card', 'r1')]], {g: {hoveredId: 'r1', hoveredLinkId: 'star:3'}, under: L1}, {hoveredId: 'r1', hoveredLinkId: null}],
  ['card: from a roadmap onto the card\'s box clears it', [['move', pick('card', null)]], {g: {hoveredId: 'r1'}, under: R1}, {hoveredId: null}],
  ['card: a move over the card is not leaving the chart (under is the card)', [['move', pick('card', null)]], {g: {}}, {under: null}],
  ['live: an open pull request has no hover; leaving a roadmap for it clears the roadmap', [['move', pick('live', 'k1')]], {g: {hoveredId: 'r1'}, under: R1}, {hoveredId: null}]
];

// The box's click and the clicks with the machine's test hooks.
function boxFailures(mtest) {
  const out = [], m = H.create(mtest);
  H.press(m, R1); H.release(m, null, false);
  const a = plain(H.boxClick(m, true));
  if (JSON.stringify(a) !== JSON.stringify({clear: true})) out.push('a pointer click on the box clears: ' + JSON.stringify(a));
  if (m.down !== undefined) out.push('the box click lets the canvas\'s press go');
  const later = H.click(m, R2, false);
  if (JSON.stringify(later) !== JSON.stringify({select: 'r2'})) out.push('a later script click on the canvas uses its own pick: ' + JSON.stringify(later));
  if (H.boxClick(H.create(mtest), false) !== null) out.push('a script click on the box does nothing');
  const live = pick('live', 'k1', {url: 'u'}), mm = H.create(mtest);
  H.press(mm, live); H.release(mm, live, true);
  if (JSON.stringify(H.click(mm, live, true)) !== JSON.stringify({open: 'u'})) out.push('an open pull request opens after a pinch');
  return out;
}

function ruleFailures(mtest) {
  const out = boxFailures(mtest);
  for (const [what, steps, start, want] of RULES) {
    const {g, m} = run(steps, start, mtest);
    for (const [k, v] of Object.entries(want)) {
      const got = k === 'under' ? (m.under && m.under.id) : g[k];
      if (got !== v) out.push(`${what}: ${k} ${got}, expected ${v}`);
    }
  }
  return out;
}

const CLICKS = [
  ['same roadmap selects it', R1, R1, false, {select: 'r1'}],
  ['same layer selects it', S1, S1, false, {select: 's1'}],
  ['same area name selects the area', N1, N1, false, {select: 'g1'}],
  ['same field name travels to it', NF, NF, false, {zoomTo: 'f1'}],
  ['the sun toggles the disk', C, C, false, {toggleDisk: true}],
  ['the bare map clears', null, null, false, {clear: true}],
  ['roadmap then bare map clears', R1, null, false, {clear: true}],
  ['bare map then roadmap clears', null, R1, false, {clear: true}],
  ['name then bare map clears', N1, null, false, {clear: true}],
  ['bare map then name clears', null, N1, false, {clear: true}],
  ['two roadmaps: nothing', R1, R2, false, null],
  ['a roadmap and a name: nothing', R1, N1, false, null],
  ['a name and a roadmap: nothing', N1, R1, false, null],
  ['two names: nothing', N1, N2, false, null],
  ['the sun and a roadmap: nothing', C, R1, false, null],
  ['suppressed after a pinch: a roadmap does nothing', R1, R1, true, null],
  ['suppressed after a pinch: the sun does nothing', C, C, true, null],
  ['suppressed after a pinch: the background still clears', null, null, true, {clear: true}],
  ['the same link toggles it', L1, L1, false, {toggleLink: 'star:3'}],
  ['a link suppressed after a pinch does nothing', L1, L1, true, null],
  ['two links: nothing', L1, LG, false, null],
  ['an open pull request opens its page', pick('live', 'k1', {url: 'https://x.invalid/1'}), pick('live', 'k1', {url: 'https://x.invalid/1'}), false, {open: 'https://x.invalid/1'}],
  ['an open pull request opens after a pinch too', pick('live', 'k1', {url: 'https://x.invalid/1'}), pick('live', 'k1', {url: 'https://x.invalid/1'}), true, {open: 'https://x.invalid/1'}],
  ['a link then the bare map clears', L1, null, false, {clear: true}]
];

test('the rule table holds', () => { assert.deepEqual(ruleFailures(), []); });

test('the click table, the press focus, the cursor', () => {
  for (const [what, down, up, suppressed, want] of CLICKS) assert.deepEqual(H.clickAction(down, up, suppressed), want, what);
  assert.equal(H.pressFocus(R1), 'r1'); assert.equal(H.pressFocus(S1), 's1'); assert.equal(H.pressFocus(A1), 'a1'); assert.equal(H.pressFocus(C), 'core');
  assert.equal(H.pressFocus(N1), null); assert.equal(H.pressFocus(null), null);
  assert.equal(H.cursorOf(R1), 'pointer'); assert.equal(H.cursorOf(N1), 'pointer'); assert.equal(H.cursorOf(null), '');
});

test('the press\'s bookkeeping: used once, cleared by cancel, a script\'s click uses its own pick', () => {
  const m = H.create();
  H.press(m, R1); H.release(m, R1, true);
  assert.deepEqual(H.click(m, R1, false), {select: 'r1'});
  assert.equal(m.down, undefined); assert.equal(m.up, undefined);
  // A drag past the click distance: no click; the next task's timer (graph-gl.js) cancels.
  H.press(m, R1); H.release(m, R2, true); H.cancel(m);
  assert.equal(m.down, undefined); assert.equal(m.up, undefined);
  // A later script click (no press) uses its own pick for both ends.
  assert.deepEqual(H.click(m, null, false), {clear: true});
  assert.deepEqual(H.click(m, R2, false), {select: 'r2'});
  // A mouseup outside the canvas: no up; a click that still came uses its own pick.
  H.press(m, R1); H.release(m, null, false);
  assert.equal(m.up, undefined);
  assert.deepEqual(H.click(m, R1, false), {select: 'r1'});
  // pointercancel and blur: cancel.
  H.press(m, R1); H.cancel(m);
  assert.deepEqual(H.click(m, N1, false), {select: 'g1'}, 'the cancelled press is not replayed');
});

// ----- (2) the recorded SVG path -----
const FIXTURE = join(ROOT, 'atlas/tests/fixtures/gl/pick.json');
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const asPick = p => p ? {id: p[0], tier: p[1], kind: p[2], index: -1} : null;

// Replays the path: each event through the machine with the SVG's pick at the mouse after it, the app's and the
// camera's own effects taken from the record (a selection's travel, a script's travel, Escape), the focus as the DOM's
// focus handlers have it. Returns the failures (the first few).
function replayFailures(mtest) {
  const out = [], path = fixture.path, m = H.create(mtest);
  const g = {hoveredId: null, hoveredLinkId: null, diskState: path.length ? path[0].diskState : 'closed', isCoarse: false, pointerAtTravel: null, dragging: false, selectedId: null};
  let focus = null, clicks = 0, camera = null;
  const apply = w => { if (w) { g.hoveredId = w.hoveredId; g.hoveredLinkId = w.hoveredLinkId; if (w.focusHover !== undefined) g.focusHover = w.focusHover; if (w.disk) g.diskState = w.disk; } };
  const NODE = new Set(['roadmap', 'star', 'artefact']);
  const focusTo = (id, tier) => {
    if (id === focus) return;
    if (focus && focus.tier !== 'core') g.hoveredId = null;  // the old stop's blur (the sun's hit has none)
    focus = id ? {id, tier} : null;
    if (focus && NODE.has(tier)) g.hoveredId = id;  // its focus (coarse too)
  };
  path.forEach((e, n) => {
    const p = asPick(e.pick), present = q => !q || q.tier !== 'roadmap' || e.visible.includes(q.id);
    // A travel moves the camera, or (to where it already is) only notes where the mouse rests.
    const before = path[n - 1] && path[n - 1].pointerAtTravel, resting = e.pointerAtTravel && JSON.stringify(e.pointerAtTravel) !== JSON.stringify(before);
    const travelled = camera && (JSON.stringify(e.camera) !== JSON.stringify(camera) || !!resting);
    const travel = () => { g.pointerAtTravel = e.pointerAtTravel; if (!g.isCoarse) g.hoveredId = null; };
    const a = e.action;
    if (a.startsWith('move') || a === 'drag') { g.dragging = a === 'drag' || a === 'move pressed' ? g.dragging : false; apply(H.move(m, g, p, e.x, e.y, present)); }
    else if (a.startsWith('down')) { apply(H.move(m, g, p, e.x, e.y, present)); H.press(m, p); const to = H.pressFocus(p); focusTo(to, p && p.tier); if ((focus ? focus.id : null) !== e.focus) out.push(`#${n} ${a}: press focus ${focus && focus.id}, SVG ${e.focus}`); }
    else if (a.startsWith('up')) {
      // The release's pick: the record before it at the same point (this one is taken after the click's travel).
      const before = path[n - 1], rel = before && before.x === e.x && before.y === e.y ? asPick(before.pick) : p;
      H.release(m, rel, true);
      if (e.clicks > clicks) {
        const act = H.click(m, rel, false);
        if (act && act.select !== undefined) { if (e.selectedId !== act.select) out.push(`#${n} ${a}: click selects ${act.select}, SVG selected ${e.selectedId}`); g.selectedId = e.selectedId; }
        else if (act && act.clear) { if (e.selectedId !== null) out.push(`#${n} ${a}: click clears, SVG selected ${e.selectedId}`); g.selectedId = null; }
        else if (act && act.toggleDisk) g.diskState = e.diskState;
        else if (e.selectedId !== g.selectedId) out.push(`#${n} ${a}: click does ${JSON.stringify(act)}, SVG selected ${e.selectedId}`);
        if (travelled) travel();
      } else H.cancel(m);
      if (e.focus !== (focus ? focus.id : null)) focusTo(e.focus, null);
      apply(H.frame(m, g, p, present));
    }
    else if (a === 'travel by script' || a === 'key Escape' || a === 'select by script' || a === 'rest after the click') {
      g.selectedId = e.selectedId;
      if (travelled && a !== 'select by script') travel();
      apply(H.frame(m, g, p, present));
    }
    else if (a.startsWith('wheel')) apply(H.frame(m, g, p, present));
    else if (a === 'setProgress') { H.reset(m, ['roadmap', 'star', 'artefact']); apply(H.frame(m, g, p, present)); }
    else if (a === 'script click') { const act = H.click(m, p, false); if (!(act && act.clear)) out.push(`#${n} script click: ${JSON.stringify(act)}, expected a clear`); g.selectedId = e.selectedId; }
    else out.push(`#${n}: unknown action ${a}`);
    clicks = e.clicks; camera = e.camera;
    for (const k of ['hoveredId', 'diskState', 'selectedId']) if (g[k] !== e[k]) out.push(`#${n} ${a} at ${e.x},${e.y} over ${JSON.stringify(e.pick)}: ${k} ${g[k]}, SVG ${e[k]}`);
    // From here on the SVG's state, so that one difference is reported once.
    g.hoveredId = e.hoveredId; g.diskState = e.diskState; g.selectedId = e.selectedId;
  });
  return out;
}

test('the recorded SVG path replays through the machine', () => {
  assert.ok(fixture.path.length >= 40, `only ${fixture.path.length} events`);
  assert.deepEqual(replayFailures().slice(0, 8), []);
});

// The controls: each mutation must make the rule table or the replay fail.
for (const [name, mtest] of [['pointerResting always false', {noResting: true}], ['keepsHover applied to a name\'s leave', {keepOnNames: true}],
  ['a name\'s leave without !coarse', {namesIgnoreCoarse: true}], ['the sun\'s peek-closing leave dropped', {noPeekClose: true}], ['removal by cull as a leave', {removalLeaves: true}],
  ['a link\'s leave without keepsHover', {linkLeaveNoKeep: true}], ['an open pull request\'s click suppressed by a pinch', {liveSuppressed: true}],
  ['the card taken as leaving the chart', {cardAsOut: true}], ['no cancel on a box click', {noBoxCancel: true}]]) {
  test(`control: ${name} fails`, () => {
    const failures = ruleFailures(mtest).concat(fixture ? replayFailures(mtest) : []);
    assert.ok(failures.length > 0, 'the mutation went unnoticed');
  });
}

test('resting: exactly 1.5 px away on x or on y is no longer resting; just under is; both axes count', () => {
  const at = {g: {pointerAtTravel: [10, 10]}};
  assert.equal(run([['move', R1, 11.5, 10]], at).g.hoveredId, 'r1', '1.5 px on x');
  assert.equal(run([['move', R1, 10, 11.5]], at).g.hoveredId, 'r1', '1.5 px on y');
  assert.equal(run([['move', R1, 8.6, 10]], at).g.hoveredId, null, '1.4 px on x');
  assert.equal(run([['move', R1, 10, 11.2]], at).g.hoveredId, null, '1.2 px on y');
  assert.equal(run([['move', R1, 10, 12]], at).g.hoveredId, 'r1', 'x at the point, y 2 px away');
});

test('a roadmap\'s disc and its dot: another element to enter, one object to click', () => {
  // The mouse rests where a travel put it over the disc: no hover. A wheel then shows the roadmap as a dot: entered.
  const disc = {id: 'r1', kind: 'constellation', tier: 'roadmap', index: 0}, dot = {...disc, dot: true}, m = H.create();
  const g = {hoveredId: null, hoveredLinkId: null, diskState: 'closed', isCoarse: false, pointerAtTravel: [5, 5], focusHover: false};
  assert.equal(H.move(m, g, disc, 5, 5, () => true).hoveredId, null);
  g.pointerAtTravel = null;
  assert.equal(H.frame(m, g, disc, () => true).hoveredId, null, 'the same element: not entered again');
  assert.equal(H.frame(m, g, dot, () => true).hoveredId, 'r1');
  assert.deepEqual(H.clickAction(disc, dot, false), {select: 'r1'});
});

test('click: two tiers with the same id are two objects (the key, not the id)', () => {
  const NR = pick('name', 'r1');
  assert.equal(H.clickAction(NR, R1, false), null, 'press on r1\'s name, release on r1\'s mark: nothing');
  assert.equal(H.clickAction(R1, NR, false), null);
  const m = H.create(); H.press(m, NR); H.release(m, R1, true);
  assert.equal(H.click(m, R1, false), null);
});

test('a frame after a press, over the same owner, takes the new pick and keeps the press', () => {
  const m = H.create(), g = {hoveredId: null, hoveredLinkId: null, diskState: 'closed', isCoarse: false, pointerAtTravel: null, dragging: false};
  let w = H.move(m, g, R1, 50, 50, always); g.hoveredId = w.hoveredId;
  H.press(m, R1);
  const again = {...R1, index: 7};  // the same mark at another index of a new frame's lists
  w = H.frame(m, g, again, always);
  assert.equal(w.changed, false, 'no boundary event');
  assert.equal(m.under.index, 7, 'what is under is the new frame\'s pick');
  H.release(m, again, true);
  assert.deepEqual(H.click(m, again, false), {select: 'r1'});
});

test('out: the last place kept when the mouse goes onto something over the chart, dropped when it leaves the box; a press clears the last release; a peek alone is a change', () => {
  const m = H.create(), g = {hoveredId: null, hoveredLinkId: null, diskState: 'closed', isCoarse: false, pointerAtTravel: null, dragging: false};
  H.move(m, g, null, 40, 50, always);
  H.out(m, g, false); assert.deepEqual([...m.lastMouse], [40, 50], 'onto a control over the chart: kept');
  H.out(m, g, true); assert.equal(m.lastMouse, null, 'out of the box: dropped');
  H.press(m, R1); H.release(m, R2, true); H.press(m, R1);
  assert.equal(m.up, undefined, 'a new press clears the last release');
  const w = H.move(H.create(), g, C, 10, 10, always);
  assert.equal(w.hoveredId, null); assert.equal(w.disk, 'peek'); assert.equal(w.changed, true, 'the disk asked to peek is a change');
});

// ----- the link rows mutation testing found untested -----
test('links: the target end keeps the hover; no pick-out while dragging; a link hover alone is a change; undefined is none', () => {
  // keepsHover for a link whose target (not source) is the hovered object.
  assert.equal(RAW.keepsHover({hoveredId: 'r9'}, L1), true);
  assert.equal(RAW.keepsHover({hoveredId: 'r1'}, L1), true);
  assert.equal(RAW.keepsHover({hoveredId: 'r5'}, L1), false);
  const g = over => ({hoveredId: 'r1', hoveredLinkId: null, diskState: 'closed', isCoarse: false, pointerAtTravel: null, dragging: false, ...over});
  // A move over a link during a drag: no pick-out.
  let m = RAW.create(); m.under = R1;
  let w = RAW.move(m, g({dragging: true}), L1, 5, 5, () => true);
  assert.equal(w.hoveredLinkId, null); assert.equal(w.changed, false);
  // The same move without a drag: the link picked out, and that alone is a change.
  m = RAW.create(); m.under = R1;
  w = RAW.move(m, g(), L1, 5, 5, () => true);
  assert.equal(w.hoveredLinkId, 'star:3'); assert.equal(w.hoveredId, 'r1'); assert.equal(w.changed, true);
  // hoveredLinkId undefined (a graph before any link) reads as none: no change from a move that keeps it none.
  m = RAW.create(); m.under = R1;
  w = RAW.move(m, g({hoveredLinkId: undefined}), R1, 5, 5, () => true);
  assert.equal(w.hoveredLinkId, null); assert.equal(w.changed, false);
});

test('a press on a link focuses its stop; the cursor over an open pull request\'s star is the pointer', () => {
  assert.equal(RAW.pressFocus(L1), 'star:3');
  assert.equal(RAW.STOP.has('link'), true);
  assert.equal(RAW.cursorOf(pick('live', '7@c3', {url: 'https://x/7'})), 'pointer');
  assert.equal(RAW.cursorOf(L1), 'pointer');
  assert.equal(RAW.cursorOf(null), '');
});

test('a pan drag keeps the hover: its moves (picked on the last drawn frame) make no transition; the frame after re-picks; after the drag a move does', () => {
  // The drag starts on the hovered roadmap r1; the moves pick nothing (the frame drawn before the map moved), the
  // frames between them find r1 again under the mouse (the map moved with it), as the SVG page's DOM keeps r1 under it.
  const drag = [['move', null, 40, 40], ['frame', R1], ['move', null, 30, 30], ['move', null, 20, 20]];
  let {g, m} = run(drag, {g: {hoveredId: 'r1', dragging: true, stale: true}, under: R1});
  assert.equal(g.hoveredId, 'r1'); assert.equal(m.under, R1); assert.deepEqual(plain(m.lastMouse), [20, 20]);
  // A drag that starts on nothing stays on nothing (no enter as marks pass under the stale frame's pick).
  ({g} = run([['move', R2, 40, 40], ['move', R2, 30, 30]], {g: {dragging: true, stale: true}}));
  assert.equal(g.hoveredId, null);
  // A press whose frame is in step with the camera (the map did not move: a press on a name) moves on as usual.
  ({g} = run([['move', R2, 40, 40]], {g: {hoveredId: 'g1', dragging: true, stale: false}, under: N1}));
  assert.equal(g.hoveredId, 'r2');
  // Control: the moves picked as before (dragRepick) lose the hover on the last move.
  ({g} = run(drag, {g: {hoveredId: 'r1', dragging: true, stale: true}, under: R1}, {dragRepick: true}));
  assert.equal(g.hoveredId, null);
  // Without a drag the same moves leave r1.
  ({g} = run(drag, {g: {hoveredId: 'r1'}, under: R1}));
  assert.equal(g.hoveredId, null);
});

test('drag, no hover: a held press becomes a drag when the camera moves or past the click distance', () => {
  const at = [100, 100];
  assert.equal(H.pressDragged(at, 100, 100, false), false);
  assert.equal(H.pressDragged(at, 104, 104, false), false); // 5.7 px: still a press
  assert.equal(H.pressDragged(at, 106, 100, false), false); // exactly 6 px: d3-zoom's click distance is not passed
  assert.equal(H.pressDragged(at, 106, 101, false), true);
  assert.equal(H.pressDragged(at, 100, 100, true), true);
  assert.equal(H.pressDragged(null, 500, 500, false), false);
});

test('dragNoHover: a held press is let go when a move shows the main button up (a lost release)', () => {
  assert.equal(H.heldLost(0), true);
  assert.equal(H.heldLost(2), true);   // right button only
  assert.equal(H.heldLost(1), false);
  assert.equal(H.heldLost(3), false);
  assert.equal(H.heldLost(undefined), false); // unknown: kept
});
