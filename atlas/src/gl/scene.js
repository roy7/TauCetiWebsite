/* The GL renderer's scene: the universe packed once, on setUniverse, into typed arrays that
   the programs upload as they are. Nothing here runs in a camera frame, and nothing is written onto the universe's
   objects: what the renderer needs to remember lives in these arrays and the tables beside them.
   It packs the background: the field (its stars, the distance rings and the sector rules), the sun, on the
   sector map each area's tint, outline and dust, and the landed pull requests' clouds (packLanded, again whenever the
   landed counts change); the roadmaps' marks: their layout for the per-frame pass (layoutMarks), their
   instances (packMarks, again whenever progress changes) and the strokes of routes and figures (packStrokes). */
(function () {
  'use strict';
  const { high, low } = window.TauGL;
  const ACCENT = '#dfc186', NO_PROGRESS = '#6f7f8c', NOT_STARTED = '#6e747b', DUST = '#8ea1b6', FIELD_STAR = '#c7d3df', TINT = '#9db3c9';

  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

  // graph.js's progress colours, copied.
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
  // outline and an ellipse for any other; the ellipses belong to the other layouts, which GL does not draw).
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

  // ----- the landed pull requests' clouds (graph.js, drawLanded) -----
  // graph.js's generator and cloud, copied: the same seeds give the same points, drawn in the same order (a lump,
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

  // ----- the sun (graph.js, drawCore) -----
  // Its place and radius, and its 90 granules from graph.js's seed, as the SVG renderer writes them (centre and radius
  // toFixed(2) map units, opacity toFixed(3)), in units of the sun's radius: (x, y, radius, opacity) each. null without
  // a core (the areas layout).
  function packSun(core) {
    if (!core || ![core.x, core.y, core.r].every(Number.isFinite) || !(core.r > 0)) return null;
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

  function pack(universe, progressOf) {
    const polar = packPolar(universe);
    return {
      universe, field: packField(universe.bounds), polar, dust: packDust(polar.galaxies), sun: packSun(universe.core),
      galaxies: polar.galaxies, galaxyTable: (active, activeNode) => galaxyTable(polar.galaxies, progressOf, active, activeNode),
    };
  }


  window.TauGLScene = { packSun, pack, packLanded, progressValue, progressColor, rgb, colours: { ACCENT, TINT, BACKGROUND: '#0b1016' }, FIELD_LAYOUT, POLAR_LAYOUT, DUST_LAYOUT, LANDED_LAYOUT, nameHash, seededRandom, cloudShape, cloudStar };
})();
