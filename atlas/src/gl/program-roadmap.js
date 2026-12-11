/* The roadmaps' marks (graph.js, renderConstellations; inventory 1.17): a roadmap far away is a beacon, a small disc
   of a few pixels with a 1 px stroke (dashed for an area without a roadmap), and once resolved (its radius 18 px on
   screen, the per-frame pass) a faint disc a little larger than itself, under its figure and layers. A roadmap is one
   or the other: the discs (and the beacons within reach of the canvas's edge, pass.js EDGE: a point whose centre is
   outside the viewport is dropped whole) are drawn first, as instanced quads, then the other beacons, as points, each kind in the scene's
   order (graph.js's), a beacon compositing its fill and then its stroke. graph.js draws the two kinds interleaved in
   that order: they differ only where a beacon meets a neighbour's faint disc, which here lies under it. The active
   roadmap's disc is at .12 (the state texture's second channel, ACTIVE); its ring (program-ring.js) is drawn between
   the beacons up to it and those after (draw's cut). */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL, STATE_GLSL, NOWHERE } = window.TauGL;

  // graph.js's roadmapBeaconR, in map units, for the camera's own scale; and the beacon's stroke width (1 or 1.1 px, in
  // map units as graph.js writes it, so that a box under 160 px scales it with the map).
  const GLSL = `
float beaconR(float r, bool unmapped, float k) {
  return unmapped ? max(2.4 / k, min(r, 3. / k)) : max(2.4 / k, min(r * .9, (2.4 + min(2.4, r * k * .1)) / k));
}
`;

  // Two programs over the same instances: the resolved roadmaps' discs as instanced quads (they grow to fill the view),
  // and the beacons, a few pixels across, as points (one vertex each: a software rasteriser spends most of a small
  // quad's cost on its six vertices), but for those within reach of the canvas's edge. Each draws only its own roadmaps;
  // the other kind goes nowhere.
  const vertex = points => `#version 300 es
precision highp float;
${CAMERA_GLSL}
${STATE_GLSL}
${GLSL}
uniform float u_scale;    // the camera's own scale (frameCamera)
uniform float u_maxPoint; // the largest point size the context draws
uniform vec3 u_looks;     // the checks' factors (graph-gl.js, LOOKS): the beacon's radius and the disc's opacity here
${points ? `uniform float u_strict;   // the checks' control (graph-gl.js, testPointsOnly): a point whose centre is outside the
                          // view dropped, as the GL spec has it (SwiftShader draws its visible part)
