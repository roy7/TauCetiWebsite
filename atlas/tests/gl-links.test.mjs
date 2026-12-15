// The GL renderer's links (atlas/src/gl/links.js; DESIGN-V2-G3.md 3, 10.4) in plain Node, with no GL:
//   node --test atlas/tests/gl-links.test.mjs
// list and cut against graph.js's own renderLinks (its source cut down to the part that makes the links, run on random
// universes), the names and the card's caption against graph.js's templates, the pieces' sag, sub-ranges, the cap, the
// dashed clip's phase; and (with the fixture record_gl_links_fixture.py writes) the SVG page's recorded links.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const context = vm.createContext({}); context.window = context;
vm.runInContext(readFileSync(join(ROOT, 'atlas/src/gl/links.js'), 'utf8'), context);
const L = context.TauGLLinks;
const SRC = readFileSync(join(ROOT, 'atlas/src/graph.js'), 'utf8');
const FIXTURE = join(ROOT, 'atlas/tests/fixtures/gl/links.json');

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
  const code = 'const o = {' + method('indexEdges') + ',\n' + body.slice(0, stop) + '      return links;\n    }\n}; o';
  return vm.runInNewContext(code, {Math, Map});
}
const SVG = svgLinks();

function random(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// A made-up universe: roadmaps, layers, papers at random places, edges of each kind among them (some looped).
function universe(rnd) {
  const nodes = [], add = (id, level) => { const n = {id, level, x: (rnd() - .5) * 4000, y: (rnd() - .5) * 4000, r: rnd() * 30, label: rnd() < .8 ? 'L ' + id : undefined, title: rnd() < .5 ? 'T ' + id : undefined, resolved: rnd() < .5}; nodes.push(n); return n; };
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
    const {u, nodes} = universe(rnd), active = nodes[Math.floor(rnd() * nodes.length)], k = Math.exp(rnd() * 11 - 4.2), refs = rnd() < .5;
    const graph = {universe: u, edgeIndex: SVG.indexEdges(u), showReferences: refs, selectedLinkId: null};
    const svg = SVG.renderLinks.call(graph, active, k), gl = L.list(u, L.index(u), active.id, k, refs);
    assert.equal(gl.length, svg.length, 'count ' + n);
    gl.forEach((l, i) => {
      const s = svg[i], what = n + ' ' + s.id;
      assert.equal(l.id, s.id); assert.equal(l.source, s.source); assert.equal(l.target, s.target); assert.equal(l.arrow, s.arrow); assert.equal(l.reference, s.reference); assert.equal(l.level, s.level);
      assert.equal(l.count, s.count, what); assert.equal(l.whole, s.whole, what);
      s.ends.forEach((v, j) => close(l.c[j], v, 1e-12, what + ' c' + j));
      close(l.mid[0], s.mid.x, 1e-12, what + ' mid'); close(l.mid[1], s.mid.y, 1e-12, what + ' mid');
      const [cs, ct] = L.cut(l, k, id => !!u.byId.get(id).resolved), want = nums(s.hit);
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
test('fixture: list and cut equal the SVG page\'s links', {skip: !existsSync(FIXTURE) && 'no fixture (record_gl_links_fixture.py, on a machine for browser runs)'}, () => {
  const fx = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  const u = fx.universe;
  u.byId = new Map(u.nodes.map(n => [n.id, n]));
  const index = L.index(u);
  fx.cases.forEach(c => {
    const links = L.list(u, index, c.active, c.k, c.showReferences), resolved = new Set(c.resolved);
    assert.deepEqual([...links.map(l => l.id)], c.links.map(l => l.id), c.name);  // spread: an array of the module's realm (vm) is not deep-equal to this one's
    links.forEach((l, i) => {
      const s = c.links[i], path = nums(s.path), hit = nums(s.hit), [cs, ct] = L.cut(l, c.k, id => resolved.has(id));
      [...l.c].forEach((v, j) => close(v, path[j], 1e-9, c.name + ' path'));
      [...L.blossom(l, cs, cs), ...L.blossom(l, cs, ct), ...L.blossom(l, ct, ct)].forEach((v, j) => close(v, hit[j], 1e-9, c.name + ' hit'));
      const name = id => { const node = u.byId.get(id); return (node && (node.label || node.title)) || id; };
      assert.equal(L.label(l, name), s.label, c.name);
      if (s.caption) assert.equal(L.caption(l), s.caption, c.name);
    });
  });
});

// ----- Performance (DESIGN-V2-G3.md 11): pieces and hit polylines for a region only; exact boxes -----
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
