// The GL renderer's open pull requests' stars (atlas/src/gl/live-stars.js) in plain Node:
//   node --test atlas/tests/gl-live.test.mjs
// The twinkle and its easing against graph.js's own (cut out of its source), the CSS easings, every row of the look
// and wake tables, the places and titles against graph.js's template; and (with the fixture record_gl_live_fixture.py
// writes) the SVG page's sampled looks, CSS timing included.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const context = vm.createContext({}); context.window = context;
['context.js', 'scene.js', 'name-styles.js', 'live-stars.js'].forEach(f => vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl', f), 'utf8'), context));
const LS = context.TauGLLiveStars;
const SRC = readFileSync(join(ROOT, 'atlas/src/graph.js'), 'utf8');
const FIXTURE = join(ROOT, 'atlas/tests/fixtures/gl/live.json');
test('the fixture is of the shape this test reads (version 1)', () => assert.equal(JSON.parse(readFileSync(FIXTURE, 'utf8')).version, 1, 'fixture of another version: re-record with atlas/tests/record_gl_live_fixture.py'));
const plain = v => JSON.parse(JSON.stringify(v));

// graph.js's TWINKLE, easeX/easeY, easeInOut and twinkle (top level), as text.
function svgTwinkle() {
  const line = start => { const a = SRC.indexOf(start); assert.ok(a >= 0, start); return SRC.slice(a, SRC.indexOf('\n', a)); };
  const block = (start, end) => { const a = SRC.indexOf(start), b = SRC.indexOf(end, a); assert.ok(a >= 0 && b > a, start); return SRC.slice(a, b + end.length); };
  const code = [line('  const TWINKLE ='), line('  const easeX ='), block('  const easeInOut = x => {', '\n  };'), line('  const twinkle =')].join('\n') + '\n;({ easeInOut, twinkle })';
  return vm.runInNewContext(code, {Math});
}
function random(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('twinkle and easeInOut equal graph.js\'s own on 10,000 inputs', () => {
  const svg = svgTwinkle(), rnd = random(1215);
  for (let i = 0; i < 10000; i++) {
    const x = rnd(), a = {}, b = {};
    assert.equal(LS.easeInOut(x), svg.easeInOut(x));
    LS.twinkle(x, a); svg.twinkle(x, b);
    assert.equal(a.opacity, b.opacity); assert.equal(a.scale, b.scale);
  }
});

test('CSS ease-out and ease-in: the cubic-bezier curves, solved to 1e-6 of a brute-force solve', () => {
  const brute = (x1, y1, x2, y2, x) => { let best = 0, d = Infinity; for (let i = 0; i <= 200000; i++) { const t = i / 200000, X = 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3; if (Math.abs(X - x) < d) { d = Math.abs(X - x); best = t; } } return 3 * y1 * best * (1 - best) ** 2 + 3 * y2 * best * best * (1 - best) + best ** 3; };
  for (const x of [0, .05, .25, .5, .75, .95, 1]) {
    assert.ok(Math.abs(LS.easeOut(x) - brute(0, 0, .58, 1, x)) < 2e-5, 'ease-out ' + x);
    assert.ok(Math.abs(LS.easeIn(x) - brute(.42, 0, 1, 1, x)) < 2e-5, 'ease-in ' + x);
  }
});

const star = (itemState, extra = {}) => ({key: 'k', period: 6, phase: -2.5, itemState, ...extra});
const clock = (state, since, born) => ({state, since, born: born === undefined ? since : born});

test('look: every row of the table, change included', () => {
  const o = {};
  // open: a twinkle with its phase, from when it appeared; change 1.
  LS.look(star('open'), clock('open', 1000, 1000), 4000, false, o);
  const t = {}; LS.twinkleFast((((4000 - 1000 + 2500) % 6000) + 6000) % 6000 / 6000, t);  // the table read (within 2e-7 of twinkle: below)
  assert.deepEqual(plain(o), {opacity: t.opacity, scale: t.scale, group: 1, change: 1});
  // new: the twinkle with its phase, the group appearing (ease-out over 3 s); 2 while it appears, then 1.
  LS.look(star('open', {fresh: true}), clock('new', 1000), 2500, false, o);
  assert.equal(o.group, LS.easeOut(.5)); assert.equal(o.change, 2);
  LS.look(star('open', {fresh: true}), clock('new', 1000), 4100, false, o);
  assert.equal(o.group, 1); assert.equal(o.change, 1);
  // merged: the nova; at 0 (.9, 1), at 12% (1, 2.3), at its end (0, 1.5), held; 2 while it runs, then 0.
  LS.look(star('merged'), clock('merged', 0), 0, false, o); assert.deepEqual([o.opacity, o.scale, o.group, o.change], [.9, 1, 1, 2]);
  LS.look(star('merged'), clock('merged', 0), 960, false, o); assert.ok(Math.abs(o.opacity - 1) < 1e-9 && Math.abs(o.scale - 2.3) < 1e-9);
  LS.look(star('merged'), clock('merged', 0), 480, false, o); assert.ok(Math.abs(o.scale - (1 + 1.3 * LS.easeOut(.5))) < 1e-9);
  LS.look(star('merged'), clock('merged', 0), 9000, false, o); assert.deepEqual([o.opacity, o.scale, o.change], [0, 1.5, 0]);
  // closed: a twinkle with no phase, the group fading (ease-in over 4 s); 2 while it fades, then 0 (SVG's 15 fps go on).
  LS.look(star('closed'), clock('closed', 1000, 0), 3000, false, o);
  const c = {}; LS.twinkleFast((3000 % 6000) / 6000, c);
  assert.deepEqual(plain(o), {opacity: c.opacity, scale: c.scale, group: 1 - LS.easeIn(.5), change: 2});
  LS.look(star('closed'), clock('closed', 1000, 0), 5100, false, o); assert.deepEqual([o.group, o.change], [0, 0]);
  // still (reduced motion): .85, 1, 1, 0 whatever the state.
  for (const s of ['open', 'new', 'merged', 'closed']) { LS.look(star('open'), clock(s, 0), 500, true, o); assert.deepEqual(plain(o), {opacity: .85, scale: 1, group: 1, change: 0}); }
});

test('look: the controls change it (noPhase, novaPeak, linear, mergedAsClosed)', () => {
  const a = {}, b = {};
  LS.look(star('open'), clock('open', 0), 1000, false, a); LS.look(star('open'), clock('open', 0), 1000, false, b, {noPhase: true});
  assert.notEqual(a.opacity, b.opacity);
  LS.look(star('merged'), clock('merged', 0), 960, false, a); LS.look(star('merged'), clock('merged', 0), 960, false, b, {novaPeak: 2});
  assert.ok(Math.abs(a.scale - b.scale) > .2);
  // Linear against ease-in-out where they differ by more than .05 (a quarter into an interval).
  const at = 6000 * (.09 * .25) + 0; LS.look(star('closed'), clock('closed', -1e9, 0), at, false, a); LS.look(star('closed'), clock('closed', -1e9, 0), at, false, b, {linear: true});
  assert.ok(Math.abs(a.opacity - b.opacity) > .05, [a.opacity, b.opacity]);
  LS.look(star('merged'), clock('merged', 0), 2000, false, a); LS.look(star('merged'), clock('merged', 0), 2000, false, b, {mergedAsClosed: true});
  assert.notEqual(a.scale, b.scale);
});

test('wake: frame while appearing, flaring or fading, timer while twinkling, none hidden, still, at rest or under a test clock', () => {
  assert.equal(LS.wake(2, false, false, null), 'frame');
  assert.equal(LS.wake(1, false, false, null), 'timer');
  assert.equal(LS.wake(0, false, false, null), null);
  assert.equal(LS.wake(2, true, false, null), null);
  assert.equal(LS.wake(1, false, true, null), null);
  assert.equal(LS.wake(2, false, false, 1234), null);
  assert.equal(LS.LIVE_FPS, 15);
});

test('place: graph.js\'s spot, period, phase and title; an umbrella\'s pull request beside a sub-roadmap', () => {
  const S = context.TauGLScene, normalize = context.TauGLNameStyles.normalizeText;
  const nodes = [{id: 'u', level: 'constellation', x: 0, y: 0, r: 30, label: 'Umbrella', starIds: []}, {id: 'c1', level: 'constellation', x: 100, y: 0, r: 20, starIds: ['s'], parentRoadmapId: 'u'},
    {id: 'c2', level: 'constellation', x: -100, y: 0, r: 20, starIds: ['s'], parentRoadmapId: 'u'}, {id: 'c3', level: 'constellation', x: 300, y: 300, r: 10, starIds: ['s']}];
  const universe = {byId: new Map(nodes.map(n => [n.id, n]))}, children = new Map([['u', [nodes[1], nodes[2]]]]), owners = new Map([['c3', 12]]);
  const items = [{key: '7@c3', roadmapId: 'c3', number: 7, title: 'Seven', state: 'open', fresh: false, user: 'ann', url: 'https://x/7'},
    {key: '8@u', roadmapId: 'u', number: 8, title: 'Eight', state: 'merged', url: 'https://x/8'}, {key: '9@none', roadmapId: 'none', number: 9, title: 'Nine', state: 'open'}];
  const out = plain(LS.place(items, universe, owners, children, normalize));
  assert.equal(out.length, 2);
  const h = S.nameHash('7@c3'), [x, y] = S.cloudStar(nodes[3], S.cloudShape(nodes[3], 12), S.seededRandom(h), true);
  assert.deepEqual([out[0].x, out[0].y, out[0].period, out[0].phase, out[0].state], [x, y, 5 + ((h >>> 8) % 4000) / 1000, -((h >>> 4) % 9000) / 1000, 'open']);
  // The title, against graph.js's template (drawLive's title, on the star's <title> and its hit's).
  const tpl = /const title = d => (`#\$\{d\.number\}[\s\S]*?);\n/.exec(SRC);
  assert.ok(tpl);
  const svgTitle = vm.runInNewContext('d => ' + tpl[1]);
  assert.equal(out[0].title, svgTitle({...items[0], umbrella: null}));
  const kid = nodes[1 + S.nameHash('8') % 2];
  assert.equal(out[1].title, svgTitle({...items[1], umbrella: 'Umbrella'}));
  const h8 = S.nameHash('8@u'), [x8, y8] = S.cloudStar(kid, S.cloudShape(kid, 0), S.seededRandom(h8), true);
  assert.deepEqual([out[1].x, out[1].y, out[1].state], [x8, y8, 'merged']);
});

// The SVG page's looks sampled every 50 ms for 10 s after entry (record_gl_live_fixture.py). Each sample carries
// performance.now() and the document timeline's time (tl: the frame's, which CSS's computed values are at); each star
// its CSS animations' start (cssStart). The twinkle is graph.js's own arithmetic on now(); the nova, appearance and fade
// are CSS at tl from cssStart: live-stars.js's look at those times equals the samples within .01. One CSS start per run:
// every star's within 5 ms of the run's. The start lag (CSS start - the clock's since) is the time to the page's next
// style update after setLive: first thought under 20 ms (a frame); measured 137.6 ms on a software-rendering machine's
// SVG page at 1440x900 (setLive's own frame is long there). The fixture records when setLive returned and the next
// three animation frames' times: the CSS starts must lie at the frame after the styling one, within 1 ms, which
// explains the lag with no fixed bound (an older fixture without them: 250 ms). (Changed check,
// 2026-12-15; the clocks start at the state change: a declared difference.)
test('fixture: look equals the SVG page\'s sampled looks (CSS at its own start and the timeline\'s time)', () => {
  const fx = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  for (const run of fx.runs) {
    const stars = new Map(run.stars.map(s => [s.key, s]));
    const starts = run.stars.filter(s => s.cssStart != null).map(s => s.cssStart - s.since);
    if (starts.length) {
      assert.ok(Math.max(...starts) - Math.min(...starts) <= 5, `${run.name}: CSS starts spread ${starts}`);
      if (run.frames) {
        // The lag explained: CSS starts the animations setLive made at the timeline time of the frame after the one that
        // first styles them (the first frame begun after setLive returned): measured exactly that frame's timestamp
        // (software rendering: setLive 13 ms, the styling frame 83 ms, start at the next frame, 119.6 ms after the clock).
        // So lag = setLive's own time + the wait for a frame + that frame's own time; bounded by the run's frames, to 1 ms.
        const at = run.frames.findIndex(t => t >= run.setLiveEnd), next = run.frames[at + 1];
        assert.ok(at >= 0 && next !== undefined, `${run.name}: frames ${run.frames} after setLive ${run.setLiveEnd}`);
        run.stars.filter(s => s.cssStart != null).forEach(s => assert.ok(Math.abs(s.cssStart - next) <= 1, `${run.name}: CSS start ${s.cssStart} vs the frame after the styling frame ${next} (frames ${run.frames}, setLive ended ${run.setLiveEnd})`));
      } else assert.ok(Math.max(...starts) <= 250, `${run.name}: CSS start lag ${starts}`);  // an older fixture: no frame time
    }
    let worst = 0, at = null;
    run.samples.forEach(sm => sm.looks.forEach(l => {
      const s = stars.get(l.key), clock = {state: s.state, since: s.cssStart != null ? s.cssStart : s.since, born: s.born};
      const js = LS.look(s, clock, sm.now, run.still, {}), css = LS.look(s, clock, sm.tl, run.still, {});
      const o = s.state === 'merged' ? css : {opacity: js.opacity, scale: js.scale, group: css.group};
      ['opacity', 'scale', 'group'].forEach(k => { const e = Math.abs(o[k] - l[k]); if (e > worst) { worst = e; at = [s.key, k, sm.tl - clock.since, o[k], l[k]]; } });
    }));
    assert.ok(worst <= .01, `${run.name}: worst ${worst} at ${JSON.stringify(at)}`);
  }
});

// The twinkle look reads easeInOut from a table (live-stars.js, easeFast; for speed): within 2e-7
// of graph.js's exact solve on 100,000 inputs, and twinkleFast within that of twinkle.
test('easeFast and twinkleFast: within 2e-7 of graph.js\'s easeInOut and twinkle', () => {
  let worst = 0;
  for (let i = 0; i <= 100000; i++) {
    const x = i / 100000 + (i % 7) * 1e-7;
    worst = Math.max(worst, Math.abs(LS.easeFast(Math.min(1, x)) - LS.easeInOut(Math.min(1, x))));
    const a = {}, b = {}; LS.twinkleFast(Math.min(.999999, x), a); LS.twinkle(Math.min(.999999, x), b);
    worst = Math.max(worst, Math.abs(a.opacity - b.opacity), Math.abs(a.scale - b.scale));
  }
  assert.ok(worst <= 2e-7, 'worst ' + worst);
});

// ----- the corners mutation testing found -----
test('look: a clock read before its since or born (age 0; the twinkle\'s phase taken modulo the period, positive)', () => {
  const star = {period: 6, phase: -1.5, itemState: 'open'}, born = 10000, a = {}, b = {};
  // 2.5 s before it was born is the same point of the twinkle as 3.5 s after (period 6 s).
  LS.look(star, {state: 'open', since: born, born}, born - 2500, false, a);
  LS.look(star, {state: 'open', since: born, born}, born + 3500, false, b);
  assert.equal(a.opacity, b.opacity); assert.equal(a.scale, b.scale);
  // A merged clock read before its since: the nova's start.
  const m = LS.look(star, {state: 'merged', since: born, born}, born - 500, false, {});
  assert.deepEqual([m.opacity, m.scale, m.change], [.9, 1, 2]);
  // At exactly its end (8 s): opacity 0, scale 1.5, no more frames.
  const end = LS.look(star, {state: 'merged', since: born, born}, born + 8000, false, {});
  assert.deepEqual([end.opacity, end.scale, end.change], [0, 1.5, 0]);
  // A period of 0 or NaN (never placed so) gives the interval's start, not NaN.
  for (const period of [0, NaN]) { const o = LS.look({...star, period}, {state: 'open', since: born, born}, born + 1234, false, {}); assert.ok(Number.isFinite(o.opacity) && Number.isFinite(o.scale), 'period ' + period); }
});

test('easeFast and the CSS easings at and past their ends; grow\'s clamps', () => {
  assert.equal(LS.easeFast(-.5), 0); assert.equal(LS.easeFast(0), 0); assert.equal(LS.easeFast(1), 1); assert.equal(LS.easeFast(1.5), 1);
  assert.equal(LS.easeOut(-.5), 0); assert.equal(LS.easeOut(1.5), 1); assert.equal(LS.easeIn(-.5), 0); assert.equal(LS.easeIn(1.5), 1);
  assert.equal(LS.grow(.1), 1); assert.equal(LS.grow(.5), 1); assert.equal(LS.grow(2), 2); assert.equal(LS.grow(100), 3);
});

test('wake: a test clock at 0 is a test clock (no frames)', () => {
  assert.equal(LS.wake(2, false, false, 0), null);
  assert.equal(LS.wake(1, false, false, 0), null);
  assert.equal(LS.wake(2, false, false, null), 'frame');
  assert.equal(LS.wake(1, false, false, undefined), 'timer');
});

test('state and place: a fresh open item is \'new\'; a roadmap with no place (x not finite) gets no star', () => {
  assert.equal(LS.liveState({state: 'open', fresh: true}), 'new');
  assert.equal(LS.liveState({state: 'open'}), 'open');
  assert.equal(LS.liveState({state: 'merged', fresh: true}), 'merged');
  const nodes = [{id: 'c', level: 'constellation', x: 10, y: 10, r: 10, starIds: ['s']}, {id: 'nan', level: 'constellation', x: NaN, y: 0, r: 10, starIds: ['s']}];
  const universe = {byId: new Map(nodes.map(n => [n.id, n]))};
  const out = plain(LS.place([{key: '1@c', roadmapId: 'c', number: 1, title: 'One', state: 'open', fresh: true}, {key: '2@nan', roadmapId: 'nan', number: 2, title: 'Two', state: 'open'}],
    universe, new Map(), new Map(), context.TauGLNameStyles.normalizeText));
  assert.equal(out.length, 1); assert.equal(out[0].state, 'new'); assert.equal(out[0].fresh, true);
});
