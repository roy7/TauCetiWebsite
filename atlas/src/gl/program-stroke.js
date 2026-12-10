/* Strokes of a width in CSS px (non-scaling strokes): the routes between areas (graph.js, drawGalaxies and paintRoutes;
   inventory 1.16), shown at .6 while one of their two areas is highlighted, and the roadmaps' figures (renderConstellations;
   1.18), the lines between a resolved roadmap's layers. Step G3's links will be drawn here too.

   Each straight piece (scene.js, packStrokes) is one instanced quad round it. Where a piece meets the next piece of its
   curve the two quads share a mitred edge (each vertex shader builds it from both tangents), so that no pixel is drawn
   twice and none is missed; a curve's ends are butt ends. Coverage is a box filter across the line, in device pixels,
   from the pixel's place across and along the piece, which the quad's corners carry exactly. A line under a pixel wide
   keeps its light (the box filter's area), as the SVG renderer's hairlines about do. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL, STATE_GLSL, NOWHERE } = window.TauGL;

  const VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${STATE_GLSL}
uniform float u_area;     // the area highlighted (its index in universe.galaxies), or -1
uniform float u_roadmaps; // the roadmaps' first index in the state texture
uniform vec3 u_looks;     // the checks' factors (graph-gl.js, LOOKS): the width and the routes' opacity here
uniform float u_figureLook; // and the figure lines' opacity
in vec2 a_corner;
in vec4 a_p0;
in vec4 a_p1;
in vec4 a_joins;          // the unit tangent of the piece before (xy) and after (zw); 0, 0 at an end
in vec4 a_paint;          // colour and opacity
in vec4 a_info;           // width (CSS px), kind (0 route, 1 figure), owner, other owner
out vec2 v_place;         // (along, across) the piece, CSS px from its start
flat out vec4 v_paint;
flat out vec4 v_piece;    // length, width (CSS px), whether it ends at its start, at its end
void main() {
  bool route = a_info.y < .5;
  bool on = route ? (u_area >= 0. && (abs(a_info.z - u_area) < .5 || abs(a_info.w - u_area) < .5)) : resolvedOf(stateOf(u_roadmaps + a_info.z)) && shown(stateOf(u_roadmaps + a_info.z));
  if (!on) { gl_Position = ${NOWHERE}; return; }
  float s = devicePx(), width = a_info.x * u_looks.y, halfW = width * .5 + 1. / s;
  vec2 s0 = toScreen(a_p0), s1 = toScreen(a_p1), d = s1 - s0;
  float len = length(d);
  vec2 t = len > 0. ? d / len : vec2(1., 0.), n = vec2(-t.y, t.x);
  bool atEnd = a_corner.x > 0.;
  vec2 joined = atEnd ? a_joins.zw : a_joins.xy;
  float side = a_corner.y, along;
  vec2 offset;
  if (dot(joined, joined) > .25) {
    // The mitre: the normals of the two pieces averaged; the vertex lies on it where its distance across is halfW (half the width and a device pixel).
    // (Two pieces that turn back on each other have no mitre: the vertex then lies straight across.)
    vec2 mn = n + vec2(-joined.y, joined.x), m = dot(mn, mn) > 1e-6 ? normalize(mn) : n;
    offset = m * (side * halfW / max(dot(m, n), .2));
    along = dot(offset, t) + (atEnd ? len : 0.);
  } else {
    float out_ = (atEnd ? 1. : -1.) / s;
    offset = n * side * halfW + t * out_;
    along = (atEnd ? len : 0.) + out_;
  }
  v_place = vec2(along, side * halfW);
  float alpha = a_paint.a * (route ? u_looks.z : u_figureLook);
  v_paint = vec4(a_paint.rgb * alpha, alpha);
  v_piece = vec4(len, width, dot(a_joins.xy, a_joins.xy) > .25 ? 0. : 1., dot(a_joins.zw, a_joins.zw) > .25 ? 0. : 1.);
  gl_Position = toClip((atEnd ? s1 : s0) + offset);
}`;

  const FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
in vec2 v_place;
flat in vec4 v_paint;
flat in vec4 v_piece;
out vec4 colour;
void main() {
  float s = devicePx(), cover = strokeCover(v_place.y * s, v_piece.y * s);
  if (v_piece.z > .5) cover *= edgeCover(v_place.x * s);
  if (v_piece.w > .5) cover *= edgeCover((v_piece.x - v_place.x) * s);
  if (cover <= 0.) discard;
  colour = v_paint * cover;
}`;

  function create(gl) {
    const prog = TauGL.program(gl, 'strokes', VERTEX, FRAGMENT, ['a_corner', 'a_p0', 'a_p1', 'a_joins', 'a_paint', 'a_info'], [...CAMERA_UNIFORMS, 'u_state', 'u_area', 'u_roadmaps', 'u_looks', 'u_figureLook']);
    let figures = null, scene = null, roadmapBase = 0;  // roadmapBase: the roadmaps' first index in the state texture (scene.js)
    // Each area's routes as made the first time it is highlighted at a scale that needs that level (scene.js,
    // packAreaRoutes): per area and level, its chunks and its pieces' vertex array (the pieces themselves are not kept
    // once sent). At most ROUTE_BYTES of pieces are kept on the GPU: past that the finest level's least recently drawn
    // entry goes first, then the next level's (a coarse level is small and quick to make, the finest about 3 MB at most).
    const ROUTE_BYTES = 24 * 1024 * 1024;
    const areas = new Map(), runs = [], LEVELS = TauGLScene.ROUTE_SCALES.length;  // areas: key (area * LEVELS + level) -> { area, level, mesh, chunks, pieces, bytes, used }
    let routeBytes = 0, clock = 0, evicted = 0, buildMs = null;  // buildMs: the last area and level made, sent included
    const evict = keep => {
      while (routeBytes > ROUTE_BYTES) {
        let victim = null;
        areas.forEach((e, key) => { if (key !== keep && (!victim || e.level > victim.level || (e.level === victim.level && e.used < victim.used))) victim = e; });
        if (!victim) return;
        if (victim.mesh) release(victim.mesh);
        areas.delete(victim.area * LEVELS + victim.level); routeBytes -= victim.bytes; evicted++;
      }
    };
    const release = mesh => { gl.deleteVertexArray(mesh.vao); mesh.buffers.forEach(b => gl.deleteBuffer(b)); };
    const use = (frame, state, area) => {
      const u = prog.uniforms;
      gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame); TauGL.setState(gl, prog, state, 0);
      gl.uniform1f(u.u_area, area); gl.uniform1f(u.u_roadmaps, roadmapBase); gl.uniform3fv(u.u_looks, frame.looks, 0, 3); gl.uniform1f(u.u_figureLook, frame.looks[3]);
    };
    return {
      // The figures' pieces (scene.strokes, packed with the universe); the routes wait for a highlight.
      upload(next) {
        this.release();
        scene = next; roadmapBase = next.marks ? next.marks.pass.offsets.roadmaps : 0;
        const data = next.strokes && next.strokes.figures;
        if (data && data.length) figures = TauGL.vertexArray(gl, prog, data, TauGLScene.STROKE_LAYOUT, 1, buffers => TauGL.addQuad(gl, prog, 'a_corner', buffers));
      },
      // The figures of the resolved roadmaps: runs, their pieces (pass.js, runsOf).
      drawFigures(frame, state, pieces) {
        if (!figures || !pieces.length) return 0;
        use(frame, state, -1);
        return TauGL.drawRuns(gl, prog, figures, TauGLScene.STROKE_LAYOUT, pieces);
      },
      // The routes of the area highlighted (its index in universe.galaxies), at the first level made for this scale or
      // finer, the chunks that reach into view (the view and a margin, map units) only.
      drawRoutes(frame, state, area, view) {
        if (!scene || !(area >= 0) || !scene.strokes.areaRoutes.has(area)) return 0;
        const scales = TauGLScene.ROUTE_SCALES;
        let index = scales.findIndex(scale => scale >= frame.k);
        if (index < 0) index = scales.length - 1;
        const key = area * LEVELS + index;
        let level = areas.get(key);
        if (!level) {
          const started = performance.now(), made = TauGLScene.packAreaRoutes(scene.strokes, area, index), data = made.data;
          level = { area, level: index, chunks: made.chunks, pieces: data.length / TauGLScene.STROKE_FLOATS, bytes: data.byteLength,
            mesh: data.length ? TauGL.vertexArray(gl, prog, data, TauGLScene.STROKE_LAYOUT, 1, buffers => TauGL.addQuad(gl, prog, 'a_corner', buffers)) : null };
          areas.set(key, level); routeBytes += level.bytes; buildMs = performance.now() - started;
          evict(key);
        }
        level.used = ++clock;
        if (!level.mesh) return 0;
        const c = level.chunks, x1 = view.x + view.w, y1 = view.y + view.h;
        runs.length = 0;
        for (let i = 0; i < c.length; i += 6) {
          if (c[i + 4] < view.x || c[i + 2] > x1 || c[i + 5] < view.y || c[i + 3] > y1) continue;
          const n = runs.length;
          if (n && runs[n - 2] + runs[n - 1] === c[i]) runs[n - 1] += c[i + 1]; else runs.push(c[i], c[i + 1]);
        }
        if (!runs.length) return 0;
        use(frame, state, area);
        return TauGL.drawRuns(gl, prog, level.mesh, TauGLScene.STROKE_LAYOUT, runs);
      },
      // What the routes kept hold (for the checks): each area and level's pieces and bytes on the GPU, their sum, its
      // bound, and how many were evicted.
      routeStats() { const entries = []; areas.forEach(e => entries.push({ area: e.area, level: e.level, pieces: e.pieces, bytes: e.bytes })); return { entries, bytes: routeBytes, bound: ROUTE_BYTES, evicted, buildMs }; },
      get buildMs() { return buildMs; },
      release() {
        if (figures) release(figures);
        figures = null;
        areas.forEach(e => { if (e.mesh) release(e.mesh); });
        areas.clear(); routeBytes = 0;
      },
      destroy() { this.release(); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLStrokes = { create };
})();
