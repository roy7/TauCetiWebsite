/* The Mathlib disk's state for the GL renderer (DESIGN-V2-G4.md 1, 2): its group's scale and opacity as they move
   (graph.js, setDisk: a d3 transition of the group's transform and opacity, easeCubicOut), the sector rules' inner end
   (graph.js: its own transition, d3's default easeCubic), the items drawn in a frame (graph.js, collectDisk) and the
   rings round the active and selected items (graph.js, paintDiskItems). Pure: numbers in, numbers out, no DOM, so that
   the Node tests replay it (gl-disk.test.mjs). */
(function () {
  'use strict';
  const DISK_PEEK = .42, DISK_TIMES = { peek: 250, open: 450, closed: 350 };
  // d3's easeCubicOut and easeCubic (easeCubicInOut), copied (D13).
  const cubicOut = t => --t * t * t + 1;
  const cubicInOut = t => ((t *= 2) <= 1 ? t * t * t : (t -= 2) * t * t + 2) / 2;
  // A state's resting look: scale and opacity of the group (graph.js, setDisk).
  const look = state => ({ s: state === 'open' ? 1 : state === 'peek' ? DISK_PEEK : 0, o: state === 'peek' ? .75 : 1 });

  // A tween of the group from what was drawn last (from: { s, o }) to the state's look, from start, for its time; none
  // (null) when still (reduced motion, restoreState, a selection opening it at once).
  function tween(from, state, start, still) {
    if (still) return null;
    return { from: { s: from.s, o: from.o }, to: look(state), start, duration: DISK_TIMES[state] };
  }
  // The group's look at time now: { s, o, done } (done: the tween has reached its end, or there is none).
  function at(state, tw, now, out) {
    out = out || {};
    if (!tw) { const l = look(state); out.s = l.s; out.o = l.o; out.done = true; return out; }
    const t = Math.min(1, Math.max(0, (now - tw.start) / tw.duration)), e = cubicOut(t);
    // An animation ends exactly at its look (graph.js's finish writes it).
    if (t >= 1) { out.s = tw.to.s; out.o = tw.to.o; out.done = true; return out; }
    out.s = tw.from.s + (tw.to.s - tw.from.s) * e; out.o = tw.from.o + (tw.to.o - tw.from.o) * e; out.done = false;
    return out;
  }
  // The sector rules' inner end at now: settled, or along its tween (d3's default easing).
  function ruleAt(settled, tw, now) {
    if (!tw) return settled;
    const t = Math.min(1, Math.max(0, (now - tw.start) / tw.duration));
    return tw.from + (tw.to - tw.from) * cubicInOut(t);
  }

  // The items drawn (graph.js, collectDisk), in the disk's order, into out (an Int32Array of the items' count at least):
  // nothing while closed; the landmarks, every item once the open disk overfills the chart (fine), and the item
  // highlighted, whose centre at the target scale (open 1, peek .42; not the scale drawn mid-animation) lies within the
  // view grown by 12 px. disk: scene.js packDisk; view: { state, k, rect (map units: the cull, graph.js's cullRect),
  // width, height, active (an item index or -1) }. Returns { count, fine, scale }.
  function list(disk, view, out) {
    const result = { count: 0, fine: false, scale: 0 };
    if (!disk || !view.state || view.state === 'closed') return result;
    const open = view.state === 'open', scale = open ? 1 : DISK_PEEK, k = view.k, r = view.rect, m = 12 / k;
    const fine = open && disk.outer * k >= Math.min(view.width, view.height) * 1.05;
    const x0 = r.x, x1 = r.x + r.w, y0 = r.y, y1 = r.y + r.h, X = disk.x, Y = disk.y, T = disk.tier, active = view.active;
    let n = 0;
    for (let i = 0; i < disk.n; i++) {
      if (!(T[i] === 1 || fine || i === active)) continue;
      const x = X[i] * scale, y = Y[i] * scale;
      if (x + m > x0 && x - m < x1 && y + m > y0 && y - m < y1) out[n++] = i;
    }
    result.count = n; result.fine = fine; result.scale = scale;
    return result;
  }
  // A drawn item's core width (graph.js, diskCoreWidth): its base, grown (diskGrow) and 1.25 times while highlighted.
  const grow = (k, diskK) => Math.max(1, Math.min(2.2, Math.sqrt(k / diskK)));
  // The rings of a frame: the active and the selected item while drawn, each after its own item (its place in the list),
  // in the list's order: [{ at (list position), item }], at most two.
  function rings(listed, count, active, selected) {
    const out = [];
    if (active < 0 && selected < 0) return out;
    for (let p = 0; p < count && out.length < 2; p++) { const i = listed[p]; if (i === active || i === selected) out.push({ at: p, item: i }); }
    return out;
  }

  // The disk's names' fade in (graph-gl.js, diskNameFade): their opacity NAME_FADE_MS after the opening's end (start),
  // linear from 0 to 1; 1 with no fade (start null).
  const NAME_FADE_MS = 180;
  const nameFade = (start, now) => start == null ? 1 : Math.min(1, Math.max(0, (now - start) / NAME_FADE_MS));

  // A Lean name as a map label (graph.js, leanLabel), copied: verbatim, its last components, as many as say what it is.
  const leanLabel = name => {
    const parts = String(name).split('.');
    let label = parts.pop();
    while (parts.length && label.length < 14) label = parts.pop() + '.' + label;
    return label.length > 34 ? '…' + label.slice(-33) : label;
  };

  window.TauGLDisk = { leanLabel,  DISK_PEEK, DISK_TIMES, look, tween, at, ruleAt, list, grow, rings, cubicOut, cubicInOut, NAME_FADE_MS, nameFade };
})();
