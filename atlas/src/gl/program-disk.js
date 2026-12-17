/* The Mathlib disk's items (graph.js, renderDiskItems, paintDiskItems; DESIGN-V2-G4.md row 5): each a star that keeps
   its size on screen, three round dots one over another (a halo 3.4 times the core's width, a glow twice it, the core),
   the halo and glow in the item's glow colour, the core in its core colour (DISK_STAR: a theorem's gold, a
   definition's blue), at opacities by tier (a landmark's halo .09, glow .3, core 1; a header item's halo 0, glow .18,
   core .8), at the item's place times the disk's scale; the disk's opacity is its group's (under 1 the whole group is
   drawn into a layer laid over the map at it: graph-gl.js, drawDisk). The SVG draws each as round caps
   on strokes of no length with non-scaling widths: here a disc's coverage each (COVERAGE_GLSL discCover), in device px.
   One instanced quad per item of the frame's list, in the list's order (painter's order): the items' data in a float
   texture (scene.js packDisk), the list a buffer of item indices sent when it changes. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL } = window.TauGL;
  const ROW = 1024;

  const VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
uniform highp sampler2D u_items;
uniform vec2 u_disk;      // the disk's scale and opacity this frame
uniform float u_grow;     // the stars' growth (graph.js, diskGrow)
uniform int u_active;     // the item highlighted (its core 1.25 times), or -1
uniform float u_core;     // the checks' factor on the core's width (1)
in vec2 a_corner;
in uint a_item;
out vec2 v_local;
flat out vec3 v_width;    // the halo's, glow's and core's radius, CSS px
flat out vec3 v_alpha;    // their opacities
flat out vec3 v_glow;
flat out vec3 v_core;
void main() {
  int i = int(a_item);
  ivec2 at = ivec2((i % ${ROW}) * 2, i / ${ROW});
  vec4 place = texelFetch(u_items, at, 0), info = texelFetch(u_items, at + ivec2(1, 0), 0);
  float c = info.x * u_grow * (i == u_active ? 1.25 : 1.) * u_core;  // the core's width, CSS px (not times the box's fit: non-scaling)
  bool landmark = info.z > .5, theorem = info.y > .5;
  v_width = vec3(1.7 * c, c, .5 * c);
  v_alpha = landmark ? vec3(.09, .3, 1.) : vec3(0., .18, .8);
  v_glow = theorem ? vec3(${0xf0 / 255}, ${0xc4 / 255}, ${0x6e / 255}) : vec3(${0x7a / 255}, ${0xa3 / 255}, 1.);
  v_core = theorem ? vec3(1., ${0xf4 / 255}, ${0xdc / 255}) : vec3(${0xee / 255}, ${0xf4 / 255}, 1.);
  float reach = (landmark ? v_width.x : v_width.y) + 1.5 / devicePx();
  v_local = a_corner * reach;
  gl_Position = toClip(toScreen(vec4(place.xy * u_disk.x, place.zw * u_disk.x)) + v_local);
}`;

  const FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
uniform vec2 u_disk;
in vec2 v_local;
flat in vec3 v_width;
flat in vec3 v_alpha;
flat in vec3 v_glow;
flat in vec3 v_core;
out vec4 colour;
vec4 over(vec4 top, vec4 under) { return top + under * (1. - top.a); }
void main() {
  float s = devicePx(), d = length(v_local) * s;
  vec4 c = vec4(v_glow, 1.) * (v_alpha.x * discCover(d, v_width.x * s));
  c = over(vec4(v_glow, 1.) * (v_alpha.y * discCover(d, v_width.y * s)), c);
  c = over(vec4(v_core, 1.) * (v_alpha.z * discCover(d, v_width.z * s)), c);
  c *= u_disk.y;
  if (c.a <= 0.) discard;
  colour = c;
}`;

  // The disk's group at an opacity under 1 (the peek, and the tweens to and from it): graph.js's group opacity applies to
  // the group as one layer, so its marks are drawn at full opacity into a layer of the drawing buffer's size and the
  // layer is laid over the map at the group's opacity (premultiplied: every channel times it).
  const LAYER_VERTEX = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0., 1.); }`;
  const LAYER_FRAGMENT = `#version 300 es
precision highp float;
uniform highp sampler2D u_layer;
uniform float u_opacity;
out vec4 colour;
void main() { vec4 c = texelFetch(u_layer, ivec2(gl_FragCoord.xy), 0) * u_opacity; if (c.a <= 0.) discard; colour = c; }`;

  function create(gl) {
    const prog = TauGL.program(gl, 'disk items', VERTEX, FRAGMENT, ['a_corner', 'a_item'], [...CAMERA_UNIFORMS, 'u_items', 'u_disk', 'u_grow', 'u_active', 'u_core']);
    const layerProg = TauGL.program(gl, 'disk layer', LAYER_VERTEX, LAYER_FRAGMENT, ['a_pos'], ['u_layer', 'u_opacity']);
    const layerVao = gl.createVertexArray(), layerBuffer = gl.createBuffer();
    gl.bindVertexArray(layerVao); gl.bindBuffer(gl.ARRAY_BUFFER, layerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    let layer = null;
    const vao = gl.createVertexArray(), buffers = [], list = gl.createBuffer(), location = prog.attributes.indexOf('a_item');
    gl.bindVertexArray(vao);
    TauGL.addQuad(gl, prog, 'a_corner', buffers);
    gl.bindBuffer(gl.ARRAY_BUFFER, list);
    gl.enableVertexAttribArray(location); gl.vertexAttribIPointer(location, 1, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(location, 1);
    gl.bindVertexArray(null);
    let texture = null, capacity = 0, count = 0, sent = null;
    return {
      upload(scene) {
        if (texture) { gl.deleteTexture(texture); texture = null; }
        sent = null; count = 0;
        const disk = scene.disk;
        if (!disk || !disk.n) return;
        texture = TauGL.tableTexture(gl, ROW * 2, disk.rows, disk.data);
      },
      // The frame's list (item indices, the first n of items): sent when it differs from what was sent (version).
      list(items, n, version) {
        if (sent === version && count === n) return false;
        gl.bindBuffer(gl.ARRAY_BUFFER, list);
        if (n > capacity) { capacity = Math.max(n, 1024); gl.bufferData(gl.ARRAY_BUFFER, capacity * 4, gl.DYNAMIC_DRAW); }
        if (n) gl.bufferSubData(gl.ARRAY_BUFFER, 0, items, 0, n);
        sent = version; count = n;
        return true;
      },
      get bytes() { return capacity * 4 + (layer ? layer.bytes : 0); },
      // The group's layer (made on first need, of the drawing buffer's size), cleared, bound as the target: its fbo.
      layerBegin(buffer) {
        if (!layer) layer = TauGL.mapTarget(gl);
        layer.ensure(buffer[0], buffer[1]);
        gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fbo);
        gl.viewport(0, 0, buffer[0], buffer[1]);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        return layer.fbo;
      },
      // The layer laid over target (the frame's: the map texture, or the canvas) at opacity.
      layerEnd(target, buffer, opacity) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target || null);
        gl.viewport(0, 0, buffer[0], buffer[1]);
        gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(layerProg.program);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, layer.texture); gl.uniform1i(layerProg.uniforms.u_layer, 0); gl.uniform1f(layerProg.uniforms.u_opacity, opacity);
        gl.bindVertexArray(layerVao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null);
        return 1;
      },
      // The layer let go (the disk at full opacity again).
      layerRelease() { if (layer) { layer.release(); layer = null; } },
      // Items from..to of the list (painter's order); look: { s, o, grow, active (item index or -1), core (checks: 1) }.
      draw(frame, look, from, to) {
        if (!texture || to <= from || !(look.s > 0) || !(look.o > 0)) return 0;
        gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame);
        const u = prog.uniforms;
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture); gl.uniform1i(u.u_items, 0);
        gl.uniform2f(u.u_disk, look.s, look.o); gl.uniform1f(u.u_grow, look.grow); gl.uniform1i(u.u_active, look.active); gl.uniform1f(u.u_core, look.core || 1);
        gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, list);
        gl.vertexAttribIPointer(location, 1, gl.UNSIGNED_INT, 0, from * 4);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, to - from);
        gl.vertexAttribIPointer(location, 1, gl.UNSIGNED_INT, 0, 0);
        gl.bindVertexArray(null);
        return 1;
      },
      destroy() { if (layer) layer.release(); gl.deleteVertexArray(layerVao); gl.deleteBuffer(layerBuffer); gl.deleteProgram(layerProg.program); if (texture) gl.deleteTexture(texture); gl.deleteBuffer(list); gl.deleteVertexArray(vao); buffers.forEach(b => gl.deleteBuffer(b)); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLDiskProgram = { create };
})();
