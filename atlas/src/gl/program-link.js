/* The links (DESIGN-V2-G3.md 3.3): the active object's curves in straight pieces (links.js), their arrowheads, the
   references' dashes, the hovered and selected looks, and the focus band of a link stop showing its focus. One
   instanced draw: the instances in the order link 0's pieces, its arrowhead, link 1's pieces, ..., then the band's
   pieces, so that each arrowhead lies over its own stroke and under the later links, and the band over every link.

   A piece is built as the routes' are (context.js, STROKE_PIECE_GLSL); its look comes from the link table, a small
   float texture with a column per link (row 0: colour and opacity; row 1: width, flags, the end's unit tangent),
   rewritten when a hover or selection changes, so that no piece is rebuilt for a look. A link with an arrowhead does
   not light the pixels its arrowhead covers (the stroke times one less the arrowhead's coverage there), as SVG's path
   opacity applies to the stroke and its marker as a group: their overlap is not lit twice. */
(function () {
  'use strict';
  const { CAMERA_GLSL, CAMERA_UNIFORMS, COVERAGE_GLSL, STROKE_PIECE_GLSL, NOWHERE } = window.TauGL;

  // The arrowhead (graph.js's marker: viewBox 0 -4 9 8, refX 8, 6 × 6 stroke widths, path M0,-3.5 L8,0 L0,3.5 Z):
  // 6 sw / 9 a unit, so 8 units long (16/3 sw) and 3.5 units half-wide (7/3 sw), its tip at the curve's end.
  const HEAD_GLSL = `
const float HEAD_LENGTH = 16. / 3., HEAD_HALF = 7. / 3.;
// The arrowhead's coverage at screen point p (CSS px) for a tip, unit direction and stroke width: the signed distance
// to its three edges, the least, as a box filter across it in device px.
float headCover(vec2 p, vec2 tip, vec2 dir, float sw, float size) {
  float s = devicePx(), L = HEAD_LENGTH * sw * size, W = HEAD_HALF * sw * size;
  vec2 n = vec2(-dir.y, dir.x), q = p - tip;
  float along = dot(q, dir), across = dot(q, n);
  // The back edge (along = -L) and the two sides from (-L, ±W) to the tip.
  float back = along + L;
  vec2 e = normalize(vec2(W, L));
  float side1 = -(along * e.x + across * e.y), side2 = -(along * e.x - across * e.y);
  return edgeCover(min(back, min(side1, side2)) * s);
}
`;

  const VERTEX = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${STROKE_PIECE_GLSL}
uniform highp sampler2D u_table;
uniform vec4 u_test;      // the checks' changes (graph.testLinks): arrowhead size factor, exclusion (1 on), dash shift px, 0
in vec2 a_corner;
in vec4 a_p0;
in vec4 a_p1;
in vec4 a_joins;          // the unit tangents before (xy) and after (zw) the piece; 0, 0 at an end. An arrowhead: its direction
in vec4 a_tip;            // the link's end (its arrowhead's tip), high and low
in vec4 a_info;           // along0 (px), slot, kind (0 piece, 1 arrowhead, 2 nothing), 0
out vec2 v_place;         // a piece: (along, across) it, CSS px from its start
out vec2 v_screen;        // the fragment's screen place (CSS px)
flat out vec4 v_paint;    // premultiplied colour
flat out vec4 v_piece;    // length, width, butt at start, butt at end
flat out vec4 v_head;     // the tip (screen px), the direction
flat out vec4 v_flags;    // kind, arrow (excluded under its head), dash, along0
void main() {
  int slot = int(a_info.y + .5);
  vec4 paint = texelFetch(u_table, ivec2(slot, 0), 0), more = texelFetch(u_table, ivec2(slot, 1), 0);
  float kind = a_info.z, width = more.x, flags = more.y;
  bool arrow = mod(flags, 2.) > .5, dash = mod(floor(flags / 2.), 2.) > .5;
  if (kind > 1.5 || paint.a <= 0. || (kind > .5 && !arrow)) { gl_Position = ${NOWHERE}; return; }
  vec2 tip = toScreen(a_tip);
  v_head = vec4(tip, more.zw);
  float size = u_test.x;
  if (kind > .5) {
    // The arrowhead's quad: round the triangle, a device pixel more each way.
    vec2 dir = more.zw, n = vec2(-dir.y, dir.x);
    float L = 16. / 3. * width * size, W = 7. / 3. * width * size, pad = 1. / devicePx();
    vec2 centre = tip - dir * (L * .5);
    vec2 at = centre + dir * (a_corner.x * (L * .5 + pad)) + n * (a_corner.y * (W + pad));
    v_place = vec2(0.); v_screen = at;
    v_piece = vec4(0., width, 0., 0.);
    // The arrowhead is ACCENT whatever the stroke (graph.js's marker fill).
    v_paint = vec4(vec3(223., 193., 134.) / 255. * paint.a, paint.a);
    v_flags = vec4(1., 0., 0., 0.);
    gl_Position = toClip(at);
    return;
  }
  float len;
  vec2 place, at = strokePiece(a_corner, toScreen(a_p0), toScreen(a_p1), a_joins, width, place, len);
  v_place = place; v_screen = at;
  v_piece = vec4(len, width, dot(a_joins.xy, a_joins.xy) > .25 ? 0. : 1., dot(a_joins.zw, a_joins.zw) > .25 ? 0. : 1.);
  v_paint = vec4(paint.rgb * paint.a, paint.a);
  v_flags = vec4(0., arrow && u_test.y > .5 ? 1. : 0., dash ? 1. : 0., a_info.x + u_test.z);
  gl_Position = toClip(at);
}`;

  const FRAGMENT = `#version 300 es
precision highp float;
${CAMERA_GLSL}
${COVERAGE_GLSL}
${HEAD_GLSL}
uniform vec4 u_test;
in vec2 v_place;
in vec2 v_screen;
flat in vec4 v_paint;
flat in vec4 v_piece;
flat in vec4 v_head;
flat in vec4 v_flags;
out vec4 colour;
// The share of a device pixel (w CSS px wide, centred at x px along) that lies on a dash: 2 px on, 6 off, from 0.
float dashCover(float x, float w) {
  float p = mod(x, 8.), a = p - .5 * w, b = p + .5 * w;
  float c = max(0., min(b, 2.) - max(a, 0.)) + max(0., min(b, 10.) - max(a, 8.)) + max(0., min(b, -6.) - max(a, -8.));
  return clamp(c / w, 0., 1.);
}
void main() {
  float s = devicePx(), cover;
  if (v_flags.x > .5) cover = headCover(v_screen, v_head.xy, v_head.zw, v_piece.y, u_test.x);
  else {
    cover = strokeCover(v_place.y * s, v_piece.y * s);
    if (v_piece.z > .5) cover *= edgeCover(v_place.x * s);
    if (v_piece.w > .5) cover *= edgeCover((v_piece.x - v_place.x) * s);
    if (v_flags.z > .5) cover *= dashCover(v_flags.w + v_place.x, 1. / s);
    if (v_flags.y > .5) cover *= 1. - headCover(v_screen, v_head.xy, v_head.zw, v_piece.y, u_test.x);
  }
  if (cover <= 0.) discard;
  colour = v_paint * cover;
}`;

  // Parsed once per colour (the link table is written on every hover or selection change).
  const RGB = new Map(), rgb = hex => RGB.get(hex) || (RGB.set(hex, [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)), RGB.get(hex));

  function create(gl) {
    const prog = TauGL.program(gl, 'links', VERTEX, FRAGMENT, ['a_corner', 'a_p0', 'a_p1', 'a_joins', 'a_tip', 'a_info'], [...CAMERA_UNIFORMS, 'u_table', 'u_test']);
    const layout = TauGLLinks.LINK_LAYOUT, FLOATS = TauGLLinks.LINK_FLOATS;
    let mesh = TauGL.vertexArray(gl, prog, new Float32Array(FLOATS), layout, 1, buffers => TauGL.addQuad(gl, prog, 'a_corner', buffers));
    let capacity = 1, table = null, tableWidth = 0, tableData = new Float32Array(8);
    return {
      upload() {},
      // The instances (links.js, build): the first count sent (all without count); the buffer made the array's size
      // (its tail's room included) when that does not fit.
      setInstances(data, count) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[0]);
        const n = data.length / FLOATS;
        if (n > capacity) { capacity = n; gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); }
        else if (count === undefined || count > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, (count === undefined ? n : count) * FLOATS);
      },
      // Instances from `first` on written again (a dashed link clipped, the band's tail).
      writeInstances(first, data, from, count) {
        if (!count) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[0]);
        gl.bufferSubData(gl.ARRAY_BUFFER, first * FLOATS * 4, data, from * FLOATS, count * FLOATS);
      },
      get capacity() { return capacity; },
      // The link table: per slot (the links in order, then the band) its look { colour, opacity, width, dash, arrow, dir }.
      setTable(looks) {
        const width = Math.max(1, looks.length);
        if (tableData.length < width * 8) tableData = new Float32Array(width * 8);
        looks.forEach((l, i) => {
          const c = rgb(l.colour), o = i * 4, p = (width + i) * 4;
          tableData[o] = c[0]; tableData[o + 1] = c[1]; tableData[o + 2] = c[2]; tableData[o + 3] = l.opacity;
          tableData[p] = l.width; tableData[p + 1] = (l.arrow ? 1 : 0) + (l.dash ? 2 : 0); tableData[p + 2] = l.dir ? l.dir[0] : 1; tableData[p + 3] = l.dir ? l.dir[1] : 0;
        });
        const data = tableData.subarray(0, width * 8);
        if (!table || tableWidth !== width) { if (table) gl.deleteTexture(table); table = TauGL.tableTexture(gl, width, 2, data); tableWidth = width; }
        else { gl.bindTexture(gl.TEXTURE_2D, table); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, 2, gl.RGBA, gl.FLOAT, data); }
      },
      // count instances from the first. test: graph.testLinks ({ headSize, noExclusion, dashShift }).
      draw(frame, count, test) {
        if (!count || !table) return 0;
        const u = prog.uniforms, t = test || {};
        gl.useProgram(prog.program); TauGL.setCamera(gl, prog, frame);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, table); gl.uniform1i(u.u_table, 0);
        gl.uniform4f(u.u_test, t.headSize || 1, t.noExclusion ? 0 : 1, t.dashShift || 0, 0);
        return TauGL.drawRuns(gl, prog, mesh, layout, [0, count]);
      },
      bytes() { return capacity * FLOATS * 4 + tableWidth * 2 * 16; },
      release() {},
      destroy() {
        gl.deleteVertexArray(mesh.vao); mesh.buffers.forEach(b => gl.deleteBuffer(b)); if (table) gl.deleteTexture(table);
        gl.deleteProgram(prog.program); mesh = null; table = null;
      }
    };
  }

  window.TauGLLinkProgram = { create };
})();
