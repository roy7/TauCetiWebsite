/* Rings: a circle's outline round a point of the map, its radius and stroke width in CSS px of the
   chart, a colour at an opacity, antialiased by coverage as the other marks are. The highlight rings of the active
   roadmap (graph.js, renderConstellations: 1.4 px, ACCENT at .9), layer (renderStars: 2.2 radii, 1.6 px) and paper
   (renderPlanets: 11 px, 1.5 px, under the box's fit), the sun's focus ring, and in sticky focus
   the ring of the roadmap whose open pull request is under the mouse. A few at most in a frame: one quad each, its place and looks as uniforms. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL } = window.TauGL;

  const VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
uniform vec4 u_centre;    // the map point, high and low parts
uniform vec2 u_ring;      // radius, stroke width: CSS px
in vec2 a_corner;
out vec2 v_local;
void main() {
  float reach = u_ring.x + u_ring.y * .5 + 1.5 / devicePx();
  v_local = a_corner * reach;
  gl_Position = toClip(toScreen(u_centre) + v_local);
}`;

  const FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
uniform vec2 u_ring;
uniform vec4 u_colour;    // premultiplied, its opacity included
in vec2 v_local;
out vec4 colour;
void main() {
  float s = devicePx(), line = strokeCover(length(v_local) * s - u_ring.x * s, u_ring.y * s);
  if (line <= 0.) discard;
  colour = u_colour * line;
}`;

  function create(gl) {
    const prog = TauGL.program(gl, 'rings', VERTEX, FRAGMENT, ['a_corner'], [...CAMERA_UNIFORMS, 'u_centre', 'u_ring', 'u_colour']);
    const vao = gl.createVertexArray(), buffers = [];
    gl.bindVertexArray(vao); TauGL.addQuad(gl, prog, 'a_corner', buffers); gl.bindVertexArray(null);
    return {
      upload() {},
      // ring: { x, y } (map units), radius and width (CSS px), rgba (0-1, straight) and opacity.
      draw(frame, ring) {
        if (!ring || !(ring.radius > 0) || !(ring.width > 0)) return 0;
        gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame);
        const u = prog.uniforms, a = ring.rgba[3] * ring.opacity;
        gl.uniform4f(u.u_centre, TauGL.high(ring.x), TauGL.high(ring.y), TauGL.low(ring.x), TauGL.low(ring.y));
        gl.uniform2f(u.u_ring, ring.radius, ring.width);
        gl.uniform4f(u.u_colour, ring.rgba[0] * a, ring.rgba[1] * a, ring.rgba[2] * a, a);
        gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.bindVertexArray(null);
        return 1;
      },
      destroy() { gl.deleteVertexArray(vao); buffers.forEach(b => gl.deleteBuffer(b)); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLRings = { create };
})();
