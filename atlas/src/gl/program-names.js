/* The names' program (DESIGN-V2-G2B.md section 4): one instanced quad per line of a name, read from the text atlas
   (text-atlas.js) texel for texel. Per instance (32 bytes): the quad's corner and size in drawing-buffer pixels and its
   place on its page (float32 × 6), then its fill and halo colours, premultiplied (RGBA8, normalised). Each group of
   quads (the ring labels, drawn in the field pass; the names, drawn last) is drawn with one call per page it uses.
   Fragment: fill · coverage + halo · halo coverage · (1 − coverage), the SVG's paint order (halo under fill), times the
   group's alpha (1 but for the disk's names fading in). */
(function () {
  'use strict';
  const VERTEX = `#version 300 es
precision highp float;
uniform vec2 u_buffer;
in vec2 a_corner;
in vec4 a_rect;
in vec2 a_uv;
in vec4 a_fill;
in vec4 a_halo;
out vec2 v_uv;
out vec4 v_fill;
out vec4 v_halo;
void main() {
  vec2 c = (a_corner + 1.) * .5, at = a_rect.xy + c * a_rect.zw;
  v_uv = a_uv + c * a_rect.zw; v_fill = a_fill; v_halo = a_halo;
  gl_Position = vec4(at.x / u_buffer.x * 2. - 1., 1. - at.y / u_buffer.y * 2., 0., 1.);
}`;
  const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_page;
uniform float u_alpha;
in vec2 v_uv;
in vec4 v_fill;
in vec4 v_halo;
out vec4 colour;
void main() {
  vec2 t = texelFetch(u_page, ivec2(floor(v_uv)), 0).rg;
  colour = (v_fill * t.r + v_halo * t.g * (1. - t.r)) * u_alpha;
  if (colour.a <= 0.) discard;
}`;
  const STRIDE = 32;

  function create(gl) {
    const prog = TauGL.program(gl, 'names', VERTEX, FRAGMENT, ['a_corner', 'a_rect', 'a_uv', 'a_fill', 'a_halo'], ['u_buffer', 'u_page', 'u_alpha']);
    // A group: its vertex array and buffer, its instances' bytes (grown as needed) and how many of them are on each page.
    function group() {
      const vao = gl.createVertexArray(), buffers = [], buffer = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const at = name => prog.attributes.indexOf(name);
      [['a_rect', 4, gl.FLOAT, false, 0], ['a_uv', 2, gl.FLOAT, false, 16], ['a_fill', 4, gl.UNSIGNED_BYTE, true, 24], ['a_halo', 4, gl.UNSIGNED_BYTE, true, 28]].forEach(([name, size, type, norm, offset]) => {
        gl.enableVertexAttribArray(at(name)); gl.vertexAttribPointer(at(name), size, type, norm, STRIDE, offset); gl.vertexAttribDivisor(at(name), 1);
      });
      TauGL.addQuad(gl, prog, 'a_corner', buffers);
      gl.bindVertexArray(null);
      buffers.push(buffer);
      const bytes = new ArrayBuffer(STRIDE * 64);
      return { vao, buffer, buffers, bytes, f: new Float32Array(bytes), b: new Uint8Array(bytes), count: 0, pages: [0, 0], sent: 0 };
    }
    // disk: the open disk's names while they fade in (graph-gl.js, diskNameFade), drawn after the others at an opacity.
    const groups = { rings: group(), names: group(), disk: group() };
    return {
      groups,
      // Fills a group from quads: { page, x, y, w, h, u, v, fill: [r, g, b, a] premultiplied 0-255, halo: [...] } in
      // drawing order; written page by page (order kept within a page) and sent to its buffer.
      fill(name, quads) {
        const g = groups[name], n = quads.length;
        if (g.bytes.byteLength < n * STRIDE) { g.bytes = new ArrayBuffer(Math.max(n * STRIDE, g.bytes.byteLength * 2)); g.f = new Float32Array(g.bytes); g.b = new Uint8Array(g.bytes); }
        const f = g.f, b = g.b;
        let i = 0;
        g.pages[0] = g.pages[1] = 0;
        for (let p = 0; p < 2; p++) for (const q of quads) {
          if (q.page !== p) continue;
          const o = i * 8;
          f[o] = q.x; f[o + 1] = q.y; f[o + 2] = q.w; f[o + 3] = q.h; f[o + 4] = q.u; f[o + 5] = q.v;
          b.set(q.fill, o * 4 + 24); b.set(q.halo, o * 4 + 28);
          g.pages[p]++; i++;
        }
        g.count = i;
        if (!i) return;  // nothing to send (a length of 0 would send the whole array)
        gl.bindBuffer(gl.ARRAY_BUFFER, g.buffer);
        // The buffer made again only when it grows (the array's size); else its first quads written over.
        if ((g.capacity || 0) < g.bytes.byteLength) { g.capacity = g.bytes.byteLength; gl.bufferData(gl.ARRAY_BUFFER, b, gl.DYNAMIC_DRAW); }
        else gl.bufferSubData(gl.ARRAY_BUFFER, 0, b, 0, i * STRIDE);
      },
      // Draws a group: textures, the pages; alpha (default 1) scales the whole group (premultiplied).
      draw(frame, name, textures, alpha) {
        const g = groups[name];
        if (!g.count) return 0;
        const u = prog.uniforms;
        gl.useProgram(prog.program);
        gl.uniform2f(u.u_buffer, frame.buffer[0], frame.buffer[1]);
        gl.uniform1i(u.u_page, 0); gl.uniform1f(u.u_alpha, alpha === undefined ? 1 : alpha); gl.activeTexture(gl.TEXTURE0);
        gl.bindVertexArray(g.vao); gl.bindBuffer(gl.ARRAY_BUFFER, g.buffer);
        let first = 0, draws = 0;
        for (let p = 0; p < 2; p++) {
          const count = g.pages[p];
          if (!count || !textures[p]) { first += count; continue; }
          gl.bindTexture(gl.TEXTURE_2D, textures[p]);
          // The per-instance attributes pointed at this page's first instance.
          const at = name => prog.attributes.indexOf(name), base = first * STRIDE;
          gl.vertexAttribPointer(at('a_rect'), 4, gl.FLOAT, false, STRIDE, base); gl.vertexAttribPointer(at('a_uv'), 2, gl.FLOAT, false, STRIDE, base + 16);
          gl.vertexAttribPointer(at('a_fill'), 4, gl.UNSIGNED_BYTE, true, STRIDE, base + 24); gl.vertexAttribPointer(at('a_halo'), 4, gl.UNSIGNED_BYTE, true, STRIDE, base + 28);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
          first += count; draws++;
        }
        gl.bindVertexArray(null);
        return draws;
      },
      upload() {},
      destroy() { Object.values(groups).forEach(g => { gl.deleteVertexArray(g.vao); g.buffers.forEach(b => gl.deleteBuffer(b)); }); gl.deleteProgram(prog.program); }
    };
  }

  window.TauGLNames = Object.assign(window.TauGLNames || {}, { program: { create } });
})();
