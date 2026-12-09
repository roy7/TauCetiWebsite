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
  float s = devicePx(), width = a_info.x, halfW = width * .5 + 1. / s;
  vec2 s0 = toScreen(a_p0), s1 = toScreen(a_p1), d = s1 - s0;
  float len = length(d);
  vec2 t = len > 0. ? d / len : vec2(1., 0.), n = vec2(-t.y, t.x);
  bool atEnd = a_corner.x > 0.;
  vec2 joined = atEnd ? a_joins.zw : a_joins.xy;
  float side = a_corner.y, along;
  vec2 offset;
  if (dot(joined, joined) > .25) {
    // The mitre: the normals of the two pieces averaged; the vertex lies on it where its distance across is halfW (half the width and a device pixel).
    vec2 m = normalize(n + vec2(-joined.y, joined.x));
    offset = m * (side * halfW / max(dot(m, n), .2));
    along = dot(offset, t) + (atEnd ? len : 0.);
  } else {
    float out_ = (atEnd ? 1. : -1.) / s;
    offset = n * side * halfW + t * out_;
    along = (atEnd ? len : 0.) + out_;
  }
  v_place = vec2(along, side * halfW);
  v_paint = vec4(a_paint.rgb * a_paint.a, a_paint.a);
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
    const prog = TauGL.program(gl, 'strokes', VERTEX, FRAGMENT, ['a_corner', 'a_p0', 'a_p1', 'a_joins', 'a_paint', 'a_info'], [...CAMERA_UNIFORMS, 'u_state', 'u_area', 'u_roadmaps']);
    const meshes = {};
    return {
      // Two sets: the routes and the figures (scene.strokes, packed with the universe).
      upload(scene) {
        this.release();
        ['routes', 'figures'].forEach(name => {
          const data = scene.strokes && scene.strokes[name];
          if (!data || !data.length) return;
          meshes[name] = TauGL.vertexArray(gl, prog, data, TauGLScene.STROKE_LAYOUT, 1, buffers => TauGL.addQuad(gl, prog, 'a_corner', buffers));
        });
      },
      // name: 'routes' (area: the index of the area highlighted, or -1: none drawn) or 'figures' (of the resolved
      // roadmaps the state texture shows). runs: the pieces to draw (the area's routes; the resolved roadmaps' figures).
      draw(frame, name, state, area, runs) {
        const mesh = meshes[name];
        if (!mesh || !runs || !runs.length || (name === 'routes' && !(area >= 0))) return 0;
        const u = prog.uniforms;
        gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame); TauGL.setState(gl, prog, state, 0);
        gl.uniform1f(u.u_area, name === 'routes' ? area : -1); gl.uniform1f(u.u_roadmaps, 0);
        return TauGL.drawRuns(gl, prog, mesh, TauGLScene.STROKE_LAYOUT, runs);
      },
      release() { Object.keys(meshes).forEach(name => { const m = meshes[name]; gl.deleteVertexArray(m.vao); m.buffers.forEach(b => gl.deleteBuffer(b)); delete meshes[name]; }); },
      destroy() { this.release(); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLStrokes = { create };
})();
