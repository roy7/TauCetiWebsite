/* The open pull requests' stars (DESIGN-V2-G3.md 8.2): one quad per star in view, drawn in the frame's top part over
   the cached map and under the names. Each is the SVG's two circles at the star's opacity, a halo filled with the
   LIVE_STAR radial gradient (its stops interpolated in straight colour and alpha, then premultiplied, as an SVG
   gradient is) and a pale core over it, then the star's group opacity over both. Sizes are in the box's CSS px, times
   the box's fit under 160 px, as graph.js's stars' canvas has them. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL } = window.TauGL;
  const FLOATS = 8, LAYOUT = [['a_pos', 4], ['a_look', 4]];

  const VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
uniform float u_halo;     // the halo's radius at scale 1 (5.5 grow fit, CSS px)
uniform vec4 u_test;      // the checks' changes (graph.testLive): halo factor, 0, 0, 0
in vec2 a_corner;
in vec4 a_pos;            // the star, high and low
in vec4 a_look;           // opacity, scale, group, 0
out vec2 v_at;            // CSS px from the star's centre
flat out vec4 v_look;
flat out float v_radius;  // the halo's radius, CSS px
void main() {
  float R = u_halo * a_look.y * u_test.x, pad = 1. / devicePx();
  vec2 centre = toScreen(a_pos), at = a_corner * (R + pad);
  v_at = at; v_look = a_look; v_radius = R;
  gl_Position = toClip(centre + at);
}`;

  const FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
uniform float u_core;      // the core's radius at scale 1 (1.15 grow fit, CSS px)
uniform vec3 u_coreColour; // straight
uniform float u_offsets[5];
uniform vec4 u_stops[5];   // straight colour and alpha
uniform vec4 u_test2;      // group on the halo only (1), 0, 0, 0
in vec2 v_at;
flat in vec4 v_look;
flat in float v_radius;
out vec4 colour;
void main() {
  float s = devicePx(), d = length(v_at), f = clamp(d / max(v_radius, 1e-6), 0., 1.);
  vec4 h = u_stops[4];
  for (int i = 0; i < 4; i++) {
    if (f <= u_offsets[i + 1]) { h = mix(u_stops[i], u_stops[i + 1], (f - u_offsets[i]) / (u_offsets[i + 1] - u_offsets[i])); break; }
  }
  if (d > v_radius) h.a = 0.;
  // The core by exact area (discCover, as the other discs). The SVG page's canvas fills its arc with a ramp centred on the
  // radius, about 7.5% more light at the overview's ~1 px core: GL keeps the exact area (better antialiasing, accepted:
  // Roy, 2026-12-16; DESIGN-GL-LOOK-IDEAS.md).
  float op = v_look.x, group = v_look.z, c = discCover(d * s, u_core * v_look.y * s);
  vec4 halo = vec4(h.rgb * h.a, h.a) * op, core = vec4(u_coreColour, 1.) * op * c;
  vec4 both = core + halo * (1. - op * c);
  colour = u_test2.x > .5 ? core + halo * group * (1. - op * c) : both * group;
  if (colour.a <= 0.) discard;
}`;

  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

  function create(gl) {
    const prog = TauGL.program(gl, 'live stars', VERTEX, FRAGMENT, ['a_corner', 'a_pos', 'a_look'],
      [...CAMERA_UNIFORMS, 'u_halo', 'u_test', 'u_core', 'u_coreColour', 'u_offsets', 'u_stops', 'u_test2']);
    const mesh = TauGL.vertexArray(gl, prog, new Float32Array(FLOATS), LAYOUT, 1, buffers => TauGL.addQuad(gl, prog, 'a_corner', buffers));
    const S = window.TauGLLiveStars, offsets = new Float32Array(S.LIVE_STAR.map(s => s[0])), stops = new Float32Array(S.LIVE_STAR.flatMap(([, c, a]) => [...rgb(c), a]));
    let capacity = 1, data = new Float32Array(64 * FLOATS), count = 0;
    // The uniforms last set (a program keeps its uniforms): set again only when they change. camera: the frame object
    // last set (a top-only frame draws with the kept frame of the last map part).
    let camera = null, halo = NaN, core = NaN, coreColour = null, t1 = NaN, t2 = NaN, statics = false;
    return {
      upload() {},
      // The instance array, with room for n stars, to be written in place (put) and sent (commit): no arrays per star.
      reserve(n) {
        if (data.length < n * FLOATS) data = new Float32Array(Math.max(n, data.length / FLOATS * 2) * FLOATS);
        return data;
      },
      // Star i: its place (map units, split high and low) and look.
      put(i, x, y, opacity, scale, group) {
        const o = i * FLOATS, hx = Math.fround(x), hy = Math.fround(y);
        data[o] = hx; data[o + 1] = hy; data[o + 2] = x - hx; data[o + 3] = y - hy;
        data[o + 4] = opacity; data[o + 5] = scale; data[o + 6] = group; data[o + 7] = 0;
      },
      // The first n stars sent (one bufferSubData).
      commit(n) {
        count = n;
        if (!n) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[0]);
        if (n > capacity) { capacity = Math.max(n, capacity * 2); gl.bufferData(gl.ARRAY_BUFFER, capacity * FLOATS * 4, gl.DYNAMIC_DRAW); }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n * FLOATS);
      },
      // The stars of this frame: [x, y, opacity, scale, group] each, map units.
      fill(stars, n) {
        this.reserve(n);
        for (let i = 0; i < n; i++) { const s = stars[i]; this.put(i, s[0], s[1], s[2], s[3], s[4]); }
        this.commit(n);
      },
      // grow: graph.js's liveGrow times the box's fit. test: graph.testLive ({ halo, coreColour, groupHaloOnly }).
      draw(frame, grow, test) {
        if (!count) return 0;
        const u = prog.uniforms, t = test || {};
        gl.useProgram(prog.program);
        if (camera !== frame) { TauGL.setCamera(gl, prog, frame); camera = frame; }
        if (!statics) { gl.uniform1fv(u.u_offsets, offsets); gl.uniform4fv(u.u_stops, stops); statics = true; }
        const h = S.LIVE_HALO * grow, c = S.LIVE_CORE * grow, cc = t.coreColour || S.LIVE_CORE_FILL, a = t.halo || 1, b = t.groupHaloOnly ? 1 : 0;
        if (h !== halo) { gl.uniform1f(u.u_halo, h); halo = h; }
        if (c !== core) { gl.uniform1f(u.u_core, c); core = c; }
        if (cc !== coreColour) { gl.uniform3fv(u.u_coreColour, rgb(cc)); coreColour = cc; }
        if (a !== t1) { gl.uniform4f(u.u_test, a, 0, 0, 0); t1 = a; }
        if (b !== t2) { gl.uniform4f(u.u_test2, b, 0, 0, 0); t2 = b; }
        return TauGL.drawRuns(gl, prog, mesh, LAYOUT, [0, count]);
      },
      get count() { return count; },
      bytes() { return capacity * FLOATS * 4; },
      destroy() { gl.deleteVertexArray(mesh.vao); mesh.buffers.forEach(b => gl.deleteBuffer(b)); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLLive = { create };
})();
