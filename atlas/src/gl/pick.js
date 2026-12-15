/* The GL renderer's picking (DESIGN-V2-G2C.md 2; DESIGN-V2.md D10): what a pointer at a point of the box acts on, as the
   SVG renderer's DOM finds it, worked out on the CPU from the last drawn frame (its camera, its visible lists, its
   names). Pure: no DOM, no GL, so that the Node fixtures run it (atlas/tests/gl-pick.test.mjs).

   Tiers are tested top to bottom in D10's order; within a tier the object drawn last wins (its list scanned from the
   end), not the nearest. The hit shapes are graph.js's (copied, D13), with the stroke band of an unstroked
   `pointer-events: all` element (1.2): half a user unit round each hit circle and name rect.

   Also here: what each object is called (aria-label) and its tooltip (its mark's <title>), as graph.js writes them, for
   the stops (stops.js) and the tooltip (tooltip.js). */
(function () {
  'use strict';
  // The pass's flag for a roadmap drawn resolved (pass.js): its beacon is then not drawn.
  const RESOLVED = 2, SHOWN = 1;
  // The stroke band (1.2): Blink's hit test for pointer-events: all counts an unpainted stroke's area, and an element
  // with no stroke-width has the initial 1 in its own user units: half a unit round the hit's edge. Measured on the SVG
  // page in G2c step 2 (validate_gl_browser.py, picking: the boundary's radius against hitR and hitR + .5).
  const BAND = .5;
  const TIERS = ['card', 'name', 'live', 'artefact', 'planet', 'star', 'link', 'roadmap', 'core', 'disk'];
  const KIND = { roadmap: 'constellation', star: 'star', artefact: 'artefact', core: 'core' };

  // graph.js's formulas (roadmapHitR, roadmapBeaconR, renderStars' hitR), on numbers: k the camera's scale (not the box's
  // fit: under 160 px the viewBox scales map units and these alike).
  const roadmapHitR = (r, spacing, resolved, k, coarse) => Math.min(resolved ? r * 1.08 : Math.max(r, (coarse ? 14 : 11) / k), Math.max(r * .6, (spacing || r * 4) * .48));
  const roadmapBeaconR = (r, unmapped, resolved, k) => resolved ? 0 : unmapped ? Math.max(2.4 / k, Math.min(r, 3 / k)) : Math.max(2.4 / k, Math.min(r * .9, (2.4 + Math.min(2.4, r * k * .1)) / k));
  const starHitR = (r, nearest, k, coarse) => Math.min(Math.max(r * 1.8, (coarse ? 14 : 10) / k), Math.max(r * 1.2, (nearest || r * 6) * .48));

  // input (graph-gl.js, pickInput, one per drawn frame):
  //   camera { x, y, k }, fit { fit, x, y }, box [width, height] (CSS px), coarse, lists { roadmaps, stars, artefacts }
  //   (indices, the frame's), flags (the state texture's bytes, two per mark), offsets (pass.offsets), roadmaps { x, y, r,
  //   unmapped, spacing }, stars { x, y, r, nearest, progress (1 with progress) }, artefacts { x, y }, ids { roadmaps,
  //   stars, artefacts }, sun { id, x, y, r } or null, disk (bool), names (nameHits: boxes in box px), test (checks only:
  //   { radius, band, firstWins, order }).
  // Returns { id, kind, tier, index } (index: into the tier's arrays; -1 for names and the sun) or null.
  function at(input, x, y) {
    const [width, height] = input.box;
    if (!(x >= 0 && y >= 0 && x < width && y < height)) return null;
    const t = input.camera, fit = input.fit, test = input.test || {};
    const mx = ((x - fit.x) / fit.fit - t.x) / t.k, my = ((y - fit.y) / fit.fit - t.y) / t.k;
    // test.order (a control): the tiers named first, in the order given there.
    const tiers = test.order ? test.order.concat(TIERS.filter(n => !test.order.includes(n))) : TIERS;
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
    star(input, mx, my, x, y, test) {
      const s = input.stars, k = input.camera.k, kf = k * input.fit.fit, g = grow(test), b = band(test);
      const i = scan(input.lists.stars, test, j => {
        const r = s.r[j], w = s.progress[j] ? 1 : 1.3;
        return Math.hypot(s.x[j] - mx, s.y[j] - my) <= Math.max(starHitR(r, s.nearest[j], k, input.coarse) * g + b, r * g + w / (2 * kf));
      });
      return i < 0 ? null : { id: input.ids.stars[i], kind: 'star', tier: 'star', index: i };
    },
    roadmap(input, mx, my, x, y, test) {
      const m = input.roadmaps, k = input.camera.k, flags = input.flags, base = input.offsets.roadmaps, g = grow(test), b = band(test);
      const i = scan(input.lists.roadmaps, test, j => {
        const resolved = !!(flags[(base + j) * 2] & RESOLVED), r = m.r[j], unmapped = !!m.unmapped[j];
        const beacon = resolved ? 0 : roadmapBeaconR(r, unmapped, false, k) * g + (unmapped ? 1 : 1.1) / k / 2;
        return Math.hypot(m.x[j] - mx, m.y[j] - my) <= Math.max(roadmapHitR(r, m.spacing[j], resolved, k, input.coarse) * g + b, beacon);
      });
      return i < 0 ? null : { id: input.ids.roadmaps[i], kind: 'constellation', tier: 'roadmap', index: i };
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
  // the square. Measured on the SVG page (phone, 1370 taps on a grid at the overview and a roadmap, G2c): the rule holds
  // for marks; names (an area's, a field's) never drew a tap, so they are not candidates here.
  const TOUCH = 20;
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
    const a = input.artefacts, la = input.lists.artefacts, ar = (input.coarse ? 14 : 10) * f;
    for (let j = la.length - 1; j >= 0; j--) { const i = la[j]; circle('artefact', i, a.x[i], a.y[i], ar); }
    const s = input.stars, ls = input.lists.stars;
    for (let j = ls.length - 1; j >= 0; j--) { const i = ls[j]; circle('star', i, s.x[i], s.y[i], starHitR(s.r[i], s.nearest[i], k, input.coarse) * k * f); }
    const m = input.roadmaps, lr = input.lists.roadmaps, flags = input.flags, base = input.offsets.roadmaps;
    for (let j = lr.length - 1; j >= 0; j--) {
      const i = lr[j], resolved = !!(flags[(base + i) * 2] & RESOLVED), r = m.r[i];
      circle('roadmap', i, m.x[i], m.y[i], Math.max(roadmapHitR(r, m.spacing[i], resolved, k, input.coarse), resolved ? 0 : roadmapBeaconR(r, !!m.unmapped[i], false, k)) * k * f);
    }
    const sun = input.sun;
    if (sun && input.disk) circle('core', -1, sun.x, sun.y, sun.r * 2.1 * k * f);
    if (bestTier === null) return null;
    const ids = bestTier === 'roadmap' ? input.ids.roadmaps : bestTier === 'star' ? input.ids.stars : bestTier === 'artefact' ? input.ids.artefacts : null;
    return { hit: { id: ids ? ids[bestIndex] : sun.id, kind: KIND[bestTier], tier: bestTier, index: bestIndex }, x: bestX, y: bestY };
  }

  // Whether a pick's object is still in the frame described by input (the hover machine's removal rule, 3.1): a mark
  // of the frame's lists (its flag shown), a name that takes the pointer, the sun while there is a disk.
  function present(input, pick) {
    if (!pick || !input) return false;
    const off = input.offsets, flags = input.flags;
    if (pick.tier === 'roadmap') return pick.index >= 0 && !!(flags[(off.roadmaps + pick.index) * 2] & SHOWN) && input.ids.roadmaps[pick.index] === pick.id;
    if (pick.tier === 'star') return pick.index >= 0 && !!(flags[(off.stars + pick.index) * 2] & SHOWN) && input.ids.stars[pick.index] === pick.id;
    if (pick.tier === 'artefact') return pick.index >= 0 && !!(flags[(off.artefacts + pick.index) * 2] & SHOWN) && input.ids.artefacts[pick.index] === pick.id;
    if (pick.tier === 'core') return !!(input.sun && input.disk && input.sun.id === pick.id);
    if (pick.tier === 'name') return (input.names || []).some(h => h.takesPointer && h.id === pick.id && h.kind === pick.kind);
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

  window.TauGLPick = { at, adjust, TOUCH, present, TIERS, KIND, BAND, roadmapHitR, roadmapBeaconR, starHitR, progressDescription, labelOf, titleOf, SUN_TITLE, sunLabel };
})();
