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
      this.cells.set(key, cell);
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
        oldest.cells.forEach(old => { this.cells.delete(old.key); old.page = -1; this.evicted++; });
        oldest.cells = []; oldest.x = 0; oldest.cls = cls;
        return this.put(p, oldest, cell);
      }
      // 3. Only shorter stale shelves left: the page is emptied and this frame's cells on it placed again (fresh again:
      // drawn into their new places), on it by rule 1 where they fit, else as any new cell; then this cell, the same way.
      if (!stale) return false;
      const kept = [];
      page.shelves.forEach(shelf => shelf.cells.forEach(old => { if (old.stamp === this.frame) kept.push(old); else { this.cells.delete(old.key); old.page = -1; this.evicted++; } }));
      page.shelves = []; page.bottom = 0;
      this.pageResets++; this.generation++;
      const again = old => this.placeOn(p, old, Math.ceil(old.h / CLASS) * CLASS, true) || this.place(old);
      kept.forEach(old => { if (!again(old)) { this.cells.delete(old.key); this.dropped++; old.page = -1; } });
      return again(cell);
    }
    put(p, shelf, cell) {
      cell.page = p; cell.x = shelf.x; cell.y = shelf.y; cell.shelf = shelf; cell.stamp = this.frame;
      shelf.x += cell.w; shelf.stamp = this.frame; shelf.cells.push(cell);
      if (cell.freshAt !== this.frame) { cell.freshAt = this.frame; this.fresh.push(cell); }
      return true;
    }
    // Every cell dropped, the pages kept (a new atlas scale, fonts loaded, a context made again).
    reset() {
      this.cells.forEach(cell => { cell.page = -1; }); this.cells.clear(); this.pages.forEach(page => { page.shelves = []; page.bottom = 0; }); this.fresh.length = 0;
      this.generation++;
    }
    // Texel rows the cells of this frame take (their shelves), the most over the pages.
    rows() { return Math.max(0, ...this.pages.map(page => page.shelves.reduce((sum, shelf) => sum + (shelf.stamp === this.frame ? shelf.h : 0), 0))); }
  }

  window.TauGLTextAtlas = { Allocator, CLASS };
})();
