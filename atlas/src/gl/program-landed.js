/* The landed pull requests' clouds (graph.js, drawLanded and render; inventory 1.15): specks of a fixed size on screen
   that grow closer in, in four paths (a glow round the bright stars, then bright, medium and faint), the whole layer
   half as bright from far away.

   As with the areas' dust (program-dust.js, which says why), the SVG renderer draws each path as one shape, the
   union of its specks, and the layer's opacity applies to the layer as a whole: so the specks are drawn first into the
   renderer's speck texture (context.js, scratch), each path into its own channel with MAX blending, and one full-chart
   pass composes each pixel as the SVG does, the four paths over one another in their colours and opacities, times the
   layer's. One difference: the SVG renderer draws each roadmap's four paths in turn, while here every roadmap's specks
   of a path are one shape, so where two roadmaps' clouds overlap, the later one's glow does not lie over the
   earlier one's faint stars (and overlapping specks of one path add no light), a small difference where clouds meet. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL, SPREAD_GLSL, SPREAD_MAX } = window.TauGL;

  // The scale's effects (graph.js, render): the specks grow up to four and a half times from scale .5 on, and the
  // layer is half as bright until a roadmap's size on screen (30 map units) is past 4 px, at full strength past 12.
  const GLSL = `
float growOf(float k) { return clamp(sqrt(k / .5), 1., 4.5); }
float layerOpacity(float k) { return .5 + .5 * clamp((30. * k - 4.) / 8., 0., 1.); }
`;
  const grow = k => Math.max(1, Math.min(4.5, Math.sqrt(k / .5)));
  // The paths' widths in px (round caps: a dot as wide), colours and opacities (graph.js's styles), in drawing order.
  const WIDTHS = [4.2, 1.8, 1.2, .8];

  const SPECK_VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${GLSL}
${SPREAD_GLSL}
uniform float u_spread;   // the specks' spread on (1) or off (frame.spread)
uniform float u_scale;    // the camera's scale (the box's fit left out: frameCamera)
uniform vec2 u_pad;       // the texture's margin round the chart, CSS px
uniform float u_maxPoint; // the largest point size the context draws
in vec4 a_pos;
in float a_class;
flat out float v_radius;
flat out float v_size;
flat out vec4 v_key;
void main() {
  int c = int(a_class + .5);
  float width = (c == 0 ? ${WIDTHS[0]} : c == 1 ? ${WIDTHS[1]} : c == 2 ? ${WIDTHS[2]} : ${WIDTHS[3]}) * growOf(u_scale) * speckWidth(a_pos.xy, u_spread);
  float s = devicePx(), r = width * .5 * s;
  v_radius = r; v_size = min(2. * (max(r, .75) + 1.5), u_maxPoint); gl_PointSize = v_size;
  v_key = vec4(c == 0 ? 1. : 0., c == 1 ? 1. : 0., c == 2 ? 1. : 0., c == 3 ? 1. : 0.);
  vec2 screen = toScreen(a_pos) + u_pad, size = u_view + 2. * u_pad;
  gl_Position = vec4(screen.x / size.x * 2. - 1., 1. - screen.y / size.y * 2., 0., 1.);
}`;

  const SPECK_FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
flat in float v_radius;
flat in float v_size;
flat in vec4 v_key;
out vec4 colour;
void main() {
  float cover = discCover(length((gl_PointCoord - .5) * v_size), v_radius);
  if (cover <= 0.) discard;
  colour = v_key * cover;
}`;

  const COMPOSE_VERTEX = `#version 300 es
precision highp float;
in vec2 a_corner;
void main() { gl_Position = vec4(a_corner, 0., 1.); }`;

  // The paths in order, each over the ones before: glow #7aa3ff at .22, bright #f6f9ff at .95, medium #d6e2ff at .78,
  // faint #9fb8ec at .6 (graph.js's styles); premultiplied, then times the layer's opacity.
  const COMPOSE_FRAGMENT = `#version 300 es
precision highp float;
${GLSL}
uniform highp sampler2D u_specks;
uniform float u_scale;
uniform int u_margin;
out vec4 colour;
vec4 over(vec4 top, vec4 under) { return top + under * (1. - top.a); }
vec4 paint(vec3 rgb, float alpha) { return vec4(rgb * alpha, alpha); }
void main() {
  vec4 t = texelFetch(u_specks, ivec2(gl_FragCoord.xy) + u_margin, 0);
  if (t.r + t.g + t.b + t.a <= 0.) discard;
  vec4 c = paint(vec3(122., 163., 255.) / 255., t.r * .22);
  c = over(paint(vec3(246., 249., 255.) / 255., t.g * .95), c);
  c = over(paint(vec3(214., 226., 255.) / 255., t.b * .78), c);
  c = over(paint(vec3(159., 184., 236.) / 255., t.a * .6), c);
  colour = c * layerOpacity(u_scale);
}`;

  function create(gl, scratch) {
    const specks = TauGL.program(gl, 'landed specks', SPECK_VERTEX, SPECK_FRAGMENT, ['a_pos', 'a_class'], [...CAMERA_UNIFORMS, 'u_scale', 'u_pad', 'u_maxPoint', 'u_spread']);
    const compose = TauGL.program(gl, 'landed composition', COMPOSE_VERTEX, COMPOSE_FRAGMENT, ['a_corner'], ['u_specks', 'u_scale', 'u_margin']);
    const pointRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE), maxPoint = pointRange && pointRange[1] > 0 ? pointRange[1] : 1;
    const screen = gl.createVertexArray(), screenBuffers = [];
    gl.bindVertexArray(screen); TauGL.addQuad(gl, compose, 'a_corner', screenBuffers); gl.bindVertexArray(null);
    let mesh = null, count = 0;

    return {
      // The clouds of the landed counts given (scene.landed, packed by graph-gl.js when the universe or the counts come).
      upload(scene) {
        this.release();
        const data = scene.landed;
        if (!data || !data.length) return;
        mesh = TauGL.vertexArray(gl, specks, data, TauGLScene.LANDED_LAYOUT, 0); count = data.length / 5;
      },
      // Two draws: the specks into the texture, the texture onto the chart.
      draw(frame) {
        if (!mesh || !count) return 0;
        // The margin: the glow's half width at its largest growth now, and a pixel to spare, within the largest texture.
        const s = .5 * (frame.px[0] + frame.px[1]), spread = frame.spread ? SPREAD_MAX : 1, wanted = g => Math.min(Math.ceil(maxPoint / 2), Math.ceil(WIDTHS[0] * g * spread * .5 * s + 1.5)) + 1;
        const margin = scratch.margin(frame.buffer, wanted(grow(frame.scale)));
        const into = scratch.get(frame.buffer, margin, wanted(4.5));
        gl.bindFramebuffer(gl.FRAMEBUFFER, into.fbo);
        gl.viewport(0, 0, into.width, into.height);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
        const u = specks.uniforms;
        gl.useProgram(specks.program); TauGL.setCamera(gl, specks, frame); gl.uniform1f(u.u_scale, frame.scale);
        gl.uniform2f(u.u_pad, margin / frame.px[0], margin / frame.px[1]); gl.uniform1f(u.u_maxPoint, maxPoint); gl.uniform1f(u.u_spread, frame.spread ? 1 : 0);
        gl.bindVertexArray(mesh.vao); gl.drawArrays(gl.POINTS, 0, count);
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame.target || null);  // the frame's target: the map texture (G3, 8.2), or the canvas
        gl.viewport(0, 0, frame.buffer[0], frame.buffer[1]);
        gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const c = compose.uniforms;
        gl.useProgram(compose.program);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, into.texture); gl.uniform1i(c.u_specks, 0);
        gl.uniform1f(c.u_scale, frame.scale); gl.uniform1i(c.u_margin, margin);
        gl.bindVertexArray(screen); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.bindVertexArray(null);
        return 2;
      },
      release() { if (mesh) { gl.deleteVertexArray(mesh.vao); mesh.buffers.forEach(b => gl.deleteBuffer(b)); mesh = null; count = 0; } },
      destroy() {
        this.release();
        gl.deleteVertexArray(screen); screenBuffers.forEach(b => gl.deleteBuffer(b));
        gl.deleteProgram(specks.program); gl.deleteProgram(compose.program);
      }
    };
  }

  window.TauGLLanded = { create, grow };
})();
