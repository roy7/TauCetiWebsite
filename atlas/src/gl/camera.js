/* The GL renderer's camera: d3-zoom bound to the chart's box exactly as the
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
      .filter(() => !d3.event.button && (!d3.event.ctrlKey || d3.event.type === 'wheel') && (!graph.busy || (graph.interruptTravel() && !graph.busy) || !!graph.riding))  // a ride is stopped by the gesture (graph.js)
      .on('zoom', () => {
        if (graph.destroyed) return;
        const source = d3.event.sourceEvent;
        // Eased wheel (graph-gl.js, easedWheel): d3-zoom keeps the camera a notch would give (its __zoom, the target the
        // next notch steps from); the frames ease the drawn camera toward it (stepWheel). Any other change takes over.
        if (graph.wheelEasing && source && source.type === 'wheel') { graph.easeWheel(d3.event.transform, d3.mouse(container)); return; }
        graph.wheelEase = null;
        graph.transform = d3.event.transform;
        // A drag holds the sectors' fallback names in their spots until the gesture ends (graph.js,
        // letGo); a camera set without a gesture (a travel, zoomTo, restoreCamera) lets the names choose afresh. With live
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
    // Quick focus: a gesture's end is a check at rest (followFocus), the address written.
    graph.zoom.on('end.focus', () => { if (graph.quickFocus && !graph.destroyed) graph.scheduleFocus(); });
    // A wheel gesture is eased when its first event is a mouse wheel's notch (isNotch); a trackpad's or a pinch's stream
    // of small steps, and every gesture with reduced motion, follows the wheel directly, as before.
    graph.zoom.on('start.ease', () => {
      const source = d3.event.sourceEvent;
      // Not under a test clock: the ease runs on performance.now(), the frames a check draws do not.
      graph.wheelEasing = !!(graph.easedWheel && graph.testClock == null && source && source.type === 'wheel' && isNotch(source, window.devicePixelRatio || 1) && !(graph.reducedMotion && graph.reducedMotion.matches));
    });
    // A press or a touch during an ease starts its gesture from the camera drawn, not the target (settleWheel).
    // Only a press d3-zoom's filter would take: the main button, no ctrl; a right click leaves the ease be.
    graph.onEasePress = event => { if (graph.wheelEase && !event.button && !event.ctrlKey) graph.settleWheel(); };
    container.addEventListener('mousedown', graph.onEasePress, true); container.addEventListener('touchstart', graph.onEasePress, { capture: true, passive: true });
    // A mouse's or a finger's gesture under way: element mousemove rules (a link's) do not run during
    // it, as d3-zoom stops the events then.
    // Not cleared by a blur or a hidden tab (letGo): graph.js has no such flag; what it matches is d3-zoom's own mouse
    // gesture, whose window listeners stop every mousemove until a mouseup comes, blur or not (d3 v5 zoom, mousedowned),
    // so the SVG page's element rules stay off for exactly as long. end.drag comes with that mouseup.
    // The camera at the gesture's start (graph-gl.js, stopsHeld): a press that has not moved it holds no stops back.
    graph.zoom.on('start.drag', () => { const source = d3.event.sourceEvent, t = graph.transform; graph.dragging = !!source && (source.type === 'mousedown' || source.type === 'touchstart'); graph.gestureFrom = { x: t.x, y: t.y, k: t.k }; })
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
    container.removeEventListener('mousedown', graph.onEasePress, true); container.removeEventListener('touchstart', graph.onEasePress, { capture: true });
    graph.wheelEase = null;
    if (gesture) {
      clearTimeout(gesture.wheel);
      const view = d3.select(window);
      if (view.on('mouseup.zoom')) { view.on('mousemove.zoom mouseup.zoom', null); d3.dragEnable(window); }
    }
    graph.zoomHost.interrupt().on('.zoom', null); delete container.__zooming; delete container.__zoom;
    delete container.createSVGPoint; delete container.getScreenCTM;
    (graph.hostStyles || []).forEach(([name, value, priority]) => value ? container.style.setProperty(name, value, priority) : container.style.removeProperty(name));
  }

  // ----- eased wheel zoom (graph-gl.js, easedWheel) -----
  // A wheel's notch: lines or pages (Firefox), or at least NOTCH_PX pixels in one event (Chrome: 100 or 120 a notch). A
  // trackpad's scroll or pinch comes as many small steps and stays direct.
  // The ease takes WHEEL_EASE_MS; notches closer together than that (a fast or free-spinning wheel) shorten it to three
  // times their gap, at least WHEEL_FAST_MS, so that the camera stays about a third of an ease behind the wheel.
  const NOTCH_PX = 40, WHEEL_EASE_MS = 140, WHEEL_FAST_MS = 70;
  const easeTime = gap => Math.max(WHEEL_FAST_MS, Math.min(WHEEL_EASE_MS, 3 * gap));
  // Not a notch: a pinch (ctrlKey: trackpads send pinches as ctrl+wheel), a scroll with a sideways part
  // (deltaX, two fingers), or a fractional pixel step (mouse notches come in whole pixels; trackpads in fractions). A
  // mouse wheel turned with ctrl held is direct too. At a display scale or page zoom (ratio, devicePixelRatio) Chrome
  // sends a notch's 100 or 120 device px divided by the ratio, a fraction: a step that is a whole number of those notches
  // at the ratio (to .02 device px, past float rounding) is one; a trackpad's fractions are not.
  const isNotch = (event, ratio = 1) => {
    if (event.ctrlKey || event.deltaX) return false;
    if (event.deltaMode !== 0) return true;
    const y = Math.abs(event.deltaY), device = y * ratio;
    if (y >= NOTCH_PX && Number.isInteger(event.deltaY)) return true;
    return [100, 120].some(size => { const n = Math.round(device / size); return n >= 1 && Math.abs(device - n * size) <= .02; });
  };
  // The ease of the scale's log (log2 k): a cubic from where it is (x, with its speed v per ms) to the target, over d ms,
  // ending at rest. From rest the curve is the cubic ease-out (start slope 3 times the distance); a new notch during an
  // ease starts the next curve at the present speed (no restart from rest), capped at the ease-out's slope so that it
  // never passes the target. Pure (Node-tested): ease(x, v, target, now, d) -> state; easeAt(state, now) -> { x, v, s, done }.
  function ease(x, v, target, now, d) {
    const span = target - x, m = v * d;
    const slope = span === 0 ? 0 : Math.sign(m) === Math.sign(span) ? Math.sign(span) * Math.min(Math.abs(m), 3 * Math.abs(span)) : (v === 0 ? 3 * span : m);
    return { x0: x, x1: target, m0: slope, t0: now, d };
  }
  function easeAt(st, now) {
    const s = Math.min(1, Math.max(0, (now - st.t0) / st.d));
    if (s >= 1) return { x: st.x1, v: 0, s: 1, done: true };
    const s2 = s * s, s3 = s2 * s;
    const x = (2 * s3 - 3 * s2 + 1) * st.x0 + (s3 - 2 * s2 + s) * st.m0 + (-2 * s3 + 3 * s2) * st.x1;
    const dx = (6 * s2 - 6 * s) * st.x0 + (3 * s2 - 4 * s + 1) * st.m0 + (-6 * s2 + 6 * s) * st.x1;
    return { x, v: dx / st.d, s, done: false };
  }
  const cubicOut = s => 1 - Math.pow(1 - s, 3);
  // The camera drawn at log-scale x: the target's point under the pointer (pivot: screen p, map m) kept under it, plus
  // what is left of the offset a pointer moved between notches leaves (eased out with the scale, so nothing jumps).
  function wheelCamera(x, pivot, offset, s) {
    const k = Math.pow(2, x), left = 1 - cubicOut(s);
    return { k, x: pivot.p[0] - pivot.m[0] * k + offset[0] * left, y: pivot.p[1] - pivot.m[1] * k + offset[1] * left };
  }

  // ----- quick focus (graph-gl.js, quickFocus): the place checked at most this often while moving -----
  const QUICK_FOCUS_MS = 100;

  // ----- travel timed by distance (graph-gl.js, timedTravel) -----
  // The length of d3-zoom's own path between two cameras (d3.interpolateZoom, rho = sqrt 2, its S: in units of the view's
  // size; zooming by 2 is .49, a pan by one view 1.25, the overview to a roadmap about 3.7), from cameras {x, y, k} on a
  // box width by height (the path's view: its centre, w = the larger side, as d3-zoom takes them).
  function zoomPathLength(a, b, width, height) {
    const rho = Math.SQRT2, rho2 = 2, rho4 = 4, w = Math.max(width, height), cx = width / 2, cy = height / 2;
    const ux0 = (cx - a.x) / a.k, uy0 = (cy - a.y) / a.k, w0 = w / a.k, ux1 = (cx - b.x) / b.k, uy1 = (cy - b.y) / b.k, w1 = w / b.k;
    const dx = ux1 - ux0, dy = uy1 - uy0, d2 = dx * dx + dy * dy;
    if (d2 < 1e-12) return Math.abs(Math.log(w1 / w0)) / rho;
    const d1 = Math.sqrt(d2), b0 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1), b1 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    return Math.abs(r1 - r0) / rho;
  }
  // A travel's time: TRAVEL_MS (graph.js's) up to a path of TRAVEL_NEAR (half a view's pan, a zoom by 2.3), then 250 ms
  // more per unit of path, at most TRAVEL_MAX_MS (the overview to a roadmap). Its ease: graph.js's cubic ease-out for the
  // short ones, blended toward the cubic ease-in-out as the time grows, so a long travel does not rush off and crawl in.
  const TRAVEL_MS = 240, TRAVEL_MAX_MS = 1000, TRAVEL_NEAR = .6, TRAVEL_PER_UNIT = 250;
  const travelTime = (a, b, width, height) => Math.round(Math.min(TRAVEL_MAX_MS, TRAVEL_MS + TRAVEL_PER_UNIT * Math.max(0, zoomPathLength(a, b, width, height) - TRAVEL_NEAR)));
  const travelEase = duration => {
    const w = Math.max(0, Math.min(1, (duration - TRAVEL_MS) / (TRAVEL_MAX_MS - TRAVEL_MS)));
    return t => (1 - w) * (1 - Math.pow(1 - t, 3)) + w * (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  };

  // ----- a tapped item kept in sight (graph-gl.js, tapReveal) -----
  // The pan (client px, along y; 0 for none) that keeps an item selected by the pointer in sight of a panel opened below
  // the map (a phone's lower sheet, which takes the map's lower part, or one laid over it): canvas and panel are client
  // rectangles { left, top, right, bottom } (panel null: none shown), y the item's client y. Only a panel across the
  // map's whole width whose top is under the map's top counts (one beside the map, as on wide screens, does not). The
  // map's uncovered part ends at edge (the panel's top or the canvas's bottom, the higher); an item within
  // REVEAL_MARGIN of it or past it is brought to the middle of the band along that edge: REVEAL_BAND of the uncovered
  // height above it (at least twice the margin, at most half the height). An item higher up stays where it is. Pure.
  const REVEAL_MARGIN = 24, REVEAL_BAND = .25;
  function revealShift(y, canvas, panel) {
    if (!panel || !canvas || !(panel.bottom > panel.top) || !(panel.right > panel.left)) return 0;
    if (panel.left > canvas.left + 1 || panel.right < canvas.right - 1 || panel.top <= canvas.top) return 0;
    const edge = Math.min(canvas.bottom, panel.top), open = edge - canvas.top;
    if (!(open >= 4 * REVEAL_MARGIN) || !(y > edge - REVEAL_MARGIN)) return 0;
    const band = Math.min(open / 2, Math.max(2 * REVEAL_MARGIN, open * REVEAL_BAND));
    return edge - band - y;
  }

  // A key that stops a timed travel or a ride: not a held key's repeat (the Enter that started it), not a
  // modifier alone, not one composing text, and not typing in a field (the search box). Pure (Node-tested).
  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'FnLock', 'Hyper', 'Super', 'NumLock', 'ScrollLock', 'OS']);
  const stopsTravel = event => {
    if (event.repeat || event.isComposing || MODIFIERS.has(event.key)) return false;
    const t = event.target, tag = t && t.tagName ? String(t.tagName).toUpperCase() : '';
    return !(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable));
  };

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
      this.settleWheel(); this.travelStopped = false;
      this.zoomHost.interrupt();
      this.pointerAtTravel = this.pointer ? this.pointer.slice() : null;
      if (!this.isCoarse) { this.hoveredId = null; this.focusHover = false; }
      if (!animate || (matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) { this.travelMs = 0; this.zoomHost.call(this.zoom.transform, transform); return this; }
      this.busy = true;
      // Timed travel: its time from the path's length (travelTime); any wheel, press, touch or key stops it where it is
      // (interruptTravel). Off: 240 ms, as graph.js, input held off meanwhile (busy).
      const timed = !!this.timedTravel, duration = timed ? travelTime(this.transform, transform, this.width, this.height) : TRAVEL_MS;
      this.travelMs = duration; this.travelling = timed;
      const done = () => { this.busy = false; this.travelling = false; document.removeEventListener('keydown', this.onTravelKey, true); };
      if (timed) document.addEventListener('keydown', this.onTravelKey || (this.onTravelKey = event => { if (stopsTravel(event)) this.interruptTravel(); }), true);
      this.zoomHost.transition().duration(duration).ease(timed ? travelEase(duration) : d3.easeCubicOut).call(this.zoom.transform, transform)
        .on('end.travel', () => { done(); this.scheduleFocus(); }).on('interrupt.travel cancel.travel', done);  // cancel: stopped before its first step
      return this;
    },
    // Eased wheel: a notch's camera (d3-zoom's, target) and the pointer's place p (box px): the ease aims there from the
    // camera drawn, at its present speed (ease). Frames step it (stepWheel, from render); the last is the target itself.
    easeWheel(target, p) {
      const now = performance.now(), was = this.wheelEase;
      let here = this.transform, x = Math.log2(here.k), v = 0;
      if (was) { const at = easeAt(was.st, now); x = at.x; v = at.v; here = at.done ? was.target : wheelCamera(at.x, was.pivot, was.offset, at.s); }
      const m = [(p[0] - target.x) / target.k, (p[1] - target.y) / target.k], k = Math.pow(2, x);
      // Where the camera is now against where the new pivot would put it at this scale: eased out (none with a still pointer).
      const offset = [here.x - (p[0] - m[0] * k), here.y - (p[1] - m[1] * k)];
      this.wheelEase = { st: ease(x, v, Math.log2(target.k), now, easeTime(was ? now - was.st.t0 : Infinity)), pivot: { p, m }, offset, target };
      this.scheduleRender(); this.scheduleFocus();
    },
    // The ease's camera at this frame (render, before anything reads the camera); another frame asked for until it ends.
    stepWheel() {
      const e = this.wheelEase;
      if (!e) return;
      const at = easeAt(e.st, performance.now());
      if (at.done) { this.wheelEase = null; this.transform = e.target; }
      else { const c = wheelCamera(at.x, e.pivot, e.offset, at.s); this.transform = d3.zoomIdentity.translate(c.x, c.y).scale(c.k); this.loop.request(); }
      this.scheduleFocus();
    },
    // An ease cut short (a press, a travel, the zoom buttons): the camera stays where it is drawn, and d3-zoom takes it
    // from there.
    settleWheel() {
      if (!this.wheelEase) return;
      this.wheelEase = null; this.mirrorZoom();
    },
    // Input during a timed travel or a link's ride (timedTravel): the camera stays where it is and the input goes on
    // (d3-zoom's filter lets it through once the travel is no more). Returns whether there was one to stop.
    interruptTravel() {
      if (!(this.timedTravel && (this.travelling || this.riding))) return false;
      this.zoomHost.interrupt(); this.travelStopped = true;
      return true;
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
    zoomIn() { this.settleWheel(); this.zoomHost.transition().duration(140).call(this.zoom.scaleBy, 2.4); return this; },
    zoomOut() { this.settleWheel(); this.zoomHost.transition().duration(140).call(this.zoom.scaleBy, 1 / 2.4); return this; },
    captureCamera() { return { x: this.transform.x, y: this.transform.y, k: this.transform.k, width: this.width, height: this.height }; },
    restoreCamera(camera) {
      if (!camera || ![camera.x, camera.y, camera.k].every(Number.isFinite) || camera.k <= 0) return this;
      const x = camera.x + (this.width - (camera.width || this.width)) / 2, y = camera.y + (this.height - (camera.height || this.height)) / 2;
      this.settleWheel(); this.zoomHost.interrupt(); this.zoomHost.call(this.zoom.transform, d3.zoomIdentity.translate(x, y).scale(camera.k));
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
      // Quick focus (graph-gl.js, quickFocus): checked at most every QUICK_FOCUS_MS while the camera moves and as soon as
      // that allows after it stops, not 90 ms after the last move.
      if (this.quickFocus) {
        const wait = Math.max(0, (this.focusAt || -Infinity) + QUICK_FOCUS_MS - performance.now());
        this.focusTimer = setTimeout(() => { this.focusAt = performance.now(); this.followFocus(true); }, wait);
        return;
      }
      this.focusTimer = setTimeout(() => this.followFocus(false), 90);
    },
    // The page told where the camera is (onFocus), when that changed. Quick focus: a change found while a gesture goes on
    // is told with moving: true (the page puts in its breadcrumbs and context and holds the address back); the first check
    // at rest then tells the page once more, changed or not, so that it writes the address.
    followFocus(quick) {
      if (this.destroyed || this.busy) return;
      const focus = this.focus(), moving = quick && this.moving(), was = this.lastFocus;
      if (was && was.level === focus.level && was.id === focus.id) {
        if (!moving && this.focusHeld) { this.focusHeld = false; if (this.options.onFocus) this.options.onFocus(focus); }
        return;
      }
      this.lastFocus = focus; this.focusHeld = moving;
      if (this.options.onFocus) this.options.onFocus(moving ? Object.assign({ moving: true }, focus) : focus);
    }
  };

  window.TauGLCamera = { bindZoom, unbindZoom, methods, DISK_PEEK, DISK_TIMES, isNotch, ease, easeAt, easeTime, wheelCamera, NOTCH_PX, WHEEL_EASE_MS, WHEEL_FAST_MS,
    zoomPathLength, travelTime, travelEase, TRAVEL_MS, TRAVEL_MAX_MS, QUICK_FOCUS_MS, stopsTravel, revealShift, REVEAL_MARGIN, REVEAL_BAND };
})();
