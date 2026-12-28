// The GL renderer's links (atlas/src/gl/links.js) in plain Node, with no GL:
//   node --test atlas/tests/gl-links.test.mjs
// list and cut against graph.js's own renderLinks (its source cut down to the part that makes the links, run on random
// universes), the names and the card's caption against graph.js's templates, the pieces' sag, sub-ranges, the cap, the
// dashed clip's phase; and (with the fixture record_gl_links_fixture.py writes) the SVG page's recorded links.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const context = vm.createContext({}); context.window = context;
for (const file of ['pick.js', 'links.js']) vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl', file), 'utf8'), context);
const L = context.TauGLLinks;
const SRC = readFileSync(join(ROOT, 'atlas/src/graph.js'), 'utf8');
const FIXTURE = join(ROOT, 'atlas/tests/fixtures/gl/links.json');
test('the fixture is of the shape this test reads (version 2)', () => assert.equal(JSON.parse(readFileSync(FIXTURE, 'utf8')).version, 2, 'fixture of another version: re-record with atlas/tests/record_gl_links_fixture.py'));

// A method of graph.js's class, as text (from its line at four spaces to the next line that is just its closing brace).
function method(name) {
  const a = SRC.indexOf('\n    ' + name + '(');
  assert.ok(a >= 0, name);
  const b = SRC.indexOf('\n    }\n', a);
  return SRC.slice(a + 1, b + 6);
}
// graph.js's indexEdges, and renderLinks up to the links made and their hit paths (before any DOM is touched).
function svgLinks() {
  const body = method('renderLinks'), stop = body.indexOf('      if (this.selectedLinkId && !links.some');
  assert.ok(stop > 0);
  // The dots' radii its clearance reads (roadmapPointR, starDotR and what they are made of), cut out by name.
  const radii = ['roadmapHitR', 'roadmapBeaconR', 'roadmapBeaconWidth', 'roadmapPointR', 'starHitR', 'starDotR'].map(name => { const m = new RegExp('\\n  const ' + name + ' = [^\\n]*').exec(SRC); assert.ok(m, name); return m[0]; }).join('');
  const code = radii + '\nconst o = {' + method('indexEdges') + ',\n' + body.slice(0, stop) + '      return links;\n    }\n}; o';
  return vm.runInNewContext(code, {Math, Map});
}
const SVG = svgLinks();

function random(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// A made-up universe: roadmaps, layers, papers at random places, edges of each kind among them (some looped).
function universe(rnd) {
  const nodes = [], add = (id, level) => { const n = {id, level, x: (rnd() - .5) * 4000, y: (rnd() - .5) * 4000, r: rnd() * 30, label: rnd() < .8 ? 'L ' + id : undefined, title: rnd() < .5 ? 'T ' + id : undefined, resolved: rnd() < .5, unmapped: rnd() < .3, spacing: rnd() < .2 ? undefined : rnd() * 200, nearest: rnd() < .2 ? undefined : rnd() * 100}; nodes.push(n); return n; };
  const roadmaps = Array.from({length: 12}, (_, i) => add('r' + i, 'constellation')), stars = Array.from({length: 12}, (_, i) => add('s' + i, 'star')), papers = Array.from({length: 4}, (_, i) => add('a' + i, 'artefact'));
  const pickOf = list => list[Math.floor(rnd() * list.length)].id;
  const edges = (n, from, to, extra) => Array.from({length: n}, () => ({source: pickOf(from), target: pickOf(to), ...extra()}));
  const u = {
    starEdges: edges(30, stars, stars, () => ({})), constellationEdges: edges(30, roadmaps, roadmaps, () => ({count: rnd() < .3 ? 0 : 1 + Math.floor(rnd() * 3)})),
    relatedEdges: edges(20, roadmaps, roadmaps, () => ({})), artefactEdges: edges(16, roadmaps, papers, () => ({count: rnd() < .3 ? 0 : 1 + Math.floor(rnd() * 3), whole: rnd() < .2}))
  };
  // Some edges exactly overlapping or of no length (a = b).
  u.constellationEdges.push({source: 'r1', target: 'r1', count: 1});
  u.byId = new Map(nodes.map(n => [n.id, n]));
  return {u, nodes};
}
const nums = path => path.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi).map(Number);
const close = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)), what + ': ' + a + ' vs ' + b);

test('index equals graph.js indexEdges', () => {
  const {u} = universe(random(1));
  const a = L.index(u), b = SVG.indexEdges(u);
  const plain = m => JSON.stringify([...m].map(([k, v]) => [k, [...v]]));
  for (const kind of ['star', 'constellation', 'related', 'artefact']) assert.equal(plain(a[kind]), plain(b[kind]), kind);
});

test('list and cut equal graph.js renderLinks on 400 random cases', () => {
  const rnd = random(20261215);
  for (let n = 0; n < 400; n++) {
    const {u, nodes} = universe(rnd), active = nodes[Math.floor(rnd() * nodes.length)], k = Math.exp(rnd() * 11 - 4.2), refs = rnd() < .5, coarse = rnd() < .5;
    const graph = {isCoarse: coarse, universe: u, edgeIndex: SVG.indexEdges(u), showReferences: refs, selectedLinkId: null};
    const svg = SVG.renderLinks.call(graph, active, k), gl = L.list(u, L.index(u), active.id, k, refs);
    assert.equal(gl.length, svg.length, 'count ' + n);
    gl.forEach((l, i) => {
      const s = svg[i], what = n + ' ' + s.id;
      assert.equal(l.id, s.id); assert.equal(l.source, s.source); assert.equal(l.target, s.target); assert.equal(l.arrow, s.arrow); assert.equal(l.reference, s.reference); assert.equal(l.level, s.level);
      assert.equal(l.count, s.count, what); assert.equal(l.whole, s.whole, what);
      s.ends.forEach((v, j) => close(l.c[j], v, 1e-12, what + ' c' + j));
      close(l.mid[0], s.mid.x, 1e-12, what + ' mid'); close(l.mid[1], s.mid.y, 1e-12, what + ' mid');
      const [cs, ct] = L.cut(l, k, id => !!u.byId.get(id).resolved, coarse), want = nums(s.hit);
      const got = [...L.blossom(l, cs, cs), ...L.blossom(l, cs, ct), ...L.blossom(l, ct, ct)];
      // graph.js writes the hit path as decimal text: equal to its shortest round-trip form.
      want.forEach((v, j) => close(got[j], v, 1e-12, what + ' hit' + j));
    });
  }
});

