/* The GL renderer's per-frame pass (DESIGN-V2.md D7; inventory part 3): what graph.js's collectScene decides for each
   frame about the marks, done again over arrays (D13), on the objects near the view only, and written as flags for the
   shaders. No DOM is read or written, and nothing is written onto the universe (D1).

   It decides which roadmaps, layers and papers are drawn (the cull) and which roadmaps are resolved (a disc with its
   layers, papers and figure in place of a beacon). Names and the name solver (step G2b) and hit radii (G2c) are to be
   added here, on the same lists. Pure: the scene's arrays (scene.js, layoutMarks) and the camera in, the flags and the
   lists out, so that it can be run without a GL context (the Node fixtures of design section 3). */
(function () {
  'use strict';
  // Flags in the state texture's first channel (context.js, stateTexture). Its second channel is the marks' highlight:
  // ACTIVE (1) on the mark of graph.activeId() (DESIGN-V2-G2C.md 4), written by graph-gl.js (markHighlight).
  // EDGE: a beacon (a roadmap not resolved) whose centre lies within reach of the canvas's edge, drawn as a quad (a point
  // whose centre is outside the viewport is dropped whole, so its visible part would be lost: program-roadmap.js).
  const SHOWN = 1, RESOLVED = 2, EDGE = 4;

  // pass: scene.marks.pass. view: { rect: graph.js's cullRect, the view and 15% of it each side, in map units; k: the
  // camera's scale; resolve: the threshold in px (graph.js, thresholds); inner: optional, { x0, y0, x1, y1 } in map units, the
  // canvas less the beacons' reach: a beacon whose centre is not strictly inside it is an edge beacon (EDGE) }. flags: the state texture's bytes, two per mark
  // (this pass writes the first of each). Returns the lists of what is drawn (indices into the scene's arrays) and
  // whether any flag changed, and the runs of instances worth drawing (runs). The lists and runs are the pass's own
  // arrays, emptied and filled again each frame (no garbage per frame): read them before the next run.
  function run(pass, view, flags) {
    const { x: rx, y: ry, w: rw, h: rh } = view.rect, k = view.k, x1 = rx + rw, y1 = ry + rh;
    // graph.js, collectScene: intersects(x, y, r)
    const meets = (x, y, r) => x + r > rx && x - r < x1 && y + r > ry && y - r < y1;
    const areas = pass.areas, roadmaps = pass.roadmaps, stars = pass.stars, artefacts = pass.artefacts, off = pass.offsets;
    const kept = pass.kept || (pass.kept = { lists: { areas: [], roadmaps: [], resolved: [], edge: [], stars: [], artefacts: [] }, runs: { roadmaps: [], quads: [], stars: [], artefacts: [], figures: [] } });
    const lists = kept.lists;
    Object.values(lists).forEach(list => { list.length = 0; });
    let changed = false;
    const set = (index, value) => { const at = index * 2; if (flags[at] !== value) { flags[at] = value; changed = true; } };
    const seen = pass.seen || (pass.seen = new Uint8Array(pass.total));
    seen.fill(0);
    // graph.js's resolved flag as debugState reads it: collectScene writes it onto each roadmap it culls in, and a roadmap
    // out of the cull keeps the value it had when last in (false if never): kept here per roadmap, for debugState only.
    const resolvedKept = pass.resolved || (pass.resolved = new Uint8Array(roadmaps.x.length));
    for (let g = 0; g < areas.x.length; g++) {
      // An area is considered while any of its roadmaps could be in view: its reach and a margin of 40 px.
      if (!meets(areas.x[g], areas.y[g], areas.reach[g] + 40 / k)) continue;
      lists.areas.push(g);
      for (let c = areas.first[g], end = c + areas.count[g]; c < end; c++) {
        if (!meets(roadmaps.x[c], roadmaps.y[c], roadmaps.r[c] + 40 / k)) continue;
        const resolved = roadmaps.r[c] * k >= view.resolve && !roadmaps.unmapped[c];
        lists.roadmaps.push(c); seen[off.roadmaps + c] = SHOWN | (resolved ? RESOLVED : 0); resolvedKept[c] = resolved ? 1 : 0;
        if (!resolved) {
          const n = view.inner, x = roadmaps.x[c], y = roadmaps.y[c];
          if (n && !(x > n.x0 && x < n.x1 && y > n.y0 && y < n.y1)) { lists.edge.push(c); seen[off.roadmaps + c] |= EDGE; }
          continue;
        }
        lists.resolved.push(c);
        for (let a = roadmaps.artFirst[c], last = a + roadmaps.artCount[c]; a < last; a++) if (meets(artefacts.x[a], artefacts.y[a], 20 / k)) { lists.artefacts.push(a); seen[off.artefacts + a] = SHOWN; }
        for (let s = roadmaps.starFirst[c], last = s + roadmaps.starCount[c]; s < last; s++) if (meets(stars.x[s], stars.y[s], stars.room[s] + 30 / k)) { lists.stars.push(s); seen[off.stars + s] = SHOWN; }
      }
    }
    for (let i = 0; i < pass.total; i++) set(i, seen[i]);
    return { lists, changed, runs: runsOf(pass, lists, kept.runs) };
  }

  // The instances a frame draws, as runs in each mark's packed order (flat: first, count, first, count, ...), neighbours
  // merged: the roadmaps in view, and those of them drawn as quads (resolved discs, edge beacons: quads); the layers, papers and figure lines of the resolved ones (their own flags still decide
  // each layer and paper). A software rasteriser runs the vertex shader for every instance drawn, shown or not: so only
  // these are drawn. out: the arrays to fill (emptied first).
  function runsOf(pass, lists, out) {
    const r = pass.roadmaps;
    Object.values(out).forEach(list => { list.length = 0; });
    const add = (list, first, count) => {
      if (!(count > 0)) return;
      const n = list.length;
      if (n && list[n - 2] + list[n - 1] === first) list[n - 1] += count; else list.push(first, count);
    };
    const seen = pass.seen, base = pass.offsets.roadmaps;
    lists.roadmaps.forEach(c => { add(out.roadmaps, c, 1); if (seen[base + c] & (RESOLVED | EDGE)) add(out.quads, c, 1); });
    lists.resolved.forEach(c => {
      add(out.stars, r.starFirst[c], r.starCount[c]); add(out.artefacts, r.artFirst[c], r.artCount[c]);
      if (r.figFirst) add(out.figures, r.figFirst[c], r.figCount[c]);
    });
    return out;
  }

  // Runs (flat: first, count, ...) cut at an instance: those up to and including it, and those after (DESIGN-V2-G2C.md
  // 4: a highlight ring is drawn between them, as in SVG it belongs to its mark's group).
  function split(runs, index) {
    const before = [], after = [];
    for (let i = 0; i < runs.length; i += 2) {
      const first = runs[i], count = runs[i + 1], end = first + count;
      if (end <= index) before.push(first, count);
      else if (first > index) after.push(first, count);
      else { before.push(first, index + 1 - first); if (end > index + 1) after.push(index + 1, end - index - 1); }
    }
    return [before, after];
  }

  window.TauGLPass = { run, split, SHOWN, RESOLVED, EDGE, ACTIVE: 1 };
})();
