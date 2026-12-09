/* The roadmaps' marks (graph.js, renderConstellations; inventory 1.17): a roadmap far away is a beacon, a small disc
   of a few pixels with a 1 px stroke (dashed for an area without a roadmap), and once resolved (its radius 18 px on
   screen, the per-frame pass) a faint disc a little larger than itself, under its figure and layers. One instanced quad
   each, drawn in the scene's order (graph.js's), each quad compositing the roadmap's own elements in their SVG order
   (disc, then beacon: its fill, then its stroke). The highlight ring (opacity .9 while active) and the active disc's
   opacity (.12) are step G2c's, from the state texture's second channel. */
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

  const VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${STATE_GLSL}
${GLSL}
uniform float u_scale;    // the camera's own scale (frameCamera)
in vec2 a_corner;
in vec4 a_pos;
in vec4 a_shape;          // radius (map units), unmapped, index, 0
in vec4 a_fill;
in vec4 a_stroke;
out vec2 v_local;
flat out vec4 v_sizes;    // disc radius, beacon radius, beacon stroke width, dash length: CSS px (0 where not drawn)
flat out vec3 v_fill;
flat out vec3 v_stroke;
void main() {
  uvec2 state = stateOf(a_shape.z);
  if (!shown(state)) { gl_Position = ${NOWHERE}; return; }
  bool resolved = resolvedOf(state), unmapped = a_shape.y > .5;
  float s = devicePx(), r = a_shape.x, k = u_scale;
  float disc = resolved ? r * 1.12 * u_k : 0., beacon = resolved ? 0. : beaconR(r, unmapped, k) * u_k;
  float width = (unmapped ? 1. : 1.1) / k * u_k, dash = unmapped ? 2. / k * u_k : 0.;
  float reach = max(disc, beacon + width * .5) + 1.5 / s;
  v_local = a_corner * reach; v_sizes = vec4(disc, beacon, width, dash); v_fill = a_fill.rgb; v_stroke = a_stroke.rgb;
  gl_Position = toClip(toScreen(a_pos) + v_local);
}`;

  // The disc: #b9cad9 at .07. The beacon: its fill disc, then its stroke centred on its rim; dashes of the dash length and
  // gaps as long, along the rim from its rightmost point clockwise (an SVG circle's path), with their ends antialiased.
  const FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
in vec2 v_local;
flat in vec4 v_sizes;
flat in vec3 v_fill;
flat in vec3 v_stroke;
out vec4 colour;
vec4 over(vec4 top, vec4 under) { return top + under * (1. - top.a); }
const float PI = 3.141592653589793;
void main() {
  float s = devicePx(), d = length(v_local) * s;
  vec4 c = vec4(0.);
  if (v_sizes.x > 0.) c = vec4(vec3(185., 202., 217.) / 255. * .07, .07) * discCover(d, v_sizes.x * s);
  if (v_sizes.y > 0.) {
    c = over(vec4(v_fill, 1.) * discCover(d, v_sizes.y * s), c);
    float line = strokeCover(d - v_sizes.y * s, v_sizes.z * s);
    if (v_sizes.w > 0.) {
      float angle = atan(v_local.y, v_local.x), along = (angle < 0. ? angle + 2. * PI : angle) * v_sizes.y * s, period = 2. * v_sizes.w * s;
      float m = mod(along, period), halfW = v_sizes.w * s * .5, off = min(abs(m - halfW), abs(m - period - halfW));
      line *= clamp(halfW - off + .5, 0., 1.);
    }
    c = over(vec4(v_stroke, 1.) * line, c);
  }
  if (c.a <= 0.) discard;
  colour = c;
}`;

  function create(gl) {
    const prog = TauGL.program(gl, 'roadmaps', VERTEX, FRAGMENT, ['a_corner', 'a_pos', 'a_shape', 'a_fill', 'a_stroke'], [...CAMERA_UNIFORMS, 'u_scale', 'u_state']);
    let mesh = null, count = 0;
    return {
      // The marks packed for the progress known now (scene.js, packMarks): again when it changes.
      upload(scene) {
        this.release();
        const data = scene.markData && scene.markData.roadmaps;
        if (!data || !data.length) return;
        mesh = TauGL.vertexArray(gl, prog, data, TauGLScene.ROADMAP_LAYOUT, 1, buffers => TauGL.addQuad(gl, prog, 'a_corner', buffers));
        count = data.length / 16;
      },
      // runs: the instances to draw (pass.js, runsOf).
      draw(frame, state, runs) {
        if (!mesh || !count || !runs.length) return 0;
        gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame); gl.uniform1f(prog.uniforms.u_scale, frame.scale);
        TauGL.setState(gl, prog, state, 0);
        return TauGL.drawRuns(gl, prog, mesh, TauGLScene.ROADMAP_LAYOUT, runs);
      },
      release() { if (mesh) { gl.deleteVertexArray(mesh.vao); mesh.buffers.forEach(b => gl.deleteBuffer(b)); mesh = null; count = 0; } },
      destroy() { this.release(); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLRoadmaps = { create };
})();
