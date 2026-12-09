/* The layers' stars (graph.js, renderStars; inventory 1.22): a disc of the layer's radius in map units, filled with its
   progress colour (or #1a222c without progress) and stroked on its rim with a non-scaling stroke, 1 px in the progress
   colour, or 1.3 px in NO_PROGRESS dashed 2 px on, 2 px off. Drawn for the layers the per-frame pass shows (those of
   resolved roadmaps near the view), one instanced quad each, in the scene's order. The ring round the active layer
   (2.2 radii, 1.6 px) is step G2c's, from the state texture's second channel. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL, STATE_GLSL, NOWHERE } = window.TauGL;

  const VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${STATE_GLSL}
uniform float u_size;     // the checks' factor (graph-gl.js, LOOKS): the radius
in vec2 a_corner;
in vec4 a_pos;
in vec4 a_shape;          // radius (map units), has progress, index, its roadmap's index
in vec4 a_fill;
in vec4 a_stroke;
out vec2 v_local;
flat out vec3 v_sizes;    // radius, stroke width, dash length: CSS px (dash 0: solid)
flat out vec3 v_fill;
flat out vec3 v_stroke;
void main() {
  if (!shown(stateOf(a_shape.z))) { gl_Position = ${NOWHERE}; return; }
  bool lit = a_shape.y > .5;
  float s = devicePx(), r = a_shape.x * u_k * u_size, width = lit ? 1. : 1.3;
  float reach = r + width * .5 + 1.5 / s;
  v_local = a_corner * reach; v_sizes = vec3(r, width, lit ? 0. : 2.); v_fill = a_fill.rgb; v_stroke = a_stroke.rgb;
  gl_Position = toClip(toScreen(a_pos) + v_local);
}`;

  // The fill, then the stroke over it. Dashes along the rim from its rightmost point clockwise, as an SVG circle's path
  // runs, their ends antialiased.
  const FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
in vec2 v_local;
flat in vec3 v_sizes;
flat in vec3 v_fill;
flat in vec3 v_stroke;
out vec4 colour;
vec4 over(vec4 top, vec4 under) { return top + under * (1. - top.a); }
const float PI = 3.141592653589793;
void main() {
  float s = devicePx(), d = length(v_local) * s;
  vec4 c = vec4(v_fill, 1.) * discCover(d, v_sizes.x * s);
  float line = strokeCover(d - v_sizes.x * s, v_sizes.y * s);
  if (v_sizes.z > 0.) {
    float angle = atan(v_local.y, v_local.x), along = (angle < 0. ? angle + 2. * PI : angle) * v_sizes.x * s, period = 2. * v_sizes.z * s;
    float m = mod(along, period), halfW = v_sizes.z * s * .5, off = min(abs(m - halfW), abs(m - period - halfW));
    line *= clamp(halfW - off + .5, 0., 1.);
  }
  c = over(vec4(v_stroke, 1.) * line, c);
  if (c.a <= 0.) discard;
  colour = c;
}`;

  function create(gl) {
    const prog = TauGL.program(gl, 'stars', VERTEX, FRAGMENT, ['a_corner', 'a_pos', 'a_shape', 'a_fill', 'a_stroke'], [...CAMERA_UNIFORMS, 'u_state', 'u_size']);
    let mesh = null, count = 0;
    return {
      upload(scene) {
        this.release();
        const data = scene.markData && scene.markData.stars;
        if (!data || !data.length) return;
        mesh = TauGL.vertexArray(gl, prog, data, TauGLScene.STAR_LAYOUT, 1, buffers => TauGL.addQuad(gl, prog, 'a_corner', buffers));
        count = data.length / 16;
      },
      // runs: the layers of the resolved roadmaps (pass.js, runsOf); none at the overview, and no draw call.
      draw(frame, state, runs) {
        if (!mesh || !count || !runs.length) return 0;
        gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame); TauGL.setState(gl, prog, state, 0); gl.uniform1f(prog.uniforms.u_size, frame.looks[4]);
        return TauGL.drawRuns(gl, prog, mesh, TauGLScene.STAR_LAYOUT, runs);
      },
      release() { if (mesh) { gl.deleteVertexArray(mesh.vao); mesh.buffers.forEach(b => gl.deleteBuffer(b)); mesh = null; count = 0; } },
      destroy() { this.release(); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLStars = { create };
})();
