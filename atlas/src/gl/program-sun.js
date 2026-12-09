/* The sun, Mathlib at the centre (graph.js, drawCore; inventory 1.10; D8): drawn procedurally in one quad, so that it
   is sharp at any scale. Each pixel is worked out as the SVG renderer layers it: the corona (a radial gradient on a
   disc of 2.1 radii), the disc (a gradient darkening to its rim), 90 faint granules and two spots of two discs each.
   SVG gradients blend their stops' colours and opacities apart (not premultiplied), as here; the layers are then laid
   over one another premultiplied. Edges are covered by area (context.js, discCover); while the sun is small on screen
   each pixel is sampled 4 by 4, so that its spots, then under a pixel or two, give their share of light (its granules
   are left out below 12 device pixels of radius, OPTIONS).
   Nothing about the sun changes with the disk's state or with time: it is drawn as part of each frame and asks for none. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL } = window.TauGL;
  const hex = value => '(vec3(' + [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) + '.').join(', ') + ') / 255.)';
  // The corona's stops (offset, colour, opacity) and the disc's (offset, colour) (graph.js, the gradients' definitions).
  const CORONA = [[.46, '#ffd06e', .55], [.52, '#ffb54a', .3], [.7, '#ff9b3d', .09], [1, '#ff9b3d', 0]];
  const DISC = [[0, '#fffbea'], [.45, '#ffe89c'], [.78, '#ffc34a'], [.93, '#f69b2d'], [1, '#e0701d']];
  // Stops as GLSL: the value at t, padded with the first and last stop's outside them.
  const ramp = (name, stops, value) => {
    let body = `  if (t <= ${stops[0][0].toFixed(3)}) return ${value(stops[0])};\n`;
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1], b = stops[i];
      body += `  if (t <= ${b[0].toFixed(3)}) return mix(${value(a)}, ${value(b)}, (t - ${a[0].toFixed(3)}) / ${(b[0] - a[0]).toFixed(3)});\n`;
    }
    return `vec4 ${name}(float t) {\n${body}  return ${value(stops[stops.length - 1])};\n}`;
  };
  // Granules #fff4cc; spots: an outer disc of 1.8 times the size, #b8621f at .35, then the size, #7a3510 at .6.
  const SPOTS = [[-.36, .22, .075], [.3, -.32, .05]];
  // Below this radius on screen (device px) the granules (each under a pixel there, faint on a pale disc) are left out:
  // they changed the picture by less than the limits allow, and cost 90 discs per sample of 16 per pixel. A setting so
  // that the tests can measure the cost both ways.
  const OPTIONS = { granulesFrom: 12 };

  const VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
uniform vec2 u_sunHi;
uniform vec2 u_sunLo;
uniform float u_r;
in vec2 a_corner;
out vec2 v_local;
void main() {
  // The quad reaches the corona's edge and two pixels beyond it; v_local is the point in units of the sun's radius.
  float s = devicePx(), radius = u_r * u_k, reach = 2.1 * radius + 2. / s;
  v_local = a_corner * reach / radius;
  vec2 centre = ((u_sunHi - u_camHi) + (u_sunLo - u_camLo)) * u_k + u_view * .5;
  gl_Position = toClip(centre + a_corner * reach);
}`;

  const FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
uniform float u_r;
uniform vec4 u_granules[90];
uniform int u_samples;
uniform int u_granulesOn;  // 0 while the sun is too small on screen for its granules to show (draw)
in vec2 v_local;
out vec4 colour;
${ramp('corona', CORONA, ([, c, a]) => `vec4(${hex(c)}, ${a.toFixed(3)})`)}
${ramp('disc', DISC, ([, c]) => `vec4(${hex(c)}, 1.)`)}
vec4 over(vec4 top, vec4 under) { return top + under * (1. - top.a); }
// A layer of colour rgb and opacity alpha over what lies below, covering cover of the (sub)pixel.
vec4 lay(vec4 under, vec3 rgb, float alpha) { return over(vec4(rgb * alpha, alpha), under); }
// The sun at point q (radius units) for a (sub)pixel of side w (radius units).
vec4 sunAt(vec2 q, float w) {
  float d = length(q);
  vec4 c = vec4(0.);
  vec4 g = corona(d / 2.1);
  c = lay(c, g.rgb, g.a * discCover(d / w, 2.1 / w));
  c = lay(c, disc(d).rgb, discCover(d / w, 1. / w));
  // Granules reach .96 radii (.9 out, .06 wide), and their antialiasing a pixel and a half past that; the spots lie inside.
  if (d < .96 + 1.5 * w) {
    if (u_granulesOn == 1) for (int i = 0; i < 90; i++) {
      vec4 n = u_granules[i];
      float cover = discCover(length(q - n.xy) / w, n.z / w);
      if (cover > 0.) c = lay(c, ${hex('#fff4cc')}, n.w * cover);
    }
${SPOTS.map(([x, y, size]) => `    c = lay(c, ${hex('#b8621f')}, .35 * discCover(length(q - vec2(${x}, ${y})) / w, ${(size * 1.8).toFixed(4)} / w));
    c = lay(c, ${hex('#7a3510')}, .6 * discCover(length(q - vec2(${x}, ${y})) / w, ${size.toFixed(4)} / w));`).join('\n')}
  }
  return c;
}
void main() {
  // A device pixel in radius units; with u_samples > 1, the pixel is sampled at the centres of u_samples² parts of it.
  float pixel = 1. / (u_r * u_k * devicePx()), w = pixel / float(u_samples);
  vec2 dx = dFdx(v_local), dy = dFdy(v_local);
  vec4 sum = vec4(0.);
  for (int j = 0; j < u_samples; j++) for (int i = 0; i < u_samples; i++) {
    vec2 at = (vec2(float(i), float(j)) + .5) / float(u_samples) - .5;
    sum += sunAt(v_local + dx * at.x + dy * at.y, w);
  }
  colour = sum / float(u_samples * u_samples);
  if (colour.a <= 0.) discard;
}`;

  function create(gl) {
    const prog = TauGL.program(gl, 'sun', VERTEX, FRAGMENT, ['a_corner'], [...CAMERA_UNIFORMS, 'u_sunHi', 'u_sunLo', 'u_r', 'u_granules', 'u_samples', 'u_granulesOn']);
    const quad = gl.createVertexArray(), buffers = [];
    gl.bindVertexArray(quad); TauGL.addQuad(gl, prog, 'a_corner', buffers); gl.bindVertexArray(null);
    let sun = null;
    return {
      upload(scene) { sun = scene.sun || null; },
      draw(frame) {
        if (!sun) return 0;
        // Off the chart (the corona and a pixel or two round it): nothing to draw.
        const ox = frame.camHi[0] + frame.camLo[0], oy = frame.camHi[1] + frame.camLo[1];
        const sx = (sun.x - ox) * frame.k + frame.width / 2, sy = (sun.y - oy) * frame.k + frame.height / 2, reach = 2.1 * sun.r * frame.k + 2;
        if (sx + reach < 0 || sy + reach < 0 || sx - reach > frame.width || sy - reach > frame.height) return 0;
        const u = prog.uniforms, devicePx = .5 * (frame.px[0] + frame.px[1]);
        gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame);
        gl.uniform2f(u.u_sunHi, TauGL.high(sun.x), TauGL.high(sun.y)); gl.uniform2f(u.u_sunLo, TauGL.low(sun.x), TauGL.low(sun.y));
        gl.uniform1f(u.u_r, sun.r); gl.uniform4fv(u.u_granules, sun.granules);
        const radius = sun.r * frame.k * devicePx;
        gl.uniform1i(u.u_samples, radius < 40 ? 4 : 1); gl.uniform1i(u.u_granulesOn, radius >= OPTIONS.granulesFrom ? 1 : 0);
        gl.bindVertexArray(quad); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.bindVertexArray(null);
        return 1;
      },
      release() { sun = null; },
      destroy() { gl.deleteVertexArray(quad); buffers.forEach(b => gl.deleteBuffer(b)); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLSun = { create, OPTIONS };
})();
