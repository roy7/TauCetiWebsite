/* The GL renderer's picking: what a pointer at a point of the box acts on, as the
   SVG renderer's DOM finds it, worked out on the CPU from the last drawn frame (its camera, its visible lists, its
   names). Pure: no DOM, no GL, so that the Node fixtures run it (atlas/tests/gl-pick.test.mjs).

   Tiers are tested top to bottom in the order of TIERS; within a tier the object drawn last wins (its list scanned from the
   end), not the nearest. The hit shapes are graph.js's (copied), with the stroke band of an unstroked
   `pointer-events: all` element: half a user unit round each hit circle and name rect.

   Also here: what each object is called (aria-label) and its tooltip (its mark's <title>), as graph.js writes them, for
   the stops (stops.js) and the tooltip (tooltip.js). */
(function () {
  'use strict';
  // The pass's flag for a roadmap drawn resolved (pass.js): its beacon is then not drawn.
  const RESOLVED = 2, SHOWN = 1;
  // The stroke band: Blink's hit test for pointer-events: all counts an unpainted stroke's area, and an element
  // with no stroke-width has the initial 1 in its own user units: half a unit round the hit's edge. Measured on the SVG
  // page (validate_gl_browser.py, picking: the boundary's radius against hitR and hitR + .5).
  const BAND = .5;
  // A link's quadratic (c: a, m, b) at u, each coordinate (no array).
  const qx = (c, u) => { const v = 1 - u; return v * v * c[0] + 2 * v * u * c[2] + u * u * c[4]; }, qy = (c, u) => { const v = 1 - u; return v * v * c[1] + 2 * v * u * c[3] + u * u * c[5]; };
  // graph.js's order: what is drawn as a dot (a paper; a layer within its dot radius, starDotR; a roadmap drawn as a point,
  // roadmapPointR) is picked before the links, what is drawn as an area (a layer's hit beyond its dot, an opened roadmap's
  // disc) after them; the open pull requests' stars come between the dots and the links.
  const TIERS = ['card', 'name', 'artefact', 'planet', 'starDot', 'roadmapDot', 'live', 'link', 'star', 'roadmap', 'core', 'disk'];
  // With sticky focus (graph-gl.js, stickyFocus; input.sticky) the Mathlib disk's items are dots too: diskDot, after the
  // open pull requests' stars and before the links only. Stars' and roadmaps' hits stay above them, as the SVG's layers
  // are (diskDot gives way where one of them is hit: their tiers come after the links), never inside the sun's hit (so
  // the sun lies over the disk in peek); the last 'disk' tier is then the same test and is left out.
  const TIERS_STICKY = TIERS.flatMap(name => name === 'link' ? ['diskDot', 'link'] : name === 'disk' ? [] : [name]);
  const KIND = { roadmap: 'constellation', star: 'star', artefact: 'artefact', core: 'core' };

  // graph.js's formulas (roadmapHitR, roadmapBeaconR, roadmapPointR, starHitR, starDotR), on numbers: k the camera's scale (not the box's
  // fit: under 160 px the viewBox scales map units and these alike).
  const roadmapHitR = (r, spacing, resolved, k, coarse) => Math.min(resolved ? r * 1.08 : Math.max(r, (coarse ? 14 : 11) / k), Math.max(r * .6, (spacing || r * 4) * .48));
  const roadmapBeaconR = (r, unmapped, resolved, k) => resolved ? 0 : unmapped ? Math.max(2.4 / k, Math.min(r, 3 / k)) : Math.max(2.4 / k, Math.min(r * .9, (2.4 + Math.min(2.4, r * k * .1)) / k));
  const starHitR = (r, nearest, k, coarse) => Math.min(Math.max(r * 1.8, (coarse ? 14 : 10) / k), Math.max(r * 1.2, (nearest || r * 6) * .48));
  // The dots' radii: a roadmap's point its hit, or its beacon's edge where that reaches farther; a layer's dot its disc,
  // at least 10 px, 14 on a touch screen, never past its hit.
  const roadmapPointR = (r, spacing, unmapped, resolved, k, coarse) => resolved ? 0 : Math.max(roadmapHitR(r, spacing, false, k, coarse), roadmapBeaconR(r, unmapped, false, k) + (unmapped ? 1 : 1.1) / k / 2);
  const starDotR = (r, nearest, k, coarse) => Math.min(Math.max(r, (coarse ? 14 : 10) / k), starHitR(r, nearest, k, coarse));

  // input (graph-gl.js, pickInput, one per drawn frame):
  //   camera { x, y, k }, fit { fit, x, y }, box [width, height] (CSS px), coarse, lists { roadmaps, stars, artefacts }
  //   (indices, the frame's), flags (the state texture's bytes, two per mark), offsets (pass.offsets), roadmaps { x, y, r,
  //   unmapped, spacing }, stars { x, y, r, nearest, progress (1 with progress) }, artefacts { x, y }, ids { roadmaps,
  //   stars, artefacts }, sun { id, x, y, r } or null, disk (bool), names (nameHits: boxes in box px), links (per
  //   link in drawn order { id, source, target, c (the curve: a, m, b), poly, ts (the hit polyline: map points at its
  //   parameters), cut [s, t], box [x0, y0, x1, y1] (map units, the cut polyline's) }), test (checks only: { radius,
  //   band, firstWins, order, linkBand (px, 7), roundEnds, untrimmed, liveRadius }), live ({ stars: [{ key, x, y,
  //   r, url }] the open pull requests' stars within reach, box px and the halo's radius, in placement order; keys: a Set
  //   of the keys with a clock; visible(key): whether its look at the pick's time shows anything }).
  // Returns { id, kind, tier, index } (index: into the tier's arrays; -1 for names and the sun; with dot: true, a layer or a
  // roadmap reached at its dot, which on the SVG page is another element than its area) or null.
  function at(input, x, y) {
    const [width, height] = input.box;
    if (!(x >= 0 && y >= 0 && x < width && y < height)) return null;
    const t = input.camera, fit = input.fit, test = input.test || {};
    const mx = ((x - fit.x) / fit.fit - t.x) / t.k, my = ((y - fit.y) / fit.fit - t.y) / t.k;
    // test.order (a control): the tiers named first, in the order given there.
    const order = input.sticky ? TIERS_STICKY : TIERS, tiers = test.order ? test.order.concat(order.filter(n => !test.order.includes(n))) : order;
    for (let i = 0; i < tiers.length; i++) {
      const fn = TESTS[tiers[i]];
      if (!fn) continue;
      const hit = fn(input, mx, my, x, y, test);
      if (hit) return hit;
    }
    return null;
  }
  // Scans a list from its end (drawn last wins), or from its start (test.firstWins, a control).
  function scan(list, test, fn) {
    if (test.firstWins) { for (let j = 0; j < list.length; j++) if (fn(list[j])) return list[j]; return -1; }
    for (let j = list.length - 1; j >= 0; j--) if (fn(list[j])) return list[j];
    return -1;
  }
  const band = test => test.band === undefined ? BAND : test.band, grow = test => test.radius || 1;
  // A disk item's hit (graph.js 1006-1008): a 14 px non-scaling round stroke on a path of no length at its dot (toFixed(2)
  // places, times the disk's scale as drawn): within DISK_HIT px of it, no band (a stroked hit); and its star's own dots
  // take the pointer where painted (paths: pointer-events visiblePainted, a stroke at opacity 0 included), so its halo
  // (3.4 times the core's width across) reaches farther for a large core (on the phone, the SVG page picked landmarks
  // 7.3-7.7 px out at three times the framing): the radius is the larger. The item drawn last wins.
  // Inside the sun's hit nothing (sticky's diskDot only). Under 160 px the SVG page paints the disk's non-scaling strokes
  // at their own widths, not times the box's fit (measured: its dots there as bright as GL's unscaled ones), and
  // hit-tests the strokes it paints: the radius is not scaled either (test.diskFit: times it).
  const DISK_HIT = 7;
  function diskHit(input, x, y, test, notInSun) {
    const D = input.diskItems;
    if (!D || !D.count) return null;
    const t = input.camera, fit = input.fit, f = fit.fit, kf = t.k * D.s * f, ax = fit.x + t.x * f, ay = fit.y + t.y * f;
    if (notInSun && input.sun && input.disk) {
      const sun = input.sun, mx = ((x - fit.x) / f - t.x) / t.k, my = ((y - fit.y) / f - t.y) / t.k;
      if (Math.hypot(sun.x - mx, sun.y - my) <= sun.r * 2.1 * grow(test) + band(test)) return null;
    }
    const r = (test.diskRadius || DISK_HIT) * (test.diskFit ? f : 1), list = D.list, X = D.x, Y = D.y, W = D.width, g = D.grow || 1;
    const hit = p => {
      const i = list[p], dx = ax + X[i] * kf - x, dy = ay + Y[i] * kf - y, halo = W && !test.diskNoHalo ? 1.7 * W[i] * g * (i === D.active ? 1.25 : 1) : 0, R = Math.max(r, halo);
      return dx * dx + dy * dy <= R * R;
    };
    let p = -1;
    if (test.firstWins) { for (let q = 0; q < D.count; q++) if (hit(q)) { p = q; break; } }
    else for (let q = D.count - 1; q >= 0; q--) if (hit(q)) { p = q; break; }
    if (p < 0) return null;
    const i = list[p];
    return { id: D.ids[i], kind: 'mathlib', tier: 'disk', index: i };
  }

  const TESTS = {
    name(input, mx, my, x, y, test) {
      const hits = input.names || [];
      for (let i = hits.length - 1; i >= 0; i--) {
        const h = hits[i], b = band(test) * (h.fit || 1);
        if (h.takesPointer && x >= h.x - b && x <= h.x + h.w + b && y >= h.y - b && y <= h.y + h.h + b) return { id: h.id, kind: h.kind, tier: 'name', index: -1 };
      }
      return null;
    },
    artefact(input, mx, my, x, y, test) {
      const a = input.artefacts, t = input.camera, f = input.fit.fit, limit = ((input.coarse ? 14 : 10) * grow(test) + band(test)) * f;
      const i = scan(input.lists.artefacts, test, j => Math.hypot(a.x[j] - mx, a.y[j] - my) * t.k * f <= limit);
      return i < 0 ? null : { id: input.ids.artefacts[i], kind: 'artefact', tier: 'artefact', index: i };
    },
    // A layer's dot: its own circle (starDotR), or its drawn rim where that reaches farther.
    starDot(input, mx, my, x, y, test) {
      const s = input.stars, k = input.camera.k, kf = k * input.fit.fit, g = grow(test), b = band(test);
      const i = scan(input.lists.stars, test, j => {
        const r = s.r[j], w = s.progress[j] ? 1 : 1.3;
        return Math.hypot(s.x[j] - mx, s.y[j] - my) <= Math.max(starDotR(r, s.nearest[j], k, input.coarse) * g + b, r * g + w / (2 * kf));
      });
      return i < 0 ? null : { id: input.ids.stars[i], kind: 'star', tier: 'star', index: i, dot: true };
    },
    // A roadmap drawn as a point.
    roadmapDot(input, mx, my, x, y, test) {
      const m = input.roadmaps, k = input.camera.k, flags = input.flags, base = input.offsets.roadmaps, g = grow(test), b = band(test);
      const i = scan(input.lists.roadmaps, test, j => !(flags[(base + j) * 2] & RESOLVED)
        && Math.hypot(m.x[j] - mx, m.y[j] - my) <= roadmapPointR(m.r[j], m.spacing[j], !!m.unmapped[j], false, k, input.coarse) * g + b);
      return i < 0 ? null : { id: input.ids.roadmaps[i], kind: 'constellation', tier: 'roadmap', index: i, dot: true };
    },
    // A layer's hit beyond its dot.
    star(input, mx, my, x, y, test) {
      const s = input.stars, k = input.camera.k, g = grow(test), b = band(test);
      const i = scan(input.lists.stars, test, j => Math.hypot(s.x[j] - mx, s.y[j] - my) <= starHitR(s.r[j], s.nearest[j], k, input.coarse) * g + b);
      return i < 0 ? null : { id: input.ids.stars[i], kind: 'star', tier: 'star', index: i };
    },
    // An opened roadmap's disc.
    roadmap(input, mx, my, x, y, test) {
      const m = input.roadmaps, k = input.camera.k, flags = input.flags, base = input.offsets.roadmaps, g = grow(test), b = band(test);
      const i = scan(input.lists.roadmaps, test, j => !!(flags[(base + j) * 2] & RESOLVED)
        && Math.hypot(m.x[j] - mx, m.y[j] - my) <= roadmapHitR(m.r[j], m.spacing[j], true, k, input.coarse) * g + b);
      return i < 0 ? null : { id: input.ids.roadmaps[i], kind: 'constellation', tier: 'roadmap', index: i };
    },
    // An open pull request's star: within its halo's nominal radius (5.5 grow fit px; the nova's
    // scale not applied) and showing something at the time of the pick (its look then, not the last frame's);
    // the star placed last wins. No band: a painted fill, no stroke.
    live(input, mx, my, x, y, test) {
      const L = input.live;
      if (!L || !L.stars.length) return null;
      const g = test.liveRadius || 1;
      for (let i = L.stars.length - 1; i >= 0; i--) {
        const s = L.stars[i];
        if (Math.hypot(s.x - x, s.y - y) <= s.r * g && L.visible(s.key)) return { id: s.key, kind: 'live', tier: 'live', index: i, url: s.url };
      }
      return null;
    },
    // A link: within 7 box px (its hit path's 14 px non-scaling stroke) of its hit curve, the
    // curve cut at [s, t] with butt ends, tested in map units on the hit polyline; the link drawn last wins.
    link(input, mx, my, x, y, test) {
      const links = input.links;
      if (!links || !links.length) return null;
      const r = (test.linkBand || 7) / (input.camera.k * input.fit.fit), r2 = r * r, butt = !test.roundEnds;
      for (let n = links.length - 1; n >= 0; n--) {
        const l = links[n], b = l.box;
        if (mx < b[0] - r || mx > b[2] + r || my < b[1] - r || my > b[3] + r) continue;
        // The hit polyline: given (poly, ts), or made on first need (line(): graph-gl.js, linkLine), possibly only the
        // part in the frame's region (ts from its first to its last parameter there).
        const line = l.poly ? l : l.line(), ts = line.ts, poly = line.poly;
        if (ts.length < 2) continue;
        const c = l.c, s0 = test.untrimmed ? 0 : l.cut[0], t0 = test.untrimmed ? 1 : l.cut[1];
        // (Scalars only: this runs per link in reach on every pointer move.)
        // Butt ends: a point behind either end's cap line (across the curve's tangent there, the quadratic's exact
        // derivative 2((1 - u)(c1 - c0) + u(c2 - c1))) is not on this link.
        if (butt) {
          const px = qx(c, s0), py = qy(c, s0), ex = qx(c, t0), ey = qy(c, t0);
          const dsx = (1 - s0) * (c[2] - c[0]) + s0 * (c[4] - c[2]), dsy = (1 - s0) * (c[3] - c[1]) + s0 * (c[5] - c[3]);
          const dtx = (1 - t0) * (c[2] - c[0]) + t0 * (c[4] - c[2]), dty = (1 - t0) * (c[3] - c[1]) + t0 * (c[5] - c[3]);
          if ((mx - px) * dsx + (my - py) * dsy < 0 || (mx - ex) * dtx + (my - ey) * dty > 0) continue;
        }
        // The walk over the polyline's part of [s0, t0] (all of it with a whole line).
        const s = Math.max(s0, ts[0]), t = Math.min(t0, ts[ts.length - 1]);
        if (!(t >= s)) continue;
        let ax = qx(c, s), ay = qy(c, s), j = 0;
        while (j < ts.length && ts[j] <= s) j++;
        for (;;) {
          const last = j >= ts.length || ts[j] >= t, bx = last ? qx(c, t) : poly[2 * j], by = last ? qy(c, t) : poly[2 * j + 1];
          const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
          const u = L2 > 0 ? Math.max(0, Math.min(1, ((mx - ax) * dx + (my - ay) * dy) / L2)) : 0;
          const ex = ax + dx * u - mx, ey = ay + dy * u - my;
          if (ex * ex + ey * ey <= r2) return { id: l.id, kind: 'link', tier: 'link', index: n, source: l.source, target: l.target };
          if (last) break;
          ax = bx; ay = by; j++;
        }
      }
      return null;
    },
    disk(input, mx, my, x, y, test) { return diskHit(input, x, y, test, false); },
    // Sticky focus's disk tier: ahead of the links only. Where a layer's or a roadmap's hit lies
    // over the item (near the disk's rim), the item gives way: those lie above the disk's layer in the SVG's order, and
    // their tiers come after the links in sticky focus.
    diskDot(input, mx, my, x, y, test) {
      const hit = diskHit(input, x, y, test, true);
      return hit && (TESTS.star(input, mx, my, x, y, test) || TESTS.roadmap(input, mx, my, x, y, test)) ? null : hit;
    },
    core(input, mx, my, x, y, test) {
      const sun = input.sun;
      if (!sun || !input.disk) return null;
      return Math.hypot(sun.x - mx, sun.y - my) <= sun.r * 2.1 * grow(test) + band(test) ? { id: sun.id, kind: 'core', tier: 'core', index: -1 } : null;
    }
  };

  // ----- touch adjustment (Blink, touch_adjustment.cc) -----
  // A tap's mouse events on the SVG page are moved by Blink's touch adjustment: of the innermost elements that respond
  // to a tap (the marks' groups, the sun's hit) and meet the tap's touch area (a square TOUCH px wide, Blink's least,
  // since a tap's own is smaller), the one with the lowest score
  //   (1 - area of its box within the square / the most it could have) + (its box's distance from the tap)² / (¼ the square's diagonal²)
  // over its bounding box; the events then land at the tap if that box holds it, else at the middle of the box's part
  // in the square, and are hit-tested there as usual. The canvas is one element, so the GL page does that itself for a
  // tap's events (graph-gl.js, eventPick). Boxes: the hit circle's (no stroke band), each met only if the circle meets
  // the square. Measured on the SVG page (phone, 1370 taps on a grid at the overview and a roadmap): the rule holds
  // for marks; names (an area's, a field's) never drew a tap, so they are not candidates here.
  const TOUCH = 20;
  // A link's box for touch adjustment: its cut curve's grown by 7 px (its hit path's half stroke). Measured (a
  // phone at a roadmap selected with 124 links and 5 live stars, 1044 taps on the chart): taps equal to the SVG page's
  // 1030 with marks only, 1032 with links' curve boxes, 1035 with boxes grown by 7 and the live stars in (no links: 1025).
  const LINK_TOUCH_PAD = 7;
  // input as at(); x, y the tap in box px. Returns { hit (the element chosen, as at's), x, y (where its events land:
  // what they act on is at's answer there) } or null.
  // input.test (checks only): touchSize (another square), touchNearest (the distance alone scores: a control).
  function adjust(input, x, y, size) {
    const test = input.test || {}, nearest = !!test.touchNearest;
    const h = (size || test.touchSize || TOUCH) / 2, L = x - h, T = y - h, R = x + h, B = y + h, t = input.camera, f = input.fit.fit, k = t.k;
    const sx = mx => input.fit.x + (mx * k + t.x) * f, sy = my => input.fit.y + (my * k + t.y) * f;
    // The best so far as numbers (its tier, index, where its events land); its hit object is built once, at the end.
    let bestTier = null, bestIndex = -1, bestX = 0, bestY = 0, bestScore = Infinity;
    const consider = (tier, index, l, tp, r, b, round) => {
      const il = Math.max(L, l), it = Math.max(T, tp), ir = Math.min(R, r), ib = Math.min(B, b);
      if (!(ir > il && ib > it)) return;
      const dx = Math.max(l - x, 0, x - r), dy = Math.max(tp - y, 0, y - b);
      if (round) { const cx = (l + r) / 2, cy = (tp + b) / 2, rr = (r - l) / 2; const ex = Math.max(L - cx, 0, cx - R), ey = Math.max(T - cy, 0, cy - B); if (ex * ex + ey * ey > rr * rr) return; }
      const score = (nearest ? 0 : 1 - (ir - il) * (ib - it) / Math.max(Math.min(2 * h, r - l) * Math.min(2 * h, b - tp), 1)) + (dx * dx + dy * dy) / (.25 * 8 * h * h);
      if (score < bestScore) { bestScore = score; bestTier = tier; bestIndex = index; bestX = dx === 0 && dy === 0 ? x : Math.round((il + ir) / 2); bestY = dx === 0 && dy === 0 ? y : Math.round((it + ib) / 2); }
    };
    const circle = (tier, index, mx, my, rad) => { const cx = sx(mx), cy = sy(my); consider(tier, index, cx - rad, cy - rad, cx + rad, cy + rad, true); };
    // From the top, in the order of TIERS (the first of equal scores wins): papers, layers' dots, roadmaps drawn as points,
    // the open pull requests' stars (box px, nominal radius, only while visible), links (a link's hit path's box: the cut
    // curve's, grown by test.touchLinkPad), layers' hits where they reach beyond their dots, opened roadmaps' discs.
    const a = input.artefacts, la = input.lists.artefacts, ar = (input.coarse ? 14 : 10) * f;
    for (let j = la.length - 1; j >= 0; j--) { const i = la[j]; circle('artefact', i, a.x[i], a.y[i], ar); }
    const s = input.stars, ls = input.lists.stars, m = input.roadmaps, lr = input.lists.roadmaps, flags = input.flags, base = input.offsets.roadmaps;
    const starDot = i => starDotR(s.r[i], s.nearest[i], k, input.coarse), starHit = i => starHitR(s.r[i], s.nearest[i], k, input.coarse);
    for (let j = ls.length - 1; j >= 0; j--) { const i = ls[j]; circle('star', i, s.x[i], s.y[i], starDot(i) * k * f); }
    const roadmaps = resolved => {
      for (let j = lr.length - 1; j >= 0; j--) {
        const i = lr[j];
        if (!!(flags[(base + i) * 2] & RESOLVED) !== resolved) continue;
        circle('roadmap', i, m.x[i], m.y[i], (resolved ? roadmapHitR(m.r[i], m.spacing[i], true, k, input.coarse) : roadmapPointR(m.r[i], m.spacing[i], !!m.unmapped[i], false, k, input.coarse)) * k * f);
      }
    };
    roadmaps(false);
    const live = input.live;
    if (live && !test.touchNoLive) for (let j = live.stars.length - 1; j >= 0; j--) { const st = live.stars[j]; if (live.visible(st.key)) consider('live', j, st.x - st.r, st.y - st.r, st.x + st.r, st.y + st.r, true); }
    const links = test.touchNoLinks ? null : input.links, pad = test.touchLinkPad === undefined ? LINK_TOUCH_PAD : test.touchLinkPad;
    if (links) for (let n = links.length - 1; n >= 0; n--) { const bx = links[n].box; consider('link', n, sx(bx[0]) - pad, sy(bx[1]) - pad, sx(bx[2]) + pad, sy(bx[3]) + pad, false); }
    for (let j = ls.length - 1; j >= 0; j--) { const i = ls[j]; if (starHit(i) > starDot(i)) circle('star', i, s.x[i], s.y[i], starHit(i) * k * f); }
    roadmaps(true);
    const sun = input.sun;
    if (sun && input.disk) circle('core', -1, sun.x, sun.y, sun.r * 2.1 * k * f);
    // The disk's items, under the sun (the lowest layer), each item's paths from the top: its core, glow, halo and
    // hit, each a subtarget of its own, met where its painted disc meets the square, its box the disc's square enclosed in
    // whole pixels; a tap inside such a box stays, else it goes to the middle of the box's part in the square (whole
    // pixels, rounded down). Fitted on the SVG phone page (926 taps over the open disk, every one landing
    // where this puts it).
    const D = input.diskItems;
    if (D && D.count && !test.touchNoDisk) {
      const dr = (test.diskRadius || DISK_HIT) * (test.diskFit ? f : 1), W = D.width, g = D.grow || 1;
      for (let p = D.count - 1; p >= 0; p--) {
        const i = D.list[p], cx = sx(D.x[i] * D.s), cy = sy(D.y[i] * D.s), c = W ? W[i] * g * (i === D.active ? 1.25 : 1) : 0;
        if (cx + 1.7 * c + dr < L - 1 || cx - 1.7 * c - dr > R + 1 || cy + 1.7 * c + dr < T - 1 || cy - 1.7 * c - dr > B + 1) continue;
        for (const rad of [.5 * c, c, 1.7 * c, dr]) {
          if (!(rad > 0)) continue;
          const ex = Math.max(L - cx, 0, cx - R), ey = Math.max(T - cy, 0, cy - B);
          if (ex * ex + ey * ey > rad * rad) continue;
          const l = Math.floor(cx - rad), tp = Math.floor(cy - rad), r = Math.ceil(cx + rad), b = Math.ceil(cy + rad);
          const il = Math.max(L, l), it = Math.max(T, tp), ir = Math.min(R, r), ib = Math.min(B, b);
          if (!(ir > il && ib > it)) continue;
          const dx = Math.max(l - x, 0, x - r), dy = Math.max(tp - y, 0, y - b);
          const score = (nearest ? 0 : 1 - (ir - il) * (ib - it) / Math.max(Math.min(2 * h, r - l) * Math.min(2 * h, b - tp), 1)) + (dx * dx + dy * dy) / (.25 * 8 * h * h);
          if (score < bestScore) {
            const inside = x >= l && x < r && y >= tp && y < b;
            bestScore = score; bestTier = 'disk'; bestIndex = i; bestX = inside ? x : il + Math.floor((ir - il) / 2); bestY = inside ? y : it + Math.floor((ib - it) / 2);
          }
        }
      }
    }
    if (bestTier === null) return null;
    if (bestTier === 'disk') return { hit: { id: D.ids[bestIndex], kind: 'mathlib', tier: 'disk', index: bestIndex }, x: bestX, y: bestY };
    if (bestTier === 'live') { const st = live.stars[bestIndex]; return { hit: { id: st.key, kind: 'live', tier: 'live', index: bestIndex, url: st.url }, x: bestX, y: bestY }; }
    if (bestTier === 'link') { const link = links[bestIndex]; return { hit: { id: link.id, kind: 'link', tier: 'link', index: bestIndex, source: link.source, target: link.target }, x: bestX, y: bestY }; }
    const ids = bestTier === 'roadmap' ? input.ids.roadmaps : bestTier === 'star' ? input.ids.stars : bestTier === 'artefact' ? input.ids.artefacts : null;
    return { hit: { id: ids ? ids[bestIndex] : sun.id, kind: KIND[bestTier], tier: bestTier, index: bestIndex }, x: bestX, y: bestY };
  }

  // A tap's pick (graph-gl.js, eventPick): what is at the tap, unless that is nothing or a disk item: then Blink moves
  // the tap (adjust: it adjusts every tap; on the marks the tap stays on what it picks, as measured, but the disk's
  // items' paths are boxes that are small next to their hits) and the pick is made where it lands. { hit, x, y }.
  function tap(input, x, y) {
    const hit = at(input, x, y);
    if (hit && hit.tier !== 'disk') return { hit, x, y };
    const adj = adjust(input, x, y);
    return adj ? { hit: at(input, adj.x, adj.y), x: adj.x, y: adj.y } : { hit, x, y };
  }

  // Whether a pick's object is still in the frame described by input (the hover machine's removal rule): a mark
  // of the frame's lists (its flag shown), a name that takes the pointer, the sun while there is a disk.
  function present(input, pick) {
    if (!pick || !input) return false;
    const off = input.offsets, flags = input.flags;
    if (pick.tier === 'roadmap') return pick.index >= 0 && !!(flags[(off.roadmaps + pick.index) * 2] & SHOWN) && input.ids.roadmaps[pick.index] === pick.id;
    if (pick.tier === 'star') return pick.index >= 0 && !!(flags[(off.stars + pick.index) * 2] & SHOWN) && input.ids.stars[pick.index] === pick.id;
    if (pick.tier === 'artefact') return pick.index >= 0 && !!(flags[(off.artefacts + pick.index) * 2] & SHOWN) && input.ids.artefacts[pick.index] === pick.id;
    if (pick.tier === 'core') return !!(input.sun && input.disk && input.sun.id === pick.id);
    // A disk item while the frame's list has it (its group in the DOM).
    if (pick.tier === 'disk') { const D = input.diskItems; return !!D && pick.index >= 0 && pick.index < D.where.length && D.where[pick.index] > 0 && D.ids[pick.index] === pick.id; }
    if (pick.tier === 'name') return (input.names || []).some(h => h.takesPointer && h.id === pick.id && h.kind === pick.kind);
    if (pick.tier === 'link') return (input.links || []).some(l => l.id === pick.id);
    // A star is there while its key has a clock (its SVG group would still be in the DOM), faded or not.
    if (pick.tier === 'live') return !!(input.live && input.live.keys.has(pick.id));
    // The link card: present while a card is shown (its DOM's events feed the machine).
    if (pick.tier === 'card') return !!input.card;
    return false;
  }

  // ----- what an object is called, and its tooltip (graph.js 167-171, 1722, 1727, 1801, 1805, 1908, 1920, 826) -----
  // node: the universe's object; progress, progressLabel: as the renderer has them (graph-gl.js, progressOf,
  // progressLabelOf). normalize: name-styles.js's normalizeText.
  function progressDescription(progress, progressLabel) {
    if (typeof progressLabel === 'string' && progressLabel.trim()) return progressLabel.trim();
    const value = typeof progress === 'number' && Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : null;
    return value === null ? '' : Math.round(value) + '% of layers complete';
  }
  function labelOf(node, progress, progressLabel, normalize) {
    const name = normalize(node.label);
    if (node.level === 'constellation') { const desc = progressDescription(progress, progressLabel); return name + (node.unmapped ? '. Area without a roadmap' : '. Roadmap' + (desc ? ', ' + desc : '')); }
    if (node.level === 'star') { const desc = progressDescription(progress, progressLabel); return name + '. Layer' + (desc ? ', ' + desc : ''); }
    if (node.level === 'artefact') return name + '. Paper' + (progressLabel ? ', ' + progressLabel : '');
    return null;
  }
  function titleOf(node, progress, progressLabel, normalize) {
    const name = normalize(node.label);
    if (node.level === 'constellation') { const desc = progressDescription(progress, progressLabel); return name + (desc ? '\n' + desc : '') + '\nClick to open'; }
    if (node.level === 'star') { const desc = progressDescription(progress, progressLabel); return name + (desc ? '\n' + desc : '') + '\nClick to open its planets'; }
    if (node.level === 'artefact') return name + (progressLabel ? '\n' + progressLabel : '') + '\nClick to read about the paper';
    return null;
  }
  const SUN_TITLE = 'Mathlib: click to open its key definitions and theorems, each as far from the centre as the Mathlib needed to state and prove it. Click again to close.';
  const sunLabel = open => open ? 'Close the Mathlib disk' : 'Open the Mathlib disk';

  // A disk item's name to assistive technology (graph.js 1003): its title and what it is.
  const diskLabel = (d, normalize) => normalize(d.title) + (d.theorem ? '. Mathlib theorem' : '. Mathlib definition');

  window.TauGLPick = { tap, diskLabel, DISK_HIT, starDotR, roadmapPointR, TIERS_STICKY, at, adjust, TOUCH, present, TIERS, KIND, BAND, roadmapHitR, roadmapBeaconR, starHitR, progressDescription, labelOf, titleOf, SUN_TITLE, sunLabel };
})();
