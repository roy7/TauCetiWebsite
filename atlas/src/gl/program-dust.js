/* The areas' dust on the sector map (graph.js, drawGalaxies, paintDust, paintGalaxyDust; inventory 1.13): specks of a
   fixed size on screen, far (every point) and near (every third), with fades and grain that follow the scale.

   Why two passes: the SVG renderer draws each brightness class of an area as one path, so where its specks overlap
   they are one shape, not two layers (a stroke's coverage is the union of its parts), and each path's opacity, then the
   far or near group's fade, apply to that union. Drawn one by one with blending, dense dust would come out brighter.
   So the specks are drawn first into a texture of the chart's size, each class into its own channel with MAX blending
   (the union's coverage, near enough) and the area's number into alpha; then one full-chart pass composes each pixel
   as the SVG does: the three classes over one another at their opacities in the area's colour, times the group's fade.
   Neighbouring areas' wedges do not overlap, and their dust lies inside them, so one texture holds them all (up to 255
   areas: more are drawn in groups of 255, a texture each, scene.js packDust).
   The texture reaches a few pixels past the chart on every side: a point is dropped whole when its centre is outside
   the viewport, so a speck whose centre is just past the chart's edge, half of which the SVG renderer shows, would be
   lost at the edge of a texture of the chart's size. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL } = window.TauGL;

  // The scale's effects (graph.js, render and paintGalaxyDust), here so that the shaders and the decision to draw a pass
  // at all agree. radius: a typical roadmap's size on screen (30 map units).
  const GLSL = `
float clamp01(float x) { return clamp(x, 0., 1.); }
float grainOf(float k) { return 1. + .6 * clamp01((12. - 30. * k) / 8.); }
float farFade(float k) { return clamp01((22. - 30. * k) / 8.); }
float nearFade(float k) { float radius = 30. * k; return .34 * clamp01((radius - 2.5) / 2.) * clamp01((60. - radius) / 20.); }
`;
  const clamp01 = x => Math.max(0, Math.min(1, x));
  const fades = k => ({ far: clamp01((22 - 30 * k) / 8), near: .34 * clamp01((30 * k - 2.5) / 2) * clamp01((60 - 30 * k) / 20) });

  const SPECK_VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${GLSL}
uniform int u_near;
uniform float u_scale;  // the camera's scale (the box's fit left out: frameCamera)
uniform vec2 u_pad;     // the texture's margin round the chart, CSS px
uniform float u_maxPoint; // the largest point size the context draws (ALIASED_POINT_SIZE_RANGE)
in vec4 a_pos;
in float a_class;
in float a_galaxy;
flat out float v_radius;
flat out float v_size;
flat out vec4 v_key;
void main() {
  int c = int(a_class + .5);
  // A far speck is 1.2, 1.6 or 2 px wide by class, times the grain; a near one .9 px.
  float width = u_near == 1 ? .9 : (c == 0 ? 1.2 : c == 1 ? 1.6 : 2.) * grainOf(u_scale);
  // A point sprite, in device pixels: the speck and a pixel and a half of antialiasing round it.
  float s = devicePx(), r = width * .5 * s;
  // Past the context's largest point the sprite is cut to it: its antialiasing and, past that, the speck's edge.
  v_radius = r; v_size = min(2. * (max(r, .75) + 1.5), u_maxPoint); gl_PointSize = v_size;
  v_key = vec4(c == 0 ? 1. : 0., c == 1 ? 1. : 0., c == 2 ? 1. : 0., a_galaxy / 255.);
  // The chart's place in the texture, which has the margin u_pad round it.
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
  // The pixel's offset from the speck's centre, in device pixels (a point's fragments are measured from its centre).
  float cover = discCover(length((gl_PointCoord - .5) * v_size), v_radius);
  if (cover <= 0.) discard;
  colour = vec4(v_key.rgb * cover, v_key.a);
}`;

  const COMPOSE_VERTEX = `#version 300 es
precision highp float;
in vec2 a_corner;
void main() { gl_Position = vec4(a_corner, 0., 1.); }`;

  const COMPOSE_FRAGMENT = `#version 300 es
precision highp float;
${GLSL}
uniform highp sampler2D u_dust;
uniform highp sampler2D u_galaxies;
uniform float u_scale;
uniform int u_near;
uniform int u_margin;  // the texture's margin, device px
uniform int u_base;    // the first area of the group drawn
out vec4 colour;
void main() {
  vec4 t = texelFetch(u_dust, ivec2(gl_FragCoord.xy) + u_margin, 0);
  int key = int(t.a * 255. + .5);
  if (key == 0) discard;
  int g = u_base + key - 1;
  // Row 0 of the table: the area's dust colour and base opacity; a class's opacity is the base times .5, 1 or 1.5.
  vec4 row = texelFetch(u_galaxies, ivec2(g, 0), 0);
  vec3 o = min(vec3(.95), row.a * vec3(.5, 1., 1.5));
  float union_ = 1. - (1. - t.r * o.x) * (1. - t.g * o.y) * (1. - t.b * o.z);
  float alpha = union_ * (u_near == 1 ? nearFade(u_scale) : farFade(u_scale));
  if (alpha <= 0.) discard;
  colour = vec4(row.rgb * alpha, alpha);
}`;

  function create(gl) {
    const specks = TauGL.program(gl, 'dust specks', SPECK_VERTEX, SPECK_FRAGMENT, ['a_pos', 'a_class', 'a_galaxy'], [...CAMERA_UNIFORMS, 'u_near', 'u_scale', 'u_pad', 'u_maxPoint']);
    const compose = TauGL.program(gl, 'dust composition', COMPOSE_VERTEX, COMPOSE_FRAGMENT, ['a_corner'], ['u_dust', 'u_galaxies', 'u_scale', 'u_near', 'u_margin', 'u_base']);
    // The largest speck needs a point about 2 × (1.6 × device px + 1.5) wide (13 at a ratio of 3); WebGL promises 1.
    const pointRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE), maxPoint = pointRange && pointRange[1] > 0 ? pointRange[1] : 1;
    const screen = gl.createVertexArray(), screenBuffers = [];
    gl.bindVertexArray(screen); TauGL.addQuad(gl, compose, 'a_corner', screenBuffers); gl.bindVertexArray(null);
    let far = null, near = null, groups = [], target = null;

    // The texture the specks are drawn into, at the drawing buffer's size (made again when that changes).
    function targetFor(width, height) {
      if (target && target.width === width && target.height === height) return target;
      if (target) { gl.deleteFramebuffer(target.fbo); gl.deleteTexture(target.texture); }
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach(p => gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST));
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(p => gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      target = { width, height, texture, fbo };
      return target;
    }

    return {
      fades,
      upload(scene) {
        this.release();
        // One point per speck, in one draw: specks are a few pixels wide (points are cut to the context's largest size, see
        // the vertex shader), and points need no instancing (which software renderers, such as headless Chromium's, draw
        // one instance at a time).
        const make = data => data.length ? TauGL.vertexArray(gl, specks, data, TauGLScene.DUST_LAYOUT, 0) : null;
        far = make(scene.dust.far); near = make(scene.dust.near); groups = scene.dust.groups;
      },
      // One pass, far or near: nothing is drawn while its fade is 0 (the SVG renderer hides the group then). Two draws
      // for each group of areas (one, unless there are more than 255).
      draw(frame, which, table) {
        const mesh = which === 'near' ? near : far;
        if (!mesh || !(fades(frame.scale)[which] > 0)) return 0;
        // The margin: the largest speck's half width (the far class 2, at the grain's most) and a pixel to spare.
        const s = .5 * (frame.px[0] + frame.px[1]), margin = Math.min(Math.ceil(maxPoint / 2), Math.ceil(1.6 * s + 1.5)) + 1;
        const into = targetFor(frame.buffer[0] + 2 * margin, frame.buffer[1] + 2 * margin), nearFlag = which === 'near' ? 1 : 0;
        let draws = 0;
        groups.forEach(group => {
          const [first, count] = group[which];
          if (!count) return;
          gl.bindFramebuffer(gl.FRAMEBUFFER, into.fbo);
          gl.viewport(0, 0, into.width, into.height);
          gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
          gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
          const u = specks.uniforms;
          gl.useProgram(specks.program); TauGL.setCamera(gl, specks, frame); gl.uniform1i(u.u_near, nearFlag); gl.uniform1f(u.u_scale, frame.scale);
          gl.uniform2f(u.u_pad, margin / frame.px[0], margin / frame.px[1]); gl.uniform1f(u.u_maxPoint, maxPoint);
          gl.bindVertexArray(mesh.vao); gl.drawArrays(gl.POINTS, first, count);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, frame.buffer[0], frame.buffer[1]);
          gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          const c = compose.uniforms;
          gl.useProgram(compose.program);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, into.texture); gl.uniform1i(c.u_dust, 0);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, table); gl.uniform1i(c.u_galaxies, 1);
          gl.uniform1f(c.u_scale, frame.scale); gl.uniform1i(c.u_near, nearFlag); gl.uniform1i(c.u_margin, margin); gl.uniform1i(c.u_base, group.base);
          gl.bindVertexArray(screen); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.bindVertexArray(null);
          gl.activeTexture(gl.TEXTURE0);
          draws += 2;
        });
        return draws;
      },
      release() {
        [far, near].forEach(mesh => { if (mesh) { gl.deleteVertexArray(mesh.vao); mesh.buffers.forEach(b => gl.deleteBuffer(b)); } });
        far = near = null; groups = [];
      },
      destroy() {
        this.release();
        if (target) { gl.deleteFramebuffer(target.fbo); gl.deleteTexture(target.texture); target = null; }
        gl.deleteVertexArray(screen); screenBuffers.forEach(b => gl.deleteBuffer(b));
        gl.deleteProgram(specks.program); gl.deleteProgram(compose.program);
      }
    };
  }

  window.TauGLDust = { create, fades };
})();
