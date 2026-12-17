/* The sun, Mathlib at the centre (graph.js, drawCore; inventory 1.10; D8): drawn procedurally in one quad, so that it
   is sharp at any scale. Each pixel is worked out as the SVG renderer layers it: the corona (a radial gradient on a
   disc of 2.1 radii), the disc (a gradient darkening to its rim), 90 faint granules and two spots of two discs each.
   SVG gradients blend their stops' colours and opacities apart (not premultiplied), as here; the layers are then laid
   over one another premultiplied. Edges are covered by area (context.js, discCover); while the sun is small on screen
   each pixel is sampled 4 by 4, so that its granules and spots, then under a pixel or two, give their share of light.
   Nothing about the sun changes with the disk's state or with time: it is drawn as part of each frame and asks for none.
   The granules are looked up in a grid (bin): a pixel tries only the few whose antialiased edge can reach its cell, not
   all 90, unless its (sub)pixel is wider than the grid's margin allows (the sun a few pixels across), when it tries
   them all. The granules are one colour, so the order they are laid in does not change the sum: the grid's picture is
   the full loop's to rounding. */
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
  // The granules' grid: GRID by GRID cells over [-1, 1]² (radius units); a granule is in each cell that its disc grown
  // by MARGIN reaches. A granule's antialiased edge (context.js, discCover) reaches at most its radius and 1.2 (sub)pixel
  // widths w past its centre (sqrt(r² - w²/12) + w/2 for r >= .75 w, 1.192 w below), so a (sub)pixel with 1.2 w <=
  // MARGIN finds in its cell every granule that covers any of it.
  const GRID = 16, MARGIN = .03;
  // The cells as a table: row c (cell x + GRID y) holds the cell's granules (x, y, radius, opacity), radius 0 after the
  // last; slots: the longest row's length.
  function bin(granules) {
    const cells = Array.from({ length: GRID * GRID }, () => []), size = 2 / GRID;
    for (let i = 0; i < granules.length / 4; i++) {
      const x = granules[i * 4], y = granules[i * 4 + 1], reach = granules[i * 4 + 2] + MARGIN;
      for (let cy = 0; cy < GRID; cy++) for (let cx = 0; cx < GRID; cx++) {
        const left = -1 + cx * size, top = -1 + cy * size;
        const dx = Math.max(left - x, 0, x - left - size), dy = Math.max(top - y, 0, y - top - size);
        if (dx * dx + dy * dy <= reach * reach * 1.0001) cells[cy * GRID + cx].push(i);
      }
    }
    const slots = Math.max(1, ...cells.map(c => c.length)), data = new Float32Array(slots * GRID * GRID * 4);
    cells.forEach((list, c) => list.forEach((i, s) => data.set(granules.subarray(i * 4, i * 4 + 4), (c * slots + s) * 4)));
    return { slots, data, cells };
  }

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
uniform highp sampler2D u_cells;
uniform int u_slots;
uniform int u_samples;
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
    if (1.2 * w <= ${MARGIN.toFixed(3)}) {
      ivec2 cell = ivec2(clamp(floor((q + 1.) * ${(GRID / 2).toFixed(1)}), 0., ${(GRID - 1).toFixed(1)}));
      int row = cell.x + ${GRID} * cell.y;
      for (int i = 0; i < 90; i++) {
        if (i >= u_slots) break;
        vec4 n = texelFetch(u_cells, ivec2(i, row), 0);
        if (n.z <= 0.) break;
        float cover = discCover(length(q - n.xy) / w, n.z / w);
        if (cover > 0.) c = lay(c, ${hex('#fff4cc')}, n.w * cover);
      }
    } else {
      for (int i = 0; i < 90; i++) {
        vec4 n = u_granules[i];
        float cover = discCover(length(q - n.xy) / w, n.z / w);
        if (cover > 0.) c = lay(c, ${hex('#fff4cc')}, n.w * cover);
      }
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
    const prog = TauGL.program(gl, 'sun', VERTEX, FRAGMENT, ['a_corner'], [...CAMERA_UNIFORMS, 'u_sunHi', 'u_sunLo', 'u_r', 'u_granules', 'u_cells', 'u_slots', 'u_samples']);
    const quad = gl.createVertexArray(), buffers = [];
    gl.bindVertexArray(quad); TauGL.addQuad(gl, prog, 'a_corner', buffers); gl.bindVertexArray(null);
    let sun = null, cells = null, slots = 0;
    const drop = () => { if (cells) gl.deleteTexture(cells); cells = null; };
    return {
      upload(scene) {
        sun = scene.sun || null; drop();
        if (sun) { const grid = bin(sun.granules); slots = grid.slots; cells = TauGL.tableTexture(gl, slots, GRID * GRID, grid.data); }
      },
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
        gl.uniform1i(u.u_samples, sun.r * frame.k * devicePx < 40 ? 4 : 1);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cells); gl.uniform1i(u.u_cells, 0); gl.uniform1i(u.u_slots, slots);
        gl.bindVertexArray(quad); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.bindVertexArray(null);
        return 1;
      },
      release() { sun = null; drop(); },
      destroy() { drop(); gl.deleteVertexArray(quad); buffers.forEach(b => gl.deleteBuffer(b)); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLSun = { create, bin, GRID, MARGIN };
})();
