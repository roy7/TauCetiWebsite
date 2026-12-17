/* The GL renderer's scene (DESIGN-V2.md D3, D7, D8): the universe packed once, on setUniverse, into typed arrays that
   the programs upload as they are. Nothing here runs in a camera frame, and nothing is written onto the universe's
   objects (D1): what the renderer needs to remember lives in these arrays and the tables beside them.
   Step G1 packs the background: the field (its stars, the distance rings and the sector rules), the sun, on the
   sector map each area's tint, outline and dust, and the landed pull requests' clouds (packLanded, again whenever the
   landed counts change). Step G2a packs the roadmaps' marks: their layout for the per-frame pass (layoutMarks), their
   instances (packMarks, again whenever progress changes) and the strokes of routes and figures (packStrokes). */
(function () {
  'use strict';
  const { high, low } = window.TauGL;
  const ACCENT = '#dfc186', NO_PROGRESS = '#6f7f8c', NOT_STARTED = '#6e747b', DUST = '#8ea1b6', FIELD_STAR = '#c7d3df', TINT = '#9db3c9';

  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

  // graph.js's progress colours, copied (D13).
  function progressValue(value) { return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null; }
  function progressColor(value) {
    const progress = progressValue(value);
    if (progress === null) return null;
    if (progress === 0) return NOT_STARTED;
    const stops = [[143, 46, 38], [232, 150, 120], [247, 243, 233]];
    const index = progress <= 50 ? 0 : 1, fraction = progress <= 50 ? progress / 50 : (progress - 50) / 50;
    return '#' + stops[index].map((channel, i) => Math.round(channel + (stops[index + 1][i] - channel) * fraction).toString(16).padStart(2, '0')).join('');
  }

  // ----- the field's stars (graph.js, drawField): 64 discs of a map-space radius, placed by the same formula -----
  // Per instance: position (high x, high y, low x, low y), radius in map units, colour premultiplied by its opacity.
  const FIELD_LAYOUT = [['a_pos', 4], ['a_radius', 1], ['a_color', 4]];
  function packField(bounds) {
    const out = new Float32Array(64 * 9), colour = rgb(FIELD_STAR);
    for (let index = 0; index < 64; index++) {
      const x = bounds.x + (((index * 619 + 89) % 2017) / 2017) * bounds.w, y = bounds.y + (((index * 383 + 53) % 1877) / 1877) * bounds.h;
      const r = index % 23 === 0 ? 1.4 : index % 7 === 0 ? .9 : .5, opacity = index % 11 === 0 ? .4 : index % 3 === 0 ? .22 : .12;
      out.set([high(x), high(y), low(x), low(y), r, colour[0] * opacity, colour[1] * opacity, colour[2] * opacity, opacity], index * 9);
    }
    return out;
  }

  // ----- the polar marks: everything on the sector map that is a circle round Mathlib or a ray from it -----
  // Distance rings, sector rules, and each area's wedge (its tint and its outline) are drawn by one program (polar.js)
  // that computes each pixel's distance to the exact circle or ray from the camera's place in polar form, so that a 1 px
  // line stays where it belongs at zone 10 and scale 900. The triangles below only bound where those pixels can be:
  // bands round arcs (polygons, pushed out at draw time by a few pixels plus the chord's sagitta at that scale) and
  // quads round rays. Per vertex:
  //   a_pos    the vertex's base point on the arc or ray (high x, high y, low x, low y), map units
  //   a_off    (radial factor, tangential factor, sagitta in map units, 0): where the vertex is pushed at draw time
  //   a_radii  (r0 high, r0 low, r1 high, r1 low): a ring's radius in r0; a wedge's inner and outer radius; a rule's outer end in r1
  //   a_angles (a0 high, a0 low, a1 high, a1 low): a rule's angle in a0; a wedge's first and last angle
  //   a_info   (kind, piece, galaxy index, alpha): kind 0 ring, 1 rule, 2 tint, 3 outline; an outline's piece 0 inner arc,
  //            1 outer arc, 2 first ray, 3 last ray; a ring's or rule's own alpha (an area's come from its table)
  const POLAR_LAYOUT = [['a_pos', 4], ['a_off', 4], ['a_radii', 4], ['a_angles', 4], ['a_info', 4]];
  const POLAR_FLOATS = 20, RING_SEGMENTS = 256, ARC_STEP = Math.PI * 2 / 512;

  function polarWriter() {
    const values = [];
    const vertex = (x, y, radial, tangential, sag, radii, angles, info) => values.push(high(x), high(y), low(x), low(y), radial, tangential, sag, 0, ...radii, ...angles, ...info);
    const split = value => [high(value), low(value)];
    return {
      values, split, vertex,
      count: () => values.length / POLAR_FLOATS,
      // A band round the arc of radius r from angle a0 to a1 (a whole circle when closed), as triangles; open arcs reach
      // a few pixels past their ends (tangential factor at the first and last column).
      arc(r, a0, a1, closed, segments, radii, angles, info) {
        const n = segments || Math.max(2, Math.ceil((a1 - a0) / ARC_STEP)), sag = r * (1 - Math.cos((a1 - a0) / n / 2));
        const at = j => { const a = a0 + (a1 - a0) * j / n, c = Math.cos(a), s = Math.sin(a), t = closed ? 0 : j === 0 ? -1 : j === n ? 1 : 0; return [c * r, s * r, t]; };
        for (let j = 0; j < n; j++) {
          const [x0, y0, t0] = at(j), [x1, y1, t1] = at(j + 1);
          const inner0 = [x0, y0, -1, t0, 0], outer0 = [x0, y0, 1, t0, sag], inner1 = [x1, y1, -1, t1, 0], outer1 = [x1, y1, 1, t1, sag];
          [inner0, outer0, outer1, inner0, outer1, inner1].forEach(v => vertex(v[0], v[1], v[2], v[3], v[4], radii, angles, info));
        }
      },
      // A quad round the ray at angle a from radius r0 to r1, reaching a few pixels past its ends and to either side.
      ray(a, r0, r1, radii, angles, info) {
        const c = Math.cos(a), s = Math.sin(a), corner = (r, radial, tangential) => [c * r, s * r, radial, tangential];
        const v = [corner(r0, -1, -1), corner(r1, 1, -1), corner(r1, 1, 1), corner(r0, -1, -1), corner(r1, 1, 1), corner(r0, -1, 1)];
        v.forEach(([x, y, radial, tangential]) => vertex(x, y, radial, tangential, 0, radii, angles, info));
      },
      // A wedge's area from a0 to a1 between r0 and r1, as a strip of quads (the outer arc's chords pushed out at draw time).
      wedge(r0, r1, a0, a1, radii, angles, info) {
        const n = Math.max(2, Math.ceil((a1 - a0) / ARC_STEP)), sag = r1 * (1 - Math.cos((a1 - a0) / n / 2));
        const at = (j, r, radial) => { const a = a0 + (a1 - a0) * j / n; return [Math.cos(a) * r, Math.sin(a) * r, radial, j === 0 ? -1 : j === n ? 1 : 0, radial > 0 ? sag : 0]; };
        for (let j = 0; j < n; j++) {
          const i0 = at(j, r0, -1), o0 = at(j, r1, 1), i1 = at(j + 1, r0, -1), o1 = at(j + 1, r1, 1);
          [i0, o0, o1, i0, o1, i1].forEach(v => vertex(v[0], v[1], v[2], v[3], v[4], radii, angles, info));
        }
      }
    };
  }

  // The sector map's areas, in the universe's order: those drawn as wedges (graph.js draws a path for an area with an
  // outline and an ellipse for any other; the ellipses belong to the other layouts, which step G1a does not draw).
  const wedgesOf = universe => (universe.galaxies || []).filter(g => g.outline && g.sector && [g.t0, g.r1, g.b0, g.b1].every(Number.isFinite));

  function packPolar(universe) {
    const w = polarWriter(), split = w.split, guides = universe.guides, ranges = {};
    // The field's guides (graph.js, drawField): rings, then rules, in that order, before the areas (the galaxy layer).
    const start = w.count();
    if (guides) {
      guides.rings.forEach(ring => w.arc(ring.radius, 0, Math.PI * 2, true, RING_SEGMENTS, [...split(ring.radius), 0, 0], [0, 0, 0, 0], [0, 0, 0, ring.distance % 2 ? .05 : .1]));
      // A rule's inner end moves out to the open disk's rim (setDisk): its quad spans from the guides' own inner end,
      // and the shader cuts it where the inner end is now (a uniform).
      guides.rules.forEach(rule => w.ray(rule.angle, guides.inner, guides.outer, [0, 0, ...split(guides.outer)], [...split(rule.angle), 0, 0], [1, 0, 0, rule.major ? .16 : .06]));
    }
    ranges.guides = [start, w.count() - start];
    const galaxies = wedgesOf(universe);
    const shape = g => ({ radii: [...split(g.t0), ...split(g.r1)], angles: [...split(g.b0), ...split(g.b1)] });
    let first = w.count();
    galaxies.forEach((g, index) => { const { radii, angles } = shape(g); w.wedge(g.t0, g.r1, g.b0, g.b1, radii, angles, [2, 0, index, 0]); });
    ranges.tints = [first, w.count() - first];
    first = w.count();
    galaxies.forEach((g, index) => {
      const { radii, angles } = shape(g);
      w.arc(g.t0, g.b0, g.b1, false, 0, radii, angles, [3, 0, index, 0]);
      w.arc(g.r1, g.b0, g.b1, false, 0, radii, angles, [3, 1, index, 0]);
      w.ray(g.b0, g.t0, g.r1, radii, angles, [3, 2, index, 0]);
      w.ray(g.b1, g.t0, g.r1, radii, angles, [3, 3, index, 0]);
    });
    ranges.outlines = [first, w.count() - first];
    // The Mathlib disk (graph.js, drawDisk; DESIGN-V2-G4.md rows 2, 3): its base, a filled circle (kind 4, its alpha
    // .045), then a rule between neighbouring areas (kind 5, .14 between categories, else .06). Both are drawn at the
    // disk's scale and opacity of the frame (uniforms): radii, and the base points, times the scale.
    first = w.count();
    const disk = universe.disk;
    if (disk && universe.core) {
      const R = disk.outer, n = RING_SEGMENTS * 2, radii = [0, 0, ...split(R)], sag = R * (1 - Math.cos(Math.PI / n));
      // A fan of triangles from the centre (which no margin moves) to the outer circle's chords, pushed out by a margin
      // and the chords' sagitta at draw time.
      for (let j = 0; j < n; j++) {
        const a0 = Math.PI * 2 * j / n, a1 = Math.PI * 2 * (j + 1) / n, info = [4, 0, 0, .045];
        w.vertex(0, 0, 0, 0, 0, radii, [0, 0, 0, 0], info);
        w.vertex(Math.cos(a0) * R, Math.sin(a0) * R, 1, 0, sag, radii, [0, 0, 0, 0], info);
        w.vertex(Math.cos(a1) * R, Math.sin(a1) * R, 1, 0, sag, radii, [0, 0, 0, 0], info);
      }
      diskRules(disk).forEach(rule => w.ray(rule.angle, disk.inner, disk.outer, [...split(disk.inner), ...split(disk.outer)], [...split(rule.angle), 0, 0], [5, 0, 0, rule.major ? .14 : .06]));
    }
    ranges.disk = [first, w.count() - first];
    return { data: new Float32Array(w.values), ranges, galaxies, ruleInner: guides ? guides.inner : 0 };
  }

  // ----- the areas' dust (graph.js, drawGalaxies) -----
  // A sector's dust is specks of a fixed size on screen: for each brightness class one path of all its points (far)
  // and one of every third of them (near). Each point is written as the SVG renderer writes it (toFixed(1)), so the
  // specks lie on the same points. Per instance: position, class, the area's key (the dust pass's table key).
  // The key is held in 8 bits (the dust pass's texture): areas go in groups of DUST_GROUP, each drawn on its own, the
  // key being the area's place in its group + 1. groups: each group's first area and its specks' first point and
  // count in far and in near.
  const DUST_LAYOUT = [['a_pos', 4], ['a_class', 1], ['a_galaxy', 1]], DUST_GROUP = 255;
  function packDust(galaxies) {
    const far = [], near = [], groups = [], row = 6;
    galaxies.forEach((g, index) => {
      if (index % DUST_GROUP === 0) {
        if (groups.length) { const last = groups[groups.length - 1]; last.far[1] = far.length / row - last.far[0]; last.near[1] = near.length / row - last.near[0]; }
        groups.push({ base: index, far: [far.length / row, 0], near: [near.length / row, 0] });
      }
      [0, 1, 2].forEach(cls => {
        const points = (g.dust || []).filter(p => p.cls === cls);
        points.forEach((p, i) => {
          const x = +p.x.toFixed(1), y = +p.y.toFixed(1), values = [high(x), high(y), low(x), low(y), cls, index % DUST_GROUP + 1];
          far.push(...values);
          if (i % 3 === 0) near.push(...values);
        });
      });
    });
    if (groups.length) { const last = groups[groups.length - 1]; last.far[1] = far.length / row - last.far[0]; last.near[1] = near.length / row - last.near[0]; }
    return { far: new Float32Array(far), near: new Float32Array(near), groups };
  }

  // Each area's colours (graph.js, paintDust): the dust takes the area's progress colour, or DUST without progress, at a
  // base opacity that grows with progress. progressOf(node) is the renderer's own record of progress (setProgress).
  // Row 0: dust colour and base opacity; row 1: the tint's and outline's opacity for what is highlighted (graph.js,
  // paintGalaxies): .04 and .55 for the area highlighted, .4 for the outline of each area of a field highlighted.
  function galaxyTable(galaxies, progressOf, active, activeNode) {
    const n = Math.max(1, galaxies.length), table = new Float32Array(n * 2 * 4);
    const activeField = activeNode && activeNode.level === 'field' ? new Set(activeNode.galaxyIds) : null;
    galaxies.forEach((g, index) => {
      const value = progressValue(progressOf(g)), lit = value !== null, colour = rgb(lit ? progressColor(value) || NO_PROGRESS : DUST);
      table.set([...colour, lit ? .4 + .45 * (value / 100) : .34], index * 4);
      table.set([active === g.id ? .04 : .014, active === g.id ? .55 : activeField && activeField.has(g.id) ? .4 : 0, 0, 0], (n + index) * 4);
    });
    return { data: table, width: n };
  }

  // ----- the landed pull requests' clouds (graph.js, drawLanded; inventory 1.15) -----
  // graph.js's generator and cloud, copied (D13): the same seeds give the same points, drawn in the same order (a lump,
  // two gaussians of four draws, a star inside 1.08 r of the roadmap drawn again at most 8 times), then its brightness.
  const LANDED_AREA = 120;
  const nameHash = text => Array.from(String(text)).reduce((seed, character) => ((seed * 31 + character.charCodeAt(0)) >>> 0), 7);
  const seededRandom = seed => () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gaussian = random => (random() + random() + random() + random() - 2) * Math.sqrt(3);
  function cloudShape(node, count) {
    const random = seededRandom(nameHash(node.id + '#cloud'));
    const reach = Math.sqrt(node.r * node.r + LANDED_AREA * Math.max(count, 4) / Math.PI) - node.r * .92;
    const number = 3 + Math.floor(random() * 3), first = random() * Math.PI * 2;
    const lumps = Array.from({ length: number }, (_, index) => {
      const angle = first + (index + (random() - .5) * .8) * 2 * Math.PI / number, distance = node.r + reach * (.15 + random() * .5);
      return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance, weight: .4 + random(),
               spread: reach * (.28 + random() * .22), stretch: 1 + random() * 1.4, turn: random() * Math.PI };
    });
    return { lumps, total: lumps.reduce((sum, lump) => sum + lump.weight, 0) };
  }
  function cloudStar(node, shape, random, rim) {
    for (let attempt = 0; ; attempt++) {
      let pick = random() * shape.total, lump = shape.lumps[shape.lumps.length - 1];
      for (const each of shape.lumps) if ((pick -= each.weight) <= 0) { lump = each; break; }
      let u = gaussian(random), v = gaussian(random);
      if (rim) { const length = Math.hypot(u, v) || 1, out = 1.5 + random() * .8; u = u / length * out; v = v / length * out; }
      const along = u * lump.spread * Math.sqrt(lump.stretch), across = v * lump.spread / Math.sqrt(lump.stretch);
      const x = node.x + lump.x + along * Math.cos(lump.turn) - across * Math.sin(lump.turn);
      const y = node.y + lump.y + along * Math.sin(lump.turn) + across * Math.cos(lump.turn);
      if (attempt >= 8 || Math.hypot(x - node.x, y - node.y) > node.r * 1.08) return [x, y];
    }
  }
  // Every cloud's specks, for owners (roadmap id → count, the renderer's landedOwnerCounts): per speck its position, as
  // the SVG renderer writes it (toFixed(1)), and its path: 0 the glow (a bright star again), 1 bright, 2 medium, 3 faint
  // (shine under .1, under .55, else).
  const LANDED_LAYOUT = [['a_pos', 4], ['a_class', 1]];
  function packLanded(universe, owners) {
    const out = [], byId = universe.byId;
    owners.forEach((count, id) => {
      const node = byId.get(id);
      if (!node || !(count > 0)) return;
      const shape = cloudShape(node, count), random = seededRandom(nameHash(node.id + '#stars'));
      for (let index = 0; index < count; index++) {
        const [x0, y0] = cloudStar(node, shape, random, false), shine = random(), x = +x0.toFixed(1), y = +y0.toFixed(1);
        const place = [high(x), high(y), low(x), low(y)];
        if (shine < .1) out.push(...place, 0, ...place, 1);
        else out.push(...place, shine < .55 ? 2 : 3);
      }
    });
    return new Float32Array(out);
  }

  // ----- the sun (graph.js, drawCore; inventory 1.10) -----
  // Its place and radius, and its 90 granules from graph.js's seed, as the SVG renderer writes them (centre and radius
  // toFixed(2) map units, opacity toFixed(3)), in units of the sun's radius: (x, y, radius, opacity) each. null without
  // a core (the areas layout).
  function packSun(core) {
    if (!core || ![core.x, core.y, core.r].every(Number.isFinite)) return null;
    const r = core.r, granules = new Float32Array(90 * 4);
    let seed = 20260921;
    const next = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 90; i++) {
      const angle = next() * 2 * Math.PI, reach = Math.sqrt(next()) * r * .9;
      const x = +(Math.cos(angle) * reach).toFixed(2), y = +(Math.sin(angle) * reach).toFixed(2), radius = +(r * (.025 + .035 * next())).toFixed(2), opacity = +(.08 + .1 * next()).toFixed(3);
      granules.set([x / r, y / r, radius / r, opacity], i * 4);
    }
    return { id: core.id, x: core.x, y: core.y, r, granules };
  }

  // ----- the roadmaps' marks (step G2a; inventory 1.16-1.18, 1.22, 1.24) -----
  // The objects in the order graph.js's collectScene meets them, which is the order the SVG layers draw them in: the areas
  // in the universe's order, each area's roadmaps in its order, each roadmap's papers and layers in theirs. Every mark
  // has an index in the renderer's state texture (context.js, stateTexture): roadmaps from 0, then layers, then papers.
  // For the per-frame pass (pass.js), in doubles: each area's place and reach and its roadmaps' range; each roadmap's
  // place, radius, whether it is unmapped, its spacing (0 where none: picking's fallbacks apply, pick.js) and its layers'
  // and papers' ranges; each layer's place, room, radius and nearest neighbour (0 where none); each paper's place. A roadmap listed by two areas, or without a place, is left out (graph.js draws it from the first area).
  function layoutMarks(universe) {
    const byId = universe.byId, seen = new Set(), roadmaps = [], stars = [], artefacts = [], areas = [];
    const placed = o => o && [o.x, o.y].every(Number.isFinite);
    (universe.galaxies || []).forEach(g => {
      const first = roadmaps.length;
      (g.constellationIds || []).forEach(id => {
        const c = byId.get(id);
        if (!placed(c) || !Number.isFinite(c.r) || seen.has(c)) return;
        seen.add(c);
        const starFirst = stars.length, artFirst = artefacts.length;
        (c.artefactIds || []).forEach(a => { const node = byId.get(a); if (placed(node)) artefacts.push(node); });
        (c.starIds || []).forEach(s => { const node = byId.get(s); if (placed(node) && Number.isFinite(node.r)) stars.push(node); });
        roadmaps.push({ node: c, starFirst, starCount: stars.length - starFirst, artFirst, artCount: artefacts.length - artFirst });
      });
      areas.push({ node: g, first, count: roadmaps.length - first });
    });
    const R = roadmaps.length, S = stars.length, A = artefacts.length, G = areas.length;
    const pass = {
      areas: { x: new Float64Array(G), y: new Float64Array(G), reach: new Float64Array(G), first: new Int32Array(G), count: new Int32Array(G) },
      roadmaps: { x: new Float64Array(R), y: new Float64Array(R), r: new Float64Array(R), unmapped: new Uint8Array(R), spacing: new Float64Array(R), starFirst: new Int32Array(R), starCount: new Int32Array(R), artFirst: new Int32Array(R), artCount: new Int32Array(R) },
      stars: { x: new Float64Array(S), y: new Float64Array(S), room: new Float64Array(S), r: new Float64Array(S), nearest: new Float64Array(S) },
      artefacts: { x: new Float64Array(A), y: new Float64Array(A) },
      offsets: { roadmaps: 0, stars: R, artefacts: R + S }, total: R + S + A
    };
    areas.forEach(({ node: g, first, count }, i) => {
      const a = pass.areas; a.x[i] = g.x; a.y[i] = g.y; a.reach[i] = Math.max(g.rx, g.ry) * 1.2 + 64; a.first[i] = first; a.count[i] = count;
    });
    roadmaps.forEach((d, i) => {
      const p = pass.roadmaps, c = d.node;
      p.x[i] = c.x; p.y[i] = c.y; p.r[i] = c.r; p.unmapped[i] = c.unmapped ? 1 : 0; p.spacing[i] = c.spacing || 0;
      p.starFirst[i] = d.starFirst; p.starCount[i] = d.starCount; p.artFirst[i] = d.artFirst; p.artCount[i] = d.artCount;
    });
    stars.forEach((s, i) => { pass.stars.x[i] = s.x; pass.stars.y[i] = s.y; pass.stars.room[i] = s.room; pass.stars.r[i] = s.r; pass.stars.nearest[i] = s.nearest || 0; });
    artefacts.forEach((a, i) => { pass.artefacts.x[i] = a.x; pass.artefacts.y[i] = a.y; });
    const roadmapIndex = new Map(roadmaps.map((d, i) => [d.node.id, i]));
    // Each layer's and paper's roadmap, as an index (their marks show while it is resolved).
    const owner = (list, first, count) => { const out = new Int32Array(list.length); roadmaps.forEach((d, i) => { for (let j = 0; j < d[count]; j++) out[d[first] + j] = i; }); return out; };
    return { roadmaps: roadmaps.map(d => d.node), stars, artefacts, roadmapIndex, starOwner: owner(stars, 'starFirst', 'starCount'), artOwner: owner(artefacts, 'artFirst', 'artCount'), pass };
  }

  // Per instance, each with its index in the state texture (graph.js's colours by progress, copied, D13; packed again when
  // progress changes):
  //   roadmap: position, (radius in map units, unmapped, index, 0), the beacon's fill, its stroke (rgb, 0)
  //   layer:   position, (radius in map units, has progress, index, its roadmap's index), fill, stroke
  //   paper:   position, (index, filled 0-1, unlocked, its roadmap's index), the fill's and outline's colour (rgb, 0)
  const ROADMAP_LAYOUT = [['a_pos', 4], ['a_shape', 4], ['a_fill', 4], ['a_stroke', 4]];
  const STAR_LAYOUT = ROADMAP_LAYOUT, ARTEFACT_LAYOUT = [['a_pos', 4], ['a_info', 4], ['a_colour', 4]];
  function packMarks(layout, progressOf, unlockedOf) {
    const { roadmaps, stars, artefacts, roadmapIndex, pass } = layout, BG = rgb('#0b1016');
    const place = o => [high(o.x), high(o.y), low(o.x), low(o.y)];
    const lit = node => progressValue(progressOf(node)) !== null, accent = node => rgb(progressColor(progressOf(node)) || NO_PROGRESS);
    const roadmapData = new Float32Array(roadmaps.length * 16);
    roadmaps.forEach((c, i) => {
      const mapped = !c.unmapped, fill = mapped && lit(c) ? accent(c) : BG, stroke = c.unmapped ? rgb('#8a99a8') : lit(c) ? accent(c) : rgb(NO_PROGRESS);
      roadmapData.set([...place(c), c.r, c.unmapped ? 1 : 0, pass.offsets.roadmaps + i, 0, ...fill, 0, ...stroke, 0], i * 16);
    });
    const starData = new Float32Array(stars.length * 16);
    stars.forEach((s, i) => {
      const on = lit(s), fill = on ? accent(s) : rgb('#1a222c'), stroke = on ? accent(s) : rgb(NO_PROGRESS);
      starData.set([...place(s), s.r, on ? 1 : 0, pass.offsets.stars + i, layout.starOwner[i], ...fill, 0, ...stroke, 0], i * 16);
    });
    const artefactData = new Float32Array(artefacts.length * 12);
    artefacts.forEach((a, i) => {
      const filled = Math.max(0, Math.min(100, progressValue(progressOf(a)) || 0)), unlocked = unlockedOf(a);
      artefactData.set([...place(a), pass.offsets.artefacts + i, filled / 100, unlocked ? 1 : 0, layout.artOwner[i], ...rgb(progressColor(filled)), 0], i * 12);
    });
    return { roadmaps: roadmapData, stars: starData, artefacts: artefactData, roadmapIndex };
  }

  // ----- strokes of a width in px: the areas' routes and the roadmaps' figures (inventory 1.16, 1.18) -----
  // Each straight piece is one instance: its ends (two parts each, map units), the unit tangents of the pieces before and
  // after it (0, 0 where there is none: a butt end), its colour and opacity, and (width in CSS px, kind, owner, other
  // owner). kind 0 a route, shown while one of its two areas (owner, other owner: indices into universe.galaxies) is
  // highlighted; kind 1 a figure's line, shown while its roadmap (owner, a roadmap index) is resolved. Consecutive pieces
  // of one curve meet at a mitre the vertex shader builds from both tangents, so they neither overlap nor leave a gap.
  const STROKE_LAYOUT = [['a_p0', 4], ['a_p1', 4], ['a_joins', 4], ['a_paint', 4], ['a_info', 4]], STROKE_FLOATS = 20;
  // A piece written into out (a Float32Array) as piece number i: its ends, the tangents before and after it (0, 0 at an
  // end of its curve), its paint and info.
  function piece(out, i, ax, ay, bx, by, tx0, ty0, tx1, ty1, paint, info) {
    const o = i * STROKE_FLOATS;
    out[o] = high(ax); out[o + 1] = high(ay); out[o + 2] = low(ax); out[o + 3] = low(ay);
    out[o + 4] = high(bx); out[o + 5] = high(by); out[o + 6] = low(bx); out[o + 7] = low(by);
    out[o + 8] = tx0; out[o + 9] = ty0; out[o + 10] = tx1; out[o + 11] = ty1;
    out.set(paint, o + 12); out.set(info, o + 16);
  }

  // ----- routes: pieces from the curve's curvature -----
  // A route shows only while one of its areas is highlighted (paintRoutes), and a highlight stays through any zoom, so a
  // route can be on screen at every scale up to the camera's largest, 900. A chord of length s on a curve of curvature
  // κ departs from it by s²κ/8: each piece is as long as keeps that under ROUTE_SAG px at the level's scale, the
  // curvature taken as the largest at the piece's start, middle and end. Pieces are made per area, the first time it is
  // highlighted at a scale that needs it (packAreaRoutes), at three levels: a frame takes the first whose scale is at
  // least its own, and only the chunks of ROUTE_CHUNK pieces near the view are drawn (program-stroke.js).
  // A route has at least ROUTE_MIN_PIECES pieces and at most ROUTE_MAX_PIECES (a bound on one route's work and memory,
  // whatever its curve).
  const ROUTE_SAG = .25, ROUTE_SCALES = [4, 60, 900], ROUTE_CHUNK = 64, ROUTE_MIN_PIECES = 8, ROUTE_MAX_PIECES = 20000;
  // The route's path as universe.js writes it (M start C c1 c2 end), read back as numbers.
  const cubicOf = path => { const n = String(path).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi); return n && n.length === 8 ? Float64Array.from(n.map(Number)) : null; };
  // The curvature of the cubic c (x0, y0, ... x3, y3) at t, and its speed |B'(t)|.
  function bend(c, t) {
    const u = 1 - t;
    const dx = 3 * (u * u * (c[2] - c[0]) + 2 * u * t * (c[4] - c[2]) + t * t * (c[6] - c[4])), dy = 3 * (u * u * (c[3] - c[1]) + 2 * u * t * (c[5] - c[3]) + t * t * (c[7] - c[5]));
    const ex = 6 * (u * (c[4] - 2 * c[2] + c[0]) + t * (c[6] - 2 * c[4] + c[2])), ey = 6 * (u * (c[5] - 2 * c[3] + c[1]) + t * (c[7] - 2 * c[5] + c[3]));
    const speed = Math.hypot(dx, dy) || 1e-12;
    return [Math.abs(dx * ey - dy * ex) / (speed * speed * speed), speed];
  }
  // The parameters where the pieces of c meet, for a sag of `sag` map units: visit(t) for each, 0 and 1 included.
  function march(c, sag, visit) {
    const most = 1 / ROUTE_MIN_PIECES, least = 1 / ROUTE_MAX_PIECES, step = t => { const [k, v] = bend(c, Math.min(1, t)); return k > 0 ? Math.sqrt(8 * sag / k) / v : Infinity; };
    let t = 0;
    visit(0);
    while (t < 1) {
      let dt = Math.min(most, step(t));
      dt = Math.max(least, Math.min(dt, step(t + dt / 2), step(t + dt)));
      t = 1 - t <= dt * 1.0001 ? 1 : t + dt;
      visit(t);
    }
  }
  // An area's routes (indices into strokes.routes, in the universe's order) at one level (an index into ROUTE_SCALES),
  // made a route at a time so that the work can be spread over frames: step(deadline) works until performance.now()
  // passes deadline (Infinity: to the end) and says whether it is done; result() is then
  // { scale, data (pieces), chunks (first piece, count, x0, y0, x1, y1 each: the box of their ends) }.
  // First each route's parameters (march, once a route), then, the count known, its pieces.
  function routeBuilder(strokes, area, level) {
    const list = strokes.areaRoutes.get(area) || [], paint = strokes.routePaint, scale = ROUTE_SCALES[level], sag = ROUTE_SAG / scale;
    const params = new Array(list.length), chunks = [], at = (c, t) => {
      const u = 1 - t, w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
      return [w0 * c[0] + w1 * c[2] + w2 * c[4] + w3 * c[6], w0 * c[1] + w1 * c[3] + w2 * c[5] + w3 * c[7]];
    };
    let r = 0, count = 0, data = null, i = 0, done = !list.length;
    if (done) data = new Float32Array(0);
    const marchOne = () => { const ts = []; march(strokes.routes[list[r]].c, sag, t => { ts.push(t); }); params[r] = ts; count += ts.length - 1; };
    const packOne = () => {
      const route = strokes.routes[list[r]], c = route.c, ts = params[r], n = ts.length, n0 = i;
      const xs = new Float64Array(n), ys = new Float64Array(n);
      for (let j = 0; j < n; j++) { const p = at(c, ts[j]); xs[j] = p[0]; ys[j] = p[1]; }
      params[r] = null;
      const tangent = j => { const dx = xs[j + 1] - xs[j], dy = ys[j + 1] - ys[j], l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };
      for (let j = 0; j < n - 1; j++) {
        const before = j > 0 ? tangent(j - 1) : [0, 0], after = j < n - 2 ? tangent(j + 1) : [0, 0];
        piece(data, i++, xs[j], ys[j], xs[j + 1], ys[j + 1], before[0], before[1], after[0], after[1], paint, route.info);
      }
      for (let f = n0; f < i; f += ROUTE_CHUNK) {
        const last = Math.min(i, f + ROUTE_CHUNK);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let j = f - n0; j <= last - n0; j++) { x0 = Math.min(x0, xs[j]); y0 = Math.min(y0, ys[j]); x1 = Math.max(x1, xs[j]); y1 = Math.max(y1, ys[j]); }
        chunks.push(f, last - f, x0, y0, x1, y1);
      }
    };
    return {
      level,
      step(deadline) {
        while (!done) {
          if (!data) { marchOne(); if (++r === list.length) { data = new Float32Array(count * STROKE_FLOATS); r = 0; } }
          else { packOne(); if (++r === list.length) done = true; }
          if (!done && deadline !== Infinity && performance.now() >= deadline) break;
        }
        return done;
      },
      result() { return { scale, data, chunks: Float64Array.from(chunks) }; }
    };
  }
  function packAreaRoutes(strokes, area, level) { const b = routeBuilder(strokes, area, level); b.step(Infinity); return b.result(); }
  // The routes (their cubics, widths and areas, and each area's routes) and the figures' pieces, and where each
  // roadmap's figure lies among them (its first piece and count, in the pass's roadmap arrays), so that a frame draws only
  // those it can show (pass.js, runsOf).
  function packStrokes(universe, layout) {
    const galaxyIndex = new Map((universe.galaxies || []).map((g, i) => [g.id, i])), areaRoutes = new Map(), routes = [];
    const p = layout.pass.roadmaps, figure = rgb('#4f5f6d');
    p.figFirst = new Int32Array(layout.roadmaps.length); p.figCount = new Int32Array(layout.roadmaps.length);
    (universe.routes || []).forEach(r => {
      const c = cubicOf(r.path), a = galaxyIndex.get(r.source), b = galaxyIndex.get(r.target);
      if (!c || a === undefined || b === undefined) return;
      [a, b].forEach(area => (areaRoutes.get(area) || areaRoutes.set(area, []).get(area)).push(routes.length));
      routes.push({ c, info: Float32Array.of(.7 + Math.min(1, Math.log1p(r.dependencies) * .18), 0, a, b) });
    });
    // A figure's lines, roadmap by roadmap in the order of the marks (graph.js, renderConstellations).
    const ends = segment => [universe.byId.get(segment.source), universe.byId.get(segment.target)];
    let count = 0;
    layout.roadmaps.forEach(c => (c.figure || []).forEach(segment => { const [a, b] = ends(segment); if (a && b) count++; }));
    const figures = new Float32Array(count * STROKE_FLOATS);
    let i = 0;
    layout.roadmaps.forEach((c, index) => {
      p.figFirst[index] = i;
      (c.figure || []).forEach(segment => {
        const [a, b] = ends(segment);
        if (!a || !b) return;
        piece(figures, i++, a.x, a.y, b.x, b.y, 0, 0, 0, 0, [...figure, segment.real ? .32 : .14], [segment.real ? .8 : .6, 1, index, 0]);
      });
      p.figCount[index] = i - p.figFirst[index];
    });
    return { routes, figures, galaxyIndex, areaRoutes, routePaint: Float32Array.of(...rgb('#6f8496'), .6) };
  }

  // ----- the Mathlib disk (graph.js, drawDisk, collectDisk, paintDiskItems; DESIGN-V2-G4.md 1) -----
  // Its rules, in drawn order: one between each two neighbouring areas (sorted by their first angle), at the middle of the
  // gap, major between categories (no code, or another code than the area before).
  function diskRules(disk) {
    const order = disk.sectors.slice().sort((a, b) => a.a0 - b.a0);
    return order.map((s, index) => {
      const before = order[(index + order.length - 1) % order.length], end = index ? before.a1 : before.a1 - Math.PI * 2;
      return { angle: (end + s.a0) / 2, major: !s.code || s.code !== before.code };
    });
  }
  // A disk item's core width before its growth and highlight (graph.js, diskCoreWidth): a landmark's grows with its
  // importance; a header item's is 1.3 px.
  const diskBaseWidth = d => d.tier === 1 ? 2 + .1 * Math.max(0, Math.min(7, d.importance)) : 1.3;
  // The disk packed once per universe, null without one (or without the sun it opens from). Items in the disk's order:
  //   x, y        their places (doubles, as the data has them: the view's and the names' tests)
  //   px, py      their places as the SVG writes their dots (toFixed(2)), where they are drawn
  //   tier, importance, theorem, width (the core's width before growth and highlight)
  //   ids, index  (id → item index), ranking (item indices by tier, then importance, stable; null when a tier or an
  //               importance is not a number: collectDisk's sort then), data (the items' texture: two RGBA32F texels an
  //               item, DISK_ROW items a row: the dot's place high x, y, low x, y; its width, theorem, landmark, 0)
  // dust: its specks (toFixed(1), as speckPath writes them), each position and class (DISK_DUST_LAYOUT), one draw.
  // rules (diskRules), sectors (for their names: id, nodeId, a0, a1, items, lines as strings), inner, outer.
  const DISK_ROW = 1024, DISK_DUST_LAYOUT = [['a_pos', 4], ['a_class', 1], ['a_galaxy', 1]];
  function packDisk(universe) {
    const disk = universe.disk;
    if (!disk || !universe.core) return null;
    const items = disk.items, n = items.length, rows = Math.max(1, Math.ceil(n / DISK_ROW));
    const out = { n, inner: disk.inner, outer: disk.outer, ids: new Array(n), index: new Map(), x: new Float64Array(n), y: new Float64Array(n), px: new Float64Array(n), py: new Float64Array(n),
      tier: new Float64Array(n), importance: new Float64Array(n), theorem: new Uint8Array(n), width: new Float64Array(n), items,
      data: new Float32Array(DISK_ROW * 2 * rows * 4), rows };
    items.forEach((d, i) => {
      const px = +d.x.toFixed(2), py = +d.y.toFixed(2);
      out.ids[i] = d.id; out.index.set(d.id, i); out.x[i] = d.x; out.y[i] = d.y; out.px[i] = px; out.py[i] = py;
      out.tier[i] = d.tier; out.importance[i] = d.importance; out.theorem[i] = d.theorem ? 1 : 0; out.width[i] = diskBaseWidth(d);
      out.data.set([high(px), high(py), low(px), low(py), out.width[i], d.theorem ? 1 : 0, d.tier === 1 ? 1 : 0, 0], i * 8);
    });
    const total = items.every(d => Number.isFinite(d.tier) && Number.isFinite(d.importance));
    out.ranking = total ? Int32Array.from(items.map((d, i) => i).sort((a, b) => items[a].tier - items[b].tier || items[b].importance - items[a].importance || a - b)) : null;
    const dust = [];
    [0, 1, 2].forEach(cls => disk.dust.forEach(p => { if (p.cls !== cls) return; const x = +p.x.toFixed(1), y = +p.y.toFixed(1); dust.push(high(x), high(y), low(x), low(y), cls, 1); }));
    out.dust = new Float32Array(dust);
    out.rules = diskRules(disk);
    out.sectors = disk.sectors.map(s => ({ id: s.id, labelId: 'disksector:' + s.id, a0: s.a0, a1: s.a1, items: s.items,
      lines: [(s.short || s.label).toUpperCase(), ...(s.sectorId === s.code ? [s.code] : [])] }));
    return out;
  }

  function pack(universe, progressOf) {
    const polar = packPolar(universe), marks = layoutMarks(universe);
    return {
      universe, field: packField(universe.bounds), polar, dust: packDust(polar.galaxies), sun: packSun(universe.core),
      galaxies: polar.galaxies, galaxyTable: (active, activeNode) => galaxyTable(polar.galaxies, progressOf, active, activeNode),
      marks, strokes: packStrokes(universe, marks), disk: packDisk(universe)
    };
  }

  // ----- the names (step G2b; DESIGN-V2-G2B.md 1.4) -----
  // What graph.js's collectScene reads to name each object, once per universe: places, sizes, spots, counts, and each
  // name's lines in every form it can take (wrapped as graph.js wraps them), each line interned to an integer by intern
  // (text-atlas.js, Measure.lineId). Positions, radii, angles and spots are doubles: spotKey compares map-unit floats
  // exactly. Fields, empty sectors and areas are small object arrays (the areas in the universe's order, as the pass's
  // areas); roadmaps, layers and papers are typed arrays in the order of the marks (layoutMarks). A label's id is made
  // here too (graph.js: 'field:' + id and so on), so that a frame builds no string.
  // Spots: Float64Array of (x, y, above, anchor) per spot, anchor ANCHOR's index (-1: the name's own).
  const ANCHOR = ['start', 'middle', 'end'];
  const anchorCode = a => a === undefined ? -1 : ANCHOR.indexOf(a);
  function packSpots(list) {
    const out = new Float64Array((list || []).length * 4);
    (list || []).forEach((s, i) => { out[i * 4] = s.x; out[i * 4 + 1] = s.y; out[i * 4 + 2] = s.above ? 1 : 0; out[i * 4 + 3] = anchorCode(s.anchor); });
    return out;
  }
  function packNames(universe, marks, intern) {
    const wrap = TauGLNameStyles.wrapText, ids = lines => Int32Array.from(lines, intern), byId = universe.byId;
    const areaIndex = new Map((universe.galaxies || []).map((g, i) => [g.id, i]));
    const fieldIndex = new Map((universe.fields || []).map((f, i) => [f.id, i]));
    const core = universe.core ? { id: universe.core.id, labelId: 'core:' + universe.core.id, x: universe.core.x, y: universe.core.y, r: universe.core.r, lines: ids(['Mathlib']) } : null;
    const fields = (universe.fields || []).map(field => {
      const areas = field.galaxyIds.map(id => byId.get(id)).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
      return { id: field.id, labelId: 'field:' + field.id, x: field.x, y: field.y, w: field.w, h: field.h, left: field.left, right: field.right, top: field.top, bottom: field.bottom,
        sector: !!field.labelSpots, a0: field.a0, a1: field.a1, r0: field.r0, r1: field.r1, hubRadius: field.hubRadius, spots: packSpots(field.labelSpots), count: field.count,
        members: new Set(field.galaxyIds.map(id => areaIndex.get(id))), areas: areas.map(g => ({ x: g.x, top: g.top, bottom: g.bottom })),
        small: ids([(field.short || field.label).toUpperCase()]),
        full: ids(field.caption ? field.caption.map(line => line === field.code ? line : line.toUpperCase()) : wrap(field.label.toUpperCase(), 28, 2)) };
    });
    const empty = (universe.emptySectors || []).map(s => ({ id: s.id, labelId: 'empty:' + s.id, a0: s.a0, a1: s.a1, spots: packSpots(s.spots), outer: s.spots[0] ? Math.hypot(s.spots[0].x, s.spots[0].y) : 0,
      small: ids([(s.short || s.label).toUpperCase()]), full: ids([(s.short || s.label).toUpperCase(), ...(s.code ? [s.code] : [])]) }));
    const edge = (value, fallback) => Number.isFinite(value) ? value : fallback;
    const areas = (universe.galaxies || []).map(g => {
      const field = !g.fieldId, upper = lines => field ? lines.map(line => line === g.code ? line : line.toUpperCase()) : lines;
      const parent = g.labelSpots && g.fieldId ? fieldIndex.get(g.fieldId) : undefined;
      return { id: g.id, labelId: 'galaxy:' + g.id, x: g.x, y: g.y, rx: g.rx, ry: g.ry, w: g.w, sector: !!g.labelSpots, a0: g.a0, a1: g.a1, r0: g.r0, r1: g.r1, hubRadius: g.hubRadius,
        top: edge(g.top, g.y - g.ry), bottom: edge(g.bottom, g.y + g.ry), left: edge(g.left, g.x - g.rx), right: edge(g.right, g.x + g.rx),
        spots: packSpots(g.labelSpots), parent: parent === undefined ? -1 : parent, field, count: g.count, wedge: !!g.sector,
        compact: ids(upper([g.short || wrap(g.label, 16, 1)[0]])), full: ids(upper(g.caption || wrap(g.label, 21, 2))) };
    });
    // Lines of a list of objects, two at most each: first, count.
    const lineTable = (list, lines) => {
      const out = { first: new Int32Array(list.length), count: new Int8Array(list.length), ids: [] };
      list.forEach((o, i) => { const l = lines(o); out.first[i] = out.ids.length; out.count[i] = l.length; l.forEach(line => out.ids.push(intern(line))); });
      out.ids = Int32Array.from(out.ids);
      return out;
    };
    const R = marks.roadmaps, S = marks.stars, A = marks.artefacts;
    return {
      core, fields, empty, areas,
      roadmaps: { labelId: R.map(c => 'constellation:' + c.id), spacing: Float64Array.from(R, c => c.spacing), lines: lineTable(R, c => wrap(c.label, 20, 2)) },
      stars: { labelId: S.map(s => 'star:' + s.id), r: Float64Array.from(S, s => s.r), nearest: Float64Array.from(S, s => s.nearest), topFalse: Uint8Array.from(S, s => s.top === false ? 1 : 0),
        planets: Uint8Array.from(S, s => (s.planetIds || []).length > 0 ? 1 : 0), wide: lineTable(S, s => wrap(s.label, 24, 2)), narrow: lineTable(S, s => wrap(s.label, 18, 2)) },
      artefacts: { labelId: A.map(a => 'artefact:' + a.id), lines: lineTable(A, a => [a.label]) }
    };
  }

  window.TauGLScene = { packNames, packSun, packDisk, diskRules, DISK_ROW, DISK_DUST_LAYOUT, layoutMarks, ANCHOR, pack, packLanded, packMarks, packAreaRoutes, routeBuilder, ROUTE_SCALES, progressValue, progressColor, rgb, colours: { ACCENT, TINT, BACKGROUND: '#0b1016' }, FIELD_LAYOUT, POLAR_LAYOUT, DUST_LAYOUT, LANDED_LAYOUT,
    ROADMAP_LAYOUT, STAR_LAYOUT, ARTEFACT_LAYOUT, STROKE_LAYOUT, STROKE_FLOATS, nameHash, seededRandom, cloudShape, cloudStar };
})();
