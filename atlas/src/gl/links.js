/* The GL renderer's links (DESIGN-V2-G3.md 3): the curved lines of the active object as graph.js's renderLinks makes
   them (which exist, their curve, the hit curve's cut at both ends, their names), and their geometry for the GPU: the
   curve in straight pieces by parameter, the pieces packed as instances of program-link.js, the hit polylines, the
   dashed links clipped to the view. Pure: no DOM, no GL, so that the Node tests run it (atlas/tests/gl-links.test.mjs). */
(function () {
  'use strict';
  // The pieces' sag in px at the level's scale: drawn (the routes' rule, G2a) and for picking.
  const DRAW_SAG = .25, HIT_SAG = .05;
  // Pieces of one link at most; instances of all links at most (pieces and heads; the focus band's tail comes after).
  const PIECES_MAX = 1024, LINK_PIECES_MAX = 65536;
  // One instance: its piece's ends (high, low), the tangents before and after it, the link's tip (high, low), and
  // (along0, slot, kind, 0): along0 the dash's phase at the piece's start (px), slot the link's row in the link table,
  // kind 0 a piece, 1 the arrowhead.
  const LINK_LAYOUT = [['a_p0', 4], ['a_p1', 4], ['a_joins', 4], ['a_tip', 4], ['a_info', 4]], LINK_FLOATS = 20;
  const ACCENT = '#dfc186', REFERENCE = '#8fa0b0', SELECTED = '#f0e4c8';
  const high = v => Math.fround(v), low = v => v - Math.fround(v);

  // graph.js, indexEdges: node id -> the edges' places in their list; a roadmap's or layer's from either end, a paper's
  // from its own (the edge's target).
  function index(universe) {
    const add = (map, id, i) => { const list = map.get(id); if (list) list.push(i); else map.set(id, [i]); };
    const ends = edges => { const map = new Map(); (edges || []).forEach((edge, i) => { add(map, edge.source, i); if (edge.target !== edge.source) add(map, edge.target, i); }); return map; };
    const targets = map => ((universe.artefactEdges || []).forEach((edge, i) => add(map, edge.target, i)), map);
    return { star: ends(universe.starEdges), constellation: ends(universe.constellationEdges), related: ends(universe.relatedEdges), artefact: targets(new Map()) };
  }

  // graph.js, renderLinks' curve: a quadratic from a to b bent by `bend` to the left of a → b.
  function curve(ax, ay, bx, by, bend) {
    const dx = bx - ax, dy = by - ay, length = Math.max(1, Math.hypot(dx, dy));
    const mx = (ax + bx) / 2 - dy / length * bend, my = (ay + by) / 2 + dx / length * bend;
    return Float64Array.of(ax, ay, mx, my, bx, by);
  }
  function record(id, kind, level, edge, c, arrow, reference, byId) {
    const [x0, y0, x1, y1, x2, y2] = c;
    let dx = x2 - x1, dy = y2 - y1;
    if (!dx && !dy) { dx = x2 - x0; dy = y2 - y0; }
    const L = Math.hypot(dx, dy) || 1, s = byId.get(edge.source), t = byId.get(edge.target);
    return { id, kind, level, source: edge.source, target: edge.target, count: edge.count, whole: edge.whole, reference, arrow, c,
      chord: Math.max(1e-6, Math.hypot(x2 - x0, y2 - y0)), mid: [(x0 + 2 * x1 + x2) / 4, (y0 + 2 * y1 + y2) / 4], tip: [x2, y2], dir: [dx / L, dy / L],
      bow: Math.hypot(x1 - (x0 + x2) / 2, y1 - (y0 + y2) / 2),
      ends: [{ r: (s && s.r) || 0, roadmap: !!s && s.level === 'constellation' }, { r: (t && t.r) || 0, roadmap: !!t && t.level === 'constellation' }] };
  }

  // The active object's links, in graph.js's order (DESIGN-V2-G3.md 1.1). k enters only through a paper link's gap. An
  // edge with an end missing from the universe is skipped (graph.js would throw; the data never has one). test (checks
  // only, graph.testLinks): { bend } a factor on every bend, { gap } a paper link's gap in px (11), { none } no links at
  // all (the parts of steps G1-G2c, whose SVG pages draw none: NO_LINKS, or the link layer hidden).
  function list(universe, edgeIndex, activeId, k, showReferences, test) {
    const out = [], byId = universe.byId, node = activeId == null ? null : byId.get(activeId), T = test || {}, B = T.bend || 1, GAP = T.gap || 11;
    if (!node || T.none) return out;
    const at = (edges, kind) => (edgeIndex[kind].get(node.id) || []).map(i => [edges[i], i]);
    const ends = edge => { const a = byId.get(edge.source), b = byId.get(edge.target); return a && b ? [a, b] : null; };
    if (node.level === 'star') at(universe.starEdges || [], 'star').forEach(([edge, i]) => {
      const e = ends(edge); if (!e) return; const [a, b] = e;
      out.push(record('star:' + i, 'star', 'star', edge, curve(a.x, a.y, b.x, b.y, Math.min(12, Math.hypot(b.x - a.x, b.y - a.y) * .12) * B), true, false, byId));
    });
    if (node.level === 'constellation') {
      at(universe.constellationEdges || [], 'constellation').forEach(([edge, i]) => {
        const e = ends(edge); if (!e) return; const [a, b] = e;
        out.push(record('roadmap:' + i, 'roadmap', 'constellation', edge, curve(a.x, a.y, b.x, b.y, Math.min(60, Math.hypot(b.x - a.x, b.y - a.y) * .1) * B), true, false, byId));
      });
      if (showReferences) at(universe.relatedEdges || [], 'related').forEach(([edge, i]) => {
        const e = ends(edge); if (!e) return; const [a, b] = e;
        out.push(record('related:' + i, 'related', 'constellation', edge, curve(a.x, a.y, b.x, b.y, 0), false, true, byId));
      });
    }
    if (node.level === 'artefact') at(universe.artefactEdges || [], 'artefact').forEach(([edge, i]) => {
      const e = ends(edge); if (!e) return; const [a, b] = e;
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.max(1e-6, Math.hypot(dx, dy)), gap = Math.min(length / 2, GAP / k);
      out.push(record('paper:' + i, 'paper', 'artefact', edge, curve(a.x, a.y, b.x - dx / length * gap, b.y - dy / length * gap, Math.min(40, length * .1) * B), true, false, byId));
    });
    return out;
  }
  // Whether the list has a paper link (its end moves with k).
  const hasPaper = links => links.some(l => l.kind === 'paper');

  // graph.js 2251-2257: the hit curve's cut [s, t], each end cleared by an opened roadmap's disc (1.08 r) or the node's
  // radius, and at least 12 px; len the drawn chord. resolvedOf(id): graph.js's resolved flag of a roadmap.
  function cut(link, k, resolvedOf) {
    const clear = (id, e) => Math.max(e.roadmap && resolvedOf(id) ? e.r * 1.08 : e.r, 12 / k);
    return [Math.min(.45, clear(link.source, link.ends[0]) / link.chord), Math.max(.55, 1 - clear(link.target, link.ends[1]) / link.chord)];
  }
  // The curve at t: [x, y] (into out when given).
  function point(link, t, out) {
    const c = link.c, u = 1 - t, o = out || [0, 0];
    o[0] = u * u * c[0] + 2 * u * t * c[2] + t * t * c[4]; o[1] = u * u * c[1] + 2 * u * t * c[3] + t * t * c[5];
    return o;
  }
  // graph.js's blossom of the quadratic: the sub-curve from s to t has control points blossom(s, s), (s, t), (t, t).
  function blossom(link, u, v) {
    const c = link.c, w = (a, b, d) => (1 - u) * (1 - v) * a + ((1 - u) * v + u * (1 - v)) * b + u * v * d;
    return [w(c[0], c[2], c[4]), w(c[1], c[3], c[5])];
  }

  // Pieces by parameter (3.2): a quadratic's second derivative is constant, so n equal steps in t sag |bow| / (2 n²)
  // map units each; at screen scale `scale` (k · fit) n is the least with that under `sag` px, 8 to PIECES_MAX; a
  // straight link is one piece.
  function pieceCount(link, scale, sag) {
    if (!(link.bow > 0)) return 1;
    return Math.max(8, Math.min(PIECES_MAX, Math.ceil(Math.sqrt(scale * link.bow / (2 * sag)))));
  }
  // The scale pieces are made at: the next power of two up from the frame's (a level), so that within a level the sag
  // stays under its bound and nothing is rebuilt.
  const level = scale => Math.pow(2, Math.ceil(Math.log2(Math.max(scale, 1e-9))));
  // Each link's piece count at scale, scaled down together so that pieces and heads stay within max.
  function counts(links, scale, sag, max) {
    const n = Int32Array.from(links, l => pieceCount(l, scale, sag));
    const heads = links.filter(l => l.arrow).length, room = (max || LINK_PIECES_MAX) - heads;
    let total = n.reduce((a, b) => a + b, 0);
    if (total > room) {
      const f = room / total;
      for (let i = 0; i < n.length; i++) n[i] = Math.max(1, Math.floor(n[i] * f));
      total = n.reduce((a, b) => a + b, 0);
    }
    return n;
  }

  // One instance into out at i.
  function put(out, i, ax, ay, bx, by, tx0, ty0, tx1, ty1, tip, along0, slot, kind) {
    const o = i * LINK_FLOATS;
    out[o] = high(ax); out[o + 1] = high(ay); out[o + 2] = low(ax); out[o + 3] = low(ay);
    out[o + 4] = high(bx); out[o + 5] = high(by); out[o + 6] = low(bx); out[o + 7] = low(by);
    out[o + 8] = tx0; out[o + 9] = ty0; out[o + 10] = tx1; out[o + 11] = ty1;
    out[o + 12] = high(tip[0]); out[o + 13] = high(tip[1]); out[o + 14] = low(tip[0]); out[o + 15] = low(tip[1]);
    out[o + 16] = along0; out[o + 17] = slot; out[o + 18] = kind; out[o + 19] = 0;
  }
  // The pieces of the sub-range [s, t] of a link cut in n equal steps (the first and last cut at s and t exactly):
  // [[t0, t1], ...].
  function spans(n, s, t) {
    const out = [];
    if (!(t > s)) return out;
    const j0 = Math.max(0, Math.min(n - 1, Math.floor(s * n))), j1 = Math.max(0, Math.min(n - 1, Math.ceil(t * n) - 1));
    for (let j = j0; j <= j1; j++) { const a = Math.max(s, j / n), b = Math.min(t, (j + 1) / n); if (b > a) out.push([a, b]); }
    return out;
  }
  // The instances of a sub-range of a link as pieces (n steps, cut at s and t), written from i on; returns the next i.
  function writeSpans(out, i, link, n, s, t, slot) {
    const sp = spans(n, s, t), pts = sp.map(([a]) => point(link, a)).concat([point(link, sp.length ? sp[sp.length - 1][1] : t)]);
    const dirs = [];
    for (let j = 0; j < sp.length; j++) { const dx = pts[j + 1][0] - pts[j][0], dy = pts[j + 1][1] - pts[j][1], L = Math.hypot(dx, dy) || 1; dirs.push([dx / L, dy / L]); }
    for (let j = 0; j < sp.length; j++) {
      const before = j ? dirs[j - 1] : [0, 0], after = j + 1 < sp.length ? dirs[j + 1] : [0, 0];
      put(out, i++, pts[j][0], pts[j][1], pts[j + 1][0], pts[j + 1][1], before[0], before[1], after[0], after[1], link.tip, 0, slot, 0);
    }
    return i;
  }
  // The draw instances of the links at `scale` (a level): per link its pieces (dashed links: one placeholder piece,
  // clipped each camera frame, clipDashed), then its arrowhead if it has one; in list order, so that each arrowhead lies
  // over its own stroke and under the later links. → { data (Float32Array, room for `extra` more instances at its
  // tail), count, n (pieces per link), first (each link's first instance), dashed (each dashed link's instance) }.
  // arrowsLast (a control, graph.testLinks): every arrowhead after all the strokes.
  function build(links, scale, extra, max, arrowsLast) {
    const n = counts(links, scale, DRAW_SAG, max), heads = links.filter(l => l.arrow).length;
    const total = n.reduce((a, b) => a + b, 0) + heads, data = new Float32Array((total + (extra || 0)) * LINK_FLOATS), first = new Int32Array(links.length), dashed = [];
    let i = 0;
    links.forEach((link, slot) => {
      first[slot] = i;
      if (link.reference) dashed.push([slot, i]);
      i = writeSpans(data, i, link, n[slot], 0, 1, slot);
      if (link.arrow && !arrowsLast) i = head(data, i, link, slot);
    });
    if (arrowsLast) links.forEach((link, slot) => { if (link.arrow) i = head(data, i, link, slot); });
    return { data, count: i, n, first, dashed };
  }
  function head(out, i, link, slot) { put(out, i, link.tip[0], link.tip[1], link.tip[0], link.tip[1], link.dir[0], link.dir[1], link.dir[0], link.dir[1], link.tip, 0, slot, 1); return i + 1; }
  // The hit polylines at `scale` (a level): per link the curve's points at t_j = j / n and the t_j.
  function hitLines(links, scale) {
    const n = counts(links, scale, HIT_SAG);
    return links.map((link, i) => {
      const m = n[i], poly = new Float64Array(2 * (m + 1)), ts = new Float64Array(m + 1), p = [0, 0];
      for (let j = 0; j <= m; j++) { ts[j] = j / m; point(link, ts[j], p); poly[2 * j] = p[0]; poly[2 * j + 1] = p[1]; }
      return { poly, ts };
    });
  }
  // The box (map units) of a link's hit polyline cut at [s, t].
  function cutBox(link, line, s, t) {
    const a = point(link, s), b = point(link, t);
    let x0 = Math.min(a[0], b[0]), y0 = Math.min(a[1], b[1]), x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]);
    for (let j = 0; j < line.ts.length; j++) if (line.ts[j] > s && line.ts[j] < t) { const x = line.poly[2 * j], y = line.poly[2 * j + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return [x0, y0, x1, y1];
  }

  // A dashed (straight) link's instance, clipped in double precision to the view (map units { x0, y0, x1, y1 }) grown
  // by `margin` map units: { ax, ay, bx, by, along0 } with along0 the px length from the link's start to the clipped
  // start, mod 8 (the dash's period), so that float32 keeps the phase whatever the scale; null when nothing is in view.
  function clipDashed(link, view, margin, scale) {
    const [x0, y0] = [link.c[0], link.c[1]], [x1, y1] = [link.c[4], link.c[5]], dx = x1 - x0, dy = y1 - y0;
    let t0 = 0, t1 = 1;
    const clip = (p, q) => { if (p === 0) return q >= 0; const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; } return true; };
    if (!(clip(-dx, x0 - (view.x0 - margin)) && clip(dx, view.x1 + margin - x0) && clip(-dy, y0 - (view.y0 - margin)) && clip(dy, view.y1 + margin - y0))) return null;
    if (!(t1 > t0)) return null;
    const along = t0 * Math.hypot(dx, dy) * scale;
    return { ax: x0 + dx * t0, ay: y0 + dy * t0, bx: x0 + dx * t1, by: y0 + dy * t1, along0: along - 8 * Math.floor(along / 8) };
  }
  // A dashed link's instance written again (clipDashed's result, or a piece of no length off the view when null).
  function writeDashed(out, i, link, slot, clipped) {
    if (!clipped) { put(out, i, 0, 0, 0, 0, 0, 0, 0, 0, link.tip, 0, slot, 2); return; }
    put(out, i, clipped.ax, clipped.ay, clipped.bx, clipped.by, 0, 0, 0, 0, link.tip, clipped.along0, slot, 0);
  }

  // The link's name to assistive technology (graph.js 2289-2290) and the card's caption and ends (2303-2306); name(id):
  // node.label || node.title || id.
  function label(link, name) { return `${link.reference ? 'Related plans' : link.level === 'artefact' ? 'Needed by the paper' : 'Prerequisite'}: ${name(link.source)} to ${name(link.target)}`; }
  function caption(link) {
    return link.reference ? 'Related plans' : link.level === 'artefact'
      ? 'Needed by the paper · ' + (link.whole ? 'the whole roadmap' : link.count ? `${link.count} layer${link.count === 1 ? '' : 's'}` : 'the roadmap it builds on most')
      : `${link.level === 'star' ? 'Layer' : 'Roadmap'} prerequisite` + (link.count ? ` · ${link.count} layer link${link.count === 1 ? '' : 's'}` : '');
  }
  const prefixes = link => ['', link.reference ? '↔ ' : '→ '];

  // A link's look (1.2): { colour, opacity, width (px), dash, arrow } for its state. test (checks only, graph.testLinks):
  // { width, opacity, others, hovered, selectedColour } factors and switches that the controls must catch.
  function look(link, selectedId, hoveredId, test) {
    const t = test || {}, chosen = link.id === selectedId, near = link.id === hoveredId;
    const width = (chosen ? 2.4 : near ? (t.hovered || 1.8) : 1.1) * (t.width || 1);
    const opacity = chosen || near ? 1 : selectedId ? (t.others || .22) : (t.opacity || .6);
    const colour = chosen ? (t.selectedColour || SELECTED) : link.reference ? REFERENCE : ACCENT;
    return { colour, opacity, width, dash: link.reference && !t.noDash, arrow: link.arrow && !t.noArrows };
  }

  window.TauGLLinks = { index, list, hasPaper, cut, point, blossom, pieceCount, level, counts, spans, build, writeSpans, hitLines, cutBox, clipDashed, writeDashed, label, caption, prefixes, look,
    LINK_LAYOUT, LINK_FLOATS, DRAW_SAG, HIT_SAG, PIECES_MAX, LINK_PIECES_MAX, ACCENT, REFERENCE, SELECTED };
})();
