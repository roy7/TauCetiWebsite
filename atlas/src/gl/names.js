/* The names: which are wanted in a frame and where they may go (collect, the names part of graph.js's collectScene),
   and where they go (place, graph.js's renderLabels' solver; section 3 of DESIGN-V2-G2B.md). Pure: the packed names
   (scene.js, packNames), the per-frame pass's lists and flags (pass.js) and the camera in, the candidates and their
   placement out; no DOM, nothing written onto the universe (D1), so that the Node fixtures replay them
   (gl-names.test.mjs). Ported from graph.js, not shared with it (D13): the names of its inner functions are kept, so
   that the two can be read side by side. */
(function () {
  'use strict';
  const S = window.TauGLNameStyles;
  const { SHOWN, RESOLVED } = window.TauGLPass;
  const ANCHOR = ['start', 'middle', 'end'], START = 0, MIDDLE = 1, END = 2;
  // Edge spots' sides, in the order of their codes (an edge spot's code: side * 5 + row; graph.js names it side + row).
  const SIDES = ['left', 'right', 'top', 'bottom'];
  const KINDS = ['core', 'field', 'emptysector', 'galaxy', 'constellation', 'artefact', 'star', 'disksector', 'mathlib'];

  // ----- collect (graph.js, collectScene: the names) --------------------------------------------------------------------
  // The state that outlives a frame: the flags graph.js writes onto the universe's objects (labelVisible on fields,
  // headingVisible on areas, nameVisible on roadmaps and layers), here in arrays, written under the same conditions (so a
  // roadmap out of view keeps a stale value, as the SVG's does); and the candidates' records and spots, pooled.
  function state(names) {
    return {
      labelVisible: new Uint8Array(names.fields.length), headingVisible: new Uint8Array(names.areas.length),
      nameVisible: new Uint8Array(names.roadmaps.labelId.length), starNameVisible: new Uint8Array(names.stars.labelId.length),
      framed: new Int8Array(names.fields.length), records: [], spots: new Float64Array(5 * 256), count: 0, spotCount: 0
    };
  }

  // Collects the frame's candidates into st.records[0 .. st.count): each { kind, id, nodeId, node (the object's index:
  // field, empty sector, area, roadmap, layer or paper; 0 for the core), own (its solid's owner code, place: 0 the core,
  // 1 + i layer i, 1 + layers + c roadmap c; -1 none), area (an area name's own index, or -1), members
  // (a field's areas, a Set), font, row, lines (line ids), anchor (ANCHOR index), above, priority, active, field
  // (a field-level area), sector (may fall back), spot (first spot in st.spots), spots (count), order (collection
  // index) }. Spots: 5 doubles each, x, y (map units), above (0, 1), anchor (-1: the name's own), edge code (-1: none).
  // names: packNames; pass: scene.marks.pass after the frame's run (its seen flags and lists); ids: scene.marks's
  // roadmaps, stars, artefacts; view: { k, x, y, width, height, near, chart (rects in map units: the view and 15%, the
  // view), T (thresholds), active (an id or null), core, sectors (the sector layout), universe (its fields, areas and
  // empty sectors' ids), framed(field index) (the scale that frames the field) }.
  function collect(names, pass, ids, view, st) {
    const k = view.k, tx = view.x, ty = view.y, W = view.width, H = view.height, near = view.near, chart = view.chart, T = view.T, active = view.active;
    const nearby = (x, y, r) => x + r > near.x && x - r < near.x + near.w && y + r > near.y && y - r < near.y + near.h;
    const centred = (x, y) => x >= chart.x && x <= chart.x + chart.w && y >= chart.y && y <= chart.y + chart.h;
    st.count = 0; st.spotCount = 0; st.framed.fill(-1);
    const record = () => {
      let r = st.records[st.count];
      if (!r) r = st.records[st.count] = { lines: [], members: null };
      r.order = st.count++; r.spot = st.spotCount; r.spots = 0; r.lines.length = 0; r.members = null; r.area = -1; r.field = false; r.sector = false; r.active = false; r.node = 0;
      r.own = -1; r.follows = -1; r.chosen = 0; r.landmark = false;
      return r;
    };
    const spot = (r, x, y, above, anchor, edge) => {
      if (st.spots.length < (st.spotCount + 1) * 5) { const grown = new Float64Array(st.spots.length * 2); grown.set(st.spots); st.spots = grown; }
      const o = st.spotCount++ * 5, s = st.spots;
      s[o] = x; s[o + 1] = y; s[o + 2] = above ? 1 : 0; s[o + 3] = anchor; s[o + 4] = edge; r.spots++;
    };
    const lines = (r, list, first, count) => { for (let i = 0; i < count; i++) r.lines.push(list[first + i]); };
    const all = (r, list) => { for (let i = 0; i < list.length; i++) r.lines.push(list[i]); };
    const packed = (r, spots, filter) => { for (let i = 0; i < spots.length; i += 4) if (!filter || filter(spots[i], spots[i + 1])) spot(r, spots[i], spots[i + 1], spots[i + 2], spots[i + 3], -1); };
    // On the sector map, where a sector's middle line leaves the chart, when the sector reaches that far (graph.js,
    // edgeSpots): written as spots of r, filtered as filter says (the empty sectors' keep those near the view).
    const edgeSpots = (r, angle, outer, inner, filter) => {
      const core = view.core;
      if (!core || !view.sectors) return;
      const font = T.small ? 10 : 11, margin = 6, cx = core.x * k + tx, cy = core.y * k + ty, dx = Math.cos(angle), dy = Math.sin(angle);
      let reach, side = -1;
      // The exits, the chart's sides the line meets going out: the nearest ahead (x's first on a tie, as a stable sort).
      const ex = Math.abs(dx) > 1e-9 ? ((dx > 0 ? W - margin : margin) - cx) / dx : NaN, ey = Math.abs(dy) > 1e-9 ? ((dy > 0 ? H - margin : margin) - cy) / dy : NaN;
      if (ex > 0) { reach = ex; side = dx > 0 ? 1 : 0; }
      if (ey > 0 && !(ex > 0 && ex <= ey)) { reach = ey; side = dy > 0 ? 3 : 2; }
      if (side < 0 || !(reach > 0) || reach / k > outer) return;
      for (let row = 0; row < 5; row++) {
        const at = reach - row * 2.6 * (font + 3);
        if (!(at > 0 && at / k > inner)) continue;
        const sx = cx + dx * at + (side === 0 ? 4 : side === 1 ? -4 : 0), sy = cy + dy * at + (side === 2 ? font + 4 : side === 3 ? -4 : 0);
        const x = (sx - tx) / k, y = (sy - ty) / k;
        if (filter && !filter(x, y)) continue;
        spot(r, x, y, side !== 2, side === 0 ? START : side === 1 ? END : MIDDLE, side * 5 + row);
      }
    };
    // The name's own place is its first spot (graph.js: label.x, y, above, anchor, edge).
    const first = r => { const o = r.spot * 5, s = st.spots; r.x = s[o]; r.y = s[o + 1]; r.above = !!s[o + 2]; r.anchor = s[o + 3] < 0 ? MIDDLE : s[o + 3]; r.edge = s[o + 4]; };

    // A very short chart leaves the centre unnamed so the nearest subjects keep theirs.
    const core = names.core;
    if (core && H >= 330 && nearby(core.x, core.y, core.r * 3)) {
      const r = record();
      r.kind = 'core'; r.id = core.labelId; r.nodeId = core.id; r.own = 0; r.font = T.small ? 11 : 12; r.priority = 200; all(r, core.lines);
      spot(r, core.x, core.y + core.r * 1.75 + 12 / k, false, MIDDLE, -1); spot(r, core.x, core.y - core.r * 1.75 - 6 / k, true, -1, -1);
      first(r);
    }
    // Fields: named in spaced capitals above their areas, until the camera is inside.
    names.fields.forEach((field, f) => {
      st.labelVisible[f] = 0;
      const wide = field.sector ? (field.a1 - field.a0) * field.hubRadius * k > W * 1.2 : field.w * k > W * 1.2;
      if (wide || (!field.sector && !nearby(field.x, field.y, Math.max(field.w, field.h) / 2))) return;
      st.labelVisible[f] = 1;
      const r = record();
      r.kind = 'field'; r.id = field.labelId; r.nodeId = field.id; r.node = f; r.members = field.members; r.font = T.small ? 10 : 11;
      r.priority = 150 + field.count; r.active = active === field.id; r.sector = field.sector;
      all(r, T.small ? field.small : field.full);
      if (field.sector) { edgeSpots(r, (field.a0 + field.a1) / 2, field.r1, field.r0); packed(r, field.spots); }
      else {
        const middle = (field.left + field.right) / 2, centre = (field.top + field.bottom) / 2;
        spot(r, middle, field.top - 42 / k, true, -1, -1);
        field.areas.forEach(g => spot(r, g.x, g.top - 42 / k, true, -1, -1));
        spot(r, middle, field.bottom + 16 / k, false, -1, -1);
        field.areas.forEach(g => spot(r, g.x, g.bottom + 16 / k, false, -1, -1));
        spot(r, field.right + 10 / k, centre, false, START, -1); spot(r, field.left - 10 / k, centre, false, END, -1);
      }
      // A field without spots along it is anchored in the middle and above (graph.js: 'middle', true).
      first(r);
      if (!field.sector) { r.anchor = MIDDLE; r.above = true; }
    });
    // A sector with no roadmaps yet, named faintly along its middle with its identifier.
    names.empty.forEach((s, i) => {
      const r = record(), near60 = (x, y) => nearby(x, y, 60 / k);
      edgeSpots(r, (s.a0 + s.a1) / 2, s.outer, 0, near60); packed(r, s.spots, near60);
      if (!r.spots || (s.a1 - s.a0) * Math.hypot(st.spots[r.spot * 5], st.spots[r.spot * 5 + 1]) * k < 18) { st.count--; st.spotCount = r.spot; return; }
      r.kind = 'emptysector'; r.id = s.labelId; r.nodeId = s.id; r.node = i; r.font = T.small ? 9.5 : 10; r.priority = 70;
      all(r, T.small ? s.small : s.full);
      first(r);
    });
    // The areas in view, each with its roadmaps, their papers and layers (graph.js's nested order).
    const areas = pass.areas, roadmaps = pass.roadmaps, stars = pass.stars, artefacts = pass.artefacts, seen = pass.seen, off = pass.offsets;
    const P = names.roadmaps, L = names.stars, A = names.artefacts;
    const lists = pass.kept.lists;
    for (let li = 0; li < lists.areas.length; li++) {
      const g = lists.areas[li], galaxy = names.areas[g];
      const screenW = galaxy.sector ? (galaxy.a1 - galaxy.a0) * galaxy.hubRadius * k : galaxy.w * k;
      const parent = galaxy.parent >= 0 ? names.fields[galaxy.parent] : null;
      if (parent && st.framed[galaxy.parent] < 0) st.framed[galaxy.parent] = k >= view.framed(galaxy.parent) * .85 && nearby(parent.x, parent.y, 0) ? 1 : 0;
      const opened = !parent || (parent.a1 - parent.a0) * parent.hubRadius * k > W * .5 || active === galaxy.id || active === parent.id || st.framed[galaxy.parent] === 1;
      // (Every area in the pass's list is close: the GL cull is the view and 15%, as graph.js's near.)
      let visible = opened && screenW < W * 1.6;
      if (visible) {
        if (galaxy.sector) { visible = false; for (let i = 0; i < galaxy.spots.length && !visible; i += 4) visible = nearby(galaxy.spots[i], galaxy.spots[i + 1], 60 / k); }
        else visible = nearby(galaxy.x, galaxy.y - galaxy.ry, galaxy.rx);
      }
      st.headingVisible[g] = visible ? 1 : 0;
      if (visible) {
        const compact = galaxy.w * k < 150 || T.small, r = record();
        r.kind = 'galaxy'; r.id = galaxy.labelId; r.nodeId = galaxy.id; r.node = g; r.area = g; r.field = galaxy.field; r.font = T.small ? 10 : 11;
        r.priority = (galaxy.field ? 150 : 100) + galaxy.count; r.active = active === galaxy.id; r.sector = galaxy.sector && galaxy.field;
        all(r, compact ? galaxy.compact : galaxy.full);
        const top = galaxy.top - 8 / k, bottom = galaxy.bottom + 12 / k, left = galaxy.left - 6 / k, right = galaxy.right + 6 / k, middle = galaxy.y + 3.5 / k;
        if (galaxy.sector) { edgeSpots(r, (galaxy.a0 + galaxy.a1) / 2, galaxy.r1, galaxy.r0); packed(r, galaxy.spots); }
        else {
          spot(r, galaxy.x, top, true, MIDDLE, -1);
          spot(r, galaxy.x, bottom, false, -1, -1); spot(r, left + 6 / k, top, true, START, -1); spot(r, right - 6 / k, top, true, END, -1);
          spot(r, right, middle, false, START, -1); spot(r, left, middle, false, END, -1);
          spot(r, left + 6 / k, bottom, false, START, -1); spot(r, right - 6 / k, bottom, false, END, -1);
        }
        first(r);
      }
      for (let c = areas.first[g], end = c + areas.count[g]; c < end; c++) {
        const flag = seen[off.roadmaps + c];
        if (!(flag & SHOWN)) continue;
        const cx = roadmaps.x[c], cy = roadmaps.y[c], cr = roadmaps.r[c], screenR = cr * k, resolved = !!(flag & RESOLVED), id = ids.roadmaps[c].id;
        st.nameVisible[c] = (screenR >= 9 && P.spacing[c] * k >= T.constellationName && screenR < Math.min(W, H) * 1.1) || active === id ? 1 : 0;
        if (st.nameVisible[c]) {
          const reach = resolved ? cr * 1.05 : Math.max(cr, 4 / k), r = record();
          r.kind = 'constellation'; r.id = P.labelId[c]; r.nodeId = id; r.node = c; r.own = 1 + stars.x.length + c; r.font = 11; r.active = active === id; r.priority = 60 + (r.active ? 40 : 0);
          lines(r, P.lines.ids, P.lines.first[c], P.lines.count[c]);
          spot(r, cx, cy - reach - 5 / k, true, MIDDLE, -1); spot(r, cx, cy + reach + 6 / k, false, -1, -1);
          first(r);
        }
        if (!resolved) continue;
        // The papers built on this roadmap, named once it is large on screen.
        for (let a = roadmaps.artFirst[c], last = a + roadmaps.artCount[c]; a < last; a++) {
          if (!(seen[off.artefacts + a] & SHOWN)) continue;
          const ax = artefacts.x[a], ay = artefacts.y[a], aid = ids.artefacts[a].id;
          if (!((cr * k >= T.artefactName || active === aid) && centred(ax, ay))) continue;
          const r = record();
          r.kind = 'artefact'; r.id = A.labelId[a]; r.nodeId = aid; r.node = a; r.font = 10; r.active = active === aid; r.priority = 15 + (r.active ? 60 : 0);
          lines(r, A.lines.ids, A.lines.first[a], A.lines.count[a]);
          spot(r, ax, ay + 16 / k, false, MIDDLE, -1); spot(r, ax, ay - 10 / k, true, -1, -1); spot(r, ax + 10 / k, ay + 3.5 / k, false, START, -1); spot(r, ax - 10 / k, ay + 3.5 / k, false, END, -1);
          first(r);
        }
        for (let s = roadmaps.starFirst[c], last = s + roadmaps.starCount[c]; s < last; s++) {
          if (!(seen[off.stars + s] & SHOWN)) continue;
          const sx = stars.x[s], sy = stars.y[s], room = stars.room[s], sr = L.r[s], sid = ids.stars[s].id, system = room * k >= T.system && !!L.planets[s];
          // Whole layers are named before their milestones.
          st.starNameVisible[s] = (L.nearest[s] * k >= T.starName * (L.topFalse[s] ? 1 : .7) || active === sid) && centred(sx, sy) ? 1 : 0;
          if (!st.starNameVisible[s]) continue;
          const side = (system ? room : sr * 1.6) + 5 / k, r = record(), wrapped = T.small ? L.narrow : L.wide;
          r.kind = 'star'; r.id = L.labelId[s]; r.nodeId = sid; r.node = s; r.own = 1 + s; r.font = 11; r.active = active === sid; r.priority = 40 + (L.topFalse[s] ? 0 : 8) + (r.active ? 50 : 0);
          lines(r, wrapped.ids, wrapped.first[s], wrapped.count[s]);
          spot(r, sx, system ? sy - room * 1.02 - 4 / k : sy + sr * 1.9 + 11 / k, system, MIDDLE, -1);
          spot(r, sx, system ? sy + room * 1.02 + 11 / k : sy - sr * 1.9 - 4 / k, !system, -1, -1);
          spot(r, sx + side, sy + 3.5 / k, false, START, -1); spot(r, sx - side, sy + 3.5 / k, false, END, -1);
          first(r);
        }
      }
    }
    // The Mathlib disk's names (graph.js, collectDisk; DESIGN-V2-G4.md 3), after every other kind: only while it is open
    // and still.
    const D = view.disk;
    if (D && D.open && !D.animating) {
      const disk = D.packed, outer = disk.outer;
      // Its areas with items, along their middle, at the first of five spots on the chart.
      disk.sectors.forEach((s, j) => {
        if (!s.items) return;
        const middle = (s.a0 + s.a1) / 2;
        if ((s.a1 - s.a0) * outer * .9 * k < (T.small ? 30 : 48)) return;
        const r = record();
        for (const f of [.95, .88, .8, .7, .6]) { const x = Math.cos(middle) * outer * f, y = Math.sin(middle) * outer * f + 3.5 / k; if (centred(x, y)) spot(r, x, y, false, MIDDLE, -1); }
        if (!r.spots) { st.count--; st.spotCount = r.spot; return; }
        r.kind = 'disksector'; r.id = s.labelId; r.nodeId = s.id; r.node = j; r.font = T.small ? 9 : 10; r.priority = 95 + Math.min(20, s.items / 50);
        all(r, D.sectorLines[j]);
        first(r);
      });
      // The items drawn whose centres are on the chart: the selected and the highlighted first, then by the disk's
      // ranking (packDisk), 180 at most (as sorting them would give: collectDisk).
      const listed = D.list, count = D.count, X = disk.x, Y = disk.y, T1 = disk.tier, I = disk.importance, sel = D.selected, act = D.active;
      const chosen = i => i === sel ? 2 : i === act ? 1 : 0, named = D.named;
      let n = 0;
      if (disk.ranking) {
        const stamp = D.stamp, mark = ++D.stamped[0], firstOf = [-1, -1];
        for (let p = 0; p < count; p++) { const i = listed[p]; if (!centred(X[i], Y[i])) continue; const c = chosen(i); if (c) firstOf[2 - c] = i; else stamp[i] = mark; }
        if (firstOf[0] >= 0) named[n++] = firstOf[0];
        if (firstOf[1] >= 0) named[n++] = firstOf[1];
        const R = disk.ranking;
        for (let q = 0; q < R.length && n < 180; q++) if (stamp[R[q]] === mark) named[n++] = R[q];
      } else {
        const pool = [];
        for (let p = 0; p < count; p++) { const i = listed[p]; if (centred(X[i], Y[i])) pool.push(i); }
        pool.sort((a, b) => chosen(b) - chosen(a) || T1[a] - T1[b] || I[b] - I[a]);
        for (let q = 0; q < pool.length && q < 180; q++) named[n++] = pool[q];
      }
      const gap = 5 / k;
      for (let q = 0; q < n; q++) {
        const i = named[q], landmark = T1[i] === 1, c = chosen(i), x = X[i], y = Y[i], r = record();
        r.kind = 'mathlib'; r.id = D.labelIds[i] || (D.labelIds[i] = 'mathlib:' + disk.ids[i]); r.nodeId = disk.ids[i]; r.node = i; r.own = D.ownBase + i;
        r.font = landmark ? 10.5 : 9.5; r.landmark = landmark; r.chosen = c; r.active = i === act;
        r.priority = (landmark ? 30 : 10) + Math.min(9, I[i]) + 150 * c;
        all(r, D.linesOf(i));
        spot(r, x + gap, y + 3.5 / k, false, START, -1); spot(r, x - gap, y + 3.5 / k, false, END, -1);
        spot(r, x, y + 14 / k, false, MIDDLE, -1); spot(r, x, y - 6 / k, true, MIDDLE, -1);
        first(r);
      }
    }
    for (let i = 0; i < st.count; i++) { const r = st.records[i]; r.row = S.rowOf(r.kind, r.field, r.landmark); }
    return st;
  }

  // A candidate as graph.js's collectScene would have made it (checks and the Node test): { id, nodeId, kind, x, y, lines
  // (strings), font, anchor, above, priority, active, field, sector, edge, alternatives }. texts: line strings by id.
  function asLabel(st, r, texts) {
    const s = st.spots, spotOf = i => { const o = (r.spot + i) * 5, out = { x: s[o], y: s[o + 1], above: !!s[o + 2] }; if (s[o + 3] >= 0) out.anchor = ANCHOR[s[o + 3]]; if (s[o + 4] >= 0) out.edge = SIDES[Math.floor(s[o + 4] / 5)] + (s[o + 4] % 5); return out; };
    const alternatives = [];
    for (let i = 1; i < r.spots; i++) alternatives.push(spotOf(i));
    return { id: r.id, nodeId: r.nodeId, kind: r.kind, x: r.x, y: r.y, lines: r.lines.map(id => texts[id]), font: r.font, anchor: ANCHOR[r.anchor], above: r.above, priority: r.priority,
      active: r.active, field: r.kind === 'galaxy' ? r.field : undefined, sector: r.kind === 'galaxy' || r.kind === 'field' ? r.sector : undefined, edge: r.edge >= 0 ? SIDES[Math.floor(r.edge / 5)] + (r.edge % 5) : undefined, alternatives,
      landmark: r.kind === 'mathlib' ? r.landmark : undefined, chosen: r.kind === 'mathlib' ? r.chosen > 0 : undefined };
  }

  // ----- place (graph.js, renderLabels' solver; 3.1) ------------------------------------------------------------------
  // Greedy placement in screen space: higher priority wins, and no text is drawn over another text. A sector's name that
  // finds no free spot may lie over roadmap points (fallback); during a drag such a name is held in its spot (memory).
  // st: collect's candidates. inputs: { k, x, y (the transform), width, height, names (packNames), pass (the frame's,
  // with its lists and flags), overlays ([{ x, y, w, h }] in chart px), widthOf(record) (its widest line's width in CSS
  // px), holding, rooms (checks: the fallback names' count; else graph.js's), reversed (checks: each candidate's
  // alternatives tried last first), disk (G4: the open disk's items as solids, [{ x, y, tier, owner }]) }.
  // memory: the hold memory of the solve before ({ k, width, height, spots: Map id → { key, points } }) or null.
  // out (pooled, from placer()): per candidate i (collection order) shown[i], fallback[i], box[4i..4i+3], x[i], y[i]
  // (map units), anchor[i], above[i]; order (indices, in placement order); memory (this solve's, for the next); heldUsed.
  function placer() {
    return { shown: new Uint8Array(64), fallback: new Uint8Array(64), box: new Float64Array(256), x: new Float64Array(64), y: new Float64Array(64), anchor: new Int8Array(64), above: new Uint8Array(64),
      order: [], w: new Float64Array(64), h: new Float64Array(64), boxed: new Uint8Array(64), memory: null, heldUsed: false, maps: [new Map(), new Map()], flip: 0,
      solids: { x: new Float64Array(256), y: new Float64Array(256), r: new Float64Array(256), owner: new Int32Array(256), point: new Uint8Array(256), disk: new Uint8Array(256), tier: new Uint8Array(256), n: 0 },
      cellStart: new Int32Array(64), cellList: new Int32Array(256), seen: new Uint32Array(256), stamp: 0, placed: [], missed: [], searching: [] };
  }
  const grow = (a, n) => { if (a.length >= n) return a; const b = new a.constructor(Math.max(n, a.length * 2)); b.set(a); return b; };

  function place(st, inputs, memory, out) {
    const k = inputs.k, tx = inputs.x, ty = inputs.y, W = inputs.width, H = inputs.height, n = st.count, spots = st.spots, records = st.records;
    ['shown', 'fallback', 'x', 'y', 'anchor', 'above', 'w', 'h', 'boxed'].forEach(key => { out[key] = grow(out[key], n); });
    out.box = grow(out.box, n * 4);
    const order = out.order;
    order.length = 0;
    for (let i = 0; i < n; i++) order.push(i);
    order.sort((a, b) => records[b].priority - records[a].priority || a - b);
    // Other galaxies' discs are obstacles for an area heading; on the sector map a galaxy is its wedge, not its ellipse.
    const names = inputs.names, pass = inputs.pass, lists = pass.kept.lists, seen = pass.seen, off = pass.offsets;
    const areaList = lists.areas;
    // graph.js's inWedge (a point in a sector's wedge, in map units) for one box centre against every area: the centre's
    // radius and angle are worked out once per box rather than once per area (the same numbers, so the same answers).
    const onDisc = (box, ownArea, ownSet) => {
      const cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2, x = (cx - tx) / k, y = (cy - ty) / k;
      let radius = -1, angle = 0;
      for (let i = 0; i < areaList.length; i++) {
        const gi = areaList[i], g = names.areas[gi];
        if (ownSet ? ownSet.has(gi) : gi === ownArea) continue;
        if (g.wedge) {
          if (radius < 0) { radius = Math.hypot(x, y); angle = Math.atan2(y, x); }
          if (!(radius >= g.r0 && radius <= g.r1)) continue;
          let a = angle;
          while (a < g.a0) a += Math.PI * 2;
          if (a <= g.a1) return true;
        } else if ((((cx - (g.x * k + tx)) / (g.rx * k)) ** 2 + ((cy - (g.y * k + ty)) / (g.ry * k)) ** 2) < 1) return true;
      }
      return false;
    };
    // Solids: layers' stars of 2.5 px or more, roadmaps drawn as points, Mathlib at the centre, the open disk's items.
    const so = out.solids;
    so.n = 0;
    const solid = (x, y, r, owner, point, disk, tier) => {
      if (so.x.length <= so.n) ['x', 'y', 'r', 'owner', 'point', 'disk', 'tier'].forEach(key => { so[key] = grow(so[key], so.n + 1); });
      const i = so.n++; so.x[i] = x; so.y[i] = y; so.r[i] = r; so.owner[i] = owner; so.point[i] = point ? 1 : 0; so.disk[i] = disk ? 1 : 0; so.tier[i] = tier || 0;
    };
    const P = pass.stars, R = pass.roadmaps, L = names.stars, nStars = P.x.length;
    for (const s of lists.stars) { const r = L.r[s] * k; if (r >= 2.5) solid(P.x[s] * k + tx, P.y[s] * k + ty, r, 1 + s, false); }
    for (const c of lists.roadmaps) {
      if (seen[off.roadmaps + c] & RESOLVED) continue;
      const rk = R.r[c] * k, r = Math.max(2.4, Math.min(rk * .9, 2.4 + Math.min(2.4, rk * .1)));
      solid(R.x[c] * k + tx, R.y[c] * k + ty, r + 1.5, 1 + nStars + c, true);
    }
    if (names.core) solid(names.core.x * k + tx, names.core.y * k + ty, names.core.r * k * 1.2 + 1, 0, false);
    // The open disk's drawn items ({ x, y, tier, owner, n }: typed arrays, map units; each item's owner is its name's own).
    const dk = inputs.disk;
    if (dk) for (let i = 0; i < dk.n; i++) solid(dk.x[i] * k + tx, dk.y[i] * k + ty, dk.tier[i] === 1 ? 4 : 3, dk.owner[i], false, true, dk.tier[i]);
    // The 48 px grid: each solid filed in the cells its square covers (a counting sort into one list), kept across solves.
    const CELL = 48, columns = Math.max(1, Math.ceil(W / CELL)), rows = Math.max(1, Math.ceil(H / CELL)), cells = columns * rows;
    out.cellStart = grow(out.cellStart, cells + 1);
    const start = out.cellStart;
    start.fill(0, 0, cells + 1);
    const range = (x0, x1, y0, y1, into) => { into[0] = Math.max(0, Math.floor(x0 / CELL)); into[1] = Math.min(columns - 1, Math.floor(x1 / CELL)); into[2] = Math.max(0, Math.floor(y0 / CELL)); into[3] = Math.min(rows - 1, Math.floor(y1 / CELL)); return into; };
    const span = out.span || (out.span = new Float64Array(4));  // doubles: a solid at NaN is filed nowhere, as in graph.js
    for (let i = 0; i < so.n; i++) { range(so.x[i] - so.r[i], so.x[i] + so.r[i], so.y[i] - so.r[i], so.y[i] + so.r[i], span); for (let row = span[2]; row <= span[3]; row++) for (let col = span[0]; col <= span[1]; col++) start[row * columns + col + 1]++; }
    for (let c = 0; c < cells; c++) start[c + 1] += start[c];
    out.cellList = grow(out.cellList, start[cells]);
    const list = out.cellList, fillAt = out.fillAt = grow(out.fillAt || new Int32Array(0), cells);
    fillAt.set(start.subarray(0, cells));
    for (let i = 0; i < so.n; i++) { range(so.x[i] - so.r[i], so.x[i] + so.r[i], so.y[i] - so.r[i], so.y[i] + so.r[i], span); for (let row = span[2]; row <= span[3]; row++) for (let col = span[0]; col <= span[1]; col++) list[fillAt[row * columns + col]++] = i; }
    out.seen = grow(out.seen, so.n);
    const seenSolid = out.seen;
    const overlays = inputs.overlays || [];
    const onOverlay = box => { for (const o of overlays) if (Math.min(box[0] + box[2], o.x + o.w) - Math.max(box[0], o.x) > 0 && Math.min(box[1] + box[3], o.y + o.h) - Math.max(box[1], o.y) > 0) return true; return false; };
    // The distance from the solid's centre to the box against its radius less 1 (graph.js's Math.hypot), decided on the
    // squares where they are clear of rounding, and by Math.hypot itself only near the edge: the same answers, faster.
    const near = (dx, dy, r) => { if (r <= 0) return false; const d2 = dx * dx + dy * dy, r2 = r * r; return d2 < r2 * (1 - 1e-9) ? true : d2 > r2 * (1 + 1e-9) ? false : Math.hypot(dx, dy) < r; };
    const hitsSolid = (box, own, label, i) => so.owner[i] !== own && !(so.disk[i] && (label.kind === 'core' || label.kind === 'disksector' || label.chosen || (label.landmark && so.tier[i] !== 1)))
      && near(Math.max(box[0], Math.min(so.x[i], box[0] + box[2])) - so.x[i], Math.max(box[1], Math.min(so.y[i], box[1] + box[3])) - so.y[i], so.r[i] - 1);
    // The solids filed in the cells a box covers, each visited once (stamp), in the cells' order: the roadmap points
    // among those the box hits (hitsSolid), or -1 as soon as it hits anything else solid or `limit` points or more
    // (limit 0: any solid hit). One loop, no callback per solid (the solve's inner loop; perf pass).
    const solidsUnder = (box, own, label, limit) => {
      const stamp = ++out.stamp;
      if (stamp > 4e9) { seenSolid.fill(0); out.stamp = 1; }
      const mark = out.stamp;
      range(box[0], box[0] + box[2], box[1], box[1] + box[3], span);
      const c0 = span[0], c1 = span[1], r0 = span[2], r1 = span[3];
      let points = 0;
      for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
        const cell = row * columns + col;
        for (let j = start[cell], end = start[cell + 1]; j < end; j++) {
          const i = list[j];
          if (seenSolid[i] === mark) continue;
          seenSolid[i] = mark;
          if (hitsSolid(box, own, label, i) && (!so.point[i] || ++points >= limit)) return -1;
        }
      }
      return points;
    };
    const onSolid = (box, own, label) => solidsUnder(box, own, label, 0) < 0 || onOverlay(box);
    const placed = out.placed;
    const nearName = box => { for (let i = 0; i < placed.length; i += 4) if (Math.min(box[0] + box[2], placed[i] + placed[i + 2]) - Math.max(box[0], placed[i]) > -2 && Math.min(box[1] + box[3], placed[i + 1] + placed[i + 3]) - Math.max(box[1], placed[i + 1]) > -1) return true; return false; };
    const onOtherDisc = (box, label) => (label.kind === 'galaxy' && onDisc(box, label.area, null)) || (label.kind === 'field' && onDisc(box, -1, label.members));
    // The tests in another order than graph.js's (the cheaper first): pure, so the same answer.
    const collides = (box, label) => nearName(box) || onSolid(box, label.own, label) || onOtherDisc(box, label);
    // The roadmap points under a box, or -1 when anything else solid is there, or `limit` points or more.
    const pointsUnder = (box, own, label, limit) => onOverlay(box) ? -1 : solidsUnder(box, own, label, limit);
    // A name is drawn only when the whole of it fits the chart.
    const onScreen = box => box[0] >= 2 && box[0] + box[2] <= W - 2 && box[1] >= 2 && box[1] + box[3] <= H - 2;
    // A spot: (record, j) for its j-th spot (0 its own; screen spots of a follower: j < 0, -1 to -6). Its box on screen
    // and the point the name is drawn from there (at: [box x, y, w, h, sx, sy, anchor, shift]).
    const follow = out.follow || (out.follow = new Float64Array(12));
    const setBox = (i, x, y, w, h) => { const b = out.box, q = i * 4; b[q] = x; b[q + 1] = y; b[q + 2] = w; b[q + 3] = h; };
    const spotBox = (label, i, j, w, h, at) => {
      const font = label.font;
      let anchor, sx, sy, above;
      if (j < 0) { anchor = START; sx = follow[(-j - 1) * 2]; sy = follow[(-j - 1) * 2 + 1] + font; above = false; }
      else { const o = (label.spot + j) * 5; anchor = j === 0 ? label.anchor : spots[o + 3] >= 0 ? spots[o + 3] : label.anchor; sx = spots[o] * k + tx; sy = spots[o + 1] * k + ty; above = j === 0 ? label.above : !!spots[o + 2]; }
      at[0] = anchor === MIDDLE ? sx - w / 2 : anchor === END ? sx - w : sx; at[1] = above ? sy - h + 3 : sy - font; at[2] = w; at[3] = h;
      // An area heading at the edge of the chart slides inward rather than vanish, by at most half its width.
      const shift = label.kind === 'galaxy' || label.kind === 'field' ? Math.max(0, 2 - at[0]) - Math.max(0, at[0] + at[2] - (W - 2)) : 0;
      at[7] = 0;
      if (shift && Math.abs(shift) <= w / 2) { at[0] += shift; sx += shift; at[7] = shift; }
      at[4] = sx; at[5] = sy; at[6] = anchor; at[8] = above ? 1 : 0;
      return at;
    };
    const show = (i, label, j, at) => {
      out.shown[i] = 1; out.boxed[i] = 1; setBox(i, at[0], at[1], at[2], at[3]);
      const o = (label.spot + Math.max(0, j)) * 5;
      out.x[i] = j < 0 || at[7] ? (at[4] - tx) / k : spots[o]; out.y[i] = j < 0 ? (at[5] - ty) / k : spots[o + 1];
      out.above[i] = at[8]; out.anchor[i] = at[6];
      placed.push(at[0], at[1], at[2], at[3]);
    };
    const firstBox = (i, at) => { if (!out.boxed[i]) { out.boxed[i] = 1; setBox(i, at[0], at[1], at[2], at[3]); } };
    // The fallback names of the frames before, only while the reader drags the map.
    out.heldUsed = !!inputs.holding;
    const last = inputs.holding && memory && memory.k === k && memory.width === W && memory.height === H ? memory.spots : null;
    const missed = out.missed, searching = out.searching;
    const at = out.at || (out.at = new Float64Array(9)), alt = out.alt || (out.alt = new Float64Array(9));
    // The spots of a candidate in the order tried: its own, then its alternatives (last first, with reversed).
    const spotIndex = (label, m) => m === 0 || !inputs.reversed ? m : label.spots - m;
    const placeNames = () => order.forEach(i => {
      const label = records[i];
      let widest = inputs.widthOf(label);
      const w = widest + 8, h = label.lines.length * (label.font + 3) + 3;
      out.w[i] = w; out.h[i] = h; out.shown[i] = 0; out.fallback[i] = 0; out.boxed[i] = 0;
      // A name held during a drag is placed after every other name, so that it never takes another's place.
      const held = last && label.sector ? last.get(label.id) : undefined;
      if (held) { missed.push(i, 1); out.boxed[i] = 1; setBox(i, label.x * k + tx - w / 2, label.y * k + ty - h + 3, w, h); return; }
      let count = label.spots, screen = false;
      if (label.follows >= 0) {
        // A follower hangs under the label it follows, flush with its left or right edge, and disappears with it.
        // (G6 note: this assumes the label followed is placed before its follower, as graph.js's priorities make it.)
        if (!out.shown[label.follows]) { out.boxed[i] = 1; setBox(i, 0, 0, 0, 0); return; }
        const b = out.box, q = label.follows * 4, bx = b[q], by = b[q + 1], bw = b[q + 2], bh = b[q + 3];
        follow[0] = bx; follow[1] = by + bh + 2; follow[2] = bx + bw - w; follow[3] = by + bh + 2; follow[4] = bx + bw + 6; follow[5] = by;
        follow[6] = bx - w - 6; follow[7] = by; follow[8] = bx; follow[9] = by - h - 2; follow[10] = bx + bw - w; follow[11] = by - h - 2;
        count = 6; screen = true;
      }
      for (let m = 0; m < count; m++) {
        const j = screen ? -(m + 1) : spotIndex(label, m);
        spotBox(label, i, j, w, h, at);
        if (!onScreen(at) || collides(at, label)) { firstBox(i, at); continue; }
        show(i, label, j, at);
        break;
      }
      if (!out.shown[i] && label.sector) missed.push(i, 0);
      if (!out.boxed[i]) { out.boxed[i] = 1; setBox(i, label.x * k + tx - w / 2, label.y * k + ty - h + 3, w, h); }
    });
    // A sector's name that found no free spot lies over roadmap points rather than vanish: at the spot in view under the
    // fewest points, the first such in its order, still clear of every other name, of the other sectors, of Mathlib and of
    // the page's controls. One for every 90,000 square pixels, and at least three.
    const rooms = inputs.rooms !== undefined && inputs.rooms !== null ? inputs.rooms : Math.max(3, Math.floor(W * H / 90000));
    let room = rooms;
    const spotKey = (label, j) => {
      const o = (label.spot + j) * 5;
      if (spots[o + 4] >= 0) return 'edge:' + SIDES[Math.floor(spots[o + 4] / 5)] + (spots[o + 4] % 5);
      const anchor = j === 0 ? ANCHOR[label.anchor] : spots[o + 3] >= 0 ? ANCHOR[spots[o + 3]] : undefined;
      return spots[o] + ',' + spots[o + 1] + ',' + anchor + ',' + !!(j === 0 ? label.above : spots[o + 2]);
    };
    out.flip ^= 1;
    const chosen = out.maps[out.flip];
    chosen.clear();
    const take = (i, label, j, box, points, since) => {
      show(i, label, j, box); out.fallback[i] = points > 0 ? 1 : 0; if (out.fallback[i]) room--;
      chosen.set(label.id, { key: spotKey(label, j), points: since === undefined ? points : since });
    };
    const holdFallbacks = () => {
      for (let e = 0; e < missed.length; e += 2) {
        const i = missed[e], label = records[i], held = missed[e + 1] ? last.get(label.id) : null, w = out.w[i], h = out.h[i];
        if (held) {
          let j = -1;
          for (let m = 0; m < label.spots && j < 0; m++) { const s = spotIndex(label, m); if (spotKey(label, s) === held.key) j = s; }
          if (j >= 0 && (room || !held.points)) {
            spotBox(label, i, j, w, h, at);
            if (onScreen(at) && !nearName(at)) {
              const points = pointsUnder(at, label.own, label, held.points * 2 + 5);
              if (points >= 0 && (room || !points) && !onOtherDisc(at, label)) { take(i, label, j, at, points, held.points); continue; }
            }
          }
        }
        searching.push(i, held ? 1 : 0);
      }
    };
    const searchFallbacks = () => {
      for (let e = 0; e < searching.length; e += 2) {
        const i = searching[e], held = !!searching[e + 1], label = records[i], w = out.w[i], h = out.h[i];
        // With no room left, a held name whose spot was lost may still take a spot clear of points.
        if (!room && !held) continue;
        let best = -1, fewest = room ? Infinity : 1;
        for (let m = 0; m < label.spots; m++) {
          const j = spotIndex(label, m);
          spotBox(label, i, j, w, h, at);
          if (!onScreen(at) || nearName(at)) continue;
          const points = pointsUnder(at, label.own, label, fewest);
          if (points < 0 || onOtherDisc(at, label)) continue;
          best = j; alt.set(at); fewest = points;
          if (points <= (held ? 0 : 1)) break;
        }
        if (best >= 0) take(i, label, best, alt, fewest);
      }
    };
    placed.length = 0; missed.length = 0; searching.length = 0; room = rooms;
    placeNames(); holdFallbacks(); searchFallbacks();
    // Measured before placing (2.1): no solve drops the memory (graph.js drops it after a frame that measured new text).
    out.memory = { k, width: W, height: H, spots: chosen };
    return out;
  }

  // The name under a point of the box (G2c's picking; DESIGN-V2-G2C.md 2.3): the last box in drawing order that takes the
  // pointer and holds it, grown by band on each side (the stroke band of its pointer-events: all rect, half a chart px:
  // band = .5 times the box's fit). hits: [{ x, y, w, h, id, kind, takesPointer }] in box px. pick.js tests the same.
  function hitAt(hits, x, y, band = 0) {
    for (let i = hits.length - 1; i >= 0; i--) { const h = hits[i]; if (h.takesPointer && x >= h.x - band && x <= h.x + h.w + band && y >= h.y - band && y <= h.y + h.h + band) return h; }
    return null;
  }

  window.TauGLNames = Object.assign(window.TauGLNames || {}, { placer, place, hitAt, state, collect, asLabel, ANCHOR, SIDES, KINDS });
})();
