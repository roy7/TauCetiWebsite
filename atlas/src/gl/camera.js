/* The GL renderer's camera (DESIGN-V2.md D4, D13; inventory part 8): d3-zoom bound to the chart's box exactly as the
   SVG renderer binds it, and the camera's methods, their formulas copied from graph.js rather than shared, so that the
   SVG renderer stays as it is. A camera change here is a uniform change and one frame: there is no sliding pan. */
(function () {
  'use strict';
  const REFERENCE_CHART = { width: 1204, height: 782 };
  const DISK_PEEK = .42, DISK_TIMES = { peek: 250, open: 450, closed: 350 };

  // Binds the zoom behaviour to graph.container (graph.zoomHost) with the SVG renderer's settings (graph.js, constructor).
  function bindZoom(graph) {
    const container = graph.container;
    // The universe spans thousands of times in scale, so a wheel or trackpad step must move the camera a long way; a
    // pinch keeps a gentler gain.
    graph.zoom = d3.zoom().scaleExtent([.015, 900]).clickDistance(6)
      .wheelDelta(() => -d3.event.deltaY * (d3.event.deltaMode === 1 ? .05 : d3.event.deltaMode ? 1 : .002) * (d3.event.ctrlKey ? 1.6 : 3.2))
      .filter(() => !graph.busy && !d3.event.button && (!d3.event.ctrlKey || d3.event.type === 'wheel'))
      .on('zoom', () => {
        if (graph.destroyed) return;
        graph.transform = d3.event.transform;
        const source = d3.event.sourceEvent;
        // A drag holds the sectors' fallback names in their spots until the gesture ends (graph.js, letGo; DESIGN-V2-G2B.md
        // 3.4); a camera set without a gesture (a travel, zoomTo, restoreCamera) lets the names choose afresh. With live
        // names (graph-gl.js, liveNames) every solve holds them, at rest too: the drag sets nothing and its end lets
        // nothing go.
        if (!source) graph.nameMemory = null;
        else if ((source.type === 'mousemove' || source.type === 'touchmove') && !graph.liveNames) graph.holding = true;
        graph.mirrorZoom();
        graph.scheduleRender();
        graph.scheduleFocus();
      });
    // The gesture's end, by any way: if any solve placed the names while they were held, they are placed afresh once.
    graph.letGo = () => {
      graph.holding = false;
      if (!graph.heldUsed) return;
      graph.heldUsed = false; graph.nameMemory = null; graph.scheduleRender();
    };
    graph.zoom.on('end.hold', graph.letGo);
    // A mouse's or a finger's gesture under way (DESIGN-V2-G2C.md 3.3): element mousemove rules (a link's, G3) do not run
    // during it, as d3-zoom stops the events then (1.4.3).
    // Not cleared by a blur or a hidden tab (letGo): graph.js has no such flag; what it matches is d3-zoom's own mouse
    // gesture, whose window listeners stop every mousemove until a mouseup comes, blur or not (d3 v5 zoom, mousedowned),
    // so the SVG page's element rules stay off for exactly as long. end.drag comes with that mouseup.
    graph.zoom.on('start.drag', () => { const source = d3.event.sourceEvent; graph.dragging = !!source && (source.type === 'mousedown' || source.type === 'touchstart'); })
      .on('end.drag', () => { graph.dragging = false; });
    // A gesture cut off by the window losing focus or the tab being hidden lets go too (graph.js, panLost).
    window.addEventListener('blur', graph.letGo); document.addEventListener('visibilitychange', graph.letGo);
    graph.zoomHost = d3.select(container);
    graph.hostStyles = ['touch-action', '-webkit-tap-highlight-color'].map(name => [name, container.style.getPropertyValue(name), container.style.getPropertyPriority(name)]);
    graph.zoomHost.call(graph.zoom).on('dblclick.zoom', null);
    // d3 keeps the camera on the element it is bound to (__zoom): set it for changes made without the behaviour.
    graph.mirrorZoom = () => { container.__zoom = graph.transform; };
  }

  // Undoes bindZoom for destroy(): a gesture under way is dropped without its end and the camera goes with it, so that
  // a graph made later on the same box (the SVG renderer after a lost context) starts afresh (graph.js, destroy).
  function unbindZoom(graph) {
    const container = graph.container, gesture = container.__zooming;
    window.removeEventListener('blur', graph.letGo); document.removeEventListener('visibilitychange', graph.letGo);
    if (gesture) {
      clearTimeout(gesture.wheel);
      const view = d3.select(window);
      if (view.on('mouseup.zoom')) { view.on('mousemove.zoom mouseup.zoom', null); d3.dragEnable(window); }
    }
    graph.zoomHost.interrupt().on('.zoom', null); delete container.__zooming; delete container.__zoom;
    delete container.createSVGPoint; delete container.getScreenCTM;
    (graph.hostStyles || []).forEach(([name, value, priority]) => value ? container.style.setProperty(name, value, priority) : container.style.removeProperty(name));
  }

  // The camera's methods, installed on TauGraphGL.prototype (graph-gl.js). Each is graph.js's, line for line.
  const methods = {
    footprint(id) {
      const node = this.universe && this.universe.byId.get(id);
      if (!node) return null;
      if (node.level === 'field') return { x: node.left, y: node.top, w: node.w, h: node.h };
      if (node.level === 'galaxy') return { x: node.x - node.rx, y: node.y - node.ry, w: node.rx * 2, h: node.ry * 2 };
      if (node.level === 'constellation') { const r = Math.max(node.r * 1.45, 26); return { x: node.x - r, y: node.y - r * 1.15, w: r * 2, h: r * 2.15 }; }
      if (node.level === 'star') { const r = Math.max(node.room * 1.35, node.r * 9); return { x: node.x - r, y: node.y - r, w: r * 2, h: r * 2 }; }
      if (node.level === 'planet') return this.footprint(node.starId);
      if (node.level === 'artefact') return this.footprint(node.constellationId);
      return null;
    },
    // The scale that frames a node, kept per node for the chart's size.
    framingScale(node) {
      const kept = this.framingScales || (this.framingScales = new WeakMap()), had = kept.get(node);
      if (had && had.width === this.width && had.height === this.height) return had.k;
      const k = this.transformFor(this.footprint(node.id)).k;
      kept.set(node, { width: this.width, height: this.height, k });
      return k;
    },
    transformFor(rect) {
      // Portrait phones keep the zoom controls clear; a short landscape chart needs its height more than that margin.
      const reserve = this.width < 600 ? 56 : this.height < 400 ? 24 : 0, usable = this.height - reserve;
      const scale = Math.max(.015, Math.min(900, (this.width - 36) / rect.w, (usable - 36) / rect.h));
      return d3.zoomIdentity.translate(this.width / 2 - (rect.x + rect.w / 2) * scale, usable / 2 - (rect.y + rect.h / 2) * scale).scale(scale);
    },
    travel(transform, animate) {
      this.zoomHost.interrupt();
      this.pointerAtTravel = this.pointer ? this.pointer.slice() : null;
      if (!this.isCoarse) this.hoveredId = null;
      if (!animate || (matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) { this.zoomHost.call(this.zoom.transform, transform); return this; }
      this.busy = true;
      this.zoomHost.transition().duration(240).ease(d3.easeCubicOut).call(this.zoom.transform, transform)
        .on('end.travel', () => { this.busy = false; this.scheduleFocus(); }).on('interrupt.travel', () => { this.busy = false; });
      return this;
    },
    // Headings live in screen pixels: the room kept for them is converted at the scale the frame will get.
    transformWithHeadroom(rect, topPx, bottomPx) {
      const first = this.transformFor(rect).k;
      return this.transformFor({ x: rect.x, y: rect.y - topPx / first, w: rect.w, h: rect.h + (topPx + bottomPx) / first });
    },
    zoomTo(id, animate) {
      const rect = this.footprint(id), node = this.universe && this.universe.byId.get(id);
      if (!rect) return this;
      const headroom = node && (node.level === 'galaxy' || node.level === 'field') ? 44 : node && node.level === 'constellation' ? 36 : 24;
      return this.travel(this.transformWithHeadroom(rect, headroom, 8), animate !== false);
    },
    // The whole universe at the scale a desktop chart gives it (graph.js, overviewTransform).
    overviewTransform() {
      if (this.universe.layout === 'sectors' && this.universe.core) {
        const core = this.universe.core, reserve = this.width < 600 ? 56 : this.height < 400 ? 24 : 0, across = radius => (radius - 48) / (2 * this.universe.overviewRadius);
        const k = Math.max(.02, across(Math.min(this.width, this.height - reserve)), across(Math.min(REFERENCE_CHART.width, REFERENCE_CHART.height)));
        return d3.zoomIdentity.translate(this.width / 2 - core.x * k, (this.height - reserve) / 2 - core.y * k).scale(k);
      }
      const b = this.universe.bounds, rect = { x: b.x - 40, y: b.y, w: b.w + 80, h: b.h };
      const fit = this.transformWithHeadroom(rect, 48, 12);
      const core = this.universe.core;
      if (!core) return fit;
      const reference = (width, height) => {
        const first = Math.min((width - 36) / rect.w, (height - 36) / rect.h);
        return Math.min((width - 36) / rect.w, (height - 36) / (rect.h + 60 / first));
      };
      const k = reference(REFERENCE_CHART.width, REFERENCE_CHART.height);
      if (fit.k >= k * .65) return fit;
      const reserve = this.width < 600 ? 56 : this.height < 400 ? 24 : 0;
      return d3.zoomIdentity.translate(this.width * .35 - core.x * k, (this.height - reserve) / 2 - core.y * k).scale(k);
    },
    fitAll(animate) { if (!this.universe) return this; return this.travel(this.overviewTransform(), animate !== false); },
    fit(animate) { return this.lastFocus && this.lastFocus.id ? this.zoomTo(this.lastFocus.id, animate) : this.fitAll(animate); },
    atOverview(factor) { if (!this.universe) return true; return this.transform.k <= this.overviewTransform().k * (factor || 1.25); },
    zoomIn() { this.zoomHost.transition().duration(140).call(this.zoom.scaleBy, 2.4); return this; },
    zoomOut() { this.zoomHost.transition().duration(140).call(this.zoom.scaleBy, 1 / 2.4); return this; },
    captureCamera() { return { x: this.transform.x, y: this.transform.y, k: this.transform.k, width: this.width, height: this.height }; },
    restoreCamera(camera) {
      if (!camera || ![camera.x, camera.y, camera.k].every(Number.isFinite) || camera.k <= 0) return this;
      const x = camera.x + (this.width - (camera.width || this.width)) / 2, y = camera.y + (this.height - (camera.height || this.height)) / 2;
      this.zoomHost.interrupt(); this.zoomHost.call(this.zoom.transform, d3.zoomIdentity.translate(x, y).scale(camera.k));
      return this;
    },
    // After the chart changes shape, the point at its centre stays there at the same scale.
    keepCentreFrom(before) {
      const t = this.transform, cx = (before.width / 2 - t.x) / t.k, cy = (before.height / 2 - t.y) / t.k;
      this.zoomHost.call(this.zoom.transform, d3.zoomIdentity.translate(this.width / 2 - cx * t.k, this.height / 2 - cy * t.k).scale(t.k));
      return this;
    },
    diskTransform() {
      const disk = this.universe.disk, core = this.universe.core, reserve = this.width < 600 ? 56 : this.height < 400 ? 24 : 0;
      const k = Math.max(.015, Math.min(this.width, this.height - reserve) / (2 * disk.outer * 1.06));
      return d3.zoomIdentity.translate(this.width / 2 - core.x * k, (this.height - reserve) / 2 - core.y * k).scale(k);
    },
    diskScale() {
      const disk = this.universe.disk, kept = this.diskScaleKept;
      if (kept && kept.disk === disk && kept.width === this.width && kept.height === this.height) return kept.k;
      this.diskScaleKept = { disk, width: this.width, height: this.height, k: this.diskTransform().k };
      return this.diskScaleKept.k;
    },
    zoomToDisk(animate) { return this.universe && this.universe.disk ? this.travel(this.diskTransform(), animate !== false) : this; },
    // How far a point is from a galaxy, in units of its size: within 1 inside it.
    reachOf(g, x, y) {
      if (!g.sector) return Math.hypot((x - g.x) / g.rx, (y - g.y) / g.ry);
      const off = Math.atan2(y, x) - (g.a0 + g.a1) / 2, across = Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) / Math.max(1e-6, (g.a1 - g.a0) / 2);
      return Math.max(across, Math.abs(Math.hypot(x, y) - (g.r0 + g.r1) / 2) / Math.max(1, (g.r1 - g.r0) / 2));
    },
    // What the reader is looking at (graph.js, focus): drives the address bar and breadcrumbs.
    focus() {
      if (!this.universe) return { level: 'all', id: null };
      const k = this.transform.k, cx = (this.width / 2 - this.transform.x) / k, cy = (this.height / 2 - this.transform.y) / k;
      if (this.diskState === 'open' && this.universe.disk && Math.hypot(cx, cy) <= this.universe.disk.outer) return { level: 'all', id: null };
      const fitScale = id => this.transformFor(this.footprint(id)).k;
      let galaxy = null;
      if (this.universe.layout === 'sectors') {
        let nearest = Infinity;
        this.universe.galaxies.forEach(g => { const reach = this.reachOf(g, cx, cy); if (reach <= 1.2 && reach < nearest && k >= fitScale(g.id) * .6) { nearest = reach; galaxy = g; } });
      } else this.universe.galaxies.forEach(g => { if (((cx - g.x) / (g.rx * 1.2)) ** 2 + ((cy - g.y) / (g.ry * 1.2)) ** 2 <= 1 && k >= fitScale(g.id) * .6) galaxy = g; });
      if (!galaxy && !this.atOverview(2.2)) {
        let nearest = Infinity;
        this.universe.galaxies.forEach(g => { const e = this.reachOf(g, cx, cy); if (e < nearest && e <= 2.5 && k >= fitScale(g.id) * .6) { nearest = e; galaxy = g; } });
      }
      if (!galaxy) return { level: 'all', id: null };
      let constellation = null, best = Infinity;
      galaxy.constellationIds.forEach(id => { const c = this.universe.byId.get(id); const d = Math.hypot(cx - c.x, cy - c.y); if (d < c.r * 1.8 + 30 / k && d < best && k >= fitScale(id) * .5) { best = d; constellation = c; } });
      if (!constellation) return { level: 'galaxy', id: galaxy.id };
      let star = null; best = Infinity;
      constellation.starIds.forEach(id => { const s = this.universe.byId.get(id); const d = Math.hypot(cx - s.x, cy - s.y); if (d < s.room * 1.6 + 12 / k && d < best && k >= fitScale(id) * .5) { best = d; star = s; } });
      if (star) return { level: 'star', id: star.id, constellationId: constellation.id, galaxyId: galaxy.id };
      return { level: 'constellation', id: constellation.id, galaxyId: galaxy.id };
    },
    scheduleFocus() {
      clearTimeout(this.focusTimer);
      this.focusTimer = setTimeout(() => {
        if (this.destroyed || this.busy) return;
        const focus = this.focus();
        if (this.lastFocus && this.lastFocus.level === focus.level && this.lastFocus.id === focus.id) return;
        this.lastFocus = focus;
        if (this.options.onFocus) this.options.onFocus(focus);
      }, 90);
    }
  };

  window.TauGLCamera = { bindZoom, unbindZoom, methods, DISK_PEEK, DISK_TIMES };
})();