` : ''}${points ? '' : 'in vec2 a_corner;'}
in vec4 a_pos;
in vec4 a_shape;          // radius (map units), unmapped, index, 0
in vec4 a_fill;
in vec4 a_stroke;
${points ? 'flat out float v_span;  // the point\'s side, CSS px' : 'out vec2 v_local;'}
flat out vec4 v_sizes;    // disc radius, beacon radius, beacon stroke width, dash length: CSS px (0 where not drawn)
flat out vec3 v_fill;
flat out vec3 v_stroke;
flat out float v_disc;    // the disc's opacity: .07, or u_activeDisc (.12) on the active roadmap
uniform float u_activeDisc;
void main() {
  uvec2 state = stateOf(a_shape.z);
  bool resolved = resolvedOf(state), unmapped = a_shape.y > .5;
  bool quad = resolved || edgeOf(state);
  if (!shown(state) || quad == ${points ? 'true' : 'false'}) { gl_Position = ${NOWHERE}; return; }
  float s = devicePx(), r = a_shape.x, k = u_scale;
  float disc = resolved ? r * 1.12 * u_k : 0., beacon = resolved ? 0. : beaconR(r, unmapped, k) * u_k * u_looks.x;
  float width = (unmapped ? 1. : 1.1) / k * u_k, dash = unmapped ? 2. / k * u_k : 0.;
  float reach = max(disc, beacon + width * .5) + 1.5 / s;
  v_sizes = vec4(disc, beacon, width, dash); v_fill = a_fill.rgb; v_stroke = a_stroke.rgb; v_disc = activeOf(state) ? u_activeDisc : .07;
  ${points ? `float size = min(2. * reach * s, u_maxPoint);
  v_span = size / s; gl_PointSize = size;
  vec2 at = toScreen(a_pos);
  if (u_strict > .5 && (any(lessThan(at, vec2(0.))) || any(greaterThan(at, u_view)))) { gl_Position = ${NOWHERE}; return; }
  gl_Position = toClip(at);` : `v_local = a_corner * reach;
  gl_Position = toClip(toScreen(a_pos) + v_local);`}
}`;

  // The disc: #b9cad9 at .07. The beacon: its fill disc, then its stroke centred on its rim; dashes of the dash length and
  // gaps as long, along the rim from its rightmost point clockwise (an SVG circle's path), with their ends antialiased.
  const fragment = points => `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
${points ? 'flat in float v_span;' : 'in vec2 v_local;'}
flat in vec4 v_sizes;
flat in vec3 v_fill;
flat in vec3 v_stroke;
flat in float v_disc;
uniform vec3 u_looks;
out vec4 colour;
vec4 over(vec4 top, vec4 under) { return top + under * (1. - top.a); }
const float PI = 3.141592653589793;
void main() {
  ${points ? 'vec2 local = (gl_PointCoord - .5) * v_span;' : 'vec2 local = v_local;'}
  float s = devicePx(), d = length(local) * s;
  vec4 c = vec4(0.);
  float disc = v_disc * u_looks.z;
  if (v_sizes.x > 0.) c = vec4(vec3(185., 202., 217.) / 255. * disc, disc) * discCover(d, v_sizes.x * s);
  if (v_sizes.y > 0.) {
    c = over(vec4(v_fill, 1.) * discCover(d, v_sizes.y * s), c);
    float line = strokeCover(d - v_sizes.y * s, v_sizes.z * s);
    if (v_sizes.w > 0.) {
      float angle = atan(local.y, local.x), along = (angle < 0. ? angle + 2. * PI : angle) * v_sizes.y * s, period = 2. * v_sizes.w * s;
      float m = mod(along, period), halfW = v_sizes.w * s * .5, off = min(abs(m - halfW), abs(m - period - halfW));
      line *= clamp(halfW - off + .5, 0., 1.);
    }
    c = over(vec4(v_stroke, 1.) * line, c);
  }
  if (c.a <= 0.) discard;
  colour = c;
}`;

  function create(gl) {
    const uniforms = [...CAMERA_UNIFORMS, 'u_scale', 'u_state', 'u_maxPoint', 'u_looks', 'u_strict', 'u_activeDisc'];
    const quads = TauGL.program(gl, 'roadmap discs', vertex(false), fragment(false), ['a_corner', 'a_pos', 'a_shape', 'a_fill', 'a_stroke'], uniforms);
    const points = TauGL.program(gl, 'roadmap beacons', vertex(true), fragment(true), ['a_pos', 'a_shape', 'a_fill', 'a_stroke'], uniforms);
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE), maxPoint = range && range[1] > 0 ? range[1] : 1;
    // A beacon's largest reach, CSS px, for looks factor b (its radius at most 4.8 px, half its 1.1 px stroke, the 1.5
    // device px of antialiasing): the pass takes those within this of the canvas's edge, and every beacon when a point
    // that size is more than the context draws (graph-gl.js, markPass).
    const beaconReach = (b, ratio) => 4.8 * b + .55 + 1.5 / ratio;
    let mesh = null, dots = null, count = 0;
    const use = (prog, frame, state) => {
      gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame); gl.uniform1f(prog.uniforms.u_scale, frame.scale); gl.uniform1f(prog.uniforms.u_maxPoint, maxPoint); gl.uniform3fv(prog.uniforms.u_looks, frame.looks, 0, 3);
      if (prog.uniforms.u_strict) gl.uniform1f(prog.uniforms.u_strict, frame.strictPoints ? 1 : 0);
      gl.uniform1f(prog.uniforms.u_activeDisc, frame.activeDisc === undefined ? .12 : frame.activeDisc);
      TauGL.setState(gl, prog, state, 0);
    };
    return {
      // The marks packed for the progress known now (scene.js, packMarks): again when it changes. One buffer each for
      // the quads (per instance) and the points (per vertex).
      upload(scene) {
        this.release();
        const data = scene.markData && scene.markData.roadmaps;
        if (!data || !data.length) return;
        mesh = TauGL.vertexArray(gl, quads, data, TauGLScene.ROADMAP_LAYOUT, 1, buffers => TauGL.addQuad(gl, quads, 'a_corner', buffers));
        dots = TauGL.vertexArray(gl, points, data, TauGLScene.ROADMAP_LAYOUT, 0);
        count = data.length / 16;
      },
      maxPoint, beaconReach,
      // runs: the roadmaps to draw (pass.js, runsOf); quadRuns: those of them drawn as quads (resolved, at the edge).
      // cut: { at, then } (DESIGN-V2-G2C.md 4): the beacons up to roadmap `at`, then then() (its ring), then the rest;
      // the quads (discs, edge beacons) all come before.
      draw(frame, state, runs, quadRuns, cut) {
        if (!mesh || !count || !runs.length) return cut ? cut.then() : 0;
        let draws = 0;
        if (quadRuns.length) { use(quads, frame, state); draws += TauGL.drawRuns(gl, quads, mesh, TauGLScene.ROADMAP_LAYOUT, quadRuns); }
        const dotsOf = list => { if (!list.length) return 0; use(points, frame, state); gl.bindVertexArray(dots.vao); for (let i = 0; i < list.length; i += 2) gl.drawArrays(gl.POINTS, list[i], list[i + 1]); gl.bindVertexArray(null); return list.length / 2; };
        if (!cut) return draws + dotsOf(runs);
        const [before, after] = TauGLPass.split(runs, cut.at);
        draws += dotsOf(before); draws += cut.then(); draws += dotsOf(after);
        return draws;
      },
      release() {
        [mesh, dots].forEach(m => { if (m) { gl.deleteVertexArray(m.vao); m.buffers.forEach(b => gl.deleteBuffer(b)); } });
        mesh = null; dots = null; count = 0;
      },
      destroy() { this.release(); gl.deleteProgram(quads.program); gl.deleteProgram(points.program); }
    };
  }

  window.TauGLRoadmaps = { create };
})();
