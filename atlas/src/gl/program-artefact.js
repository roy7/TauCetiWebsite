/* The papers' diamonds (graph.js, renderArtefacts; inventory 1.24): a diamond of a fixed size on screen (graph.js draws
   it under scale(1/k): 6 px from centre to tip, .72 of that across), filled with the background and, from the bottom
   up to the share of its layers done, with its progress colour, outlined 1.3 px in that colour (NOT_STARTED with
   none); once unlocked solid white, outlined white, with a halo diamond (9.5 px, 1 px white at .45). Its elements in
   the SVG's order (halo, body, fill, outline), composited in one instanced quad per paper, for the papers the
   per-frame pass shows (those of resolved roadmaps near the view). The ring of the active paper (11 px, 1.5 px) is step
   G2c's, from the state texture's second channel. Under 160 px the box's fit scales it with the map, as the SVG's
   viewBox does. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL, STATE_GLSL, NOWHERE } = window.TauGL;

  const VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${STATE_GLSL}
uniform float u_scale;    // the camera's own scale: u_k / u_scale is the box's fit
uniform float u_size;     // the checks' factor (graph-gl.js, LOOKS): the diamond's size
in vec2 a_corner;
in vec4 a_pos;
in vec4 a_info;           // index, filled (0-1), unlocked, its roadmap's index
in vec4 a_colour;         // the progress colour of its share filled
out vec2 v_local;         // the diamond's own px (graph.js's units), y down
flat out vec3 v_info;     // filled, unlocked, CSS px per diamond px
flat out vec3 v_colour;
void main() {
  if (!shown(stateOf(a_info.x))) { gl_Position = ${NOWHERE}; return; }
  float s = devicePx(), unit = u_k / u_scale * u_size, reach = 10.5 + 1.5 / (s * unit);
  v_local = a_corner * reach; v_info = vec3(a_info.y, a_info.z, unit); v_colour = a_colour.rgb;
  gl_Position = toClip(toScreen(a_pos) + v_local * unit);
}`;

  // A diamond's signed distance (negative inside) with half-widths b (Inigo Quilez's exact rhombus distance).
  const FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
in vec2 v_local;
flat in vec3 v_info;
flat in vec3 v_colour;
out vec4 colour;
vec4 over(vec4 top, vec4 under) { return top + under * (1. - top.a); }
float ndot(vec2 a, vec2 b) { return a.x * b.x - a.y * b.y; }
float rhombus(vec2 p, vec2 b) {
  p = abs(p);
  float h = clamp(ndot(b - 2. * p, b) / dot(b, b), -1., 1.);
  return length(p - .5 * b * vec2(1. - h, 1. + h)) * sign(p.x * b.y + p.y * b.x - b.x * b.y);
}
void main() {
  float dp = devicePx() * v_info.z, filled = v_info.x;
  bool unlocked = v_info.y > .5;
  float body = rhombus(v_local, vec2(.72, 1.) * 6.) * dp;
  vec4 c = vec4(0.);
  if (unlocked) c = vec4(1.) * .45 * strokeCover(rhombus(v_local, vec2(.72, 1.) * 9.5) * dp, dp);
  vec3 ground = unlocked ? vec3(1.) : vec3(11., 16., 22.) / 255.;
  c = over(vec4(ground, 1.) * edgeCover(-body), c);
  // The fill: the body below the level that rises from the bottom tip (y = 6) to the top (y = -6).
  if (!unlocked && filled > 0.) {
    float level = 6. - 12. * filled, cover = edgeCover(-body) * (filled >= 1. ? 1. : edgeCover((v_local.y - level) * dp));
    c = over(vec4(v_colour, 1.) * cover, c);
  }
  c = over(vec4(unlocked ? vec3(1.) : v_colour, 1.) * strokeCover(body, 1.3 * dp), c);
  if (c.a <= 0.) discard;
  colour = c;
}`;

  function create(gl) {
    const prog = TauGL.program(gl, 'papers', VERTEX, FRAGMENT, ['a_corner', 'a_pos', 'a_info', 'a_colour'], [...CAMERA_UNIFORMS, 'u_scale', 'u_state', 'u_size']);
    let mesh = null, count = 0;
    return {
      upload(scene) {
        this.release();
        const data = scene.markData && scene.markData.artefacts;
        if (!data || !data.length) return;
        mesh = TauGL.vertexArray(gl, prog, data, TauGLScene.ARTEFACT_LAYOUT, 1, buffers => TauGL.addQuad(gl, prog, 'a_corner', buffers));
        count = data.length / 12;
      },
      draw(frame, state, runs) {
        if (!mesh || !count || !runs.length) return 0;
        gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame); gl.uniform1f(prog.uniforms.u_scale, frame.scale); gl.uniform1f(prog.uniforms.u_size, frame.looks[5]);
        TauGL.setState(gl, prog, state, 0);
        return TauGL.drawRuns(gl, prog, mesh, TauGLScene.ARTEFACT_LAYOUT, runs);
      },
      release() { if (mesh) { gl.deleteVertexArray(mesh.vao); mesh.buffers.forEach(b => gl.deleteBuffer(b)); mesh = null; count = 0; } },
      destroy() { this.release(); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLArtefacts = { create };
})();
