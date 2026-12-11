/* The names' text atlas (DESIGN-V2-G2B.md section 2; D6): each line of a name rasterised once, per look, with Canvas 2D
   into a bounded set of RG8 pages (text coverage in R, halo coverage in G), and drawn from there as quads.

   Two parts: the allocator (Allocator: where each cell lies, which are kept, which go; pure, tested in Node by
   gl-text-atlas.test.mjs) and the pages themselves (create: measuring, rasterising and uploading; the browser's).

   A frame works in three phases (2.3): touch every cell it draws that exists (it and its shelf get the frame's stamp),
   then allocate and rasterise the missing ones, then build the quads. A cell stamped this frame is never evicted. */
(function () {
  'use strict';
  const CLASS = 4;  // shelf heights in steps of this many texels

  // ----- the allocator ----------------------------------------------------------------------------------------------
  // Pages of width × height texels (at most maxPages), each a stack of shelves from the top down. A shelf has a height
  // for its life and holds cells of one height class (cls) side by side; a cell is { key, page, x, y, w, h } and stays
  // the same object while it lives, also when a page reset moves it (then it is listed in fresh again). Keys are any
  // Map keys (the renderer's: numbers).
  class Allocator {
    constructor(options) {
      options = options || {};
      this.width = options.width || 2048; this.height = options.height || 2048; this.maxPages = options.maxPages || 2;
      this.pages = []; this.cells = new Map(); this.frame = 0; this.fresh = [];
      this.evicted = 0; this.pageResets = 0; this.dropped = 0; this.generation = 0;
      this.texels = 0;  // the live cells' w × h summed, kept as cells come and go
    }
    // A new frame: its stamp, and an empty list of the cells it must rasterise.
    begin() { this.frame++; this.fresh.length = 0; return this.frame; }
    // Phase 1: a cell that exists is kept for this frame (and its shelf); null if there is none.
    touch(key) {
      const cell = this.cells.get(key);
      if (!cell) return null;
      cell.stamp = this.frame; cell.shelf.stamp = this.frame;
      return cell;
    }
    // Phase 2: a place for a new cell of w × h texels, listed in fresh; null when it fits nowhere (counted in dropped).
    allocate(key, w, h) {
      if (this.cells.has(key)) return this.touch(key);
      if (!(w <= this.width && h <= this.height)) { this.dropped++; return null; }
      const cell = { key, page: -1, x: 0, y: 0, w, h, stamp: this.frame, shelf: null, freshAt: 0 };
      if (!this.place(cell)) { this.dropped++; return null; }
      this.cells.set(key, cell); this.texels += w * h;
      return cell;
    }
    // Rules 1-3 of 2.3 on each page in turn; then a new page, while every shelf of the pages there are is this frame's.
    place(cell) {
      const cls = Math.ceil(cell.h / CLASS) * CLASS;
      for (let p = 0; p < this.pages.length; p++) if (this.placeOn(p, cell, cls)) return true;
      if (this.pages.length >= this.maxPages) return false;
      this.pages.push({ shelves: [], bottom: 0 });
      return this.placeOn(this.pages.length - 1, cell, cls);
    }
    // first: rule 1 only (a cell placed again after its page was emptied).
    placeOn(p, cell, cls, first) {
      const page = this.pages[p];
      // 1. Room on an open shelf of the class, or below the last shelf for a new one.
      for (const shelf of page.shelves) if (shelf.cls === cls && shelf.x + cell.w <= this.width) return this.put(p, shelf, cell);
      if (page.bottom + cls <= this.height) {
        const shelf = { y: page.bottom, h: cls, cls, x: 0, stamp: this.frame, cells: [] };
        page.shelves.push(shelf); page.bottom += cls;
        return this.put(p, shelf, cell);
      }
      if (first) return false;
      // 2. The least recently used shelf not stamped this frame that is tall enough: its cells go, it keeps its height.
      let oldest = null, stale = false;
      for (const shelf of page.shelves) {
        if (shelf.stamp === this.frame) continue;
        stale = true;
        if (shelf.h >= cls && (!oldest || shelf.stamp < oldest.stamp)) oldest = shelf;
      }
      if (oldest) {
        oldest.cells.forEach(old => { this.forget(old); this.evicted++; });
        oldest.cells = []; oldest.x = 0; oldest.cls = cls;
        return this.put(p, oldest, cell);
      }
      // 3. Only shorter stale shelves left: the page is emptied and this frame's cells on it placed again (fresh again:
      // drawn into their new places), on it by rule 1 where they fit, else as any new cell; then this cell, the same way.
      if (!stale) return false;
      const kept = [];
      page.shelves.forEach(shelf => shelf.cells.forEach(old => { if (old.stamp === this.frame) kept.push(old); else { this.forget(old); this.evicted++; } }));
      page.shelves = []; page.bottom = 0;
      this.pageResets++; this.generation++;
      const again = old => this.placeOn(p, old, Math.ceil(old.h / CLASS) * CLASS, true) || this.place(old);
      // A cell of this frame that finds no place again is dropped, and taken out of fresh (it may be listed there).
      kept.forEach(old => {
        if (again(old)) return;
        this.forget(old); this.dropped++;
        if (old.freshAt === this.frame) { const i = this.fresh.indexOf(old); if (i >= 0) this.fresh.splice(i, 1); old.freshAt = 0; }
      });
      return again(cell);
    }
    forget(cell) { if (this.cells.delete(cell.key)) this.texels -= cell.w * cell.h; cell.page = -1; }
    put(p, shelf, cell) {
      cell.page = p; cell.x = shelf.x; cell.y = shelf.y; cell.shelf = shelf; cell.stamp = this.frame;
      shelf.x += cell.w; shelf.stamp = this.frame; shelf.cells.push(cell);
      if (cell.freshAt !== this.frame) { cell.freshAt = this.frame; this.fresh.push(cell); }
      return true;
    }
    // Every cell dropped, the pages kept (a new atlas scale, fonts loaded, a context made again).
    reset() {
      this.cells.forEach(cell => { cell.page = -1; }); this.cells.clear(); this.texels = 0; this.pages.forEach(page => { page.shelves = []; page.bottom = 0; }); this.fresh.length = 0;
      this.generation++;
    }
    // Texel rows the cells of this frame take (their shelves), the most over the pages.
    rows() { return Math.max(0, ...this.pages.map(page => page.shelves.reduce((sum, shelf) => sum + (shelf.stamp === this.frame ? shelf.h : 0), 0))); }
  }

  // ----- measuring: lines, faces and widths (2.1) -------------------------------------------------------------------
  // Every line of text a name can show is interned once to an integer (lineId); a face is a row of the style table at a
  // font size (CSS px); widths are kept per face in an array by line id (NaN until measured), measured with Canvas's
  // measureText at the CSS size, kerned, letter-spaced and in upper case as the row says. No GL: kept across a lost
  // context; cleared when fonts load (clear).
  class Measure {
    constructor() {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      this.ctx = canvas.getContext('2d');
      this.ids = new Map(); this.texts = []; this.faces = []; this.faceIds = new Map(); this.measured = 0; this.ms = 0; this.version = 0;
      // Checks only: every width times this factor (graph.testNameLooks.widths).
      this.factor = 1;
    }
    // The context can space letters and kern as SVG text does (2.1): else the renderer is not used (graph-gl.js).
    static supported() {
      const ctx = document.createElement('canvas').getContext('2d');
      return !!ctx && 'letterSpacing' in ctx && 'fontKerning' in ctx;
    }
    lineId(text) {
      let id = this.ids.get(text);
      if (id === undefined) { id = this.texts.length; this.ids.set(text, id); this.texts.push(text); }
      return id;
    }
    // The face of a row at a size (a card's heading has its own size whatever the card's).
    faceOf(row, size) {
      const fixed = TauGLNameStyles.ROWS[row].size;
      if (fixed) size = fixed;
      const key = row * 4096 + Math.round(size * 64);
      let id = this.faceIds.get(key);
      if (id === undefined) { id = this.faces.length; this.faceIds.set(key, id); this.faces.push({ row, size, widths: new Float64Array(0) }); }
      return id;
    }
    width(face, line) {
      const f = this.faces[face];
      if (line >= f.widths.length) { const grown = new Float64Array(Math.max(this.texts.length, line + 1, f.widths.length * 2)).fill(NaN); grown.set(f.widths); f.widths = grown; }
      let w = f.widths[line];
      if (w !== w) {
        const started = performance.now(), ctx = this.ctx, row = TauGLNameStyles.ROWS[f.row];
        ctx.font = TauGLNameStyles.font(f.row, f.size); ctx.letterSpacing = row.spacing + 'px'; ctx.fontKerning = 'normal';
        w = f.widths[line] = ctx.measureText(TauGLNameStyles.shown(f.row, this.texts[line])).width;
        this.measured++; this.ms += performance.now() - started;
      }
      return w * this.factor;
    }
    // The width as measured, without the checks' factor (where a line's ink is placed: graph-gl.js, nameQuads).
    rawWidth(face, line) { return this.width(face, line) / this.factor; }
    // Fonts loaded: every width measured again when next asked.
    clear() { this.faces.forEach(f => f.widths.fill(NaN)); this.version++; }
  }

  // ----- the pages: rasterising and uploading (2.2-2.4) ------------------------------------------------------------
  // The atlas of a GL context: its allocator, its RG8 pages (made as the allocator opens them), and the scratch canvas
  // the frame's new cells are drawn on. scale: device pixels per chart CSS pixel; a change resets the atlas.
  // Raster faces (rface): a face, and for a row drawn in colour (rasterInColour) the colour too. A cell's key is
  // rface * 2^20 + line id.
  const LINE_BITS = 1048576;
  function create(gl, measure, size) {
    const width = size ? size[0] : 2048, height = size ? size[1] : 2048;
    const alloc = new Allocator({ width, height, maxPages: 2 }), textures = [];
    const scratch = document.createElement('canvas'), ctx = scratch.getContext('2d', { willReadFrequently: true });
    const rfaces = [], rfaceIds = new Map();
    const stats = { cells: 0, texels: 0, rasterMs: 0, uploadMs: 0, rastered: 0 };
    let scale = 0, inColour = null;
    function rfaceOf(face, colour) {
      const row = TauGLNameStyles.ROWS[measure.faces[face].row], own = inColour && inColour.has(row.name);
      const key = own ? face + '|' + colour : face;
      let id = rfaceIds.get(key);
      if (id === undefined) { id = rfaces.length; rfaceIds.set(key, id); rfaces.push({ face, colour: own ? colour : null }); }
      return id;
    }
    function page(p) {
      while (textures.length <= p) {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8, width, height);
        ['TEXTURE_MIN_FILTER', 'TEXTURE_MAG_FILTER'].forEach(name => gl.texParameteri(gl.TEXTURE_2D, gl[name], gl.NEAREST));
        ['TEXTURE_WRAP_S', 'TEXTURE_WRAP_T'].forEach(name => gl.texParameteri(gl.TEXTURE_2D, gl[name], gl.CLAMP_TO_EDGE));
        textures.push(texture);
      }
      return textures[p];
    }
    // The fresh cells of this frame drawn (fill, then halo) side by side on the scratch canvas, read back, interleaved
    // into RG and sent to their places.
    function raster(cells) {
      if (cells.some(cell => cell.page < 0)) cells = cells.filter(cell => cell.page >= 0);  // a guard: never textures[-1]
      if (!cells.length) return;
      const started = performance.now(), across = 4096;
      let x = 0, y = 0, rowH = 0, maxW = 0;
      const at = cells.map(cell => { if (x + cell.w > across) { x = 0; y += rowH; rowH = 0; } const p = [x, y]; x += cell.w; rowH = Math.max(rowH, cell.h); maxW = Math.max(maxW, x); return p; });
      const W = Math.max(1, maxW), H = Math.max(1, y + rowH);
      if (scratch.width < W || scratch.height < H) { scratch.width = Math.max(scratch.width, W); scratch.height = Math.max(scratch.height, H); }
      const pass = halo => {
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
        ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fontKerning = 'normal'; ctx.lineJoin = 'round';
        cells.forEach((cell, i) => {
          const r = cell.raster, row = TauGLNameStyles.ROWS[r.row];
          if (halo && !row.halo) return;
          ctx.font = TauGLNameStyles.font(r.row, r.size * scale); ctx.letterSpacing = row.spacing * scale + 'px';
          const colour = r.colour ? (halo ? TauGLNameStyles.HALO : r.colour) : '#ffffff';
          if (halo) { ctx.strokeStyle = colour; ctx.lineWidth = row.halo * scale; ctx.strokeText(r.text, at[i][0] + r.penX, at[i][1] + r.penY); }
          else { ctx.fillStyle = colour; ctx.fillText(r.text, at[i][0] + r.penX, at[i][1] + r.penY); }
        });
        return ctx.getImageData(0, 0, W, H).data;
      };
      const fill = pass(false), halo = pass(true);
      stats.rasterMs += performance.now() - started;
      const sent = performance.now();
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.activeTexture(gl.TEXTURE0);
      cells.forEach((cell, i) => {
        const [ox, oy] = at[i], bytes = new Uint8Array(cell.w * cell.h * 2);
        for (let row = 0; row < cell.h; row++) for (let col = 0, o = ((oy + row) * W + ox) * 4 + 3, b = row * cell.w * 2; col < cell.w; col++, o += 4, b += 2) { bytes[b] = fill[o]; bytes[b + 1] = halo[o]; }
        gl.bindTexture(gl.TEXTURE_2D, page(cell.page));
        gl.texSubImage2D(gl.TEXTURE_2D, 0, cell.x, cell.y, cell.w, cell.h, gl.RG, gl.UNSIGNED_BYTE, bytes);
      });
      stats.uploadMs += performance.now() - sent; stats.rastered += cells.length;
    }
    // A cell's size and pen for a line in a raster face at the present scale (2.2): its ink box from measureText, the
    // halo's half width and two texels round it.
    function layout(rface, line) {
      const { face, colour } = rfaces[rface], f = measure.faces[face], row = TauGLNameStyles.ROWS[f.row], text = TauGLNameStyles.shown(f.row, measure.texts[line]);
      ctx.font = TauGLNameStyles.font(f.row, f.size * scale); ctx.letterSpacing = row.spacing * scale + 'px'; ctx.fontKerning = 'normal';
      const m = ctx.measureText(text), pad = Math.ceil(row.halo * scale / 2) + 2;
      const L = Math.ceil(Math.max(0, m.actualBoundingBoxLeft)), R = Math.ceil(Math.max(m.actualBoundingBoxRight, m.width)), A = Math.ceil(Math.max(0, m.actualBoundingBoxAscent)), D = Math.ceil(Math.max(0, m.actualBoundingBoxDescent));
      return { row: f.row, size: f.size, colour, text, w: L + R + 2 * pad, h: A + D + 2 * pad, penX: L + pad, penY: A + pad, advance: m.width };
    }
    return {
      measure, textures, alloc, stats,
      get scale() { return scale; },
      // A new scale (2.3): every cell dropped. Returns whether it changed.
      setScale(s) { if (s === scale) return false; scale = s; alloc.reset(); return true; },
      // Rows drawn in their own colour (rasterInColour, 1.2): a set of row names. A change resets the atlas.
      // The raster faces' ids are dropped with it (faces counts such changes: ids kept by the caller are stale after one).
      setInColour(names) { const key = [...(names || [])].sort().join(); if (key === (inColour ? [...inColour].sort().join() : '')) return; inColour = names && names.size ? new Set(names) : null; rfaces.length = 0; rfaceIds.clear(); alloc.reset(); this.faces++; },
      faces: 0,
      inColour(rowName) { return !!inColour && inColour.has(rowName); },
      rfaceOf,
      // A frame's cells (2.3), keys given as [rface, line] pairs flat in want: touched first, then the missing ones
      // allocated, laid out and rasterised; out[i] the cell of the i-th pair, or null where it was dropped.
      frame(want, out) {
        alloc.begin(); out.length = want.length / 2;
        for (let i = 0; i < want.length; i += 2) out[i / 2] = alloc.touch(want[i] * LINE_BITS + want[i + 1]);
        for (let i = 0; i < want.length; i += 2) {
          if (out[i / 2]) continue;
          const key = want[i] * LINE_BITS + want[i + 1], had = alloc.cells.get(key);
          if (had) { out[i / 2] = had; continue; }
          const r = layout(want[i], want[i + 1]), cell = alloc.allocate(key, r.w, r.h);
          if (cell) cell.raster = r;
          out[i / 2] = cell;
        }
        // A page reset may have moved cells touched before it (they are in fresh again): their places are read from the
        // cells themselves when the quads are built, after this.
        for (let i = 0; i < out.length; i++) if (out[i] && out[i].page < 0) out[i] = null;
        raster(alloc.fresh);
        stats.cells = alloc.cells.size; stats.texels = alloc.texels;
        return out;
      },
      reset() { alloc.reset(); },
      destroy() { textures.forEach(t => gl.deleteTexture(t)); textures.length = 0; }
    };
  }

  window.TauGLTextAtlas = { Allocator, CLASS, Measure, create, LINE_BITS };
})();
