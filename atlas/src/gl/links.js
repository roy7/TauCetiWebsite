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

  // graph.js, renderLinks' curve: a quadratic from a to b bent by `bend` to the left of a → b: [ax, ay, mx, my, bx, by].
  function curve(ax, ay, bx, by, bend) {
    const dx = bx - ax, dy = by - ay, length = Math.max(1, Math.hypot(dx, dy));
    const mx = (ax + bx) / 2 - dy / length * bend, my = (ay + by) / 2 + dx / length * bend;
    return [ax, ay, mx, my, bx, by];  // a plain array: a typed one per link costs more to make (and collect) than to read
  }
  function record(id, kind, level, edge, c, arrow, reference, byId) {
    const [x0, y0, x1, y1, x2, y2] = c;
    let dx = x2 - x1, dy = y2 - y1;
    if (!dx && !dy) { dx = x2 - x0; dy = y2 - y0; }
    const L = Math.hypot(dx, dy) || 1, s = byId.get(edge.source), t = byId.get(edge.target);
    return { id, kind, level, source: edge.source, target: edge.target, count: edge.count, whole: edge.whole, reference, arrow, c,
      chord: Math.max(1e-6, Math.hypot(x2 - x0, y2 - y0)), mid: [(x0 + 2 * x1 + x2) / 4, (y0 + 2 * y1 + y2) / 4], tip: [x2, y2], dir: [dx / L, dy / L],
      bow: Math.hypot(x1 - (x0 + x2) / 2, y1 - (y0 + y2) / 2),
      ends: [{ r: (s && s.r) || 0, roadmap: !!s && s.level === 'constellation', star: !!s && s.level === 'star' }, { r: (t && t.r) || 0, roadmap: !!t && t.level === 'constellation', star: !!t && t.level === 'star' }] };
  }

  // The active object's links, in graph.js's order (DESIGN-V2-G3.md 1.1). k enters only through a paper link's gap. An
  // edge with an end missing from the universe is skipped (graph.js would throw; the data never has one). test (checks
  // only, graph.testLinks): { bend } a factor on every bend, { gap } a paper link's gap in px (11), { none } no links at
  // all (the parts of steps G1-G2c, whose SVG pages draw none: NO_LINKS, or the link layer hidden).
  function list(universe, edgeIndex, activeId, k, showReferences, test) {
    const out = [], byId = universe.byId, node = activeId == null ? null : byId.get(activeId), T = test || {}, B = T.bend || 1, GAP = T.gap || 11;
    if (!node || T.none) return out;
    // Each edge of `kind` at the node, in the index's order, with both ends in the universe, made by make(edge, i, a, b)
    // (plain loops: no array per edge).
    const each = (edges, kind, make) => {
      const at = edgeIndex[kind].get(node.id);
      if (!at) return;
      for (let j = 0; j < at.length; j++) {
        const i = at[j], edge = edges[i], a = byId.get(edge.source), b = byId.get(edge.target);
        if (a && b) out.push(make(edge, i, a, b));
      }
    };
    if (node.level === 'star') each(universe.starEdges || [], 'star', (edge, i, a, b) =>
      record('star:' + i, 'star', 'star', edge, curve(a.x, a.y, b.x, b.y, Math.min(12, Math.hypot(b.x - a.x, b.y - a.y) * .12) * B), true, false, byId));
    if (node.level === 'constellation') {
      each(universe.constellationEdges || [], 'constellation', (edge, i, a, b) =>
        record('roadmap:' + i, 'roadmap', 'constellation', edge, curve(a.x, a.y, b.x, b.y, Math.min(60, Math.hypot(b.x - a.x, b.y - a.y) * .1) * B), true, false, byId));
      if (showReferences) each(universe.relatedEdges || [], 'related', (edge, i, a, b) =>
        record('related:' + i, 'related', 'constellation', edge, curve(a.x, a.y, b.x, b.y, 0), false, true, byId));
    }
    if (node.level === 'artefact') each(universe.artefactEdges || [], 'artefact', (edge, i, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.max(1e-6, Math.hypot(dx, dy)), gap = Math.min(length / 2, GAP / k);
      return record('paper:' + i, 'paper', 'artefact', edge, curve(a.x, a.y, b.x - dx / length * gap, b.y - dy / length * gap, Math.min(40, length * .1) * B), true, false, byId);
    });
    return out;
  }
  // Whether the list has a paper link (its end moves with k).
  const hasPaper = links => links.some(l => l.kind === 'paper');

  // graph.js 2251-2257: the hit curve's cut [s, t], each end cleared by an opened roadmap's disc (1.08 r) or the node's
  // radius, and at least 12 px; len the drawn chord. resolvedOf(id): graph.js's resolved flag of a roadmap. Into out at
  // `at` (out[at] = s, out[at + 1] = t) when given (the pass's, every frame: no array), else a new [s, t].
  // sticky (graph-gl.js, stickyFocus; coarse: the pointer): each end is cut only by its dot (pick.js), never by an area:
  // a roadmap drawn as a point by its hit's least radius (11 px, coarse 14) or its radius, a layer by its dot (its
  // radius, at least 10 px, coarse 14), a resolved roadmap and a paper's end not at all.
  function cut(link, k, resolvedOf, out, at, sticky, coarse) {
    const e0 = link.ends[0], e1 = link.ends[1], least = 12 / k;
    const dot = (e, id) => e.roadmap ? (resolvedOf(id) ? 0 : Math.max(e.r, (coarse ? 14 : 11) / k)) : e.star ? Math.max(e.r, (coarse ? 14 : 10) / k) : 0;
    const c0 = sticky ? dot(e0, link.source) : Math.max(e0.roadmap && resolvedOf(link.source) ? e0.r * 1.08 : e0.r, least);
    const c1 = sticky ? dot(e1, link.target) : Math.max(e1.roadmap && resolvedOf(link.target) ? e1.r * 1.08 : e1.r, least);
    const s = Math.min(.45, c0 / link.chord), t = Math.max(.55, 1 - c1 / link.chord);
    if (!out) return [s, t];
    out[at] = s; out[at + 1] = t;
    return out;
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
  // The pieces of a link cut in n steps that a window [a, b] overlaps (writeSpans' range, before empty end pieces are
  // dropped: at least those made).
  const inWindow = (n, w) => Math.max(0, Math.min(n - 1, Math.ceil(w[1] * n) - 1)) - Math.max(0, Math.min(n - 1, Math.floor(w[0] * n))) + 1;
  // Each link's piece count at scale, scaled down together so that what is made stays within max: the heads and each
  // link's pieces, all of them, or with windows (per link [a, b] (windowOf), or null: none) only those its window
  // overlaps (a reference's: all). So the cap is on what a region's build makes, not on the links' whole length: at a
  // deep scale the pieces in view keep their sag while the region's fit (DESIGN-V2-G3.md 3.2, 11). A link keeps one
  // piece at least; a window's end pieces can need a second pass.
  function counts(links, scale, sag, max, windows) {
    const n = Int32Array.from(links, l => pieceCount(l, scale, sag));
    let heads = 0;
    for (let i = 0; i < links.length; i++) if (links[i].arrow) heads++;
    const room = (max || LINK_PIECES_MAX) - heads;
    const made = () => { let s = 0; for (let i = 0; i < n.length; i++) s += !windows || links[i].reference ? n[i] : windows[i] ? inWindow(n[i], windows[i]) : 0; return s; };
    let total = made();
    for (let pass = 0; total > room && pass < 8; pass++) {
      const f = room / total;
      let fewer = false;
      for (let i = 0; i < n.length; i++) { const m = Math.max(1, Math.floor(n[i] * f)); if (m < n[i]) fewer = true; n[i] = m; }
      if (!fewer) break;
      total = made();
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
  // The instances of pieces j0..j1 of a link cut in n steps, each clipped to [s, t] (those left empty skipped), written
  // from i on; returns the next i. Each piece's tangents before and after are its neighbours' in the range (0, 0 at the
  // range's ends: butt ends). With j0, j1 those [s, t] overlaps this is spans' pieces; no arrays are made.
  function writeRange(out, i, link, n, j0, j1, s, t, slot) {
    // The first and last pieces left after the clip.
    while (j0 <= j1 && !(Math.min(t, (j0 + 1) / n) > Math.max(s, j0 / n))) j0++;
    while (j1 >= j0 && !(Math.min(t, (j1 + 1) / n) > Math.max(s, j1 / n))) j1--;
    if (j1 < j0) return i;
    const c = link.c, tip = link.tip, m = j1 - j0 + 1;
    // The r-th point of the range: the start of piece j0 + r, or the end of the last (r = m).
    const par = r => r < m ? Math.max(s, (j0 + r) / n) : Math.min(t, (j1 + 1) / n);
    const px = u => { const v = 1 - u; return v * v * c[0] + 2 * v * u * c[2] + u * u * c[4]; }, py = u => { const v = 1 - u; return v * v * c[1] + 2 * v * u * c[3] + u * u * c[5]; };
    // (Math.sqrt, not Math.hypot: the same to the float32 stored but for a rare last bit, and several times faster.)
    // Rolling: q0 (piece r's start), q1 (its end), q2 (the next piece's end); d0 the direction before, d1 this piece's.
    let u = par(0), q0x = px(u), q0y = py(u); u = par(1); let q1x = px(u), q1y = py(u);
    let dx = q1x - q0x, dy = q1y - q0y, len = Math.sqrt(dx * dx + dy * dy) || 1, d1x = dx / len, d1y = dy / len, d0x = 0, d0y = 0;
    for (let r = 0; r < m; r++) {
      let d2x = 0, d2y = 0, q2x = 0, q2y = 0;
      if (r + 1 < m) { u = par(r + 2); q2x = px(u); q2y = py(u); dx = q2x - q1x; dy = q2y - q1y; len = Math.sqrt(dx * dx + dy * dy) || 1; d2x = dx / len; d2y = dy / len; }
      put(out, i++, q0x, q0y, q1x, q1y, d0x, d0y, d2x, d2y, tip, 0, slot, 0);
      d0x = d1x; d0y = d1y; d1x = d2x; d1y = d2y; q0x = q1x; q0y = q1y; q1x = q2x; q1y = q2y;
    }
    return i;
  }
  // The instances of a sub-range of a link as pieces (n steps, cut at s and t), written from i on; returns the next i.
  // window ([a, b], windowOf; none: the whole): only the pieces that range overlaps.
  function writeSpans(out, i, link, n, s, t, slot, window) {
    if (!(t > s)) return i;
    const a = window ? Math.max(s, window[0]) : s, b = window ? Math.min(t, window[1]) : t;
    if (!(b >= a)) return i;
    return writeRange(out, i, link, n, Math.max(0, Math.min(n - 1, Math.floor(a * n))), Math.max(0, Math.min(n - 1, Math.ceil(b * n) - 1)), s, t, slot);
  }

  // The parameter range of a link's curve within a region (map units { x0, y0, x1, y1 }): [a, b] (into out), from the
  // first parameter inside to the last, as one range (so that its pieces and hit polyline stay one line); null when the
  // curve misses it; [0, 1] with no region. The curve's crossings of the region's four edge lines (each coordinate a
  // quadratic in t) cut [0, 1]; a part is inside if its middle is.
  const CROSS = new Float64Array(10);
  function windowOf(link, region, out) {
    const o = out || [0, 1];
    if (!region) { o[0] = 0; o[1] = 1; return o; }
    const c = link.c, ts = CROSS;
    let m = 0;
    ts[m++] = 0; ts[m++] = 1;
    for (let e = 0; e < 4; e++) {
      const axis = e & 1, v = e === 0 ? region.x0 : e === 1 ? region.y0 : e === 2 ? region.x1 : region.y1;
      const p0 = c[axis], p1 = c[2 + axis], p2 = c[4 + axis], A = p0 - 2 * p1 + p2, B = 2 * (p1 - p0), C = p0 - v;
      if (Math.abs(A) <= 1e-12 * (Math.abs(p0) + Math.abs(p1) + Math.abs(p2) + 1)) {
        if (B) { const r = -C / B; if (r > 0 && r < 1) ts[m++] = r; }
        continue;
      }
      const D = B * B - 4 * A * C;
      if (D < 0) continue;
      const q = -.5 * (B + (B < 0 ? -1 : 1) * Math.sqrt(D)), r1 = q / A, r2 = q ? C / q : -1;
      if (r1 > 0 && r1 < 1) ts[m++] = r1;
      if (r2 > 0 && r2 < 1) ts[m++] = r2;
    }
    for (let a = 1; a < m; a++) { const x = ts[a]; let b = a - 1; while (b >= 0 && ts[b] > x) { ts[b + 1] = ts[b]; b--; } ts[b + 1] = x; }
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j + 1 < m; j++) {
      const u = (ts[j] + ts[j + 1]) / 2, v = 1 - u, x = v * v * c[0] + 2 * v * u * c[2] + u * u * c[4], y = v * v * c[1] + 2 * v * u * c[3] + u * u * c[5];
      if (x >= region.x0 && x <= region.x1 && y >= region.y0 && y <= region.y1) { if (ts[j] < lo) lo = ts[j]; hi = ts[j + 1]; }
    }
    if (!(hi >= lo)) return null;
    o[0] = lo; o[1] = hi;
    return o;
  }

  // The draw instances of the links at `scale` (a level): per link its pieces (dashed links: one placeholder piece,
  // clipped each camera frame, clipDashed), then its arrowhead if it has one; in list order, so that each arrowhead lies
  // over its own stroke and under the later links. region (map units, or none: all): only the pieces whose parameter
  // range meets the part of the curve in it (windowOf), each exactly as in the whole build; a range's end pieces get
  // butt ends, so the region must reach well past the view. reuse: a Float32Array written into when it has room.
  // → { data (Float32Array, room for `extra` more instances after count), count, n (pieces per link), first (each
  // link's first instance), dashed (each dashed link's instance), windows (per link [a, b] or null) }.
  // arrowsLast (a control, graph.testLinks): every arrowhead after all the strokes.
  function build(links, scale, extra, max, arrowsLast, region, reuse) {
    const first = new Int32Array(links.length), dashed = [], windows = new Array(links.length);
    for (let slot = 0; slot < links.length; slot++) windows[slot] = links[slot].reference ? null : windowOf(links[slot], region, [0, 1]);
    // The cap on the region's pieces (counts with the windows).
    const n = counts(links, scale, DRAW_SAG, max, windows);
    let total = 0;
    for (let slot = 0; slot < links.length; slot++) {
      const link = links[slot];
      if (link.arrow) total++;
      if (link.reference) total++;
      else if (windows[slot]) total += inWindow(n[slot], windows[slot]);
    }
    const size = (total + (extra || 0)) * LINK_FLOATS, data = reuse && reuse.length >= size ? reuse : new Float32Array(size);
    let i = 0;
    for (let slot = 0; slot < links.length; slot++) {
      const link = links[slot];
      first[slot] = i;
      if (link.reference) { dashed.push([slot, i]); i = writeRange(data, i, link, n[slot], 0, n[slot] - 1, 0, 1, slot); }
      else if (windows[slot]) i = writeSpans(data, i, link, n[slot], 0, 1, slot, windows[slot]);
      if (link.arrow && !arrowsLast) i = head(data, i, link, slot);
    }
    if (arrowsLast) links.forEach((link, slot) => { if (link.arrow) i = head(data, i, link, slot); });
    return { data, count: i, n, first, dashed, windows };
  }
  function head(out, i, link, slot) { put(out, i, link.tip[0], link.tip[1], link.tip[0], link.tip[1], link.dir[0], link.dir[1], link.dir[0], link.dir[1], link.tip, 0, slot, 1); return i + 1; }
  // A link's hit polyline in m steps: the curve's points at t_j = j / m for the steps that [a, b] overlaps, with the
  // t_j: { poly, ts, m }.
  function hitLine(link, m, a, b) {
    const j0 = Math.max(0, Math.min(m, Math.floor(a * m))), j1 = Math.max(j0, Math.min(m, Math.ceil(b * m))), poly = new Float64Array(2 * (j1 - j0 + 1)), ts = new Float64Array(j1 - j0 + 1), p = [0, 0];
    for (let j = j0; j <= j1; j++) { const r = j - j0; ts[r] = j / m; point(link, ts[r], p); poly[2 * r] = p[0]; poly[2 * r + 1] = p[1]; }
    return { poly, ts, m };
  }
  // The hit polylines at `scale` (a level): per link the curve's points at t_j = j / n and the t_j; with a region,
  // only the steps its window (windowOf) overlaps (none: empty), n capped on those (counts with the windows).
  const NO_POINTS = new Float64Array(0);
  function hitLines(links, scale, region) {
    const windows = links.map(link => windowOf(link, region, [0, 1])), n = counts(links, scale, HIT_SAG, undefined, windows);
    return links.map((link, i) => windows[i] ? hitLine(link, n[i], windows[i][0], windows[i][1]) : { poly: NO_POINTS, ts: NO_POINTS, m: n[i] });
  }
  // The box (map units) of a link's curve cut at [s, t]: its ends and, where it lies inside, each coordinate's turning
  // point (the quadratic's exact bounds; line, the hit polyline, is not needed: kept for the callers). Into out (four
  // numbers: x0, y0, x1, y1) when given.
  function cutBox(link, line, s, t, out) {
    const c = link.c, us = 1 - s, ut = 1 - t, box = out || [0, 0, 0, 0];
    const ax = us * us * c[0] + 2 * us * s * c[2] + s * s * c[4], ay = us * us * c[1] + 2 * us * s * c[3] + s * s * c[5];
    const bx = ut * ut * c[0] + 2 * ut * t * c[2] + t * t * c[4], by = ut * ut * c[1] + 2 * ut * t * c[3] + t * t * c[5];
    box[0] = Math.min(ax, bx); box[1] = Math.min(ay, by); box[2] = Math.max(ax, bx); box[3] = Math.max(ay, by);
    for (let axis = 0; axis < 2; axis++) {
      const d = c[axis] - 2 * c[2 + axis] + c[4 + axis];
      if (!d) continue;
      const u = (c[axis] - c[2 + axis]) / d;
      if (u > s && u < t) { const v = 1 - u, x = v * v * c[axis] + 2 * v * u * c[2 + axis] + u * u * c[4 + axis]; if (x < box[axis]) box[axis] = x; if (x > box[2 + axis]) box[2 + axis] = x; }
    }
    return box;
  }

  // A dashed (straight) link's instance, clipped in double precision to the view (map units { x0, y0, x1, y1 }) grown
  // by `margin` map units: { ax, ay, bx, by, along0 } with along0 the px length from the link's start to the clipped
  // start, mod 8 (the dash's period), so that float32 keeps the phase whatever the scale; null when nothing is in view.
  // Into out (an object kept by the caller: this runs every camera frame) when given.
  function clipDashed(link, view, margin, scale, out) {
    const c = link.c, x0 = c[0], y0 = c[1], dx = c[4] - x0, dy = c[5] - y0;
    let t0 = 0, t1 = 1;
    // Liang-Barsky: the part of [0, 1] where p t <= q for each of the four edges.
    for (let e = 0; e < 4; e++) {
      const p = e === 0 ? -dx : e === 1 ? dx : e === 2 ? -dy : dy;
      const q = e === 0 ? x0 - (view.x0 - margin) : e === 1 ? view.x1 + margin - x0 : e === 2 ? y0 - (view.y0 - margin) : view.y1 + margin - y0;
      if (p === 0) { if (q >= 0) continue; return null; }
      const r = q / p;
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    if (!(t1 > t0)) return null;
    const along = t0 * Math.hypot(dx, dy) * scale, o = out || {};
    o.ax = x0 + dx * t0; o.ay = y0 + dy * t0; o.bx = x0 + dx * t1; o.by = y0 + dy * t1; o.along0 = along - 8 * Math.floor(along / 8);
    return o;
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

  // ----- a ride along a link (sticky focus: a second click on the selected link, graph-gl.js, rideLink) -----
  // The end to ride to: ends [{ id, x, y }] (map units), the view's rectangle in map units { x0, y0, x1, y1 }, its centre
  // [cx, cy], and the object whose links are shown (owner). Both ends in view: the one that is not the owner (the
  // farther one when neither is); else the one farther from the view's centre.
  function rideEnd(ends, view, centre, owner) {
    const inView = e => e.x >= view.x0 && e.x <= view.x1 && e.y >= view.y0 && e.y <= view.y1;
    const far = (a, b) => Math.hypot(a.x - centre[0], a.y - centre[1]) >= Math.hypot(b.x - centre[0], b.y - centre[1]) ? a : b;
    const [a, b] = ends;
    if (inView(a) && inView(b)) return a.id === owner ? b : b.id === owner ? a : far(a, b);
    return far(a, b);
  }
  // The ride's camera: from the view (centre `from`, scale k) to the far end (`to`, the same k), on a box `width` px wide
  // (its smaller side, `side`). The view's width in map units dips mid-way, so that the scale falls to kMid: at most a
  // quarter of k, and only as far as needed to show about 1.2 boxes of the ride's length (a short ride hardly zooms out);
  // the centre moves on a cubic ease. Its time: .6 s, plus .4 s for each doubling of the ride's length in boxes, at most
  // 1.8 s. interpolate is d3-zoom's (zoom.interpolate): ([cx, cy, w], [cx, cy, w]) -> t -> [cx, cy, w].
  function ridePath(from, to, k, side) {
    const px = Math.hypot(to[0] - from[0], to[1] - from[1]) * k, boxes = px / Math.max(1, side);
    const kMid = k * Math.max(.25, Math.min(1, 1 / Math.max(1e-9, boxes / 1.2)));
    const duration = Math.round(Math.max(600, Math.min(1800, 600 + 400 * Math.log2(1 + boxes))));
    const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const interpolate = (a, b) => t => {
      const s = ease(t), dip = Math.pow(k / kMid, Math.sin(Math.PI * t));
      return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] * Math.pow(b[2] / a[2], t) * dip];
    };
    return { kMid, duration, interpolate };
  }

  window.TauGLLinks = { rideEnd, ridePath, index, list, hasPaper, cut, point, blossom, pieceCount, level, counts, spans, build, writeSpans, writeRange, windowOf, hitLine, hitLines, cutBox, clipDashed, writeDashed, label, caption, prefixes, look,
    LINK_LAYOUT, LINK_FLOATS, DRAW_SAG, HIT_SAG, PIECES_MAX, LINK_PIECES_MAX, ACCENT, REFERENCE, SELECTED };
})();