test('label and caption equal graph.js\'s templates', () => {
  const aria = /\.attr\('aria-label', d => (`[^`]*`)\)/.exec(SRC), cap = /const caption = (link\.reference[\s\S]*?);\n/.exec(SRC);
  assert.ok(aria && cap);
  const svgLabel = vm.runInNewContext('(d, name) => ' + aria[1]), svgCaption = vm.runInNewContext('link => ' + cap[1]);
  const rnd = random(7);
  for (let n = 0; n < 60; n++) {
    const {u, nodes} = universe(rnd), active = nodes[Math.floor(rnd() * nodes.length)];
    const name = id => { const node = u.byId.get(id); return (node && (node.label || node.title)) || id; };
    L.list(u, L.index(u), active.id, 1, true).forEach(l => {
      assert.equal(L.label(l, name), svgLabel(l, name));
      assert.equal(L.caption(l), svgCaption(l));
      assert.equal(JSON.stringify(L.prefixes(l)), JSON.stringify(['', l.reference ? '↔ ' : '→ ']));
    });
  }
});

// The largest distance (px at scale) between a quadratic piece's chord and the curve between its ends.
function sag(link, a, b, scale) {
  const p = L.point(link, a), q = L.point(link, b), dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy) || 1;
  let worst = 0;
  for (let i = 1; i < 16; i++) { const r = L.point(link, a + (b - a) * i / 16); worst = Math.max(worst, Math.abs((r[0] - p[0]) * dy - (r[1] - p[1]) * dx) / len); }
  return worst * scale;
}
function randomLink(rnd) {
  const ax = (rnd() - .5) * 2e5, ay = (rnd() - .5) * 2e5, len = Math.exp(rnd() * 9), ang = rnd() * 2 * Math.PI, bend = rnd() < .1 ? 0 : Math.min(60, len * .1) * (rnd() < .5 ? 1 : .3);
  const u = {byId: new Map([['a', {id: 'a', level: 'constellation', x: ax, y: ay, r: 3}], ['b', {id: 'b', level: 'constellation', x: ax + len * Math.cos(ang), y: ay + len * Math.sin(ang), r: 3}]]),
    constellationEdges: [{source: 'a', target: 'b'}], starEdges: [], relatedEdges: [], artefactEdges: []};
  return L.list(u, L.index(u), 'a', 1, false)[0];
}

test('pieces: the chord sags at most .25 px (draw) and .05 px (hit) anywhere within a level, on 5,000 random quadratics', () => {
  const rnd = random(99);
  for (let n = 0; n < 5000; n++) {
    const link = randomLink(rnd), scale = Math.exp(rnd() * 11 - 4.2), lvl = L.level(scale);
    assert.ok(lvl >= scale && lvl < 2 * scale + 1e-9, 'level');
    for (const [sagMax, which] of [[L.DRAW_SAG, 'draw'], [L.HIT_SAG, 'hit']]) {
      const m = L.pieceCount(link, lvl, sagMax);
      if (m === L.PIECES_MAX) continue;  // bounded: the sag may exceed at the cap (declared)
      const j = Math.floor(rnd() * m);
      assert.ok(sag(link, j / m, (j + 1) / m, scale) <= sagMax * 1.0001, which + ' ' + n + ' n=' + m);
    }
  }
});

test('spans: a sub-range [s, t] is the pieces it overlaps, cut at s and t; their points lie on the blossom sub-curve', () => {
  const rnd = random(5);
  for (let n = 0; n < 2000; n++) {
    const link = randomLink(rnd), m = 1 + Math.floor(rnd() * 300), s = rnd() * .45, t = .55 + rnd() * .45, sp = L.spans(m, s, t);
    assert.equal(sp[0][0], s); assert.equal(sp[sp.length - 1][1], t);
    for (let j = 1; j < sp.length; j++) assert.equal(sp[j][0], sp[j - 1][1]);
    sp.forEach(([a, b]) => assert.ok(b - a <= 1 / m + 1e-12 && b > a));
    // The sub-curve by blossoms (graph.js's hit path) at its own parameter u equals the curve at s + u (t - s).
    const [p0, p1, p2] = [L.blossom(link, s, s), L.blossom(link, s, t), L.blossom(link, t, t)];
    for (const u of [0, .3, .7, 1]) {
      const q = [(1 - u) ** 2 * p0[0] + 2 * u * (1 - u) * p1[0] + u * u * p2[0], (1 - u) ** 2 * p0[1] + 2 * u * (1 - u) * p1[1] + u * u * p2[1]], r = L.point(link, s + u * (t - s));
      assert.ok(Math.hypot(q[0] - r[0], q[1] - r[1]) <= 1e-6 * Math.max(1, Math.abs(r[0]), Math.abs(r[1])), 'blossom ' + n);
    }
  }
});

test('build: pieces then the arrowhead per link, in order; the cap keeps the total', () => {
  const rnd = random(11), links = Array.from({length: 40}, () => randomLink(rnd));
  links.forEach((l, i) => { l.id = 'roadmap:' + i; });
  const b = L.build(links, 1 << 20, 0);
  const total = b.n.reduce((a, c) => a + c, 0) + links.length;
  assert.equal(b.count, total);
  assert.ok(total <= L.LINK_PIECES_MAX, 'cap ' + total);
  let i = 0;
  links.forEach((l, slot) => {
    assert.equal(b.first[slot], i);
    for (let j = 0; j < b.n[slot]; j++, i++) { assert.equal(b.data[i * L.LINK_FLOATS + 17], slot); assert.equal(b.data[i * L.LINK_FLOATS + 18], 0); }
    assert.equal(b.data[i * L.LINK_FLOATS + 18], 1, 'head'); i++;
  });
  const small = L.counts(links, 1 << 20, L.DRAW_SAG, 500);
  assert.ok(small.reduce((a, c) => a + c, 0) + links.length <= 500);
  // The joins: a piece's tangent after is the next piece's direction; a curve's ends have none.
  const o = b.first[0] * L.LINK_FLOATS;
  assert.equal(b.data[o + 8], 0); assert.equal(b.data[o + 9], 0);
});

test('clipDashed: along0 is the double-precision phase mod 8 of the clipped start; out of view gives null', () => {
  const rnd = random(3);
  for (let n = 0; n < 2000; n++) {
    const ax = (rnd() - .5) * 2e4, ay = (rnd() - .5) * 2e4, bx = (rnd() - .5) * 2e4, by = (rnd() - .5) * 2e4, scale = Math.exp(rnd() * 7);
    const link = {c: Float64Array.of(ax, ay, (ax + bx) / 2, (ay + by) / 2, bx, by)};
    const f = rnd(), cx = ax + (bx - ax) * f, cy = ay + (by - ay) * f, hw = 600 / scale, hh = 400 / scale, view = {x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh};
    const c = L.clipDashed(link, view, 16 / scale, scale);
    assert.ok(c, 'a point of the link is in view');
    const along = Math.hypot(c.ax - ax, c.ay - ay) * scale;
    const want = along - 8 * Math.floor(along / 8);
    assert.ok(Math.abs(c.along0 - want) < 1e-6 || Math.abs(Math.abs(c.along0 - want) - 8) < 1e-6, 'phase ' + n);
    assert.ok(c.ax >= view.x0 - 16 / scale - 1e-6 && c.ax <= view.x1 + 16 / scale + 1e-6);
    // The clipped piece's px length stays within the diagonal of the view grown by 16 px each side.
    assert.ok(Math.hypot(c.bx - c.ax, c.by - c.ay) * scale <= Math.hypot(1232, 832) + 1e-6);
  }
  assert.equal(L.clipDashed({c: Float64Array.of(0, 0, 5, 0, 10, 0)}, {x0: 100, y0: 100, x1: 200, y1: 200}, 1, 1), null);
});

test('look: widths, opacities and colours as graph.js paints them', () => {
  const plain = {id: 'roadmap:1', reference: false, arrow: true}, ref = {id: 'related:2', reference: true, arrow: false};
  const v = o => JSON.parse(JSON.stringify(o));
  assert.deepEqual(v(L.look(plain, null, null)), {colour: '#dfc186', opacity: .6, width: 1.1, dash: false, arrow: true});
  assert.deepEqual(v(L.look(ref, null, null)), {colour: '#8fa0b0', opacity: .6, width: 1.1, dash: true, arrow: false});
  assert.deepEqual(v(L.look(plain, 'x', null)), {colour: '#dfc186', opacity: .22, width: 1.1, dash: false, arrow: true});
  assert.deepEqual(v(L.look(plain, null, 'roadmap:1')), {colour: '#dfc186', opacity: 1, width: 1.8, dash: false, arrow: true});
  assert.deepEqual(v(L.look(ref, 'related:2', 'related:2')), {colour: '#f0e4c8', opacity: 1, width: 2.4, dash: true, arrow: false});
});

// The SVG page's links (record_gl_links_fixture.py): at each recorded camera and active object, list equals the drawn
// links (ids, paths, hits with the recorded resolved flags), labels and captions equal.
test('fixture: list and cut equal the SVG page\'s links', () => {
  const fx = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  const u = fx.universe;
  u.byId = new Map(u.nodes.map(n => [n.id, n]));
  const index = L.index(u);
  let cards = 0;
  fx.cases.forEach(c => {
    const links = L.list(u, index, c.active, c.k, c.showReferences), resolved = new Set(c.resolved);
    assert.deepEqual([...links.map(l => l.id)], c.links.map(l => l.id), c.name);  // spread: an array of the module's realm (vm) is not deep-equal to this one's
    links.forEach((l, i) => {
      const s = c.links[i], path = nums(s.path), hit = nums(s.hit), [cs, ct] = L.cut(l, c.k, id => resolved.has(id), c.coarse);
      [...l.c].forEach((v, j) => close(v, path[j], 1e-9, c.name + ' path'));
      [...L.blossom(l, cs, cs), ...L.blossom(l, cs, ct), ...L.blossom(l, ct, ct)].forEach((v, j) => close(v, hit[j], 1e-9, c.name + ' hit'));
      const name = id => { const node = u.byId.get(id); return (node && (node.label || node.title)) || id; };
      assert.equal(L.label(l, name), s.label, c.name);
    });
    // The card recorded for the first link: its caption is links.js's.
    if (c.card) { cards++; assert.equal(L.caption(links[0]), c.card.caption, c.name + ' caption'); }
  });
  assert.ok(cards > 0, 'the fixture records cards');
});

// ----- Performance: pieces and hit polylines for a region only; exact boxes -----
// A region round a random point near a random link (its scale's view grown), the link's parameter range in it.
function randomRegion(rnd, link) {
  const t = rnd() * 1.2 - .1, p = L.point(link, t), size = Math.exp(rnd() * 8 - 2) * (1 + link.chord * rnd() * .1);
  const x0 = p[0] - size * rnd(), y0 = p[1] - size * rnd();
  return {x0, y0, x1: x0 + size * (.2 + rnd()), y1: y0 + size * (.2 + rnd())};
}
const inside = (r, p, e = 0) => p[0] >= r.x0 - e && p[0] <= r.x1 + e && p[1] >= r.y0 - e && p[1] <= r.y1 + e;

test('windowOf: every point of the curve in the region lies within [a, b]; a and b are on the region\'s edge or an end; null only when no point is in', () => {
  const rnd = random(31);
  for (let n = 0; n < 3000; n++) {
    const link = randomLink(rnd), region = randomRegion(rnd, link), w = L.windowOf(link, region, [0, 1]);
    const span = Math.max(region.x1 - region.x0, region.y1 - region.y0), eps = 1e-9 * (span + Math.abs(region.x0) + Math.abs(region.y0));
    let any = false;
    for (let j = 0; j <= 400; j++) {
      const t = j / 400;
      if (!inside(region, L.point(link, t))) continue;
      any = true;
      assert.ok(w && t >= w[0] - 1e-9 && t <= w[1] + 1e-9, 'sample ' + n + ' at ' + t + ' outside ' + w);
    }
    if (!w) { assert.ok(!any, 'null with points in ' + n); continue; }
    for (const t of w) assert.ok(inside(region, L.point(link, t), eps * 1e3 + 1e-6), 'end ' + n);
  }
});

test('build with a region: each piece made equals the whole build\'s piece (the range\'s ends butt), and every piece meeting the region is made', () => {
  const rnd = random(41), F = L.LINK_FLOATS;
  for (let n = 0; n < 400; n++) {
    const links = Array.from({length: 1 + Math.floor(rnd() * 4)}, () => randomLink(rnd));
    links.forEach((l, i) => { l.id = 'roadmap:' + i; });
    const scale = Math.pow(2, Math.floor(rnd() * 14) - 3), region = randomRegion(rnd, links[0]);
    const whole = L.build(links, scale, 0), part = L.build(links, scale, 0, undefined, false, region);
    assert.deepEqual([...part.n], [...whole.n]);
    links.forEach((link, slot) => {
      const nn = whole.n[slot], w = L.windowOf(link, region, [0, 1]);
      // The whole build's pieces of this link (n of them) start at whole.first[slot]; the region's at part.first[slot].
      const count = (b, s) => (s + 1 < links.length ? b.first[s + 1] : b.count) - b.first[s] - 1;  // less the arrowhead
      if (!w) { assert.equal(count(part, slot), 0); return; }
      const j0 = Math.max(0, Math.min(nn - 1, Math.floor(w[0] * nn))), j1 = Math.max(0, Math.min(nn - 1, Math.ceil(w[1] * nn) - 1));
      assert.equal(count(part, slot), j1 - j0 + 1, 'pieces ' + n);
      for (let j = j0; j <= j1; j++) {
        const a = (whole.first[slot] + j) * F, b = (part.first[slot] + j - j0) * F;
        for (let f = 0; f < F; f++) {
          if (f >= 8 && f < 10 && j === j0 && j0 > 0) { assert.equal(part.data[b + f], 0); continue; }  // butt start
          if (f >= 10 && f < 12 && j === j1 && j1 < nn - 1) { assert.equal(part.data[b + f], 0); continue; }  // butt end
          assert.equal(part.data[b + f], whole.data[a + f], `link ${n}/${slot} piece ${j} float ${f}`);
        }
      }
      // The arrowhead, after its pieces, as in the whole build.
      for (let f = 0; f < F; f++) assert.equal(part.data[(part.first[slot] + j1 - j0 + 1) * F + f], whole.data[(whole.first[slot] + nn) * F + f]);
    });
  }
});

test('writeSpans in a window: the band\'s pieces inside it equal the whole band\'s', () => {
  const rnd = random(43), F = L.LINK_FLOATS;
  for (let n = 0; n < 500; n++) {
    const link = randomLink(rnd), m = 1 + Math.floor(rnd() * 300), s = rnd() * .45, t = .55 + rnd() * .45, region = randomRegion(rnd, link), w = L.windowOf(link, region, [0, 1]);
    const A = new Float32Array((m + 2) * F), B = new Float32Array((m + 2) * F), ia = L.writeSpans(A, 0, link, m, s, t, 3), ib = w ? L.writeSpans(B, 0, link, m, s, t, 3, w) : 0;
    if (!w || !(Math.min(t, w[1]) >= Math.max(s, w[0]))) continue;
    const sp = L.spans(m, s, t), lo = Math.max(s, w[0]), hi = Math.min(t, w[1]), first = sp.findIndex(([, b]) => b > lo || (b === lo && lo === hi));
    assert.ok(ib >= 1 && first >= 0, 'band pieces ' + n);
    for (let r = 0; r < ib; r++) for (let f = 0; f < F; f++) {
      if (f >= 8 && f < 12) continue;  // joins: butt at the window's ends
      assert.equal(B[r * F + f], A[(first + r) * F + f], `band ${n} piece ${r} float ${f}`);
    }
  }
});

test('cutBox: the exact box of the curve cut at [s, t] (every sample inside; each side reached)', () => {
  const rnd = random(47);
  for (let n = 0; n < 3000; n++) {
    const link = randomLink(rnd), s = rnd() * .45, t = .55 + rnd() * .45, box = L.cutBox(link, null, s, t), eps = 1e-9 * (Math.abs(box[0]) + Math.abs(box[1]) + link.chord + 1);
    let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (let j = 0; j <= 2000; j++) { const p = L.point(link, s + (t - s) * j / 2000); for (const a of [0, 1]) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); } }
    for (const a of [0, 1]) {
      assert.ok(box[a] <= lo[a] + eps && box[2 + a] >= hi[a] - eps, 'contains ' + n);
      // Tight: the sampled extremes within the sampling's own sag (step (t - s) / 2000 on a curve of this bend).
      const tol = link.bow * 2 * ((t - s) / 2000) ** 2 + eps;
      assert.ok(lo[a] - box[a] <= tol && box[2 + a] - hi[a] <= tol, 'tight ' + n);
    }
  }
});

test('hitLine in a window: its points are the whole line\'s at the same parameters', () => {
  const rnd = random(53);
  for (let n = 0; n < 500; n++) {
    const link = randomLink(rnd), m = 1 + Math.floor(rnd() * 400), a = rnd(), b = a + rnd() * (1 - a), whole = L.hitLine(link, m, 0, 1), part = L.hitLine(link, m, a, b);
    assert.equal(whole.ts.length, m + 1);
    const j0 = Math.round(part.ts[0] * m);
    assert.ok(part.ts[0] <= a && part.ts[part.ts.length - 1] >= b);
    part.ts.forEach((t, r) => { assert.equal(t, whole.ts[j0 + r]); assert.equal(part.poly[2 * r], whole.poly[2 * (j0 + r)]); assert.equal(part.poly[2 * r + 1], whole.poly[2 * (j0 + r) + 1]); });
  }
});

// ----- literals, not the module's own constants; the corners mutation testing found -----
// A link from (0, 0) to (1000, 0) bent 60 to the left: control (500, 60), bow 60.
function fixedLink(bend = 60, id = 'roadmap:0') {
  const c = [0, 0, 500, bend, 1000, 0];
  return {id, kind: 'roadmap', level: 'constellation', source: 'a', target: 'b', arrow: true, reference: false, c, chord: 1000, mid: [500, bend / 2], tip: [1000, 0],
    dir: [500 / Math.hypot(500, bend), -bend / Math.hypot(500, bend)], bow: bend, ends: [{r: 0, roadmap: false}, {r: 0, roadmap: false}]};
}
const F32 = v => Math.fround(v), P = v => JSON.parse(JSON.stringify(v));  // plain arrays (the vm's differ in prototype)

test('constants: sag .25 px drawn, .05 px hit, 1024 pieces a link, 65,536 instances', () => {
  assert.equal(L.DRAW_SAG, .25); assert.equal(L.HIT_SAG, .05); assert.equal(L.PIECES_MAX, 1024); assert.equal(L.LINK_PIECES_MAX, 65536); assert.equal(L.LINK_FLOATS, 20);
});

test('pieceCount: a fixed bowed link at four scales (ceil(sqrt(scale bow / 2 sag)), 8 to 1024); a straight link is one piece', () => {
  const link = fixedLink();
  // sqrt(120 s): s 1/16 -> 2.7 (8 at least), 1 -> 10.95, 64 -> 87.6, 16384 -> 1402 (1024 at most).
  assert.deepEqual([1 / 16, 1, 64, 16384].map(s => L.pieceCount(link, s, .25)), [8, 11, 88, 1024]);
  // Hit: sqrt(600 s): 1 -> 24.5, 64 -> 195.96.
  assert.deepEqual([1, 64].map(s => L.pieceCount(link, s, .05)), [25, 196]);
  assert.equal(L.pieceCount(fixedLink(0), 1 << 20, .25), 1);
  assert.deepEqual([.3, 1, 1.5, 4, 5].map(L.level), [.5, 1, 2, 4, 8]);
});

test('counts: no cut at exactly the room; one piece at least; the heads reserved; the default cap', () => {
  const links = [fixedLink(60, 'roadmap:0'), fixedLink(60, 'roadmap:1')];
  const n = [...L.counts(links, 64, .25)];
  assert.deepEqual(n, [88, 88]);
  // Room for 176 pieces and two heads exactly: nothing scaled.
  assert.deepEqual([...L.counts(links, 64, .25, 178)], [88, 88]);
  // One less: scaled by 175/176 -> 87 each.
  assert.deepEqual([...L.counts(links, 64, .25, 177)], [87, 87]);
  // Far too little room: each keeps one piece.
  assert.deepEqual([...L.counts(links, 64, .25, 3)], [1, 1]);
  // The default: 65,536 less the heads (300 links of 1024 pieces each at a deep scale).
  const many = Array.from({length: 300}, (_, i) => fixedLink(60, 'roadmap:' + i)), big = L.counts(many, 1 << 20, .25);
  assert.ok(big.every(v => v === Math.floor(1024 * (65536 - 300) / (300 * 1024))), 'scaled to ' + big[0]);
});

test('counts with windows: the cap on the pieces each window overlaps (a reference all, a miss none)', () => {
  const links = Array.from({length: 4}, (_, i) => fixedLink(60, 'roadmap:' + i));
  // Each link's window a tenth of it: 1024 whole pieces would be 4096 + 4 heads; the windows' 103 each fit 500.
  const windows = links.map(() => [.45, .55]);
  assert.deepEqual([...L.counts(links, 16384, .25, 500, windows)], [1024, 1024, 1024, 1024]);
  assert.ok([...L.counts(links, 16384, .25, 500)].every(v => v < 1024), 'whole curves are capped');
  // Missing links make nothing: room for the one in view.
  assert.deepEqual([...L.counts(links, 16384, .25, 1030, [[0, 1], null, null, null])], [1024, 1024, 1024, 1024]);
});

test('build at k ~ 1000 with 254 links: the region\'s pieces keep the drawn sag (not the whole curves\' cap); equal to an uncapped whole build in view', () => {
  const rnd = random(77), F = L.LINK_FLOATS;
  // 254 links 2,000 to 4,000 map units long, bent 60, round one roadmap, as the links fixture's most linked one.
  const links = Array.from({length: 254}, (_, i) => {
    const ang = rnd() * 2 * Math.PI, len = 2000 + rnd() * 2000, bx = Math.cos(ang) * len, by = Math.sin(ang) * len, mx = bx / 2 - by / len * 60, my = by / 2 + bx / len * 60;
    const c = [0, 0, mx, my, bx, by], L2 = Math.hypot(bx - mx, by - my);
    return {id: 'roadmap:' + i, kind: 'roadmap', level: 'constellation', source: 'a', target: 'n' + i, arrow: true, reference: false, c, chord: len, mid: [(2 * mx + bx) / 4, (2 * my + by) / 4], tip: [bx, by],
      dir: [(bx - mx) / L2, (by - my) / L2], bow: 60, ends: [{r: 0, roadmap: false}, {r: 0, roadmap: false}]};
  });
  const scale = 1024, whole = L.build(links, scale, 0);
  // The whole curves need 254 x 351 pieces: capped.
  assert.ok(whole.n.every(v => v < L.pieceCount(links[0], scale, .25)), 'whole build capped');
  // A view 1200 x 800 px at scale 1024 round a point 1,000 units out on link 0, grown as graph-gl.js grows it.
  const p = L.point(links[0], .3), hw = 600 / scale, hh = 400 / scale, g = Math.max(hw, hh) + 32 / scale;
  const region = {x0: p[0] - hw - g, y0: p[1] - hh - g, x1: p[0] + hw + g, y1: p[1] + hh + g};
  const part = L.build(links, scale, 0, undefined, false, region);
  const uncapped = L.build(links, scale, 0, 1 << 30);
  links.forEach((link, slot) => {
    assert.equal(part.n[slot], L.pieceCount(link, scale, .25), 'region pieces uncapped ' + slot);
    assert.equal(part.n[slot], uncapped.n[slot]);
  });
  // Link 0's pieces in the region: those of the uncapped whole build, float for float (butt ends at the range's ends).
  const w = part.windows[0], nn = part.n[0], j0 = Math.max(0, Math.min(nn - 1, Math.floor(w[0] * nn))), j1 = Math.max(0, Math.min(nn - 1, Math.ceil(w[1] * nn) - 1));
  for (let j = j0; j <= j1; j++) for (let f = 0; f < 8; f++) assert.equal(part.data[(part.first[0] + j - j0) * F + f], uncapped.data[(uncapped.first[0] + j) * F + f]);
  // And each piece in view sags at most .25 px.
  for (let j = j0; j <= j1; j++) assert.ok(sag(links[0], j / nn, (j + 1) / nn, scale) <= .25 * 1.0001);
  assert.ok(part.count <= L.LINK_PIECES_MAX);
  // Sized to what it made (no empty end pieces here): the windows' pieces and the heads.
  assert.equal(part.data.length, part.count * F);
});

test('spans and writeSpans: no piece of no length where s n or t n rounds past a whole step', () => {
  // .7 x 10 = 7.000000000000001: ceil - 1 reaches piece 7, which [.3, .7] leaves empty.
  assert.deepEqual(P(L.spans(10, .3, .7)), [[.3, .4], [.4, .5], [.5, .6], [.6, .7]]);
  const link = fixedLink(), out = new Float32Array(64 * L.LINK_FLOATS);
  for (const [n, s, t] of [[10, .3, .7], [22, 15 / 22, 1], [25, 0, 7 / 25], [23, 13 / 23, 1], [29, 0, 15 / 29], [10, .33, .77], [7, .05, .95]]) {
    const sp = L.spans(n, s, t), count = L.writeSpans(out, 0, link, n, s, t, 0);
    assert.equal(count, sp.length, `n ${n} [${s}, ${t}]`);
    // Each instance's ends are the curve's at its span's ends (high + low = the double), its joins its neighbours'
    // directions (none at the range's ends), along0 0.
    sp.forEach(([a, b], r) => {
      const o = r * L.LINK_FLOATS, pa = L.point(link, a), pb = L.point(link, b);
      for (const [hi, lo, want] of [[0, 2, pa[0]], [1, 3, pa[1]], [4, 6, pb[0]], [5, 7, pb[1]]]) {
        assert.equal(out[o + hi], F32(want)); assert.equal(out[o + lo], F32(want - F32(want)));
      }
      const dir = ([x0, y0], [x1, y1]) => { const l = Math.hypot(x1 - x0, y1 - y0); return [(x1 - x0) / l, (y1 - y0) / l]; };
      const before = r > 0 ? dir(L.point(link, sp[r - 1][0]), pa) : [0, 0], after = r + 1 < sp.length ? dir(pb, L.point(link, sp[r + 1][1])) : [0, 0];
      for (const [f, want] of [[8, before[0]], [9, before[1]], [10, after[0]], [11, after[1]]]) assert.ok(Math.abs(out[o + f] - want) < 1e-6, `join ${f} piece ${r}`);
      for (const [f, want] of [[12, F32(1000)], [13, 0], [14, 0], [15, 0], [16, 0], [17, 0], [18, 0]]) assert.equal(out[o + f], want);
    });
  }
  // writeSpans with a window: only the window's pieces; an empty window or range: none.
  assert.equal(L.writeSpans(out, 0, link, 10, 0, 1, 0, [.35, .62]), 4);
  // A window of one point: the piece it lies in (none on a step's boundary: the pieces on either side only touch it).
  assert.equal(L.writeSpans(out, 0, link, 10, 0, 1, 0, [.55, .55]), 1);
  assert.equal(L.writeSpans(out, 0, link, 10, 0, 1, 0, [.5, .5]), 0);
  assert.equal(L.writeSpans(out, 0, link, 10, .6, .4, 0), 0);
  assert.equal(L.writeSpans(out, 0, link, 10, .2, .3, 0, [.5, .6]), 0);
});

test('put: the low parts of both ends and of the tip, the slot and the kind', () => {
  const tip = [123456.789, -98765.4321], out = new Float32Array(20);
  L.writeSpans(out, 0, {...fixedLink(0), c: [1e5 + .1234567, 2e5 + .7654321, 0, 0, 0, 0], tip}, 1, 0, .5, 7);
  const want = [1e5 + .1234567, 2e5 + .7654321].map(v => v / 4);  // t = .5 of a straight link to (0, 0) via (0, 0): (1 - t)^2 a
  assert.equal(out[4], F32(want[0])); assert.equal(out[6], F32(want[0] - F32(want[0]))); assert.equal(out[7], F32(want[1] - F32(want[1])));
  assert.notEqual(out[6], 0);
  assert.equal(out[14], F32(tip[0] - F32(tip[0]))); assert.equal(out[15], F32(tip[1] - F32(tip[1]))); assert.notEqual(out[14], 0);
  assert.equal(out[17], 7);
});

test('windowOf: a straight link crossing the region with both ends outside; a link on an edge line; a curve touching an edge at one point', () => {
  const straight = {c: [-100, 5, 50, 5, 200, 5]};
  assert.deepEqual([...L.windowOf(straight, {x0: 0, y0: 0, x1: 100, y1: 10}, [0, 1])].map(v => +v.toFixed(12)), [1 / 3, 2 / 3].map(v => +v.toFixed(12)));
  assert.deepEqual([...L.windowOf(straight, null, [0, 0])], [0, 1]);
  // On each edge line of the region: in (the region is closed).
  const on = [[{c: [-10, 0, 50, 0, 110, 0]}, 'y0'], [{c: [-10, 10, 50, 10, 110, 10]}, 'y1'], [{c: [0, -10, 0, 5, 0, 20]}, 'x0'], [{c: [100, -10, 100, 5, 100, 20]}, 'x1']];
  for (const [link, edge] of on) assert.ok(L.windowOf(link, {x0: 0, y0: 0, x1: 100, y1: 10}, [0, 1]), 'on ' + edge);
  // y = 40 t (1 - t): highest 10 at t = .5, the region's top edge y0 = 10: the window is that one point.
  assert.deepEqual([...L.windowOf({c: [0, 0, 50, 20, 100, 0]}, {x0: 0, y0: 10, x1: 100, y1: 50}, [0, 1])], [.5, .5]);
  assert.equal(L.windowOf({c: [0, 0, 50, 20, 100, 0]}, {x0: 0, y0: 10.001, x1: 100, y1: 50}, [0, 1]), null);
});

test('build: reuse, extra room, the dashed links\' record, arrowheads last, a head\'s tangents the link\'s direction', () => {
  const F = L.LINK_FLOATS, a = fixedLink(60, 'roadmap:0'), b = fixedLink(-40, 'roadmap:1');
  const ref = {...fixedLink(0, 'related:2'), arrow: false, reference: true, kind: 'related'};
  const links = [a, b, ref], scale = 4, plain = L.build(links, scale, 0);
  const n = [L.pieceCount(a, scale, .25), L.pieceCount(b, scale, .25), 1];
  assert.equal(plain.count, n[0] + n[1] + 1 + 2);
  assert.equal(plain.data.length, plain.count * F, 'sized to the count');
  // extra: room for that many more after count.
  const ex = L.build(links, scale, 5);
  assert.equal(ex.data.length, (ex.count + 5) * F);
  // reuse: a large enough array is written into and returned; a short one is not.
  const big = new Float32Array((plain.count + 10) * F), r1 = L.build(links, scale, 3, undefined, false, null, big);
  assert.equal(r1.data, big);
  const short = new Float32Array((plain.count + 2) * F), r2 = L.build(links, scale, 3, undefined, false, null, short);
  assert.notEqual(r2.data, short); assert.ok(r2.data.length >= (r2.count + 3) * F);
  // The reference: one piece over its whole line, recorded as dashed at its first instance.
  assert.deepEqual(P(plain.dashed), [[2, n[0] + n[1] + 2]]);
  const o = plain.first[2] * F;
  assert.deepEqual([plain.data[o], plain.data[o + 1], plain.data[o + 4], plain.data[o + 5]], [0, 0, 1000, 0]);
  // Heads: kind 1, both tangents the link's direction; after each link's pieces, or after all with arrowsLast.
  const headAt = (d, i) => [d.data[i * F + 8], d.data[i * F + 9], d.data[i * F + 10], d.data[i * F + 11], d.data[i * F + 18]];
  assert.deepEqual(headAt(plain, n[0]), [F32(a.dir[0]), F32(a.dir[1]), F32(a.dir[0]), F32(a.dir[1]), 1]);
  const last = L.build(links, scale, 0, undefined, true);
  const kinds = Array.from({length: last.count}, (_, i) => last.data[i * F + 18]);
  assert.deepEqual(kinds.slice(-2), [1, 1]); assert.ok(kinds.slice(0, -2).every(k => k === 0));
  assert.deepEqual(headAt(last, last.count - 1), [F32(b.dir[0]), F32(b.dir[1]), F32(b.dir[0]), F32(b.dir[1]), 1]);
});

test('hitLines: with a region, a link that misses it has no points; counts at the hit sag', () => {
  const a = fixedLink(60, 'roadmap:0'), far = {...fixedLink(60, 'roadmap:1'), c: [0, 5000, 500, 5060, 1000, 5000]};
  const lines = L.hitLines([a, far], 4, {x0: -10, y0: -10, x1: 1010, y1: 100});
  assert.equal(lines[1].poly.length, 0); assert.equal(lines[1].ts.length, 0);
  assert.equal(lines[0].ts.length, L.pieceCount(a, 4, .05) + 1);
  assert.equal(L.hitLines([a], 64)[0].ts.length, 197);
});

test('clipDashed: the margin on every side; a line along the margin\'s edge is in; a touch at one point is out', () => {
  const view = {x0: 0, y0: 0, x1: 100, y1: 100}, m = 10;
  // Within the margin past each side: in with it, out without.
  for (const c of [[-200, 105, 0, 0, 300, 105], [-200, -5, 0, 0, 300, -5], [-5, -200, 0, 0, -5, 300], [105, -200, 0, 0, 105, 300]]) {
    const link = {c};
    assert.ok(L.clipDashed(link, view, m, 1), 'in the margin ' + c);
    assert.equal(L.clipDashed(link, view, 0, 1), null, 'out without it ' + c);
  }
  // Along the margin's edge (q = 0): in.
  assert.ok(L.clipDashed({c: [-200, 110, 0, 0, 300, 110]}, view, m, 1));
  // Ending exactly at the margin's edge from outside: a point, out.
  assert.equal(L.clipDashed({c: [110, 50, 0, 0, 300, 50]}, view, m, 1), null);
  // Its phase: the clipped start's px length from the link's start, mod 8 (here 190 px at scale 1: 6).
  const c = L.clipDashed({c: [-200, 50, 0, 0, 300, 50]}, view, m, 1);
  assert.equal(c.ax, -10); assert.equal(c.bx, 110); assert.equal(c.along0, 190 % 8);
  const out = {}; assert.equal(L.clipDashed({c: [-200, 50, 0, 0, 300, 50]}, view, m, 1, out), out);
});

test('writeDashed: an instance in view carries its phase; none in view writes a piece of no length of kind 2', () => {
  const link = {...fixedLink(0), reference: true}, out = new Float32Array(2 * L.LINK_FLOATS);
  L.writeDashed(out, 0, link, 3, {ax: 1, ay: 2, bx: 3, by: 4, along0: 5.5});
  assert.deepEqual([out[0], out[1], out[4], out[5], out[16], out[17], out[18]], [1, 2, 3, 4, 5.5, 3, 0]);
  L.writeDashed(out, 1, link, 3, null);
  assert.deepEqual([...out.slice(20, 28)], [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(out[20 + 18], 2); assert.equal(out[20 + 17], 3);
});

test('cut into an array: the same s, t as the returned pair', () => {
  const link = {...fixedLink(), ends: [{r: 30, roadmap: true, spacing: 400}, {r: 20, star: true, nearest: 400}]}, out = new Float64Array(4);
  for (const k of [.1, 1, 10]) for (const res of [true, false]) {
    const pair = L.cut(link, k, () => res, false);
    assert.equal(L.cut(link, k, () => res, false, out, 2), out);
    assert.deepEqual([out[2], out[3]], P(pair));
  }
  // An opened roadmap's disc does not cut; a point does by its hit, a layer by its dot, a paper not at all.
  assert.deepEqual(P(L.cut(link, 1, () => true)), [0, 1 - 20 / 1000]);
  assert.deepEqual(P(L.cut(link, 1, () => false)), [30 / 1000, 1 - 20 / 1000]);
  assert.deepEqual(P(L.cut({...link, ends: [{r: 30}, {r: 2, star: true, nearest: 400}]}, .5, () => false, true)), [0, 1 - 28 / 1000], 'coarse: 14 px');
  const box = new Float64Array(4);
  assert.equal(L.cutBox(link, null, .2, .8, box), box);
  assert.deepEqual([...box], P(L.cutBox(link, null, .2, .8)));
});

test('counts with windows: passes repeat while a window\'s end pieces keep it over the room', () => {
  const links = Array.from({length: 4}, (_, i) => fixedLink(60, 'roadmap:' + i)), windows = links.map(() => [.5005, .5015]);
  // 1024 pieces each, two in each window: 8 + 4 heads over a room of 10. One pass (x .75) still leaves two each.
  const n = L.counts(links, 16384, .25, 10, windows);
  assert.ok(n[0] <= 576, 'more than one pass: ' + n[0]);
});

test('list: an edge with an end missing from the universe is skipped', () => {
  const u = {byId: new Map([['a', {id: 'a', level: 'constellation', x: 0, y: 0, r: 3}], ['b', {id: 'b', level: 'constellation', x: 100, y: 0, r: 3}]]),
    constellationEdges: [{source: 'a', target: 'zz'}, {source: 'a', target: 'b'}, {source: 'yy', target: 'a'}], starEdges: [], relatedEdges: [], artefactEdges: []};
  assert.deepEqual(P(L.list(u, L.index(u), 'a', 1, false).map(l => l.id)), ['roadmap:1']);
});
