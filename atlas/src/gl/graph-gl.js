/* TauGraphGL: the map drawn with WebGL2, behind the same surface as TauGraph, chosen with #renderer=gl in the address
   (app.js). It has: the context, its size and its loss, frames on demand, the camera and its gestures, the background
   (the field, the sector map's guides and areas, their dust), the sun (which opens the disk on hover and click), the
   landed clouds, and export and print through the SVG renderer; the roadmaps' marks (routes, roadmaps, figures,
   layers' stars, papers), with the per-frame pass (pass.js) that decides which are drawn and which roadmaps are
   resolved; the names; picking (pick.js), hover, clicks and the cursor (hover.js), the highlight looks
   (program-ring.js), the keyboard stops (stops.js) and the tooltip; links and open pull requests; the Mathlib disk
   (disk.js; its base and rules, dust, items and rings, names, picks and stops).

   The renderer never writes onto the universe's objects: its own records (progress, the stars' clocks) are kept
   here, so that an SVG graph built beside it, or after it, shares the universe safely. */
(function () {
  'use strict';
  const { DISK_PEEK, DISK_TIMES } = window.TauGLCamera;
  // Idle names: the longest slice of idle time taken at once, ms.
  const IDLE_NAMES_MS = 6;
  const BACKGROUND = [11 / 255, 16 / 255, 22 / 255];
  const LABEL = 'Interactive mathematics universe. Tab to an object and press Enter to select it, and Enter again to open it.';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  // The keyboard stops' elements changed (made, removed, reordered, renamed) in one slice of a refresh at most
  // (sliceStops): where the browser keeps an accessibility tree (a screen reader, or a Windows tool that asks for one),
  // it follows each change, in a batch after the slice's frame; a thousand changes at once made a task of 50-130 ms
  // (Chrome with accessibility forced on), a hundred keep it under the 50 ms of a long task.
  const STOPS_SLICE_CHANGES = 100;
  // A refresh run whole (Tab, tabStops) with more stops than this leaves their boxes to idle slices (refreshStops).
  const STOPS_PLACE_LATER = 1500;
  // A context lost for longer than this is given up for the SVG renderer.
  const LOSS_GRACE_MS = 2000;
  // The links' lists kept for the last active objects (linkPass).
  const LINK_LISTS_KEPT = 4;
  const nameHash = text => Array.from(String(text)).reduce((seed, character) => ((seed * 31 + character.charCodeAt(0)) >>> 0), 7);
  const liveState = d => d.state === 'merged' ? 'merged' : d.state === 'closed' ? 'closed' : d.fresh ? 'new' : 'open';
  const hasProgress = node => TauGLScene.progressValue(node.progress) !== null;
  const accentOf = node => TauGLScene.progressColor(node.progress) || '#6f7f8c';
  // What graph.js writes onto the universe's objects (keepUniverse), and the universes a hidden SVG graph is drawing on.
  const SCENE_KEYS = ['labelVisible', 'headingVisible', 'resolved', 'nameVisible', 'systemVisible', 'kindVisible', 'cardVisible', 'moonsVisible', 'moonNamesVisible', 'progress', 'progressLabel', 'unlocked'];
  const MOON_KEYS = ['x', 'y', 'r', 'planetId', 'id'], PROGRESS_KEYS = ['progress', 'progressLabel', 'unlocked'];
  const KEPT = new WeakMap();
  // A colour premultiplied by an opacity, as RGBA bytes (the names' instances, program-names.js); kept per colour.
  const PREMULTIPLIED = new Map();
  const premultiplied = (hex, alpha) => {
    const key = hex + alpha;
    let rgba = PREMULTIPLIED.get(key);
    if (!rgba) { rgba = [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * alpha)).concat(Math.round(255 * alpha)); PREMULTIPLIED.set(key, rgba); }
    return rgba;
  };
  // The highlight rings' colour (graph.js, ACCENT) and the sun's focus ring's (its :focus-visible stroke), 0-1 straight.
  const ACCENT_RGBA = [0xdf / 255, 0xc1 / 255, 0x86 / 255, 1], SUN_FOCUS = [240 / 255, 228 / 255, 200 / 255, .5];
  const NO_HALO = [0, 0, 0, 0], HALO_RGBA = premultiplied(TauGLNameStyles.HALO, 1);
  // The marks' looks as drawn: the beacons' radius, the strokes' width, the routes' and roadmap discs' opacity, the
  // figure lines' opacity, the layers' stars' size and the papers' size, each times 1. The checks set graph.testLooks to
  // other factors (any left out are 1) to prove that a small change of look is caught (validate_gl_browser.py, marks).
  const LOOKS = new Float32Array([1, 1, 1, 1, 1, 1]);

  class TauGraphGL {
    constructor(container, options) {
      if (!window.d3) throw new Error('The local graph library did not load. Keep the vendor folder beside the explorer.');
      if (typeof container === 'string') container = document.querySelector(container);
      if (!container) throw new Error('Graph container is missing.');
      // Names are measured and rasterised with Canvas 2D, letter-spaced and kerned as SVG text is:
      // a browser whose canvas cannot gets the SVG renderer, as one without WebGL2 does.
      if (!TauGLTextAtlas.Measure.supported()) throw new Error('TauGraphGL: canvas text lacks letterSpacing or fontKerning');
      // The context first: without one nothing is attached to the page, and the page builds the SVG renderer instead.
      const canvas = document.createElement('canvas'), gl = TauGL.createContext(canvas);
      if (!gl) throw new Error('TauGraphGL: no WebGL2 context');
      this.canvas = canvas; this.gl = gl;
      this.container = container; this.options = options || {};
      this.universe = null; this.selectedId = null; this.hoveredId = null; this.transform = d3.zoomIdentity; this.destroyed = false;
      this.isCoarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      this.showReferences = false; this.lastFocus = null; this.busy = false;
      this.selectedLinkId = null; this.hoveredLinkId = null; this.diskAnimating = false;
      // Three things of this renderer's own on the selection's rules (below), each on unless the page set its
      // switch to false before this graph was made (the checks that compare GL with the SVG renderer do):
      // TauGLLinkRide, a second click on the selected link travels along it (rideLink) instead of letting it go;
      // TauGLLiveRing, an open pull request's star under the mouse rings its roadmap (liveRing);
      // TauGLDiskDots, the open disk's items are picked before links, as the other dots are (pick.js, diskDot).
      this.linkRide = window.TauGLLinkRide !== false; this.liveRinged = window.TauGLLiveRing !== false; this.liveHoverKey = null;
      this.diskDots = window.TauGLDiskDots !== false;
      // Live names (on unless the page set window.TauGLLiveNames = false before this graph was made; the checks that
      // compare GL with the SVG renderer do): the sectors' fallback names are held by every solve at the scale and size
      // of the one before, at rest as during a drag (solveNames), so a release changes no name; a camera set without a
      // gesture, a new scale or size lets them choose afresh. Off: held only during a drag and let go at its end, as
      // graph.js holds them (camera.js, letGo).
      this.liveNames = window.TauGLLiveNames !== false;
      // Eased wheel (on unless the page set window.TauGLEasedWheel = false before this graph was made; the checks that
      // compare GL with the SVG renderer do): a mouse wheel's notch eases the camera to the scale the notch gives over
      // about 140 ms (camera.js, easeWheel), notches in a row chasing one target; trackpads, pinches and reduced motion
      // follow the wheel directly. Off: each notch in one step, as graph.js.
      this.easedWheel = window.TauGLEasedWheel !== false; this.wheelEase = null; this.wheelEasing = false;
      // Timed travel (on unless window.TauGLTimedTravel = false; the comparing checks switch it off): a travel (a click
      // on an object, the panel, a link's end, the search) takes from 240 ms for a short hop to 1 s across the map, by the
      // length of its path (camera.js, travelTime), and any wheel, press, touch or key stops it (and a link's ride) where
      // it is. Off: 240 ms, input held off meanwhile, as graph.js.
      this.timedTravel = window.TauGLTimedTravel !== false; this.travelling = false; this.travelMs = 0;
      // Quick focus (on unless window.TauGLQuickFocus = false; the comparing checks switch it off): the address bar's
      // place, the breadcrumbs and the context follow the camera while it moves, checked at most every 100 ms (camera.js,
      // scheduleFocus), not 90 ms after it stops; the page holds the address back until the camera rests (onFocus's
      // moving). The panel is not touched (the catalogue follows clicks). Off: as graph.js.
      this.quickFocus = window.TauGLQuickFocus !== false; this.focusAt = 0; this.focusHeld = false;
      // Speck spread (on unless window.TauGLSpeckSpread = false; the comparing checks switch it off): the dust's and the
      // landed clouds' specks drawn at a width spread evenly in area about their class's (context.js, SPREAD_GLSL), hashed
      // from each speck's place, the mean light unchanged; no draw and no CPU added. Off: the classes' widths, as graph.js.
      this.speckSpread = window.TauGLSpeckSpread !== false;
      // Idle names (on unless window.TauGLIdleNames = false; the comparing checks switch it off): the open disk's item
      // names measured in idle time after it opens (idleNamesSlice), not in the first frame at a fine scale.
      this.idleNames = window.TauGLIdleNames !== false; this.idleNamesFor = null; this.idleNamesJob = null; this.idleNamesQueue = null; this.idleNamesDone = 0;
      // Disk name fade (on unless window.TauGLDiskNameFade = false; the comparing checks switch it off): the open disk's
      // names, which appear when its opening ends, fade in over 180 ms from then (disk.js, nameFade): for that time they
      // are drawn as their own group after the other names at one opacity (namesPass, topPass), top-only frames asked for
      // meanwhile, then one map frame puts them back in their places among the others. None under a test clock or
      // reduced motion (no opening tween). Off: all at once, as graph.js. nameFadeAt: the fade's start, or null.
      this.diskNameFade = window.TauGLDiskNameFade !== false; this.nameFadeAt = null;
      // Tap reveal (on unless window.TauGLTapReveal = false; the comparing checks switch it off): an object selected
      // where the camera is by a click or tap (the page's onPick) and then under a panel opened below the map (panelRect:
      // the page's details panel; a phone's lower sheet) or within 24 px of its edge is brought just above it, the camera panned (no zoom)
      // by travel (camera.js, revealShift; reveal). Keyboard, panel and catalogue selections are not. Off: as before.
      this.tapReveal = window.TauGLTapReveal !== false; this.revealJob = 0; this.revealed = null;
      // Drag, no hover (on unless window.TauGLDragNoHover = false; the comparing checks switch it off): while the mouse's
      // main button is held after a press on the canvas (held), its moves start no hover (no highlight, tooltip, cursor or
      // peek) and no frame re-picks; the hover of the press stays until the press becomes a drag (hover.js, pressDragged:
      // the camera moved, or past the click distance), then it is cleared. The release picks once at the pointer's place
      // (hoverFrame). The moves are picked before d3-zoom moves the camera for them (onMouseMove runs first), against the
      // frame drawn before: the place under the pointer lags the map by a move, which is what lit what the pointer passed.
      // A tap's mouse events (from touch) are not held. Off: as before.
      this.dragNoHover = window.TauGLDragNoHover !== false; this.held = null;
      this.liveItems = []; this.liveClocks = new Map(); this.landedCounts = new Map(); this.landedOwners = new Map(); this.progressValues = new Map();
      this.frames = 0; this.draws = 0; this.lastFrameMs = 0; this.lost = false; this.failed = null;
      this.loop = new TauGL.FrameLoop(part => this.render(part));
      // The names' lines and widths (text-atlas.js, Measure): Canvas 2D only, kept across a lost context.
      this.measure = new TauGLTextAtlas.Measure(); this.fontsVersion = 0;
      // Whatever fails from here on, the box is left as it was and the context let go, for the SVG renderer.
      try { this.build(container, canvas); } catch (error) { this.destroy(); throw error; }
      // ?timing in the address: the frames' phases timed from the start, a report after each burst (timing).
      if (/[?&]timing(?:[=&]|$)/.test(location.search)) this.timing('auto');
    }
    build(container, canvas) {
      // Compiled before anything is attached, for the same reason.
      this.buildPrograms();

      if (window.getComputedStyle(container).position === 'static') { this.containerPosition = container.style.position; container.style.position = 'relative'; }
      // The canvas, on whole device pixels, may reach past the box by a few device pixels (sizeCanvas): the box clips it.
      // overflow: clip, which no scrolling can move (focus, a selection's drag, scrollIntoView); where a browser lacks it,
      // hidden, whose scroll offsets each frame puts back to 0 (render).
      if (window.getComputedStyle(container).overflow === 'visible') {
        const clip = !!(window.CSS && CSS.supports && CSS.supports('overflow', 'clip'));
        this.containerOverflow = container.style.overflow; container.style.overflow = clip ? 'clip' : 'hidden'; this.unscroll = !clip;
      }
      // The canvas is the map: its role and name are the SVG map's. It covers the box, on whole device pixels (sizeCanvas);
      // under 160 pixels either way the map is drawn scaled down into it (frameCamera), as the SVG's viewBox does.
      canvas.className = 'tau-graph-gl';
      canvas.setAttribute('role', 'group'); canvas.setAttribute('aria-label', LABEL);
      Object.assign(canvas.style, { display: 'block', position: 'relative', left: '0px', top: '0px', width: '100%', height: '100%', touchAction: 'none' });
      container.appendChild(canvas);
      // d3 reads a pointer on a box under 160 pixels in the map's units through an SVG's conversion (graph.js, resize):
      // an empty, unseen SVG of the map's size lends it.
      this.scale = document.createElementNS(SVG_NS, 'svg');
      this.scale.setAttribute('aria-hidden', 'true');
      Object.assign(this.scale.style, { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', visibility: 'hidden', pointerEvents: 'none' });
      container.appendChild(this.scale);
      // The keyboard stops (stops.js), owned by the canvas's group.
      this.stops = TauGLStops.create(container, { focus: (id, el) => this.stopFocus(id, el), blur: (id, el) => this.stopBlur(id, el), key: (id, event) => this.stopKey(id, event) });
      // The selected link's card (card.js): DOM over the canvas, owned by its group after the stops.
      this.card = TauGLCard.create(container, id => { this.selectedLinkId = null; this.linkPin = null; const node = this.universe && this.universe.byId.get(id); this.scheduleRender(); if (node && this.options.onSelect) this.options.onSelect(node); });
      canvas.setAttribute('aria-owns', this.stops.layer.id + ' ' + this.card.svg.id);
      this.stopsStats = { count: 0, refreshes: 0, ms: null }; this.listsVersion = 0;

      TauGLCamera.bindZoom(this);
      this.listen();
      this.width = 800; this.height = 600;
      this.alignCanvas = this.options.alignCanvas !== false;
      this.resize = () => this.fitBox();
      this.resize();
      if (window.ResizeObserver) {
        this.observer = new ResizeObserver(this.resize); this.observer.observe(container);
        // The canvas's size in device pixels as the browser lays it out, where it can tell it (sizeCanvas). A browser
        // without this box type refuses it, and the size worked out from the box's position stands alone.
        this.onDevicePixels = entries => this.devicePixels(entries[entries.length - 1]);
        try { this.pixelObserver = new ResizeObserver(this.onDevicePixels); this.pixelObserver.observe(canvas, { box: 'device-pixel-content-box' }); }
        catch (error) { if (this.pixelObserver) this.pixelObserver.disconnect(); this.pixelObserver = null; }
      }
      // A box that moves without changing its size (the page's layout above it) takes the canvas off whole device pixels,
      // and no observer tells: the window's resize places it again, as every frame does (render).
      window.addEventListener('resize', this.resize);
    }

    // ----- the context and its resources ----------------------------------------
    buildPrograms() {
      const gl = this.gl;
      // The texture the speck passes draw into (context.js), made with the context's other resources; the map texture
      // and its copy, drawn again at the next frame.
      this.scratch = TauGL.scratch(gl);
      if (this.mapTex) this.mapTex.release();
      this.mapTex = TauGL.mapTarget(gl); this.mapCopy = TauGL.mapCopy(gl); this.mapValid = false;
      this.programs = { field: TauGLField.create(gl), polar: TauGLPolar.create(gl), sun: TauGLSun.create(gl), dust: TauGLDust.create(gl, this.scratch), landed: TauGLLanded.create(gl, this.scratch),
        strokes: TauGLStrokes.create(gl), links: TauGLLinkProgram.create(gl), live: TauGLLive.create(gl), roadmaps: TauGLRoadmaps.create(gl), stars: TauGLStars.create(gl), artefacts: TauGLArtefacts.create(gl), names: TauGLNames.program.create(gl), rings: TauGLRings.create(gl), disk: TauGLDiskProgram.create(gl) };
      // The disk's list is the context's buffer: sent again at the next frame.
      this.diskSent = -1;
      // The names' text atlas (text-atlas.js): its pages are the context's, made again with it (2.3: a context restored
      // resets the atlas). testAtlasSize (checks only): its pages' size in texels.
      if (this.textAtlas) this.textAtlas.destroy();
      this.textAtlas = TauGLTextAtlas.create(gl, this.measure, this.testAtlasSize); this.atlasGeneration = (this.atlasGeneration || 0) + 1;
      this.table = null; this.tableKey = null; this.state = null;
      // The links' instances and table are the context's: made again at the next frame (linkPass).
      this.linkState = null;
      if (this.scene) this.upload();
    }
    // Every program's buffers from the packed scene, and the marks' state texture (context.js, stateTexture) for its
    // marks, its flags written by the next frame's pass.
    upload() {
      Object.values(this.programs).forEach(p => p.upload(this.scene));
      this.tableKey = null;
      if (this.state) this.state.release();
      this.state = TauGL.stateTexture(this.gl, this.scene.marks.pass.total);
    }
    // The marks' colours follow progress (scene.js, packMarks): packed again, and their three programs' buffers sent
    // again, in the first frame after it changed.
    markColours() {
      if (this.marksVersion === this.progressVersion) return;
      this.marksVersion = this.progressVersion;
      this.scene.markData = TauGLScene.packMarks(this.scene.marks, node => this.progressOf(node), node => this.unlockedOf(node));
      ['roadmaps', 'stars', 'artefacts'].forEach(name => this.programs[name].upload(this.scene));
    }
    // The per-frame pass (pass.js) for this camera: which marks are drawn and which roadmaps resolved, as graph.js's
    // collectScene decides it (the cull is the view and 15% of it each side: graph.js's cullRect when no drag slides).
    // Its flags go to the state texture when they changed. passMs: its time, the texture's upload included.
    // inner: the canvas (frame: frameCamera) less a beacon's reach and a pixel, in map units; a beacon whose centre is
    // not inside it is drawn as a quad (pass.js, EDGE), and so is every beacon when a point that size is more than the
    // context draws (the rect then empty). graph.testPointsOnly (checks only) leaves every beacon a point, those whose
    // centre is outside the view dropped as the GL spec has it (frameCamera, strictPoints): the path before, on a GPU.
    markPass(frame) {
      const started = performance.now(), k = this.transform.k, roadmaps = this.programs.roadmaps;
      let inner;
      if (!this.testPointsOnly) {
        const ratio = .5 * (frame.px[0] + frame.px[1]), reach = roadmaps.beaconReach(frame.looks[0], ratio) + 1, m = reach / frame.k;
        const cx = frame.camHi[0] + frame.camLo[0], cy = frame.camHi[1] + frame.camLo[1], hw = frame.width / 2 / frame.k, hh = frame.height / 2 / frame.k;
        inner = 2 * reach * ratio > roadmaps.maxPoint ? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
          : { x0: cx - hw + m, y0: cy - hh + m, x1: cx + hw - m, y1: cy + hh - m };
      }
      const result = TauGLPass.run(this.scene.marks.pass, { rect: this.visibleRect(.15), k, resolve: 18, inner }, this.state.bytes);
      if (result.changed) this.state.upload();
      // The lists' content changed (ids in order): the stops are due again.
      const lists = result.lists, kept = this.keptLists || (this.keptLists = {});
      if (['roadmaps', 'stars', 'artefacts'].some(name => { const a = lists[name], b = kept[name]; return !b || a.length !== b.length || a.some((v, i) => v !== b[i]); })) {
        ['roadmaps', 'stars', 'artefacts'].forEach(name => { kept[name] = Int32Array.from(lists[name]); });
        this.listsVersion++;
      }
      this.visibleMarks = result.lists; this.passMs = performance.now() - started;
      return result.runs;
    }
    // ----- links ------------------------------------------------------------------------------------------------
    // The active object's links for this frame, each part made again only when what it depends on changed: the list
    // (links.js, list) for the universe, the active object, the references (and the scale, while a paper link's end
    // follows it); the pieces and hit polylines for the list, the scale's level and the fit; the cut of every link
    // (every frame: it follows the scale and the ends' resolved flags); the focus band's pieces at the
    // buffer's tail for the band's link and cut; the link table for the looks; the dashed links clipped to the view when
    // the camera moved. A selected link no longer among the links is let go (graph.js 2261); a hovered one is kept.
    // linksVersion counts changes of the list's ids (for the stops). Returns the instances to draw.
    linkPass(frame) {
      const L = TauGLLinks, u = this.universe, k = this.transform.k, test = this.testLinks || null, p = this.programs.links;
      const st = this.linkState || (this.linkState = { builds: 0, listVersion: 0, geomVersion: 0, cutVersion: 0, links: [], idSet: new Set(), bandCount: 0, count: 0, recent: [], scratch: new Float64Array(2), clipped: {}, view: {} });
      if (this.edgeIndexOf !== u) { this.edgeIndex = L.index(u); this.edgeIndexOf = u; }
      const active = this.linkOwnerId(), started = performance.now();
      if (!this.linkListSame(st)) {
        // The lists of the last few active objects are kept (with the universe's index, the references and the test
        // they were made for; not a paper's, whose end follows the scale): an active change back to one costs no list.
        const index = this.edgeIndex, refs = this.showReferences;
        let made = null;
        for (let i = 0; i < st.recent.length; i++) { const r = st.recent[i]; if (r.index === index && r.active === active && r.refs === refs && r.test === test) { made = r; break; } }
        if (!made) {
          const links = L.list(u, index, active, k, refs, test), ids = new Array(links.length), paper = L.hasPaper(links);
          for (let i = 0; i < links.length; i++) ids[i] = links[i].id;
          made = { index, active, refs, test, links, paper, ids: ids.join('\n'), idSet: new Set(ids) };
          if (!paper) { st.recent = st.recent.filter(r => r.index === index); st.recent.unshift(made); if (st.recent.length > LINK_LISTS_KEPT) st.recent.length = LINK_LISTS_KEPT; }
        }
        st.paper = made.paper; st.lkU = u; st.lkIndex = index; st.lkActive = active; st.lkRefs = refs; st.lkTest = test; st.lkK = made.paper ? k : 0;
        if (made.ids !== st.ids) { st.ids = made.ids; this.linksVersion = (this.linksVersion || 0) + 1; }
        st.links = made.links; st.idSet = made.idSet; st.listVersion++;
      }
      const links = st.links;
      if (this.selectedLinkId && !st.idSet.has(this.selectedLinkId)) { this.selectedLinkId = null; this.linkPin = null; }
      // No links: nothing to build, cut or draw (most frames of most views: no key, array or closure made).
      if (!links.length) {
        if (st.built) { st.built = null; st.gList = -1; }
        st.bandCount = 0; st.count = 0;
        return 0;
      }
      const lvl = L.level(frame.k), fit = frame.k / frame.scale, arrowsLast = !!(test && test.arrowsLast);
      // The region the pieces and hit polylines are made for (map units): the view grown by half its larger side each
      // way, made again when the view and 32 px round it leave it (a pan) or anything else of the geometry changes. So
      // a build costs what is in view, not the links' whole length at a deep scale. Within the
      // view every piece is the whole build's while the whole build is under the cap (links.js, build; the cap is on
      // the region's pieces, counts); a range's end pieces, with butt ends, lie past 32 px.
      // testLinks.whole (a control for the checks): no region.
      const vcx = frame.camHi[0] + frame.camLo[0], vcy = frame.camHi[1] + frame.camLo[1], vhw = frame.width / 2 / frame.k, vhh = frame.height / 2 / frame.k, vm = 32 / frame.k;
      const R = st.region, inView = !!R && vcx - vhw - vm >= R.x0 && vcx + vhw + vm <= R.x1 && vcy - vhh - vm >= R.y0 && vcy + vhh + vm <= R.y1;
      const whole = !!(test && test.whole), sameBase = st.gList === st.listVersion && st.gLvl === lvl && st.gFit === fit && st.gArrows === arrowsLast && st.gWhole === whole;
      if (!inView || !sameBase) {
        const g = Math.max(vhw, vhh) + vm;
        st.region = whole ? { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity } : { x0: vcx - vhw - g, y0: vcy - vhh - g, x1: vcx + vhw + g, y1: vcy + vhh + g };
        st.gList = st.listVersion; st.gLvl = lvl; st.gFit = fit; st.gArrows = arrowsLast; st.gWhole = whole;
        const region = whole ? null : st.region;
        st.built = L.build(links, lvl, L.PIECES_MAX, undefined, arrowsLast, region, st.built && st.built.data);
        p.setInstances(st.built.data, st.built.count);
        // The hit polylines: made for a link only when a pick first reaches its box (linkLine); their counts capped on
        // the same region's windows (a reference's: its whole straight line).
        st.hitN = L.counts(links, lvl, L.HIT_SAG, undefined, st.built.windows); st.hit = new Array(links.length).fill(null); st.hitRegion = region;
        st.geomVersion++; st.builds++; st.bandOf = -1; st.clipOf = -1;
        st.buildMs = performance.now() - started; st.buildPieces = st.built.count;
      }
      // The cut (graph.js, renderLinks: clearance) with graph.js's resolved flags (kept by the pass for roadmaps out of the cull),
      // into the pass's arrays (no array or closure per frame).
      const cutStart = performance.now();
      if (!st.cuts || st.cuts.length !== 2 * links.length) { st.cuts = new Float64Array(2 * links.length).fill(NaN); st.boxArr = new Float64Array(4 * links.length); st.boxes = links.map((l, i) => st.boxArr.subarray(4 * i, 4 * i + 4)); st.cutsOf = -1; }
      const resolvedOf = this.linkResolved || (this.linkResolved = id => { const marks = this.scene.marks, i = marks.roadmapIndex.get(id); return i !== undefined && !!marks.pass.resolved && !!marks.pass.resolved[i]; });
      let cutChanged = st.cutsOf !== st.geomVersion;
      // testLinks.frozenCut (a control): the cut at the level's scale, not the frame's.
      const cutK = test && test.frozenCut ? lvl / fit : k, one = st.scratch;
      for (let i = 0; i < links.length; i++) {
        L.cut(links[i], cutK, resolvedOf, this.isCoarse, one, 0);
        if (st.cuts[2 * i] !== one[0] || st.cuts[2 * i + 1] !== one[1]) { st.cuts[2 * i] = one[0]; st.cuts[2 * i + 1] = one[1]; cutChanged = true; }
      }
      if (cutChanged) { st.cutsOf = st.geomVersion; st.cutVersion++; for (let i = 0; i < links.length; i++) L.cutBox(links[i], null, st.cuts[2 * i], st.cuts[2 * i + 1], st.boxes[i]); }
      // The dashed links clipped to the view and 16 px, in double precision (their dash's phase), when the camera
      // or the geometry changed.
      const dashed = st.built.dashed;
      if (dashed.length && !(st.clipOf === st.geomVersion && st.clipHx === frame.camHi[0] && st.clipHy === frame.camHi[1] && st.clipLx === frame.camLo[0] && st.clipLy === frame.camLo[1] && st.clipK === frame.k && st.clipW === frame.width && st.clipH === frame.height)) {
        st.clipOf = st.geomVersion; st.clipHx = frame.camHi[0]; st.clipHy = frame.camHi[1]; st.clipLx = frame.camLo[0]; st.clipLy = frame.camLo[1]; st.clipK = frame.k; st.clipW = frame.width; st.clipH = frame.height;
        const view = st.view;
        view.x0 = vcx - vhw; view.y0 = vcy - vhh; view.x1 = vcx + vhw; view.y1 = vcy + vhh;
        // Written, then sent as one range (the dashed links, references, come last in the list: their instances are together).
        let lo = Infinity, hi = -1;
        for (let d = 0; d < dashed.length; d++) {
          const slot = dashed[d][0], i = dashed[d][1];
          L.writeDashed(st.built.data, i, links[slot], slot, L.clipDashed(links[slot], view, 16 / frame.k, frame.k, st.clipped));
          if (i < lo) lo = i;
          if (i > hi) hi = i;
        }
        if (hi >= lo) p.writeInstances(lo, st.built.data, lo, hi - lo + 1);
      }
      st.cutMs = performance.now() - cutStart;
      // The focus band (1.3: a link stop showing its focus): the link's pieces cut at [s, t], at the buffer's tail.
      // Only while its stop still has focus (a stop removed with focus gets no blur).
      const bandEl = this.bandId == null ? null : this.stops.elements.get(this.bandId);
      const bi = !bandEl || document.activeElement !== bandEl ? -1 : this.linkIndex(this.bandId);
      const bs = bi < 0 ? 0 : st.cuts[2 * bi], bt = bi < 0 ? 0 : st.cuts[2 * bi + 1];
      if (!(st.bandOf === st.geomVersion && st.bandI === bi && st.bandS === bs && st.bandT === bt)) {
        const bandStart = performance.now(), tail = st.built.count;
        st.bandOf = st.geomVersion; st.bandI = bi; st.bandS = bs; st.bandT = bt; st.bandCount = 0;
        // Only its pieces within the region (as the link's own; none where the link misses it).
        const win = bi >= 0 ? st.built.windows[bi] : null;
        if (bi >= 0 && (win || links[bi].reference)) { st.bandCount = L.writeSpans(st.built.data, tail, links[bi], st.built.n[bi], bs, bt, links.length, win || undefined) - tail; p.writeInstances(tail, st.built.data, tail, st.bandCount); }
        st.bandMs = performance.now() - bandStart;
      }
      // The link table: each link's look, then the band's (graph.js 247: rgba(240, 228, 200, .18), 14 px).
      if (!(st.lookList === st.listVersion && st.lookSel === this.selectedLinkId && st.lookHov === this.hoveredLinkId && st.lookBand === bi && st.lookTest === test)) {
        const tableStart = performance.now();
        st.looks = links.map(l => Object.assign(L.look(l, this.selectedLinkId, this.hoveredLinkId, test), { dir: l.dir }));
        p.setTable(st.looks.concat([{ colour: L.SELECTED, opacity: bi >= 0 ? .18 : 0, width: 14, dash: false, arrow: false }]));
        st.lookList = st.listVersion; st.lookSel = this.selectedLinkId; st.lookHov = this.hoveredLinkId; st.lookBand = bi; st.lookTest = test; st.tableMs = performance.now() - tableStart;
      }
      st.count = st.built.count + st.bandCount;
      return st.count;
    }
    // The place of a link in the frame's list, or -1 (a loop: no closure).
    linkIndex(id) {
      const st = this.linkState, links = st ? st.links : null;
      if (!links) return -1;
      for (let i = 0; i < links.length; i++) if (links[i].id === id) return i;
      return -1;
    }
    // A link stop's box: its hit curve's (cut at [s, t]) px bounding box in the box, clipped to the chart; null when
    // the link is not drawn.
    linkBox(id) {
      const st = this.linkState, i = this.linkIndex(id);
      if (i < 0 || !st.boxes) return null;
      const [x0, y0, x1, y1] = st.boxes[i], t = this.transform, fit = this.boxFit(), [bw, bh] = this.box && this.box[0] > 0 ? this.box : [this.width, this.height];
      const X = x => fit.x + (x * t.k + t.x) * fit.fit, Y = y => fit.y + (y * t.k + t.y) * fit.fit;
      const a = Math.max(0, Math.min(bw, X(x0))), b = Math.max(0, Math.min(bh, Y(y0))), c = Math.max(0, Math.min(bw, X(x1))), d = Math.max(0, Math.min(bh, Y(y1)));
      return { x: a, y: b, w: Math.max(1, c - a), h: Math.max(1, d - b) };
    }
    // The open pull requests' stars as picking reads them (pick.js, live): those within reach of the box at this
    // frame's camera, box px and nominal radius; whether one shows anything is asked at the pick's time (now()).
    livePicks() {
      const LS = TauGLLiveStars, stars = this.liveStars || [], t = this.transform, k = t.k, fit = this.boxFit(), grow = LS.grow(k), [bw, bh] = this.box && this.box[0] > 0 ? this.box : [this.width, this.height];
      // Kept while the stars, their clocks' set and the camera and box are those it was made for (a hover's map frame
      // makes none: 641 objects at the overview otherwise). Whether one shows is still asked at the pick's time.
      // (Its fields compared, no key array: this runs every map frame.)
      const kept = this.livePickCache;
      if (kept && kept.stars === stars && kept.clocks === this.liveClocks && kept.x === t.x && kept.y === t.y && kept.k === k && kept.fit === fit.fit && kept.fx === fit.x && kept.fy === fit.y && kept.bw === bw && kept.bh === bh) return kept.value;
      const reach = LS.LIVE_HALO * grow * 2.3 * fit.fit + 2, list = [];
      stars.forEach(s => {
        if (!this.liveClocks.has(s.key)) return;
        const x = fit.x + (s.x * k + t.x) * fit.fit, y = fit.y + (s.y * k + t.y) * fit.fit;
        if (x + reach < 0 || y + reach < 0 || x - reach > bw || y - reach > bh) return;
        list.push({ key: s.key, x, y, r: LS.LIVE_HALO * grow * fit.fit, url: s.url });
      });
      const value = { stars: list, keys: new Set(this.liveClocks.keys()), visible: key => !this.liveFaded(key) };
      this.livePickCache = { stars, clocks: this.liveClocks, x: t.x, y: t.y, k, fit: fit.fit, fx: fit.x, fy: fit.y, bw, bh, value };
      return value;
    }
    // Whether a star shows nothing now (its look at now(): opacity or group at 0; graph.js, liveFaded).
    liveFaded(key) {
      // By key (a map made once per placement of the stars, not a search per pick).
      if (this.liveByKeyOf !== this.liveStars) { this.liveByKeyOf = this.liveStars; this.liveByKey = new Map((this.liveStars || []).map(s => [s.key, s])); }
      const star = this.liveByKey.get(key), clock = this.liveClocks.get(key);
      if (!star || !clock) return true;
      const look = TauGLLiveStars.look(star, clock, this.now(), !!(this.reducedMotion && this.reducedMotion.matches), this.fadedLook || (this.fadedLook = {}), this.testLive);
      return look.opacity <= 0 || look.group <= 0;
    }
    // The links as picking reads them (pick.js, link): made once per geometry; each one's cut and box are views of the
    // pass's arrays, which the pass writes in place when the cut changes (a zoom frame makes no objects here).
    linkPicks() {
      const st = this.linkState;
      if (!st || !st.links.length) return [];
      if (st.picksOf !== st.geomVersion || st.picksCuts !== st.cuts) {
        st.picksOf = st.geomVersion; st.picksCuts = st.cuts;
        const geom = st.geomVersion;
        st.picks = st.links.map((l, i) => ({ id: l.id, source: l.source, target: l.target, c: l.c, cut: st.cuts.subarray(2 * i, 2 * i + 2), box: st.boxes[i], line: () => this.linkLine(i, geom) }));
      }
      return st.picks;
    }
    // A link's hit polyline ({ poly, ts }: links.js, hitLine) at the frame's level, within its region, made when first
    // asked (a pick that reaches the link's box) and kept with the geometry; empty when the link misses the region or
    // the geometry is no longer that of geom.
    linkLine(i, geom) {
      const st = this.linkState;
      if (!st || st.geomVersion !== geom || !st.links[i]) return { poly: [], ts: [] };
      if (!st.hit[i]) {
        const L = TauGLLinks, link = st.links[i], w = L.windowOf(link, st.hitRegion, [0, 1]);
        st.hit[i] = w ? L.hitLine(link, st.hitN[i], w[0], w[1]) : { poly: [], ts: [], m: st.hitN[i] };
      }
      return st.hit[i];
    }
    // What the links' list depends on (linkPass): the scale only while a paper link is among them.
    // Whether the list made last (st's) is the present state's: its universe, index, active object, references, test
    // and (while a paper link is among them) the scale. Fields, not a key array (this runs every map frame).
    linkListSame(st) {
      return !!st && st.lkU === this.universe && st.lkIndex === this.edgeIndex && st.lkActive === this.linkOwnerId() && st.lkRefs === this.showReferences && st.lkTest === (this.testLinks || null) && st.lkK === (st.paper ? this.transform.k : 0);
    }
    // Whether the links of the last frame are those of the present state (debugState reads them then; else a frame first).
    linksFresh() { return this.linkListSame(this.linkState); }
    // Points along a link's hit curve (the curve cut at [s, t], its hit polyline) at these fractions of its length, in
    // the box's px (graph.js, linkPoints): [[x, y], ...], or null with no such link.
    linkPoints(id, fractions) {
      if (!this.linksFresh() && this.universe && !this.destroyed && !this.lost) this.render();
      const st = this.linkState, i = this.linkIndex(id);
      if (i < 0) return null;
      // The whole hit polyline (the frame's may hold only the region's part).
      const L = TauGLLinks, link = st.links[i], line = L.hitLine(link, st.hitN[i], 0, 1), s = st.cuts[2 * i], t = st.cuts[2 * i + 1], pts = [L.point(link, s)];
      for (let j = 0; j < line.ts.length; j++) if (line.ts[j] > s && line.ts[j] < t) pts.push([line.poly[2 * j], line.poly[2 * j + 1]]);
      pts.push(L.point(link, t));
      const tr = this.transform, fit = this.boxFit(), box = pts.map(([x, y]) => [fit.x + (x * tr.k + tr.x) * fit.fit, fit.y + (y * tr.k + tr.y) * fit.fit]);
      const acc = [0];
      for (let j = 1; j < box.length; j++) acc.push(acc[j - 1] + Math.hypot(box[j][0] - box[j - 1][0], box[j][1] - box[j - 1][1]));
      const total = acc[acc.length - 1];
      return fractions.map(f => {
        const want = f * total;
        let j = 1;
        while (j < acc.length - 1 && acc[j] < want) j++;
        const span = acc[j] - acc[j - 1], u = span > 0 ? (want - acc[j - 1]) / span : 0;
        return [box[j - 1][0] + (box[j][0] - box[j - 1][0]) * u, box[j - 1][1] + (box[j][1] - box[j - 1][1]) * u];
      });
    }
    // The links drawn, in drawn order, as graph.js's debugState().links gives them.
    linksState() {
      if (!this.linksFresh() && this.universe && this.scene && !this.destroyed && !this.lost) this.render();
      const st = this.linkState;
      if (!st) return [];
      return st.links.map(l => { const look = TauGLLinks.look(l, this.selectedLinkId, this.hoveredLinkId, this.testLinks);
        return { id: l.id, source: l.source, target: l.target, level: l.level, reference: l.reference, arrow: l.arrow, selected: l.id === this.selectedLinkId, hovered: l.id === this.hoveredLinkId,
          width: look.width, opacity: look.opacity, colour: look.colour, dash: look.dash ? [2, 6] : null }; });
    }
    linkStats() {
      const st = this.linkState, p = this.programs && this.programs.links;
      return st ? { count: st.links.length, pieces: st.built ? st.built.count : 0, band: st.bandCount, bytes: p ? p.bytes() : 0, builds: st.builds, buildMs: st.buildMs === undefined ? null : st.buildMs,
        cutMs: st.cutMs === undefined ? null : st.cutMs, tableMs: st.tableMs === undefined ? null : st.tableMs, bandMs: st.bandMs === undefined ? null : st.bandMs } : null;
    }
    // The galaxies' table (scene.js, galaxyTable) for what is highlighted now and the progress known now.
    galaxyTable() {
      const active = this.activeId(), key = active + '|' + this.progressVersion;
      if (this.table && this.tableKey === key) return this.table;
      const gl = this.gl, activeNode = (this.universe && this.universe.byId.get(active)) || null, { data, width } = this.scene.galaxyTable(active, activeNode);
      if (this.table) gl.deleteTexture(this.table);
      this.table = TauGL.tableTexture(gl, width, 2, data); this.tableKey = key;
      return this.table;
    }

    // Window and canvas listeners: the context's loss and return, forced colours, the pixel ratio, the pointer.
    listen() {
      const canvas = this.canvas, listen = (query, handler, on) => query && (query.addEventListener ? query[on ? 'addEventListener' : 'removeEventListener']('change', handler) : query[on ? 'addListener' : 'removeListener'](handler));
      this.onLost = event => {
        if (this.destroyed) return;
        event.preventDefault();  // asks the browser to give the context back when it can
        this.lost = true; this.loop.stop(); this.held = null;
        // An eased wheel stops where it is drawn: d3-zoom's camera is put back to it.
        if (this.wheelEase) this.settleWheel();
        clearTimeout(this.lostTimer);
        this.lostTimer = setTimeout(() => { if (this.lost && !this.destroyed) this.fail('context lost'); }, LOSS_GRACE_MS);
      };
      this.onRestored = () => {
        if (this.destroyed) return;
        clearTimeout(this.lostTimer); this.lost = false;
        // Every resource of the old context is gone: programs and buffers are made again from the packed scene (if that fails, the SVG renderer).
        try { this.buildPrograms(); } catch (error) { this.fail('context lost'); return; } this.loop.start(); this.render();
      };
      canvas.addEventListener('webglcontextlost', this.onLost);
      canvas.addEventListener('webglcontextrestored', this.onRestored);
      // Forced colours remap the SVG's colours, not a canvas's: the SVG renderer then.
      this.forcedColours = window.matchMedia ? window.matchMedia('(forced-colors: active)') : null;
      this.forcedChanged = () => { if (this.forcedColours.matches) this.fail('forced colours'); };
      listen(this.forcedColours, this.forcedChanged, true);
      // A range round the present ratio (graph.js): on a change the canvas is sized again for it.
      const watchRatio = () => {
        if (this.destroyed || !window.matchMedia) return;
        const ratio = window.devicePixelRatio || 1, low = ratio - .005, high = ratio + .005;
        const query = window.matchMedia(`(min-resolution: ${low}dppx) and (max-resolution: ${high}dppx), (-webkit-min-device-pixel-ratio: ${low}) and (-webkit-max-device-pixel-ratio: ${high})`);
        const changed = () => { listen(query, changed, false); if (this.sizeCanvas()) this.render(); watchRatio(); };
        listen(query, changed, true); this.unwatchRatio = () => listen(query, changed, false);
      };
      watchRatio();
      // The pointer, presses and clicks: the hover machine (hover.js) is fed the DOM's events, and
      // what it returns is applied (applyHover, clicked). Mouse events only: a tap's compatibility events hover and click
      // as in SVG, a finger's drag gives none.
      this.hover = TauGLHover.create(this.testHover);
      // The selection's rules (graph.js: linkOwnerId, choose): a click selects, the selected object's links stay while the
      // mouse passes over others; focusHover: the hover is a keyboard stop's focus; linkPin: the object whose list a
      // selected link was chosen from.
      this.focusHover = false; this.linkPin = null;
      // The tooltip (tooltip.js, 6), fed what is under the mouse after each move and frame.
      this.tooltip = TauGLTooltip.create();
      // On the window, in the capture phase, from the constructor: before d3-zoom's own per-gesture listener, which stops
      // the event during a drag.
      this.onMouseMove = event => {
        if (this.destroyed) return;
        this.coverMemo = null;
        const m = this.hover;
        // A held press whose release was lost (hover.js, heldLost): let go, and this move picks as any other.
        if (this.held && TauGLHover.heldLost(event.buttons)) this.held = null;
        const held = this.held;
        if (held) {
          // Drag, no hover: the place kept (for the release's pick), nothing picked; the press's hover cleared once it drags.
          m.lastMouse = [event.clientX, event.clientY]; m.hitAt = this.exactOf(event);
          const t = this.transform;
          if (!held.dragged && TauGLHover.pressDragged(held.at, event.clientX, event.clientY, t.x !== held.t.x || t.y !== held.t.y || t.k !== held.t.k)) {
            held.dragged = true;
            if (m.under) { this.applyHover(TauGLHover.out(m, this.hoverView(), false)); this.tooltip.out(); }
          }
          return;
        }
        const started = performance.now(), tap = event.target === canvas ? this.eventPick(event) : null;
        m.lastMouse = [event.clientX, event.clientY]; m.hitAt = tap ? tap.at : this.exactOf(event);
        if (tap) {
          this.applyHover(TauGLHover.move(m, this.hoverView(), tap.hit, event.clientX, event.clientY, this.presentNow));
          this.moveMs = performance.now() - started;
          this.tooltipUpdate(true, event.clientX, event.clientY);
        } else if (this.card && this.card.contains(event.target)) {
          // Over the link card: what is under is the card (an end's node, or the card itself), not outside the chart.
          this.applyHover(TauGLHover.move(m, this.hoverView(), TauGLCard.pickOf(event.target), event.clientX, event.clientY, this.presentNow));
          this.tooltipUpdate(true, event.clientX, event.clientY);
        } else if (m.under) { this.applyHover(TauGLHover.out(m, this.hoverView(), false)); this.tooltip.out(); }
      };
      this.onMouseLeave = () => { this.pointerHit = null; if (!this.destroyed) { this.applyHover(TauGLHover.out(this.hover, this.hoverView(), true)); this.tooltip.out(); } };
      this.presentNow = pick => TauGLPick.present(this.pickInput, pick);
      // A press: its pick kept for the click; the press focus comes with the stops.
      this.onMouseDown = event => {
        if (this.destroyed || event.button) return;
        clearTimeout(this.pressTimer);
        this.tooltip.press();
        this.freshFrame(); this.pressPoint = [event.clientX, event.clientY];
        const caps = event.sourceCapabilities;
        if (this.dragNoHover && !(caps && caps.firesTouchEvents)) { const t = this.transform; this.held = { at: [event.clientX, event.clientY], t: { x: t.x, y: t.y, k: t.k }, dragged: false }; }
        const pick = this.eventPick(event).hit;
        TauGLHover.press(this.hover, pick);
        // A press focuses what it lands on if that has a stop; elsewhere the browser's default focuses the body.
        const id = this.stopsRide() ? null : TauGLHover.pressFocus(pick);
        if (id != null) {
          if (this.stopsPending && !this.stops.elements.has(id)) this.refreshStops();
          const el = this.stops.elements.get(id);
          if (el) { event.preventDefault(); this.pressFocusing = true; try { el.focus({ preventScroll: true }); } finally { this.pressFocusing = false; } }
        }
      };
      // The release, wherever it is: its pick if on the canvas (a click may follow, in this task), else none (no click
      // comes to the canvas). A release that no click uses is cleared at the next task.
      this.onMouseUp = event => {
        if (this.destroyed || event.button) return;
        // A release where the press was (a click follows: d3-zoom stops the click of a press that moved) picks against
        // the camera as it is; a pan drag's release keeps its frame, as the drag's moves did (hover.js, move).
        const still = this.pressPoint && this.pressPoint[0] === event.clientX && this.pressPoint[1] === event.clientY;
        this.pressPoint = null;
        if (event.target === canvas && still) this.freshFrame();
        TauGLHover.release(this.hover, event.target === canvas ? this.eventPick(event).hit : null, event.target === canvas);
        clearTimeout(this.pressTimer);
        this.pressTimer = setTimeout(() => TauGLHover.cancel(this.hover), 0);
        // Drag, no hover: the hover at rest, picked once at the release's place against the camera as it is.
        // A release off the canvas (outside its box, or over an overlay on it; the link card excepted, which hoverFrame
        // picks): nothing on the map is under it, the hover cleared (hoverFrame would keep the press's).
        if (this.held) {
          this.held = null; this.hover.lastMouse = [event.clientX, event.clientY]; this.hover.hitAt = this.exactOf(event);
          if (event.target !== canvas && !(this.card && this.card.contains(event.target))) {
            if (this.hover.under) { this.applyHover(TauGLHover.out(this.hover, this.hoverView(), false)); this.tooltip.out(); }
          } else { this.freshFrame(); this.hoverFrame(); }
        }
      };
      // A click on the canvas: the action of the press's picks (hover.js, clickAction). d3-zoom stops the click that
      // ends a drag. Within 700 ms of a pinch a mark's click is ignored, the background's is not (graph.js).
      this.onClick = event => {
        if (this.destroyed || event.target !== canvas) return;
        clearTimeout(this.pressTimer);
        this.freshFrame();
        this.clicked(TauGLHover.click(this.hover, this.eventPick(event).hit, Date.now() < this.suppressClicksUntil));
      };
      this.onCancel = () => { this.held = null; this.pointerHit = null; clearTimeout(this.pressTimer); TauGLHover.cancel(this.hover); this.tooltip.hide(); };
      this.onTooltipHide = () => this.tooltip.hide();
      // A context menu (ctrl-click on macOS gives no release): a held press is let go.
      this.onContextMenu = () => { this.held = null; };
      window.addEventListener('contextmenu', this.onContextMenu, true);
      // Tab flushes a due refresh of the stops before the browser moves focus, as graph.js's tabKey settles a drag.
      // Any key may open something over the resting mouse (a dialog): the remembered cover test (covered) is dropped.
      this.onTabKey = event => { this.tooltip.hide(); this.coverMemo = null; if (event.key === 'Tab') this.flushStops();
        // Escape lets go of a selected link when no object is selected (the page's Escape clears a selected
        // object, and its link with it). During a ride it only stops that (rideLink).
        if (event.key === 'Escape' && !this.riding && this.selectedLinkId && !this.selectedId && !document.querySelector('dialog[open]')) { this.selectedLinkId = null; this.linkPin = null; this.scheduleRender(); } };
      document.addEventListener('keydown', this.onTabKey, true);
      window.addEventListener('mousemove', this.onMouseMove, true);
      // What lies over the resting mouse changed (Chrome's hover update after a layout change sends boundary events): the
      // remembered cover test (covered) is dropped. A mouse the map takes back with no move of its own (a panel over it
      // closed) enters what lies under it.
      this.coverMemo = null;
      this.onMouseOver = event => {
        this.coverMemo = null;
        if (this.destroyed || event.target !== canvas || this.hover.lastMouse) return;
        const at = this.eventPick(event);
        this.hover.lastMouse = [event.clientX, event.clientY]; this.hover.hitAt = at.at;
        this.applyHover(TauGLHover.frame(this.hover, this.hoverView(), at.hit, this.presentNow));
      };
      window.addEventListener('mouseover', this.onMouseOver, true);
      window.addEventListener('mouseup', this.onMouseUp, true);
      window.addEventListener('blur', this.onCancel);
      canvas.addEventListener('mousedown', this.onMouseDown);
      canvas.addEventListener('click', this.onClick);
      // A pinch is a camera gesture: the click a browser may synthesise after it is ignored for 700 ms (graph.js). These
      // listen on the box, where the zoom does, so that what comes to lie over the canvas (the link card) is covered.
      const box = this.container;
      this.gestureTouches = 0; this.suppressClicksUntil = 0; this.pointer = null; this.pointerAtTravel = null;
      this.onTouchStart = event => { this.gestureTouches = Math.max(this.gestureTouches, event.touches.length); if (event.touches.length >= 2) this.suppressClicksUntil = Infinity; };
      this.onTouchEnd = event => { if (event.touches && event.touches.length) return; if (this.gestureTouches >= 2) this.suppressClicksUntil = Date.now() + 700; this.gestureTouches = 0; };
      this.onBeforePrint = () => this.printStart(); this.onAfterPrint = () => this.printEnd();
      // The stars' frames stop while the tab is hidden and with reduced motion: a top frame when either changes.
      this.reducedMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      this.onMotion = () => this.scheduleTop();
      this.onVisibility = () => { if (!document.hidden) this.scheduleTop(); };
      listen(this.reducedMotion, this.onMotion, true);
      document.addEventListener('visibilitychange', this.onVisibility);
      // Fonts loaded: every width measured again, every cell rasterised again, the names placed again.
      this.onFonts = () => { if (this.destroyed) return; this.measure.clear(); this.idleNamesFor = null; this.idleNamesQueue = null; this.fontsVersion++; if (this.textAtlas) this.textAtlas.reset(); this.atlasGeneration++; this.scheduleRender(); };
      if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', this.onFonts);
      window.addEventListener('beforeprint', this.onBeforePrint); window.addEventListener('afterprint', this.onAfterPrint);
      // Where the pointer last moved over the box, of any kind (graph.js, 395-398): a travel records it (pointerResting).
      this.onPointerMove = event => {
        this.pointer = [event.clientX, event.clientY];
        const at = this.pointerAtTravel;
        if (!(at && Math.abs(event.clientX - at[0]) < 1.5 && Math.abs(event.clientY - at[1]) < 1.5)) this.pointerAtTravel = null;
      };
      // A click on the box itself: its press and release were not both on the canvas or both on the card (the card
      // over the canvas): the selection is cleared, as the SVG's box listeners do (graph.js 370-381); a script's click on
      // the box does nothing. Either way the canvas's kept press is let go (hover.js, boxClick).
      // A press that stops a ride (rideLink, stopsRide) does no more than that, whatever it is on: the focus stays where it
      // is, and its click is ignored.
      this.ridePressed = null; this.rideStopped = null;
      this.onBoxDown = event => { this.ridePressed = this.riding; this.boxPressed = event.target; this.boxReleased = null; };
      this.onBoxMouseDown = event => { if (this.stopsRide()) event.preventDefault(); };
      this.onBoxUp = event => { this.boxReleased = event.target; };
      this.onBoxCancel = () => { this.boxPressed = this.boxReleased = null; };
      this.onBoxClick = event => {
        const pointed = !!(this.boxPressed || this.boxReleased);
        this.boxPressed = this.boxReleased = null;
        if (event.detail && this.stopsRide()) {
          this.ridePressed = null; event.stopPropagation(); clearTimeout(this.pressTimer); TauGLHover.cancel(this.hover); return;
        }
        if (this.destroyed || event.target !== box) return;
        clearTimeout(this.pressTimer);
        this.clicked(TauGLHover.boxClick(this.hover, pointed));
      };
      box.addEventListener('pointerdown', this.onBoxDown, true); box.addEventListener('mousedown', this.onBoxMouseDown, true); box.addEventListener('pointerup', this.onBoxUp, true);
      box.addEventListener('pointercancel', this.onBoxCancel, true); box.addEventListener('click', this.onBoxClick, true);
      box.addEventListener('touchstart', this.onTouchStart, { passive: true, capture: true });
      box.addEventListener('touchend', this.onTouchEnd, { passive: true, capture: true });
      box.addEventListener('touchcancel', this.onTouchEnd, { passive: true, capture: true });
      box.addEventListener('pointermove', this.onPointerMove, { passive: true });
      // Chrome hit-tests a mouse event at the pointer's place in fractions of a pixel, and reports it in whole pixels
      // (clientX); the pointer event just before it carries the fraction. Picks are made there (exactOf).
      this.pointerHit = null;
      this.onPointerHit = event => { this.pointerHit = [event.clientX, event.clientY]; };
      for (const type of ['pointermove', 'pointerdown', 'pointerup']) box.addEventListener(type, this.onPointerHit, { passive: true, capture: true });
      box.addEventListener('mouseleave', this.onMouseLeave);
      box.addEventListener('wheel', this.onTooltipHide, { passive: true });
      box.addEventListener('pointercancel', this.onCancel);
      // A scroll of the page or of any box round the chart, or of the visual viewport (a pinch-zoomed page), can move the
      // box off whole device pixels without a resize: a frame then places the canvas again (render). Only a scroll that
      // moved the box does (any other, of a list or a panel elsewhere on the page, leaves the map idle).
      // The frame's place of the box (frameRect) is what the pointer's events are placed through: a scroll that moved the
      // box draws a frame, which places it again and tests the resting mouse's hover there (hoverFrame), as Chrome does.
      this.onScroll = () => {
        if (this.renderScheduled || !(this.placedAt || this.frameRect)) return;
        const rect = this.container.getBoundingClientRect(), placed = this.placedAt, was = this.frameRect;
        if ((placed && (rect.left !== placed[0] || rect.top !== placed[1] || (window.devicePixelRatio || 1) !== placed[2])) || (was && (rect.left !== was.left || rect.top !== was.top))) this.scheduleRender();
      };
      const viewport = window.visualViewport;
      window.addEventListener('scroll', this.onScroll, { passive: true, capture: true });
      if (viewport) { viewport.addEventListener('scroll', this.onScroll, { passive: true }); viewport.addEventListener('resize', this.onScroll, { passive: true }); }
      this.unlisten = () => {
        window.removeEventListener('scroll', this.onScroll, { capture: true });
        if (viewport) { viewport.removeEventListener('scroll', this.onScroll); viewport.removeEventListener('resize', this.onScroll); }
        canvas.removeEventListener('webglcontextlost', this.onLost); canvas.removeEventListener('webglcontextrestored', this.onRestored);
        canvas.removeEventListener('click', this.onClick); canvas.removeEventListener('mousedown', this.onMouseDown);
        document.removeEventListener('keydown', this.onTabKey, true);
        window.removeEventListener('mousemove', this.onMouseMove, true); window.removeEventListener('mouseover', this.onMouseOver, true); window.removeEventListener('mouseup', this.onMouseUp, true); window.removeEventListener('blur', this.onCancel);
        window.removeEventListener('contextmenu', this.onContextMenu, true);
        box.removeEventListener('pointerdown', this.onBoxDown, true); box.removeEventListener('mousedown', this.onBoxMouseDown, true); box.removeEventListener('pointerup', this.onBoxUp, true);
        box.removeEventListener('pointercancel', this.onBoxCancel, true); box.removeEventListener('click', this.onBoxClick, true);
        box.removeEventListener('mouseleave', this.onMouseLeave); box.removeEventListener('pointercancel', this.onCancel); box.removeEventListener('wheel', this.onTooltipHide);
        box.removeEventListener('touchstart', this.onTouchStart, { capture: true }); box.removeEventListener('touchend', this.onTouchEnd, { capture: true });
        box.removeEventListener('touchcancel', this.onTouchEnd, { capture: true }); box.removeEventListener('pointermove', this.onPointerMove);
        for (const type of ['pointermove', 'pointerdown', 'pointerup']) box.removeEventListener(type, this.onPointerHit, { capture: true });
        window.removeEventListener('beforeprint', this.onBeforePrint); window.removeEventListener('afterprint', this.onAfterPrint);
        if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', this.onFonts);
        listen(this.forcedColours, this.forcedChanged, false); if (this.unwatchRatio) this.unwatchRatio();
        listen(this.reducedMotion, this.onMotion, false); document.removeEventListener('visibilitychange', this.onVisibility);
      };
    }

    // The renderer cannot go on (a context lost for good, forced colours): the page is told, once for each reason (a lost
    // context after forced colours, whose swap may be waiting for a gesture's end), and builds the SVG renderer in its
    // place (app.js). Until then this one stays as it is.
    fail(reason) {
      if (this.destroyed || this.failed === reason || (this.failed && reason !== 'context lost')) return;
      this.failed = reason;
      if (this.options.onFail) this.options.onFail(reason);
    }

    // ----- hover, clicks, cursor -----------------------------------------------------------------------------
    // The graph's state as the hover rules read it.
    hoverView() { return { hoveredId: this.hoveredId, hoveredLinkId: this.hoveredLinkId, diskState: this.diskState, isCoarse: this.isCoarse, pointerAtTravel: this.pointerAtTravel, dragging: !!this.dragging, stale: this.frameStale(), focusHover: !!this.focusHover }; }
    // A press, release or click picks against the chart as it is, as the SVG page's hit test does at the event: when the
    // last drawn frame lags the camera (a travel's step came after it) the frame is drawn now. When the box was laid out at
    // another size since the last fit (a panel opened beside the chart), the canvas as shown is the rule: the old frame,
    // unscaled where it was, until the fit draws the new one. A pan drag's moves and release are picked as before
    // (hover.js, move).
    freshFrame() { if (!this.destroyed && this.frameStale()) this.render(); }
    // Whether the last drawn frame (what picking reads) lags the camera: a pan's move came after it.
    frameStale() { const c = this.pickInput && this.pickInput.camera, t = this.transform; return !!c && (c.x !== t.x || c.y !== t.y || c.k !== t.k); }
    // What the machine returned: the hover set (and a frame), the disk peeked or closed; the cursor follows what is under.
    applyHover(w) {
      if (w && w.changed) {
        if (w.hoveredId !== this.hoveredId || w.hoveredLinkId !== this.hoveredLinkId || w.focusHover !== !!this.focusHover) { this.focusHover = w.focusHover; this.hoveredId = w.hoveredId; this.hoveredLinkId = w.hoveredLinkId; this.scheduleRender(); }
        if (w.disk) this.setDisk(w.disk);
      }
      // An open pull request's star under the mouse rings its roadmap (liveRing).
      // One that a travel or a ride brought under the resting mouse does not, until the mouse moves on it (graph.js,
      // pointerResting).
      const under = this.hover.under, on = this.liveRinged && !this.isCoarse && under && under.tier === 'live' ? under.id : null, mouse = this.hover.lastMouse;
      const liveKey = on != null && on !== this.liveHoverKey && mouse && TauGLHover.resting(this.hover, { pointerAtTravel: this.pointerAtTravel }, mouse[0], mouse[1]) ? null : on;
      if (liveKey !== this.liveHoverKey) { this.liveHoverKey = liveKey; this.scheduleRender(); }
      const cursor = TauGLHover.cursorOf(this.hover.under);
      if (cursor !== this.cursorShown) { this.canvas.style.cursor = cursor; this.cursorShown = cursor; }
    }
    // graph.js, choose: an object chosen on the map (a click, a tap, Enter on its stop; not the card's ends, which open
    // theirs at once): one not yet selected is only selected where the camera is (the page's onPick), the selected one
    // opened (onSelect: the page travels to it); hover.js, chooseAction.
    // pointer: chosen by a click or tap (tapReveal).
    choose(node, pointer) {
      if (!node) return;
      const how = TauGLHover.chooseAction(node.id, this.selectedId, !!this.options.onPick);
      if (how === 'pick') {
        const reveal = pointer && this.tapReveal ? this.revealFrom(node.id) : null;
        this.options.onPick(node);
        if (reveal) this.revealLater(reveal);
      } else if (this.options.onSelect) this.options.onSelect(node);
    }
    // Tap reveal (tapReveal): the object's map point where it was drawn when chosen; two frames later (the panel laid out,
    // the box's new size taken: fitBox, from the page's onPick or its observer) its place against the panel's (panelRect), and the
    // camera panned by camera.js's revealShift when it is under it or near its edge. Not when the selection changed, the
    // camera moves or a travel is under way by then.
    revealFrom(id) {
      const p = this.screenOf(id);
      return p ? { id, map: this.mapPoint(p.x, p.y) } : null;
    }
    revealLater(r) {
      cancelAnimationFrame(this.revealJob);
      this.revealJob = requestAnimationFrame(() => { this.revealJob = requestAnimationFrame(() => { this.revealJob = 0; this.reveal(r); }); });
    }
    // The page's details panel while shown (as overlayBoxes, the page's class: .inspector), or the page's own
    // options.panelRect; null when none is shown.
    panelRect() {
      if (this.options.panelRect) return this.options.panelRect();
      const panel = document.querySelector('.inspector');
      if (!panel || panel.hidden || getComputedStyle(panel).visibility === 'hidden') return null;
      const r = panel.getBoundingClientRect();
      // Wholly off screen (slid out): not shown.
      if (r.top >= window.innerHeight || r.bottom <= 0 || r.left >= window.innerWidth || r.right <= 0) return null;
      return r.width > 0 && r.height > 0 ? r : null;
    }
    reveal(r) {
      if (this.destroyed || !this.universe || this.selectedId !== r.id || this.busy || this.travelling || this.moving()) return;
      const panel = this.panelRect();
      if (!panel) return;
      const box = this.container.getBoundingClientRect(), fit = this.boxFit(), t = this.transform;
      const y = box.top + fit.y + (r.map[1] * t.k + t.y) * fit.fit;
      const dy = TauGLCamera.revealShift(y, { left: box.left, top: box.top, right: box.right, bottom: box.bottom }, panel);
      if (!dy) return;
      this.revealed = { id: r.id, dy };
      this.travel(d3.zoomIdentity.translate(t.x, t.y + dy / fit.fit).scale(t.k), true);
    }
    // The last press was on a map riding a link: it stops that ride (at a touch, before its mouse events).
    stopsRide() { const ride = this.ridePressed; return !!ride && (ride === this.riding || ride === this.rideStopped); }
    // A ride along a link (linkRide: a hop from roadmap to roadmap): the camera eases out a little, moves to
    // the link's far end (links.js, rideEnd) and eases back in to the scale it had (ridePath, as d3-zoom's interpolator
    // for this one travel), centred on it; there the far end is selected where the camera is (the page's onPick) and the
    // link stays selected (it is in the far end's list). A wheel, drag or click (d3-zoom interrupts its own transition)
    // or any key stops it where it is, the selection unchanged; reduced motion: at once. Returns false with no such link.
    rideLink(id) {
      const st = this.linkState, u = this.universe, link = st && st.links.find(l => l.id === id);
      const A = link && u.byId.get(link.source), B = link && u.byId.get(link.target);
      if (!A || !B || !Number.isFinite(A.x) || !Number.isFinite(B.x)) return false;
      this.settleWheel(); this.travelStopped = false;
      const t = this.transform, k = t.k, w = this.width, h = this.height, centre = [(w / 2 - t.x) / k, (h / 2 - t.y) / k];
      const view = { x0: -t.x / k, y0: -t.y / k, x1: (w - t.x) / k, y1: (h - t.y) / k };
      // Ridden from the selected object where it is an end (back from the roadmap of a paper's pinned list too).
      const from = this.selectedId === A.id || this.selectedId === B.id ? this.selectedId : this.linkOwnerId();
      const end = TauGLLinks.rideEnd([{ id: A.id, x: A.x, y: A.y }, { id: B.id, x: B.x, y: B.y }], view, centre, from);
      const target = d3.zoomIdentity.translate(w / 2 - end.x * k, h / 2 - end.y * k).scale(k);
      const arrive = () => {
        const node = u.byId.get(end.id);
        if (node && this.options.onPick) this.options.onPick(node); else this.select(end.id);
        // The link is in the far end's list too, but for a paper's: that list is the paper's, and stays pinned to it.
        this.selectedLinkId = id; this.linkPin = link.level === 'artefact' ? link.target : null; this.scheduleRender();
      };
      this.zoomHost.interrupt();
      this.pointerAtTravel = this.pointer ? this.pointer.slice() : null;
      if (!this.isCoarse) { this.hoveredId = null; this.focusHover = false; }
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { this.zoomHost.call(this.zoom.transform, target); arrive(); this.scheduleFocus(); return true; }
      const path = TauGLLinks.ridePath(centre, [end.x, end.y], k, Math.min(w, h)), kept = this.zoom.interpolate();
      // A key stops the ride (not a held key's repeat); with timed travel, only a key that would stop a travel (camera.js,
      // stopsTravel). What stops it does no more than that: Escape does not deselect, Enter, Space or Tab on the map acts on nothing.
      const onKey = event => { if (event.repeat) return; if (!this.timedTravel || TauGLCamera.stopsTravel(event)) { if (event.key === 'Escape' || ['Enter', ' ', 'Tab'].includes(event.key) && (event.target === document.body || this.container.contains(event.target))) { event.stopPropagation(); event.preventDefault(); } if (this.timedTravel) this.travelStopped = true; this.zoomHost.interrupt(); } }, done = () => { document.removeEventListener('keydown', onKey, true); this.zoom.interpolate(kept); this.busy = false; this.riding = null; };
      document.addEventListener('keydown', onKey, true);
      this.busy = true; this.riding = { id, to: end.id, k, duration: path.duration, kMid: path.kMid };
      this.zoom.interpolate(path.interpolate);
      // d3-zoom reads its interpolator when the transition starts (its tween's set-up); the next tween's set-up, right
      // after, puts the usual one back.
      this.zoomHost.transition().duration(path.duration).ease(d3.easeLinear).call(this.zoom.transform, target)
        .tween('ride', () => { this.zoom.interpolate(kept); return null; })
        .on('end.travel', () => { done(); arrive(); this.scheduleFocus(); }).on('interrupt.travel cancel.travel', () => { this.rideStopped = this.riding; done(); });
      return true;
    }
    // A click's action (hover.js, clickAction), as graph.js's handlers act.
    clicked(action) {
      if (!action || !this.universe) return;
      if (action.select !== undefined) this.choose(this.universe.byId.get(action.select), true);
      else if (action.zoomTo !== undefined) this.zoomTo(action.zoomTo);
      else if (action.toggleDisk) this.toggleDisk();
      else if (action.toggleLink !== undefined) {
        // A second click on the selected link rides it (rideLink) instead of letting it go.
        if (this.linkRide && this.selectedLinkId === action.toggleLink && this.rideLink(action.toggleLink)) return;
        this.selectedLinkId = this.selectedLinkId === action.toggleLink ? null : action.toggleLink; this.pinLinks(); this.scheduleRender();
      }
      else if (action.open !== undefined) { if (action.open) window.open(action.open, '_blank', 'noopener'); }
      else if (action.clear) this.select(null, true);
    }
    // The pick at a client point, through the box's place as the last frame placed it (frameRect), read afresh only
    // before the first frame.
    // Where Chrome hit-tested a mouse event: the fractional place of the pointer event before it, when that is the same
    // whole pixel, else the event's own. A mouse event's clientX is the pointer's cut to a whole number (measured on
    // Chrome, mouse and touch: 100.7 and 100.2 give 100, 99.999 gives 99), so the pointer's place is kept only when it
    // cuts to the event's. Dropped when the mouse leaves the box, on pointercancel and on blur.
    exactOf(event) {
      const p = this.pointerHit;
      return p && Math.trunc(p[0]) === event.clientX && Math.trunc(p[1]) === event.clientY ? p : [event.clientX, event.clientY];
    }
    // A mouse event's place and pick: { at (client px), hit }. A tap's events (from touch: sourceCapabilities.firesTouchEvents)
    // whose place picks nothing go where Blink's touch adjustment moves them on the SVG page (pick.js, adjust), and are
    // picked there (that place kept as the mouse's, hitAt, for the frames after). Mouse and pen events are picked where
    // they are.
    // The events come to the canvas (their target), so nothing lies over the point: no cover test there. The place a
    // tap is moved to may lie under the page's controls: tested.
    eventPick(event) {
      const at = this.exactOf(event), hit = this.pickClient(at[0], at[1], event.target !== this.canvas);
      const caps = event.sourceCapabilities, input = this.pickInput;
      // Blink adjusts every tap, but one that picks something stayed on it in all but 1 of 1370 measured taps; one on a
      // disk item is moved as often as not (pick.js, tap, adjust).
      if ((hit && hit.tier !== 'disk') || !(caps && caps.firesTouchEvents) || !input || (this.testPick && this.testPick.noTouchAdjust)) return { at, hit };
      // pick.js tap's rule (Node-tested), with this page's own pick (its cover test) at the place the tap lands.
      const rect = this.frameRect || this.container.getBoundingClientRect(), adj = TauGLPick.adjust(input, at[0] - rect.left, at[1] - rect.top);
      if (!adj) return { at, hit };
      return { at: [adj.x + rect.left, adj.y + rect.top], hit: this.pickAt(adj.x, adj.y) };
    }
    pickClient(clientX, clientY, cover = true) {
      const rect = this.frameRect || this.container.getBoundingClientRect();
      return this.pickAt(clientX - rect.left, clientY - rect.top, cover);
    }
    // After a drawn frame (render): what lies under the resting mouse may have changed (a wheel, a travel, a re-made mark,
    // the names placed again, a scroll that moved the box), and Chrome's hover update would see it. The geometry
    // first; the page's layout (the cover test) only where the answer differs from what is under.
    hoverFrame() {
      if (this.held) return;
      const m = this.hover, at = m && m.lastMouse && (m.hitAt || m.lastMouse), rect = this.frameRect, input = this.pickInput;
      if (!at || !rect || !input) return;
      const x = at[0] - rect.left, y = at[1] - rect.top, [bw, bh] = this.box && this.box[0] > 0 ? this.box : [this.width, this.height];
      if (!(x >= 0 && y >= 0 && x < bw && y < bh)) return;
      const geo = this.cardAt(x, y) || TauGLPick.at(input, x, y);
      if (TauGLHover.element(geo) === TauGLHover.element(m.under) && TauGLPick.present(input, m.under)) return;
      this.applyHover(TauGLHover.frame(m, this.hoverView(), geo ? this.pickAt(x, y, 'resting') : null, this.presentNow));
      this.tooltipUpdate(false);
    }
    // The tooltip's owner: what is under the mouse, if it has a title (roadmaps, layers, papers drawn, the sun with a
    // disk; not names).
    tooltipUpdate(moved, x, y) {
      const under = this.hover.under, titled = under && (under.tier === 'roadmap' || under.tier === 'star' || under.tier === 'artefact' || under.tier === 'core' || under.tier === 'live');
      this.tooltip.update(TauGLHover.key(under), titled ? this.tooltipOf(under.id) : null, moved, x, y, this.isCoarse);
    }

    // A camera gesture under way (d3-zoom keeps it on the box until its end event): a drag, a wheel's run, a pinch, a travel.
    gesturing() { return !!this.container.__zooming; }
    // The camera moving by the reader's hand: a gesture, or an eased wheel still easing after d3-zoom's gesture ended
    // (camera.js, stepWheel). The page's swap to SVG (app.js, fallBack) waits on gesturing() alone, as it waits for
    // d3-zoom's end event.
    moving() { return !!this.container.__zooming || !!this.wheelEase; }
    // Whether the keyboard stops wait (a drag gives no refresh until it ends): a wheel's ease, or a
    // gesture that has moved the camera since it started. A press held still (the button down on the bare map, a click
    // under way) moves nothing, so a refresh due then is done as at rest, not left pending until the release.
    stopsHeld() {
      if (this.wheelEase) return true;
      if (!this.container.__zooming) return false;
      const f = this.gestureFrom, t = this.transform;
      return !f || f.x !== t.x || f.y !== t.y || f.k !== t.k;
    }

    // ----- size ------------------------------------------------------------------
    // The chart's size, as the SVG renderer takes it (graph.js, resize): at least 160 by 160 (a smaller box shows the map
    // scaled down into it), the zoom's extent, the canvas's drawing buffer; then the first fit, or the aspect change.
    fitBox() {
      if (this.destroyed) return;
      const box = this.container.getBoundingClientRect(), previousWidth = this.width, previousHeight = this.height;
      this.width = Math.max(160, box.width || 800); this.height = Math.max(160, box.height || 600); this.box = [box.width, box.height];
      const container = this.container, scale = this.scale, fits = box.width >= 160 && box.height >= 160;
      scale.setAttribute('viewBox', `0 0 ${this.width} ${this.height}`);
      if (this.card) this.card.view(this.width, this.height);
      if (fits) { delete container.createSVGPoint; delete container.getScreenCTM; }
      else { container.createSVGPoint = () => scale.createSVGPoint(); container.getScreenCTM = () => scale.getScreenCTM(); }
      this.zoom.extent([[0, 0], [this.width, this.height]]);
      if (this.overlays) this.overlaysChanged();
      const sized = this.sizeCanvas(box);
      if (this.awaitingFit && box.width > 0 && box.height > 0) { this.awaitingFit = false; this.fitAll(false); this.render(); return; }
      const aspectBefore = previousWidth / previousHeight, aspectAfter = this.width / this.height;
      if (this.universe && Math.abs(aspectAfter / aspectBefore - 1) > .25 && this.options.onAspectChange) this.options.onAspectChange({ width: previousWidth, height: previousHeight });
      // A canvas given a new size is blank until drawn: drawn now, before the browser paints (this runs after layout).
      if (sized) this.render(); else this.scheduleRender();
    }
    // The box's size in CSS pixels: the chart's, except under 160 pixels, where the map (this.width by this.height) is
    // shown scaled into the smaller box. With no box (hidden), the chart's.
    viewSize() { const [width, height] = this.box || [0, 0]; return width > 0 && height > 0 ? [width, height] : [this.width, this.height]; }
    // The canvas's place in the box and its drawing buffer, for the box's size and position and the device pixel ratio;
    // true if the buffer changed (and so was cleared). It stays within the largest texture too, which the speck passes'
    // texture must hold it in (context.js, scratch).
    // The canvas lies on whole device pixels, one buffer pixel to each: otherwise, at a fractional ratio (1.25: a box at
    // 137 CSS px starts at 171.25 device px), the browser resamples the whole canvas and every mark blurs. Layout keeps
    // lengths in 64ths of a pixel, of a CSS pixel where the ratio is emulated (DevTools) and of a device pixel where the
    // browser zooms for it: so the canvas's edges are put on device pixels that are also 64ths of a CSS pixel (at 1.25
    // every fifth device pixel, at 1.5 every third, at 1 and 2 every one), out from the box's edges to the nearest such
    // pixel, and the box clips what lies outside it. frameCamera moves the camera with the canvas: every map point stays
    // where it lies in the box. The browser's own count of the canvas's device pixels (devicePixels), where it gives a
    // plausible one, is taken for the buffer when it differs. Where the buffer must be smaller than the ratio asks (the
    // size limit) or with no box, the canvas fills the box as an image.
    // rect: the box's getBoundingClientRect() (fitBox), read again if not given.
    sizeCanvas(rect) {
      const gl = this.gl, ratio = window.devicePixelRatio || 1, [w, h] = this.viewSize(), style = this.canvas.style;
      const limit = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096, gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096);
      const fits = this.box && this.box[0] > 0 && this.box[1] > 0;
      // The step between device pixels that are 64ths of a CSS pixel (none within 16 for a ratio such as 1.1111...: then
      // every device pixel, right where the browser zooms for the ratio).
      let step = 1;
      while (step <= 16 && Math.abs(step / ratio * 64 - Math.round(step / ratio * 64)) > 1e-6) step++;
      if (step > 16) step = 1;
      let width, height, place;
      if (this.alignCanvas && fits && Math.max(w, h) * ratio + 2 * step <= limit) {
        rect = rect || this.container.getBoundingClientRect();
        // The box's content corner (CSS pixels, as layout placed it), and the stepped device pixels round the box.
        const left = rect.left + this.container.clientLeft, top = rect.top + this.container.clientTop;
        const down = v => Math.floor(v / step + 1e-6) * step, up = v => Math.ceil(v / step - 1e-6) * step;
        const x0 = down(left * ratio), y0 = down(top * ratio), x1 = up((left + w) * ratio), y1 = up((top + h) * ratio);
        width = Math.max(1, x1 - x0); height = Math.max(1, y1 - y0);
        const x = x0 / ratio - left, y = y0 / ratio - top;
        // CSS lengths a 256th of a device pixel further from 0, so that layout, which may cut a length's last fraction of
        // a 64th off, lands on the mark and not a 64th short of it (the offsets are never above 0).
        const css = (v, sign) => v + sign / (256 * ratio) + 'px';
        place = { left: css(x, -1), top: css(y, -1), width: css(width / ratio, 1), height: css(height / ratio, 1) };
        this.canvasBox = { x, y, width: width / ratio, height: height / ratio, laid: [width / ratio, height / ratio] }; this.placedAt = [rect.left, rect.top, ratio];
      } else {
        const scale = Math.min(ratio, limit / w, limit / h);
        width = Math.max(1, Math.round(w * scale)); height = Math.max(1, Math.round(h * scale));
        place = { left: '0px', top: '0px', width: '100%', height: '100%' };
        this.canvasBox = { x: 0, y: 0, width: w, height: h, laid: [w, h] }; this.placedAt = null;
      }
      const key = [place.left, place.top, place.width, place.height].join(' ');
      if (key !== this.placed) { Object.assign(style, place); this.placed = key; }
      // The browser counted another size for this very placement, by a pixel at most (an emulated ratio counts CSS
      // pixels: not taken): its count is the size the canvas is shown at, one buffer pixel to each device pixel from the
      // canvas's corner, so the frame's screen is that many device pixels wide (frameCamera: px is then the ratio).
      else if (place.width !== '100%' && this.counted && this.counted.key === key) {
        const [cw, ch] = this.counted.size;
        if (Math.abs(cw - width) <= 1 && Math.abs(ch - height) <= 1) { width = cw; height = ch; this.canvasBox.width = cw / ratio; this.canvasBox.height = ch / ratio; }
      }
      if (this.canvas.width === width && this.canvas.height === height) return false;
      this.canvas.width = width; this.canvas.height = height;
      return true;
    }
    // The canvas's size in device pixels as the browser lays it out (a ResizeObserver's device-pixel-content-box): kept
    // for the placement it was counted for, and the canvas placed again when it differs from the buffer (a new ratio, a
    // move of the box, or the browser's count against sizeCanvas's). A count made for an earlier placement (its CSS size
    // is not the canvas's now) is left for the one that follows.
    devicePixels(entry) {
      const size = entry && entry.devicePixelContentBoxSize && entry.devicePixelContentBoxSize[0];
      if (!size || this.destroyed) return;
      const box = this.canvasBox, rect = entry.contentRect;
      if (!box || Math.abs(rect.width - box.laid[0]) > .02 || Math.abs(rect.height - box.laid[1]) > .02) return;
      const before = this.counted;
      this.counted = { key: this.placed, size: [size.inlineSize, size.blockSize] };
      if (before && before.key === this.placed && before.size[0] === size.inlineSize && before.size[1] === size.blockSize) return;
      if (size.inlineSize !== this.canvas.width || size.blockSize !== this.canvas.height) this.fitBox();
    }

    // ----- frames ----------------------------------------------------------------
    scheduleRender() { if (!this.destroyed) this.loop.request(); }
    // A frame of the top part only: the open pull requests' stars changed, not the map.
    scheduleTop() { if (!this.destroyed) this.loop.request('top'); }
    get renderScheduled() { return this.loop.pending; }
    activeId() { return this.isCoarse ? (this.selectedId || this.hoveredId) : (this.hoveredId || this.selectedId); }
    // The object whose links are drawn (hover.js, linkOwner).
    linkOwnerId() { return TauGLHover.linkOwner(this); }
    // A link selected (a click, Enter) or let go: its list is pinned to the object it was drawn for (graph.js, chooseLink).
    pinLinks() { this.linkPin = this.selectedLinkId && this.linkState ? this.linkState.lkActive : null; }

    // The camera of this frame, worked out once in double precision and split for the shaders. The shaders work in
    // the box's CSS pixels: under 160 pixels the map's scale is the camera's times the box's fit (boxFit) and the box's
    // centre is the map's (the SVG renderer's viewBox does the same). Strokes and specks keep their pixel sizes there, as
    // non-scaling strokes do. k: the scale on screen; scale: the camera's own, which the looks that follow the scale use.
    // The canvas may reach a few device pixels past the box (sizeCanvas): the screen is the canvas's, width by height CSS
    // pixels, and the camera's centre the map point at the canvas's centre, so that every map point is drawn where it
    // lies in the box.
    frameCamera(now) {
      const t = this.transform, [boxWidth, boxHeight] = this.viewSize(), kk = t.k * this.boxFit().fit;
      const c = this.canvasBox || { x: 0, y: 0, width: boxWidth, height: boxHeight }, width = c.width, height = c.height;
      const ox = (this.width / 2 - t.x) / t.k + (c.x + width / 2 - boxWidth / 2) / kk, oy = (this.height / 2 - t.y) / t.k + (c.y + height / 2 - boxHeight / 2) / kk;
      const N = Math.hypot(ox, oy), split = v => [TauGL.high(v), TauGL.low(v)];
      const gl = this.gl, buffer = [gl.drawingBufferWidth, gl.drawingBufferHeight];
      return {
        k: kk, scale: t.k, width, height, buffer, px: [buffer[0] / width, buffer[1] / height], strictPoints: !!this.testPointsOnly, spread: !!this.speckSpread, looks: this.testLooks ? Float32Array.from(LOOKS, (one, i) => this.testLooks[i] === undefined ? one : this.testLooks[i]) : LOOKS,
        camHi: [TauGL.high(ox), TauGL.high(oy)], camLo: [TauGL.low(ox), TauGL.low(oy)],
        polar: { N: split(N), theta: split(Math.atan2(oy, ox)), er: N > 0 ? [ox / N, oy / N] : [1, 0], twoPi: split(Math.PI * 2), ruleInner: split(this.ruleInnerAt(now)) }
      };
    }

    // Draws the frame now, in two parts. The map part, when the map changed (a 'map' request, or
    // a direct call): the field (its stars, rings, rules), the sun, then each area's tint, dust far and near, and
    // outline, then the landed clouds (graph.js, drawField, drawCore, drawGalaxies, drawLanded), then the routes,
    // roadmaps, figures, links, layers and papers (render), into the map texture M (mapTarget). The top part, every
    // frame: M copied onto the canvas 1:1, then the open pull requests' stars, then the names. A top-only frame (a
    // 'top' request: the stars' twinkle) draws no map, so it costs the copy and the stars. graph.testNoMapCache (checks
    // only) draws the map part straight onto the canvas, as without the map texture (every frame a map frame); graph.testCopy:
    // 'quad' (the default), 'blit' or 'linear' (a control), the copy's method. Each mark's look follows the scale uniform and the
    // pass's flags; nothing here animates by itself.
    render(part) {
      const gl = this.gl, direct = !!this.testNoMapCache;
      // The map part runs for a direct call, a map request, an M not yet drawn (made again, or after a direct draw).
      const mapPart = part !== 'top' || this.loop.map || !this.mapValid || direct;
      this.loop.drawn(mapPart);
      // A frame that returns before drawing the map leaves M as it was: the next frame draws it (mapValid false), as a
      // map request it used up would have.
      if (this.destroyed || this.lost) { this.mapValid = false; return; }
      // An eased wheel's camera for this frame (camera.js, stepWheel), once the frame will be drawn.
      if (mapPart && this.wheelEase) this.stepWheel();
      // A top-only frame of a renderer that failed (it waits for the page to swap) draws nothing more.
      if (!mapPart && this.failed) return;
      // A buffer with no pixels (a box with no size) draws nothing; before a universe comes the map is the page's
      // background, not the canvas's black.
      if (!(gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0)) { this.mapValid = false; return; }
      const started = performance.now();
      let frame = this.lastFrame, draws = 0;
      if (mapPart) {
        // The box moved on the page without changing its size (the layout above it, which no observer reports): the canvas
        // is placed on whole device pixels again before it is drawn. Layout is clean in a frame, so the read is cheap.
        if (this.unscroll && (this.container.scrollLeft || this.container.scrollTop)) { this.container.scrollLeft = 0; this.container.scrollTop = 0; }
        // The box's place this frame (layout is clean in a frame): the pointer's events are placed through it (pickClient).
        const rect = this.container.getBoundingClientRect();
        this.frameRect = { left: rect.left, top: rect.top };
        if (this.placedAt) {
          const [left, top, ratio] = this.placedAt;
          if (rect.left !== left || rect.top !== top || (window.devicePixelRatio || 1) !== ratio) this.sizeCanvas(rect);
        }
      }
      // M follows the drawing buffer's size (after the placement, before the clear): made again, it must be drawn.
      const buffer = [gl.drawingBufferWidth, gl.drawingBufferHeight];
      if (!direct && this.mapTex.ensure(buffer[0], buffer[1])) { this.mapValid = false; if (!mapPart) { this.render('map'); return; } }
      if (!this.universe || !this.scene) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, buffer[0], buffer[1]);
        gl.clearColor(BACKGROUND[0], BACKGROUND[1], BACKGROUND[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
        this.mapValid = false;
        return;
      }
      const p = this.programs;
      if (mapPart) {
        frame = this.frameCamera(this.now());
        // The map's target: M, or the canvas (testNoMapCache). The speck passes draw into their scratch texture and come
        // back to it (frame.target). testSpeckNull (a control): they come back to the canvas instead.
        const target = direct ? null : this.mapTex.fbo;
        frame.target = this.testSpeckNull ? null : target;
        gl.disable(gl.DITHER);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        gl.viewport(0, 0, buffer[0], buffer[1]);
        gl.clearColor(BACKGROUND[0], BACKGROUND[1], BACKGROUND[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
        // Premultiplied colours, painter's order.
        gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const table = this.galaxyTable();
        this.markColours();
        const marks = this.markPass(frame);
        const linkCount = this.linkPass(frame);
        this.cardPass();
        const lit = this.markHighlight(frame);
        this.diskPass(frame);
        this.namesPass(frame);
        this.pickFrame();
        const activeNode = this.universe.byId.get(this.activeId()), area = activeNode && activeNode.level === 'galaxy' ? this.scene.strokes.galaxyIndex.get(activeNode.id) : undefined;
        draws += p.field.draw(frame);
        draws += p.polar.draw(frame, 'guides', table);
        // The distance rings' names, with the guides (graph.js, drawField: after the rules, under everything else).
        draws += p.names.draw(frame, 'rings', this.textAtlas.textures);
        // The Mathlib disk: its base and rules, dust, items and their rings, under the sun.
        draws += this.drawDisk(frame, table);
        draws += p.sun.draw(frame);
        // The sun's focus ring, while its stop is focused and shows its focus (stops).
        if (this.sunRing && this.scene.sun) { const sun = this.scene.sun; draws += p.rings.draw(frame, { x: sun.x, y: sun.y, radius: sun.r * 2.1 * frame.k, width: 2, rgba: SUN_FOCUS, opacity: 1 }); }
        draws += p.polar.draw(frame, 'tints', table);
        draws += p.dust.draw(frame, 'far', table);
        draws += p.dust.draw(frame, 'near', table);
        draws += p.polar.draw(frame, 'outlines', table);
        draws += p.landed.draw(frame);
        // The roadmaps' layers (graph.js's order: route, constellation, figure, then link, star, planet, artefact).
        if (area != null) { const v = this.visibleRect(0), m = 4 / frame.k; draws += p.strokes.drawRoutes(frame, this.state, area, { x: v.x - m, y: v.y - m, w: v.w + 2 * m, h: v.h + 2 * m }); }
        // The active mark's ring between the marks of its layer up to it and those after.
        const ring = () => p.rings.draw(frame, lit.ring), cutAt = (runs, draw) => { const [before, after] = TauGLPass.split(runs, lit.index); return draw(before) + ring() + draw(after); };
        draws += p.roadmaps.draw(frame, this.state, marks.roadmaps, marks.quads, lit && lit.tier === 'roadmap' ? { at: lit.index, then: ring } : null);
        const liveRing = this.liveRing(frame);
        if (liveRing) draws += p.rings.draw(frame, liveRing);
        draws += p.strokes.drawFigures(frame, this.state, marks.figures);
        // The active object's links, over the figures and under the layers' stars.
        draws += p.links.draw(frame, linkCount, this.testLinks);
        draws += lit && lit.tier === 'star' ? cutAt(marks.stars, runs => p.stars.draw(frame, this.state, runs)) : p.stars.draw(frame, this.state, marks.stars);
        draws += lit && lit.tier === 'artefact' ? cutAt(marks.artefacts, runs => p.artefacts.draw(frame, this.state, runs)) : p.artefacts.draw(frame, this.state, marks.artefacts);
        this.lastFrame = frame; this.mapValid = !direct;
        this.frames++;
      }
      // The top part: M copied (unless the map was drawn onto the canvas itself), then the stars and the names. Both
      // framebuffer bindings are left on the canvas, so that readPixels after render() reads it.
      if (!direct) { gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); this.copyMethod = this.mapCopy.copy(this.mapTex, this.testCopy); }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.viewport(0, 0, buffer[0], buffer[1]);
      gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      draws += this.topPass(frame);
      this.topFrames = (this.topFrames || 0) + 1;
      if (mapPart) { this.draws = draws; this.lastFrameMs = performance.now() - started; } else this.topMs = performance.now() - started;
      if (!mapPart) return;
      this.hoverFrame();
      this.stopsFrame();
      // The sector rules' inner end follows the disk while it opens or closes (setDisk): a frame each until it is there
      // (none asked for under a test clock: a check moves the clock and draws).
      const clock = this.now();
      if (this.ruleTween && clock < this.ruleTween.start + this.ruleTween.duration) { if (this.testClock == null) this.loop.request(); }
      else this.ruleTween = null;
    }
    // The frame's top part over the map: the open pull requests' stars (graph.js's stars' canvas over the map's
    // SVG), then the names (its names' SVG over that). The names' quads were made by the last map part; nothing is
    // solved or rasterised here. testLive.namesFirst (a control): the names before the stars.
    topPass(frame) {
      // The disk's names fading in (diskNameFade): their group at its opacity, a top frame asked for until it reaches 1,
      // then a map frame, which puts them back among the others (namesPass).
      const fade = TauGLDisk.nameFade(this.nameFadeAt, this.now());
      if (this.nameFadeAt != null) { if (fade >= 1) { this.nameFadeAt = null; this.loop.request(); } else this.loop.request('top'); }
      const p = this.programs, test = this.testLive || {};
      const names = () => p.names.draw(frame, 'names', this.textAtlas.textures) + (p.names.groups.disk.count ? p.names.draw(frame, 'disk', this.textAtlas.textures, fade) : 0);
      let draws = test.namesFirst ? names() : 0;
      draws += this.livePass(frame);
      if (!test.namesFirst) draws += names();
      return draws;
    }
    // The open pull requests' stars of this frame: those within reach of the box (5.5 grow 2.3 fit + 2 px,
    // a merged star's largest) with something to show, at now(), in placement order; then the next frame asked for as
    // their change wants (live-stars.js, wake): the next animation frame while one appears, flares or fades, a timer at
    // 15 a second while they only twinkle; none when hidden, with reduced motion, under a test clock, or at rest. Any top
    // frame drawn first clears the timer. liveStats.ms: its script time.
    livePass(frame) {
      const started = performance.now(), LS = TauGLLiveStars, p = this.programs.live;
      clearTimeout(this.liveTimer); this.liveTimer = 0;
      // As liveShown, written straight into the program's array (no object per star: this runs 15 times a second).
      const stars = this.liveStars || [], t = this.transform, k = t.k, fit = this.boxFit(), grow = LS.grow(k), test = this.testLive;
      const still = !!(this.reducedMotion && this.reducedMotion.matches), now = this.now(), [bw, bh] = this.box || [0, 0], look = this.liveLook || (this.liveLook = {});
      let change = 0, n = 0;
      if (bw > 0 && bh > 0 && stars.length) {
        const reach = LS.LIVE_HALO * grow * 2.3 * fit.fit + 2, f = fit.fit, ax = fit.x + t.x * f, ay = fit.y + t.y * f, kf = k * f;
        p.reserve(stars.length);
        // Each star's clock, looked up once per placement (the clocks' objects are kept; restoreState sets their times).
        if (this.liveClockArrOf !== stars || this.liveClockMapOf !== this.liveClocks) { this.liveClockArrOf = stars; this.liveClockMapOf = this.liveClocks; this.liveClockArr = stars.map(s => this.liveClocks.get(s.key)); }
        const clocks = this.liveClockArr;
        for (let i = 0; i < stars.length; i++) {
          const s = stars[i], clock = clocks[i];
          if (!clock) continue;
          const x = ax + s.x * kf, y = ay + s.y * kf;
          if (x + reach < 0 || y + reach < 0 || x - reach > bw || y - reach > bh) continue;
          LS.look(s, clock, now, still, look, test);
          if (look.change > change) change = look.change;
          if (look.group <= 0 || look.opacity <= 0) continue;
          p.put(n++, s.x, s.y, look.opacity, look.scale, look.group);
        }
      }
      p.commit(n);
      const draws = n ? p.draw(frame, grow * fit.fit, test) : 0;
      const wake = LS.wake(change, document.hidden, still, this.testClock);
      if (wake === 'frame') this.scheduleTop();
      else if (wake === 'timer') this.liveTimer = setTimeout(this.liveWake || (this.liveWake = () => { this.liveTimer = 0; this.scheduleTop(); }), 1000 / LS.LIVE_FPS - 8);
      const st = this.liveStats || (this.liveStats = {});
      st.count = n; st.ms = performance.now() - started; st.change = change; st.wake = wake;
      return draws;
    }
    // The stars drawn now (at now(), the present camera): { stars: [{ key, state, x, y (box px), mx, my (map), r,
    // opacity, scale, group }], change, grow, fit, still }.
    liveShown() {
      const LS = TauGLLiveStars, stars = this.liveStars || [], out = [], t = this.transform, k = t.k, fit = this.boxFit(), grow = LS.grow(k), test = this.testLive;
      const still = !!(this.reducedMotion && this.reducedMotion.matches), now = this.now(), [bw, bh] = this.box || [0, 0], look = this.liveLook || (this.liveLook = {});
      let change = 0;
      if (!(bw > 0 && bh > 0)) return { stars: out, change, grow, fit: fit.fit, still };
      const reach = LS.LIVE_HALO * grow * 2.3 * fit.fit + 2;
      for (const s of stars) {
        const clock = this.liveClocks.get(s.key);
        if (!clock) continue;
        const x = fit.x + (s.x * k + t.x) * fit.fit, y = fit.y + (s.y * k + t.y) * fit.fit;
        if (x + reach < 0 || y + reach < 0 || x - reach > bw || y - reach > bh) continue;
        LS.look(s, clock, now, still, look, test);
        if (look.change > change) change = look.change;
        if (look.group <= 0 || look.opacity <= 0) continue;
        out.push({ key: s.key, state: clock.state, x, y, mx: s.x, my: s.y, r: LS.LIVE_HALO * grow * fit.fit, opacity: look.opacity, scale: look.scale, group: look.group });
      }
      return { stars: out, change, grow, fit: fit.fit, still };
    }
    // ----- names --------------------------------------------------------------------------------------------
    // The atlas's scale: device pixels per chart CSS pixel (the box's fit under 160 px included).
    atlasScale(frame) { return .5 * (frame.px[0] + frame.px[1]) * this.boxFit().fit; }
    // The frame's names: the lines wanted (ring labels; the names placed) touched or rasterised in the atlas,
    // then the ring labels' quads, which follow the camera, every frame. testNames (checks only): false draws no
    // names and no ring labels, 'rings' the ring labels only, 'names' the names only.
    namesPass(frame) {
      const atlas = this.textAtlas, programs = this.programs;
      // The rows rasterised in their own colour (1.2: name-styles.js inColour; checks: testInColour, a list of row names).
      const inColour = this.testInColour || TauGLNameStyles.IN_COLOUR;
      if (this.inColourOf !== inColour || this.inColourAtlas !== atlas) { this.inColourOf = inColour; this.inColourAtlas = atlas; atlas.setInColour(new Set(inColour)); }
      // The ring labels' lines again only when the camera or what they are drawn with changed.
      const t = this.transform, ringKey = [this.universe.guides, t.x, t.y, t.k, this.width, this.height, this.testNames, atlas, atlas.faces];
      const ringsAgain = !this.ringKey || ringKey.some((v, i) => v !== this.ringKey[i]);
      if (ringsAgain) this.ringKey = ringKey;
      const rings = ringsAgain ? this.ringEntries(frame) : this.ringList;
      if (atlas.setScale(this.atlasScale(frame))) this.atlasGeneration++;
      const started = performance.now(), measured = this.measure.ms;
      const solved = this.solveNames();
      const entries = this.nameEntries || (this.nameEntries = []);
      // The lines' raster faces are the atlas's ids: taken again for a new atlas (context restored) or new faces.
      const looks = this.testNameLooks, haloLook = looks && looks.halo;
      if (solved || this.entriesOf !== atlas || this.entriesFaces !== atlas.faces || this.entriesHalo !== haloLook) { this.lineEntries(entries); this.entriesOf = atlas; this.entriesFaces = atlas.faces; this.entriesHalo = haloLook; }
      const want = this.nameWant || (this.nameWant = []);
      want.length = 0;
      rings.forEach(e => want.push(e.rface, e.line));
      entries.forEach(e => want.push(e.rface, e.line));
      // While the disk opens, a slice of its framed names' lines measured and rasterised, after
      // the frame's own (whose cells' places the quads read).
      const warm = this.diskPrewarm;
      if (warm && this.diskAnimating && this.diskState === 'open') {
        const end = Math.min(warm.pairs.length, warm.next + 30);
        for (let q = warm.next; q < end; q++) { const [face, line, fill] = warm.pairs[q]; this.measure.width(face, line); want.push(atlas.rfaceOf(face, fill), line); }
        warm.next = end;
        if (end >= warm.pairs.length) this.diskPrewarm = null;
      }
      const raster = atlas.stats.rasterMs, upload = atlas.stats.uploadMs, rastered = atlas.stats.rastered;
      const cells = atlas.frame(want, this.nameCells || (this.nameCells = []));
      // The quads again when the lines, the atlas's scale or its cells' places changed (quadsKey); a line dropped by the
      // atlas (dropped counts) is tried again at the next frame drawn for another reason (none is asked for: a full atlas would ask for ever).
      const shared = [atlas.scale, atlas.alloc.generation, this.atlasGeneration, atlas.alloc.dropped, this.canvasBox && this.canvasBox.x, this.canvasBox && this.canvasBox.y, frame.px[0], frame.px[1], looks && looks.shift];
      const same = (key, old) => !!old && key.length === old.length && key.every((v, i) => v === old[i]);
      const ringQuadsKey = [ringKey, ...shared];
      if (ringsAgain || !same(ringQuadsKey.slice(1), this.ringQuadsKey && this.ringQuadsKey.slice(1))) {
        this.ringQuadsKey = ringQuadsKey;
        programs.names.fill('rings', this.nameQuads(frame, rings, cells, 0, this.ringQuads || (this.ringQuads = [])));
      }
      // While the disk's names fade in (diskNameFade) they are their own group, drawn after the others (topPass).
      const fading = this.nameFadeAt != null, quadsKey = [this.solveVersion, entries.length, haloLook, ...shared, fading];
      if (!same(quadsKey, this.quadsKey)) {
        this.quadsKey = quadsKey;
        programs.names.fill('names', this.nameQuads(frame, entries, cells, rings.length, this.nameQuadList || (this.nameQuadList = []), fading ? false : undefined));
        if (fading || programs.names.groups.disk.count) programs.names.fill('disk', fading ? this.nameQuads(frame, entries, cells, rings.length, this.diskNameQuads || (this.diskNameQuads = []), true) : []);
      }
      const st = this.nameState, a = atlas.alloc;
      this.nameStats = { ms: performance.now() - started - (atlas.stats.rasterMs - raster) - (atlas.stats.uploadMs - upload) - (this.measure.ms - measured), measureMs: this.measure.ms - measured,
        rasterMs: atlas.stats.rasterMs - raster, uploadMs: atlas.stats.uploadMs - upload, rastered: atlas.stats.rastered - rastered, solved, candidates: st ? st.count : 0, lines: entries.length,
        cells: a.cells.size, pages: a.pages.length, rows: a.rows(), evicted: a.evicted, pageResets: a.pageResets, dropped: a.dropped, atlasGeneration: this.atlasGeneration + a.generation, texels: atlas.stats.texels };
    }
    // The names collected and placed again when what decides them changed (solveKey): returns whether they were.
    // The hold memory (camera.js): read while holding, or always with live names (testNoHold: never), written by
    // every solve.
    solveNames() {
      const t = this.transform, looks = this.testNameLooks;
      const key = [this.scene, t.x, t.y, t.k, this.width, this.height, this.activeId(), this.diskState, this.diskAnimating, this.overlaysVersion, this.fontsVersion, !!this.holding, this.nameMemory,
        this.testNames, this.testNameOrder, this.testNameRooms, this.testNoOverlays, this.testNoHold, looks && looks.widths,
        // The disk's names: its list, and the selected item, named first while it is open.
        this.diskVersion, this.diskState === 'open' ? this.selectedId : null];
      if (this.solveKey && key.every((v, i) => v === this.solveKey[i])) return false;
      this.solveKey = key;
      const st = this.collectNames(), m = this.measure;
      m.factor = looks && looks.widths || 1;
      for (let i = 0; i < st.count; i++) { const r = st.records[i]; r.face = m.faceOf(r.row, r.font); }
      const out = this.namePlacement || (this.namePlacement = TauGLNames.placer());
      if (this.testNames === false || this.testNames === 'rings') st.count = 0;
      const holding = (!!this.holding || !!this.liveNames) && !this.testNoHold;
      TauGLNames.place(st, { k: t.k, x: t.x, y: t.y, width: this.width, height: this.height, names: this.scene.names, pass: this.scene.marks.pass, overlays: this.testNoOverlays ? [] : this.overlayBoxes(), disk: this.diskSolids(),
        widthOf: r => { let w = 0; for (let i = 0; i < r.lines.length; i++) w = Math.max(w, m.width(r.face, r.lines[i])); return w; }, holding, rooms: this.testNameRooms, reversed: !!this.testNameOrder }, holding ? this.nameMemory : null, out);
      if (this.holding) this.heldUsed = true;
      this.nameMemory = out.memory; this.solveKey[12] = out.memory;
      // The camera and fit the names were placed for: their hit boxes are given in it (nameHits), whatever the camera now.
      this.solvedAt = { t, fit: this.boxFit() };
      this.solveVersion = (this.solveVersion || 0) + 1;
      return true;
    }
    // For picking: each name shown, in drawing order, its hit box in the box's px (graph.js's
    // tau-label-hit: at the name's point, w × h, from -h + 3 above it or -font below), node id, kind, whether it takes the
    // pointer (an area's or a field's name that is not a fallback), and the box's fit (for the stroke band, pick.js). In
    // the camera and fit of the solve that placed them (solvedAt), so cached by solveVersion.
    get nameHits() {
      if (this.hitsVersion !== this.solveVersion) { this.hitsVersion = this.solveVersion; this.hitsList = this.nameState && this.namePlacement ? this.hitsOf(this.nameState, this.namePlacement) : []; }
      return this.hitsList;
    }
    hitsOf(st, p) {
      const out = [], at = this.solvedAt || { t: this.transform, fit: this.boxFit() }, t = at.t, fit = at.fit;
      p.order.forEach(i => {
        if (!p.shown[i]) return;
        const r = st.records[i], w = p.w[i], h = p.h[i], a = p.anchor[i];
        const x = p.x[i] * t.k + t.x - (a === 1 ? w / 2 : a === 2 ? w : 0), y = p.y[i] * t.k + t.y + (p.above[i] ? -h + 3 : -r.font);
        out.push({ x: fit.x + x * fit.fit, y: fit.y + y * fit.fit, w: w * fit.fit, h: h * fit.fit, fit: fit.fit, id: r.nodeId, kind: r.kind, takesPointer: (r.kind === 'galaxy' || r.kind === 'field') && !p.fallback[i] });
      });
      return out;
    }
    // Each line of each name shown, in placement order (the drawing order): its raster face, line, pen in chart px, anchor
    // share, baseline offset (2.5: line i of n at -(n-1-i)(font+3) above, i(font+3) below) and colours.
    lineEntries(out) {
      let n0 = 0;
      const put = () => { const o = out[n0] || (out[n0] = {}); n0++; return o; };
      const st = this.nameState, p = this.namePlacement, t = this.transform, S = TauGLNameStyles, atlas = this.textAtlas, looks = this.testNameLooks;
      if (!st || !p) { out.length = 0; return out; }
      p.order.forEach(i => {
        if (!p.shown[i]) return;
        const r = st.records[i], row = S.ROWS[r.row], n = r.lines.length, fill = r.active && row.active ? row.active : row.fill;
        const x = p.x[i] * t.k + t.x, y = p.y[i] * t.k + t.y, a = p.anchor[i] / 2, above = !!p.above[i];
        const rface = atlas.rfaceOf(r.face, fill), rgba = premultiplied(fill, row.opacity === undefined ? 1 : row.opacity), halo = row.halo && !(looks && looks.halo === 0) ? HALO_RGBA : NO_HALO;
        for (let l = 0; l < n; l++) {
          const e = put(); e.rface = rface; e.line = r.lines[l]; e.face = r.face; e.x = x; e.y = y; e.a = a; e.dy = above ? -(n - 1 - l) * (r.font + 3) : l * (r.font + 3); e.fill = rgba; e.halo = halo;
          e.disk = r.kind === 'mathlib' || r.kind === 'disksector';
        }
      });
      out.length = n0;
      return out;
    }
    // Whether the names shown are those of the present state (debugState, labelBoxes read them then; else a frame is
    // drawn first, which also runs the per-frame pass the names are collected from).
    namesFresh() {
      const t = this.transform, k = this.solveKey;
      return !!k && k[0] === this.scene && k[1] === t.x && k[2] === t.y && k[3] === t.k && k[4] === this.width && k[5] === this.height && k[6] === this.activeId() && k[7] === this.diskState && k[8] === this.diskAnimating
        && k[9] === this.overlaysVersion && k[10] === this.fontsVersion && k[11] === !!this.holding && k[12] === this.nameMemory && k[19] === this.diskVersion && k[20] === (this.diskState === 'open' ? this.selectedId : null);
    }
    // The names shown, their boxes as placed in the box's px (through boxFit), in the order collected (graph.js, debugState).
    labelBoxes() {
      if (!this.namesFresh() && this.universe && !this.destroyed && !this.lost) this.render();
      const st = this.nameState, p = this.namePlacement, fit = this.boxFit(), out = [];
      if (!st || !p || !this.solveKey) return out;
      for (let i = 0; i < st.count; i++) {
        if (!p.shown[i]) continue;
        const r = st.records[i], b = p.box;
        out.push({ id: r.id, nodeId: r.nodeId, kind: r.kind, lines: r.lines.map(l => this.measure.texts[l]), x: fit.x + b[i * 4] * fit.fit, y: fit.y + b[i * 4 + 1] * fit.fit, w: b[i * 4 + 2] * fit.fit, h: b[i * 4 + 3] * fit.fit, fallback: !!p.fallback[i] });
      }
      return out;
    }
    // The page's controls over the map (graph.js, overlayBoxes): .graph-tools, .graph-hint and .atlas-progress in the box's
    // parent, in chart px, padded by 4 px. Read only when they can have changed: at fitBox, and when an observer sees
    // one of them resize or the parent's elements or the hint's text change; overlaysVersion counts the reads.
    overlayBoxes() {
      if (this.overlays) return this.overlays;
      const host = this.container && this.container.parentNode;
      if (!host) return (this.overlays = []);
      const base = this.container.getBoundingClientRect(), found = Array.from(host.querySelectorAll('.graph-tools, .graph-hint, .atlas-progress'));
      this.overlays = found.map(el => el.getBoundingClientRect()).filter(b => b.width > 0 && b.height > 0).map(b => ({ x: b.left - base.left - 4, y: b.top - base.top - 4, w: b.width + 8, h: b.height + 8 }));
      if (window.ResizeObserver) {
        if (!this.overlayWatch) this.overlayWatch = new ResizeObserver(() => this.overlaysChanged());
        found.forEach(el => { if (!(this.overlayWatched || (this.overlayWatched = new WeakSet())).has(el)) { this.overlayWatched.add(el); this.overlayWatch.observe(el); } });
      }
      if (window.MutationObserver && !this.overlayMutations) {
        this.overlayMutations = new MutationObserver(records => { if (records.some(r => !this.container.contains(r.target))) this.overlaysChanged(); });
        this.overlayMutations.observe(host, { childList: true, subtree: true, characterData: true });
      }
      return this.overlays;
    }
    // The widths of the frame's names' lines, keyed as graph.js keys its widthCache (font + 'n' + '|' + line; a card's
    // heading 'u'), for its candidates in placement order: an SVG graph handed these places the same names as this
    // renderer at once (the hidden twin of export and print, the fallback's, app.js).
    nameWidths() {
      if (!this.namesFresh() && this.universe && !this.destroyed && !this.lost) this.render();
      const st = this.nameState, p = this.namePlacement, m = this.measure, out = [];
      if (!st || !p || !this.solveKey) return out;
      p.order.forEach(i => { const r = st.records[i]; r.lines.forEach((line, l) => out.push([r.font + (r.kind === 'card' && l === 0 ? 'u' : 'n') + '|' + m.texts[line], m.rawWidth(r.face, line)])); });
      return out;
    }
    seedWidths(graph, widths) {
      (widths || this.nameWidths()).forEach(([key, width]) => { if (!graph.widthCache.has(key)) graph.widthCache.set(key, width); });
    }
    overlaysChanged() {
      if (this.destroyed) return;
      this.overlays = null; this.overlaysVersion = (this.overlaysVersion || 0) + 1; this.scheduleRender();
    }
    // The frame's candidates (names.js, collect) and the flags graph.js writes onto the universe, from the pass's lists.
    collectNames() {
      const u = this.universe, t = this.transform;
      const view = { k: t.k, x: t.x, y: t.y, width: this.width, height: this.height, near: this.visibleRect(.15), chart: this.visibleRect(0), T: this.thresholds(), active: this.activeId(),
        core: u.core, sectors: u.layout === 'sectors', framed: f => this.framingScale(u.fields[f]), disk: this.diskNamesInput() };
      return TauGLNames.collect(this.scene.names, this.scene.marks.pass, this.scene.marks, view, this.nameState);
    }
    // graph.js's thresholds, copied: the screen sizes at which each level is named.
    thresholds() {
      const small = this.width < 600 || this.height < 300;
      return { resolve: 18, constellationName: small ? 40 : 44, starName: small ? 46 : 54, system: 26, planetName: small ? 96 : 120, artefactName: small ? 150 : 180, small };
    }
    // The ring labels (graph.js, drawField): 'zone N' on each even ring, on the major rule nearest the top, its pen .4em
    // right of and .35em above the ring's point (10 px font: 4 and 3.5 px), anchored at its start, at .75 opacity.
    ringEntries(frame) {
      const out = this.ringList || (this.ringList = []), guides = this.universe.guides;
      out.length = 0;
      if (this.testNames === false || this.testNames === 'names' || !guides) return out;
      const S = TauGLNameStyles, row = S.ROW.ring, style = S.ROWS[row], face = this.measure.faceOf(row, 10), t = this.transform;
      const offTop = angle => Math.abs(Math.atan2(Math.sin(angle + Math.PI / 2), Math.cos(angle + Math.PI / 2)));
      const along = guides.rules.filter(rule => rule.major).reduce((best, rule) => offTop(rule.angle) < offTop(best.angle) ? rule : best, { angle: -Math.PI / 2 }).angle;
      guides.rings.forEach(ring => {
        if (ring.distance % 2 !== 0) return;
        const x = Math.cos(along) * ring.radius * t.k + t.x + 4, y = Math.sin(along) * ring.radius * t.k + t.y - 3.5;
        out.push({ rface: this.textAtlas.rfaceOf(face, style.fill), line: this.measure.lineId('zone ' + ring.distance), face, x, y, a: 0, dy: 0, fill: premultiplied(style.fill, style.opacity), halo: NO_HALO });
      });
      return out;
    }
    // Quads for entries (each a line: rface, line, face, its pen x, y in chart CSS px, anchor share a, baseline offset dy
    // in CSS px, fill and halo colours) whose cells are cells[from + i]: snapped to whole device pixels. The pen is
    // rounded once per name, each line derived from it (the entries of one name share x, y).
    // only (diskNameFade): true the disk's names alone, false all but them, undefined all.
    nameQuads(frame, entries, cells, from, out, only) {
      const fit = this.boxFit(), box = this.canvasBox || { x: 0, y: 0 }, px = frame.px, sx = px[0] * fit.fit, sy = px[1] * fit.fit;
      const slide = this.testNameLooks && this.testNameLooks.shift || 0;
      let n = 0;
      entries.forEach((e, i) => {
        if (only !== undefined && !!e.disk !== only) return;
        const cell = cells[from + i];
        if (!cell) return;
        const LX = Math.round((fit.x + e.x * fit.fit - box.x) * px[0]), LY = Math.round((fit.y + e.y * fit.fit - box.y) * px[1]);
        const x = LX - Math.round(e.a * this.measure.rawWidth(e.face, e.line) * sx) + slide, y = LY + Math.round(e.dy * sy);
        const q = out[n] || (out[n] = {}); n++;
        q.page = cell.page; q.x = x - cell.raster.penX; q.y = y - cell.raster.penY; q.w = cell.w; q.h = cell.h; q.u = cell.x; q.v = cell.y; q.fill = e.fill; q.halo = e.halo;
      });
      out.length = n;
      return out;
    }

    // ----- data ------------------------------------------------------------------
    setUniverse(universe, settings) {
      // The links' edge index is made again for every universe given (graph.js, setUniverse: indexEdges), the same object
      // given again with edges added included (the paper links' tests do so; the card checks found it).
      this.edgeIndexOf = null;
      settings = settings || {};
      // A ride ends where it is: its far end is the last universe's. No star is under the mouse until a frame finds one.
      if (this.riding) this.zoomHost.interrupt();
      this.liveHoverKey = null;
      // Progress given for another universe's objects does not carry over: the SVG renderer writes it onto the objects
      // themselves, so a new universe starts from its own (the same universe given again keeps it).
      if (universe !== this.universe) this.progressValues.clear();
      this.universe = universe; this.busy = false;
      // Every mark is made afresh: what was under the mouse is gone without a leave, and the next frame enters what
      // is there.
      TauGLHover.reset(this.hover, null);
      // The last frame's picks are the old scene's: none until this universe's first frame (a Tab or a press before it
      // finds nothing; the stops wait for it).
      this.pickInput = null;
      this.selectedId = universe.byId.has(settings.selectedId) ? settings.selectedId : null;
      this.showReferences = !!settings.showReferences;
      this.progressVersion = (this.progressVersion || 0) + 1;
      if (universe.disk) this.diskState = this.diskState || 'closed';
      // Landed counts given before the universe came are placed on it now (graph.js, setUniverse: drawLanded); with
      // none, no owners are left from the last universe (the open pull requests' stars are placed round them).
      this.landedOwners = this.landedOwnerCounts();
      this.scene = null; this.nameMemory = null; this.solveKey = null;
      // The sector rules start where this universe's guides and the disk's state put them, without a tween.
      const guides = universe.guides;
      // Its item places too: a list of the last universe's indices is not this one's.
      this.ruleTween = null; this.diskTween = null; this.diskKey = null; this.diskCount = 0; this.diskPrewarm = null; this.diskWhere = null;
      this.diskDrawn = universe.disk ? TauGLDisk.look(this.diskState || 'closed') : null;
      this.ruleInner = guides ? (this.diskState === 'open' && universe.disk ? Math.max(guides.inner, universe.disk.outer) : guides.inner) : undefined;
      this.scene = TauGLScene.pack(universe, node => this.progressOf(node));
      this.scene.landed = TauGLScene.packLanded(universe, this.landedOwners);
      this.marksVersion = this.progressVersion; this.visibleMarks = null; this.keptLists = null;
      this.scene.markData = TauGLScene.packMarks(this.scene.marks, node => this.progressOf(node), node => this.unlockedOf(node));
      // The names' inputs (scene.js, packNames), their lines interned in the renderer's Measure, and their state (names.js).
      this.scene.names = TauGLScene.packNames(universe, this.scene.marks, text => this.measure.lineId(text));
      this.nameState = TauGLNames.state(this.scene.names);
      if (!this.lost) this.upload();
      if (settings.camera) this.restoreCamera(settings.camera);
      else if (settings.keepCamera && this.transform !== d3.zoomIdentity) this.scheduleRender();
      else { this.awaitingFit = true; this.resize(); }
      this.placeLive();
      this.scheduleRender();
      return this;
    }

    // Progress kept here as given (a value, or { progress, progressLabel, unlocked }), not on the universe's nodes;
    // the areas' dust takes its colour from it, and the page hands it on if the SVG renderer takes over (app.js).
    setProgress(values) {
      if (!this.universe) return this;
      const progress = values instanceof Map ? values : new Map(Object.entries(values || {}));
      progress.forEach((value, id) => { if (this.universe.byId.has(id)) this.progressValues.set(id, value); });
      this.progressVersion++;
      // graph.js removes every roadmap, layer and paper mark: the one under the mouse is entered again at the next frame.
      TauGLHover.reset(this.hover, ['roadmap', 'star', 'artefact']);
      this.scheduleRender();
      return this;
    }

    setReferences(show) { this.showReferences = !!show; this.scheduleRender(); return this; }
    // The clouds are packed again for the new counts (graph.js, drawLanded); before a universe the counts are kept for it.
    // Open pull requests on a cloud's outskirts move at the next setLive or setUniverse, as in graph.js.
    setLanded(counts) {
      this.landedCounts = counts instanceof Map ? counts : new Map(Object.entries(counts || {}));
      // As graph.js's drawLanded: no counts, no clouds and no owners (where stars are placed).
      this.landedOwners = this.landedOwnerCounts();
      if (this.scene) { this.scene.landed = TauGLScene.packLanded(this.universe, this.landedOwners); if (!this.lost) this.programs.landed.upload(this.scene); }
      this.scheduleRender();
      return this;
    }
    // An empty list after an empty list changes nothing drawn: no frame (live.js publishes on its timers, a pull request's
    // linger and prune, whether or not anything changed; with no stars a quiet map stays without frames).
    setLive(items) {
      items = items || [];
      if (!items.length && Array.isArray(this.liveItems) && !this.liveItems.length) return this;
      this.liveItems = items; this.placeLive(); this.scheduleRender(); return this;
    }

    // The roadmaps that carry landed pull requests and how many (graph.js, drawLanded): an umbrella with no layers
    // spreads its count over its sub-roadmaps with layers. The clouds' specks (scene.js, packLanded) and, in a later
    // step, the open pull requests' places come from it.
    landedOwnerCounts() {
      const owners = new Map();
      if (!this.universe) return owners;
      const byId = this.universe.byId, children = this.umbrellaChildren();
      this.landedCounts.forEach((count, id) => {
        const node = byId.get(id), kids = node && !(node.starIds || []).length ? children.get(node.id) : null;
        if (!node || !(count > 0)) return;
        if (kids && kids.length) kids.forEach((kid, index) => owners.set(kid.id, (owners.get(kid.id) || 0) + Math.floor(count / kids.length) + (index < count % kids.length ? 1 : 0)));
        else if (Number.isFinite(node.x)) owners.set(node.id, (owners.get(node.id) || 0) + count);
      });
      return owners;
    }
    umbrellaChildren() {
      const children = new Map();
      (this.universe.constellations || []).forEach(c => {
        if (c.parentRoadmapId && (c.starIds || []).length) (children.get(c.parentRoadmapId) || children.set(c.parentRoadmapId, []).get(c.parentRoadmapId)).push(c);
      });
      return children;
    }
    // Each open pull request shown (graph.js, drawLive: those whose roadmap, or an umbrella's sub-roadmap, is on the map),
    // with the time it entered its present state and the time it first appeared, for captureState and the stars' step.
    // Their places, periods, phases and titles (live-stars.js, place) are kept in liveStars, in the items' order.
    placeLive() {
      if (!this.universe) return;
      const byId = this.universe.byId, children = this.umbrellaChildren(), now = this.now(), clocks = new Map();
      this.liveStars = TauGLLiveStars.place(this.liveItems, this.universe, this.landedOwners || new Map(), children, TauGLNameStyles.normalizeText);
      this.liveVersion = (this.liveVersion || 0) + 1;
      this.liveItems.forEach(item => {
        let node = byId.get(item.roadmapId);
        if (node && !(node.starIds || []).length && children.has(node.id)) { const kids = children.get(node.id); node = kids[nameHash(String(item.number)) % kids.length]; }
        if (!node || !Number.isFinite(node.x)) return;
        const was = this.liveClocks.get(item.key), state = liveState(item);
        clocks.set(item.key, { state, since: was && was.state === state ? was.since : now, born: was ? was.born : now });
      });
      this.liveClocks = clocks;
    }

    select(id, fromBackground) {
      this.selectedId = this.universe && this.universe.byId.has(id) ? id : null;
      if (this.selectedId && this.universe.byId.get(this.selectedId).level === 'mathlib' && this.diskState !== 'open') this.setDisk('open', false);
      this.selectedLinkId = null; this.linkPin = null;
      this.scheduleRender();
      if (fromBackground && this.options.onClear) this.options.onClear();
      return this;
    }

    // ----- the Mathlib disk -------------------------------------------------------------------------------------
    // Open ('open'), open a little ('peek') or close ('closed') the disk (graph.js, setDisk): its group's scale and
    // opacity move from what the last frame drew to the state's look (disk.js, tween; easeCubicOut, 250 / 450 / 350
    // ms), at once with animate false or reduced motion. Every map frame reads them at now() (diskPass); the first frame
    // at or past the tween's end clears diskAnimating (the names, hidden while it is set, are placed again then). A
    // setDisk to the state it is in starts its tween again, as graph.js's does. The sector rules start at the disk's rim
    // while it is open, moving there with d3's default easing (graph.js, setDisk). Both on now(), the
    // test clock when set (no frames are asked for then: a check moves the clock and draws).
    setDisk(state, animate = true) {
      const disk = this.universe && this.universe.disk;
      if (!disk || !['closed', 'peek', 'open'].includes(state)) return this;
      const now = this.now(), still = !animate || !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      const drawn = this.diskDrawn || TauGLDisk.look(this.diskState || 'closed');
      this.diskState = state;
      this.diskTween = TauGLDisk.tween(drawn, state, now, still);
      // Set at once: its scale is the new one for the queries before the next frame too, as the SVG group's transform is.
      if (still) this.diskDrawn = TauGLDisk.look(state);
      this.diskAnimating = !still;
      const guides = this.universe.guides;
      if (guides) {
        const to = state === 'open' ? Math.max(guides.inner, disk.outer) : guides.inner, from = this.ruleInnerAt(now);
        this.ruleTween = still || from === to ? null : { from, to, start: now, duration: TauGLDisk.DISK_TIMES[state] };
        this.ruleInner = to;
      }
      // The framed disk's names rasterised during the opening: its last frame finds them ready.
      if (state === 'open' && !still) this.diskPrewarm = this.diskPrewarmLines(); else this.diskPrewarm = null;
      this.scheduleRender();
      return this;
    }
    ruleInnerAt(now) {
      const guides = this.universe && this.universe.guides;
      if (!guides) return 0;
      return TauGLDisk.ruleAt(this.ruleInner === undefined ? guides.inner : this.ruleInner, this.ruleTween, now);
    }
    // The disk of this frame: its look at now() (the tween ended here: diskAnimating cleared,
    // or the next frame asked for while it runs), and the items drawn, for the state it goes to (disk.js, list), made
    // again when the camera, the view, the state or the item highlighted changed; diskVersion counts changes of the
    // list's content (the index buffer, the names, the stops). frame.disk: { s, o, grow, active, selected (item
    // indices or -1), and the checks' looks (graph.testDisk: base, rules, dust, core, ring; hidden: none of it drawn) }, or
    // null without a disk.
    diskPass(frame) {
      const disk = this.scene && this.scene.disk;
      frame.disk = null;
      // A fade of the names (diskNameFade) only while the disk stays open and still.
      if (this.nameFadeAt != null && (this.diskState !== 'open' || this.diskAnimating || !disk)) this.nameFadeAt = null;
      // No disk drawn (a universe without one, or without the sun it is packed round): no tween either, so none is left
      // under way (a switch mid-animation kept diskAnimating, which hides the names).
      if (!disk) { this.diskCount = 0; this.diskTween = null; this.diskAnimating = false; if (this.programs && this.programs.disk) this.programs.disk.layerRelease(); return; }
      // Closed and at rest: nothing drawn, no list; the last such frame's look is used again (scale 0), with no
      // key, list or look made each frame.
      const rest = this.diskRest;
      if (rest && this.diskState === 'closed' && !this.diskTween && !this.diskCount && rest.test === this.testDisk && rest.disk === disk) { frame.disk = rest.look; return; }
      const look = TauGLDisk.at(this.diskState || 'closed', this.diskTween, this.now(), this.diskLook || (this.diskLook = {}));
      if (look.done) {
        this.diskTween = null;
        if (this.diskAnimating) {
          this.diskAnimating = false;
          // The names appear from this frame: faded in from here (diskNameFade; topPass asks for the frames).
          if (this.diskNameFade && this.diskState === 'open' && this.testClock == null) this.nameFadeAt = this.now();
        }
      } else if (this.testClock == null) this.loop.request();
      // Idle names: once the disk is open and still, its items' names measured in idle time (idleNamesSlice).
      if (this.idleNames && this.diskState === 'open' && look.done && this.idleNamesFor !== disk && !this.idleNamesJob) this.scheduleIdleNames();
      this.diskDrawn = { s: look.s, o: look.o };
      const t = this.transform, active = this.activeId(), ai = active != null && disk.index.has(active) ? disk.index.get(active) : -1;
      const si = this.selectedId != null && disk.index.has(this.selectedId) ? disk.index.get(this.selectedId) : -1;
      const key = [this.diskState, t.x, t.y, t.k, this.width, this.height, ai, disk];
      if (!this.diskKey || key.some((v, i) => v !== this.diskKey[i])) {
        this.diskKey = key;
        const items = this.diskItems && this.diskItems.length >= disk.n ? this.diskItems : (this.diskItems = new Int32Array(disk.n));
        const before = this.diskCount || 0, kept = this.diskKept && this.diskKept.length >= disk.n ? this.diskKept : (this.diskKept = new Int32Array(disk.n));
        const result = TauGLDisk.list(disk, { state: this.diskState, k: t.k, rect: this.visibleRect(.15), width: this.width, height: this.height, active: ai }, items);
        let same = result.count === before;
        for (let i = 0; same && i < result.count; i++) same = items[i] === kept[i];
        if (!same) {
          kept.set(items.subarray(0, result.count)); this.diskVersion = (this.diskVersion || 0) + 1;
          // Each item's place in the list + 1 (0: not drawn), for picking's present and the stops.
          const where = this.diskWhere && this.diskWhere.length === disk.n ? this.diskWhere : (this.diskWhere = new Int32Array(disk.n));
          where.fill(0);
          for (let p = 0; p < result.count; p++) where[items[p]] = p + 1;
        }
        this.diskCount = result.count; this.diskFine = result.fine;
      }
      const test = this.testDisk || {};
      frame.disk = { s: look.s, o: look.o, grow: TauGLDisk.grow(t.k, this.diskScale()), active: ai, selected: si, base: test.base === false ? 0 : 1, rules: test.rules || 1, dust: test.dust !== false, core: test.core || 1, ring: test.ring !== false, hidden: !!test.hidden };
      this.diskRest = this.diskState === 'closed' && look.done && !this.diskCount && !(look.s > 0) ? { look: frame.disk, test: this.testDisk, disk } : null;
    }
    // The disk drawn: base and rules (polar), dust, then the items in the list's order with the
    // ring of the active and the selected item each right after its own item.
    // At an opacity under 1 the group is drawn whole into a layer at full opacity, and the layer laid over the map at
    // the group's (graph.js: the group's opacity).
    drawDisk(frame, table) {
      const d = frame.disk, p = this.programs;
      if (!d || !(d.s > 0) || !(d.o > 0) || d.hidden) { p.disk.layerRelease(); return 0; }
      if (d.o >= 1) { p.disk.layerRelease(); return this.drawDiskGroup(frame, table); }
      const target = frame.target, buffer = frame.buffer;
      frame.target = p.disk.layerBegin(buffer); frame.disk = { ...d, o: 1 };
      let draws = 0;
      try { draws = this.drawDiskGroup(frame, table); } finally { frame.target = target; frame.disk = d; }
      return draws + p.disk.layerEnd(target, buffer, d.o);
    }
    drawDiskGroup(frame, table) {
      const d = frame.disk, p = this.programs, disk = this.scene.disk;
      let draws = p.polar.draw(frame, 'disk', table) + p.dust.drawDisk(frame);
      const n = this.diskCount || 0;
      if (!n) return draws;
      if (this.diskSent !== this.diskVersion) { p.disk.list(this.diskItems, n, this.diskVersion); this.diskSent = this.diskVersion; }
      const rings = d.ring ? TauGLDisk.rings(this.diskItems, n, d.active, d.selected) : [], fit = frame.k / frame.scale;
      let from = 0;
      for (const r of rings) {
        draws += p.disk.draw(frame, d, from, r.at + 1);
        const i = r.item, c = disk.width[i] * d.grow * (i === d.active ? 1.25 : 1) * d.core;
        // (At the item's place as the data has it, as graph.js's ring's cx, cy; its dot is at toFixed(2): under .005 apart.)
        draws += p.rings.draw(frame, { x: disk.x[i] * d.s, y: disk.y[i] * d.s, radius: (c * 1.6 + 3) * d.s * fit, width: 1.5, rgba: ACCENT_RGBA, opacity: d.o });
        from = r.at + 1;
      }
      draws += p.disk.draw(frame, d, from, n);
      return draws;
    }
    // A disk item's name's lines (graph.js, collectDisk): a landmark's title wrapped (28 by 2), a header item's Lean name
    // as a label (leanLabel); made on first need and kept per item for the scene.
    diskLinesOf(i) {
      const disk = this.scene.disk, kept = this.diskLines && this.diskLinesFor === disk ? this.diskLines : (this.diskLinesFor = disk, this.diskLines = new Array(disk.n));
      let lines = kept[i];
      if (!lines) {
        const d = disk.items[i], texts = d.tier === 1 ? TauGLNameStyles.wrapText(d.title, 28, 2) : [TauGLDisk.leanLabel(d.name)];
        lines = kept[i] = Int32Array.from(texts, text => this.measure.lineId(text));
      }
      return lines;
    }
    // The frame's disk items for picking (pick.js, diskItems): the list, the dots' places (toFixed(2), as the SVG's hit
    // paths have them), the disk's scale as drawn, the cores' widths, growth and the item highlighted (the halos' reach);
    // null with none drawn.
    diskPick() {
      const disk = this.scene && this.scene.disk, n = this.diskCount || 0;
      if (!disk || !n) return null;
      const active = this.activeId();
      return { list: this.diskItems, count: n, x: disk.px, y: disk.py, s: (this.diskDrawn || TauGLDisk.look(this.diskState)).s, ids: disk.ids, where: this.diskWhere,
        width: disk.width, grow: TauGLDisk.grow(this.transform.k, this.diskScale()), active: active != null && disk.index.has(active) ? disk.index.get(active) : -1 };
    }
    // The disk's items' stops: each drawn item, its name (made once per item: pick.js,
    // diskLabel) and its core's box, in the list's order.
    diskStops() {
      const disk = this.scene && this.scene.disk, n = this.diskCount || 0;
      if (!disk || !n) return [];
      const labels = this.diskLabels && this.diskLabelsFor === disk ? this.diskLabels : (this.diskLabelsFor = disk, this.diskLabels = new Array(disk.n));
      const t = this.transform, k = t.k, fit = this.boxFit(), s = (this.diskDrawn || TauGLDisk.look(this.diskState)).s, grow = TauGLDisk.grow(k, this.diskScale()), active = this.activeId(), out = new Array(n);
      for (let p = 0; p < n; p++) {
        const i = this.diskItems[p], id = disk.ids[i], c = disk.width[i] * grow * (id === active ? 1.25 : 1);
        out[p] = { id, label: labels[i] || (labels[i] = TauGLPick.diskLabel(disk.items[i], TauGLNameStyles.normalizeText)),
          box: { x: fit.x + (disk.x[i] * s * k + t.x) * fit.fit, y: fit.y + (disk.y[i] * s * k + t.y) * fit.fit, r: c / 2 } };
      }
      return out;
    }
    // The names' disk input (names.js, collect: view.disk), the solver's solids (place: inputs.disk) from the frame's list.
    diskNamesInput() {
      const disk = this.scene && this.scene.disk;
      if (!disk || !this.diskState || this.diskState === 'closed') return null;
      const st = this.diskNames && this.diskNames.packed === disk ? this.diskNames : (this.diskNames = {
        packed: disk, stamp: new Uint32Array(disk.n), stamped: new Uint32Array(1), named: new Int32Array(184), labelIds: new Array(disk.n),
        sectorLines: disk.sectors.map(s => Int32Array.from(s.lines, text => this.measure.lineId(text))), linesOf: i => this.diskLinesOf(i),
        ownBase: 1 + this.scene.marks.stars.length + this.scene.marks.roadmaps.length });
      const active = this.activeId();
      st.open = this.diskState === 'open'; st.animating = !!this.diskAnimating; st.list = this.diskItems; st.count = this.diskCount || 0;
      st.active = active != null && disk.index.has(active) ? disk.index.get(active) : -1;
      st.selected = this.selectedId != null && disk.index.has(this.selectedId) ? disk.index.get(this.selectedId) : -1;
      return st;
    }
    diskSolids() {
      const disk = this.scene && this.scene.disk, n = this.diskCount || 0;
      if (!disk || this.diskState !== 'open' || !n) return null;
      const so = this.diskSolidArrays && this.diskSolidArrays.x.length >= n ? this.diskSolidArrays : (this.diskSolidArrays = { x: new Float64Array(disk.n), y: new Float64Array(disk.n), tier: new Float64Array(disk.n), owner: new Int32Array(disk.n), n: 0 });
      const base = 1 + this.scene.marks.stars.length + this.scene.marks.roadmaps.length;
      for (let p = 0; p < n; p++) { const i = this.diskItems[p]; so.x[p] = disk.x[i]; so.y[p] = disk.y[i]; so.tier[p] = disk.tier[i]; so.owner[p] = base + i; }
      so.n = n;
      return so;
    }
    // The lines to rasterise while the disk opens: the framed disk's names, its areas' and its landmarks' in the
    // disk's ranking (180), as [rface, line] pairs, taken a slice a frame (namesPass).
    diskPrewarmLines() {
      const disk = this.scene && this.scene.disk, atlas = this.textAtlas;
      if (!disk || !atlas) return null;
      const S = TauGLNameStyles, small = this.width < 600 || this.height < 300, out = [];
      const sectorFace = this.measure.faceOf(S.ROW.disksector, small ? 9 : 10), sectorFill = S.ROWS[S.ROW.disksector].fill;
      disk.sectors.forEach(s => { if (s.items) s.lines.forEach(text => out.push([sectorFace, this.measure.lineId(text), sectorFill])); });
      const face = this.measure.faceOf(S.ROW.mathlibLandmark, 10.5), fill = S.ROWS[S.ROW.mathlibLandmark].fill, R = disk.ranking || [];
      let named = 0;
      for (let q = 0; q < R.length && named < 180; q++) { const i = R[q]; if (disk.tier[i] !== 1) break; named++; this.diskLinesOf(i).forEach(line => out.push([face, line, fill])); }
      return { pairs: out, next: 0 };
    }
    // Idle names (idleNames): the open disk's item names (landmarks, then the header items, most important first: the
    // order the solver names them in, scene.js ranking) wrapped, interned and measured in idle slices of at most IDLE_NAMES_MS, so that
    // the first frame at a fine scale (its 180 candidates) finds their widths ready. Waits while the camera moves, the
    // disk animates or the tab is hidden; stops when the disk closes (and starts again at the next opening). The rasters stay per frame.
    scheduleIdleNames(later) {
      if (!window.requestIdleCallback) return;
      // Waiting: a short timer first while the camera moves or the tab is hidden, then the next idle period
      // (no timeout: the work never forces itself into a busy frame).
      if (later) { this.idleNamesJob = setTimeout(() => { this.idleNamesJob = null; if (!this.destroyed) this.scheduleIdleNames(); }, later); this.idleNamesTimer = true; return; }
      this.idleNamesTimer = false;
      this.idleNamesJob = window.requestIdleCallback(deadline => this.idleNamesSlice(deadline));
    }
    idleNamesSlice(deadline) {
      this.idleNamesJob = null;
      const disk = this.scene && this.scene.disk;
      if (this.destroyed || !disk || this.diskState !== 'open' || !this.idleNames || this.idleNamesFor === disk) return;
      if (this.moving() || this.busy || this.diskAnimating) { this.scheduleIdleNames(200); return; }
      if (document.hidden) { this.scheduleIdleNames(1000); return; }
      if (deadline.timeRemaining() < 2) { this.scheduleIdleNames(); return; }
      // The solver's order (scene.js, ranking: landmarks, then by importance), read in place: nothing sorted or made.
      let job = this.idleNamesQueue;
      if (!job || job.disk !== disk) job = this.idleNamesQueue = { disk, next: 0, ms: 0, landmark: this.measure.faceOf(TauGLNameStyles.ROW.mathlibLandmark, 10.5), item: this.measure.faceOf(TauGLNameStyles.ROW.mathlib, 9.5) };
      const R = disk.ranking, n = disk.n, started = performance.now(), until = started + Math.min(IDLE_NAMES_MS, deadline.timeRemaining() - 1);
      while (job.next < n && performance.now() < until) {
        const i = R ? R[job.next] : job.next, face = disk.tier[i] === 1 ? job.landmark : job.item;
        job.next++;
        this.diskLinesOf(i).forEach(line => this.measure.width(face, line));
      }
      job.ms += performance.now() - started; this.idleNamesDone = job.next;
      if (job.next >= n) { this.idleNamesFor = disk; this.idleNamesQueue = null; this.idleNamesStats = { items: n, ms: job.ms }; }
      else this.scheduleIdleNames();
    }
    toggleDisk() {
      if (this.diskState === 'open') {
        const selected = this.selectedId && this.universe.byId.get(this.selectedId);
        if (selected && selected.level === 'mathlib') this.select(null, true);
        this.setDisk('closed'); this.fitAll(true);
      }
      else { this.setDisk('open'); this.zoomToDisk(true); }
      return this;
    }

    // ----- queries and state (the surface TauGraph's checks read) ---------------------------
    // A box under 160 pixels shows the map scaled into it and centred (resize): that scale and offset, else 1 and 0.
    boxFit() {
      const [width, height] = this.box || [0, 0];
      if (!(width > 0 && height > 0)) return { fit: 1, x: 0, y: 0 };
      const fit = Math.min(width / this.width, height / this.height);
      return { fit, x: (width - this.width * fit) / 2, y: (height - this.height * fit) / 2 };
    }
    chartBox() { const box = this.container.getBoundingClientRect(); return { left: box.left, top: box.top, width: box.width, height: box.height }; }
    // The map point under a point of the box (CSS pixels, its top-left corner at 0, 0).
    mapPoint(x, y) { const fit = this.boxFit(), t = this.transform; return [((x - fit.x) / fit.fit - t.x) / t.k, ((y - fit.y) / fit.fit - t.y) / t.k]; }
    // graph.js's visibleRect: the view in map units with a margin (a share of its size) on each side.
    visibleRect(margin) {
      const t = this.transform, k = t.k, x0 = -t.x / k, y0 = -t.y / k, w = this.width / k, h = this.height / k;
      return { x: x0 - w * margin, y: y0 - h * margin, w: w * (1 + 2 * margin), h: h * (1 + 2 * margin) };
    }
    // ----- picking ----------------------------------------------------------------------------------------------
    // The drawn frame as picking reads it (pick.js, at): its camera and fit, its lists and flags, the marks' arrays, the
    // names as placed, made anew for every frame (pickVersion counts them). The marks' ids and the layers' progress flags
    // are kept per scene and progress.
    // The marks' ids by tier and each id's [tier, index], per scene.
    markBase() {
      const scene = this.scene, marks = scene.marks;
      let base = this.pickBase;
      if (!base || base.scene !== scene) {
        base = this.pickBase = { scene, ids: { roadmaps: marks.roadmaps.map(d => d.id), stars: marks.stars.map(d => d.id), artefacts: marks.artefacts.map(d => d.id) },
          index: new Map([].concat(marks.roadmaps.map((d, i) => [d.id, ['roadmap', i]]), marks.stars.map((d, i) => [d.id, ['star', i]]), marks.artefacts.map((d, i) => [d.id, ['artefact', i]]))) };
      }
      return base;
    }
    // The highlight of this frame: ACTIVE in the state texture's second channel on the mark of
    // activeId() (one texel written when it changes), and its ring if the pass shows it: { tier, index, ring }, or null.
    // Rings (graph.js): a roadmap's at 1.16 r once resolved, else max(.9 r, 7 / k), 1.4 px at .9; a layer's at 2.2 r,
    // 1.6 px; a paper's 11 px and 1.5 px under the box's fit. graph.testHighlight (checks only): { width } times the
    // ring's width, { ring: false } no ring, { disc } the active disc's opacity.
    markHighlight(frame) {
      const base = this.markBase(), id = this.activeId(), where = id == null ? null : base.index.get(id), off = this.scene.marks.pass.offsets, bytes = this.state.bytes;
      const global = where ? off[where[0] === 'roadmap' ? 'roadmaps' : where[0] === 'star' ? 'stars' : 'artefacts'] + where[1] : -1;
      if (global !== this.activeIndex || this.activeState !== this.state) {
        if (this.activeState === this.state && this.activeIndex >= 0) { bytes[this.activeIndex * 2 + 1] = 0; this.state.uploadOne(this.activeIndex); }
        if (global >= 0) { bytes[global * 2 + 1] = TauGLPass.ACTIVE; this.state.uploadOne(global); }
        this.activeIndex = global; this.activeState = this.state;
      }
      const test = this.testHighlight || {};
      frame.activeDisc = test.disc === undefined ? .12 : test.disc;
      if (!where || !(bytes[global * 2] & TauGLPass.SHOWN) || test.ring === false) return where ? { tier: where[0], index: where[1], ring: null } : null;
      const node = this.universe.byId.get(id), k = this.transform.k, fit = frame.k / frame.scale, w = test.width || 1;
      let radius, width, opacity = 1;
      if (where[0] === 'roadmap') { radius = (bytes[global * 2] & TauGLPass.RESOLVED ? node.r * 1.16 : Math.max(node.r * .9, 7 / k)) * frame.k; width = 1.4; opacity = .9; }
      else if (where[0] === 'star') { radius = node.r * 2.2 * frame.k; width = 1.6; }
      else { radius = 11 * fit; width = 1.5 * fit; }
      return { tier: where[0], index: where[1], ring: { x: node.x, y: node.y, radius, width: width * w, rgba: ACCENT_RGBA, opacity } };
    }
    // The hover ring (markHighlight's, a roadmap's) of the roadmap whose cloud holds the open pull request's
    // star under the mouse; null when none, or when that roadmap is the active one (its ring is drawn already).
    liveRing(frame) {
      const key = this.liveHoverKey;
      if (key == null || !this.liveStars) return null;
      const star = this.liveStars.find(s => s.key === key), id = star && star.roadmapId;
      if (id == null || id === this.activeId()) return null;
      const where = this.markBase().index.get(id);
      if (!where || where[0] !== 'roadmap') return null;
      const global = this.scene.marks.pass.offsets.roadmaps + where[1], bytes = this.state.bytes;
      if (!(bytes[global * 2] & TauGLPass.SHOWN)) return null;
      const node = this.universe.byId.get(id), k = this.transform.k;
      return { x: node.x, y: node.y, radius: (bytes[global * 2] & TauGLPass.RESOLVED ? node.r * 1.16 : Math.max(node.r * .9, 7 / k)) * frame.k, width: 1.4 * ((this.testHighlight || {}).width || 1), rgba: ACCENT_RGBA, opacity: .9 };
    }
    pickFrame() {
      const scene = this.scene, marks = scene.marks, pass = marks.pass, base = this.markBase();
      if (base.progressVersion !== this.progressVersion) { base.progressVersion = this.progressVersion; base.starProgress = Uint8Array.from(marks.stars, s => hasProgress({ progress: this.progressOf(s) }) ? 1 : 0); }
      const t = this.transform, [bw, bh] = this.box || [0, 0];
      this.pickInput = {
        camera: { x: t.x, y: t.y, k: t.k }, fit: this.boxFit(), box: bw > 0 && bh > 0 ? [bw, bh] : [this.width, this.height], coarse: this.isCoarse,
        lists: this.visibleMarks, flags: this.state.bytes, offsets: pass.offsets, roadmaps: pass.roadmaps,
        stars: { x: pass.stars.x, y: pass.stars.y, r: pass.stars.r, nearest: pass.stars.nearest, progress: base.starProgress }, artefacts: pass.artefacts,
        ids: base.ids, sun: scene.sun, disk: !!this.universe.disk, names: this.nameHits, diskItems: this.diskPick(), links: this.linkPicks(), card: !!(this.card && this.card.shown), live: this.livePicks(), test: this.testPick || null, sticky: !!this.diskDots
      };
      this.pickVersion = (this.pickVersion || 0) + 1;
      // The first pointer move on a page took 4.6 ms (software, hovercost; 3.4 of it the pick), the others well under 1:
      // picking's and the hover rules' code run for the first time. One pick and one move of a scratch hover machine at
      // rest after the first frame take that out of the first pointer move.
      if (!this.pickWarm && window.requestIdleCallback) {
        this.pickWarm = true;
        window.requestIdleCallback(() => {
          const input = this.pickInput;
          if (!input || this.destroyed) return;
          const x = input.box[0] / 2, y = input.box[1] / 2, hit = TauGLPick.at(input, x, y);
          TauGLHover.cursorOf(TauGLHover.move(TauGLHover.create(), this.hoverView(), hit, -1, -1, pick => TauGLPick.present(input, pick)) && null);
        });
      }
    }
    // What takes the pointer at a point of the box (CSS px, its corner at 0, 0), from the last drawn frame (pick.js), as
    // graph.js's pick finds it: { id, kind, tier, index }, or null. As graph.js's, nothing is found where something
    // outside the box lies over the point (the page's controls, a dialog; testPick.cover false, a control, skips that).
    // The page's layout is read only where the geometry found something. Kept for the same point and frame, top frames
    // included (an open pull request's star may fade between map frames: liveFaded is asked at the pick).
    // cover false: the caller knows nothing lies over the point (an event whose target is the canvas); 'resting': the
    // resting mouse's point after a frame (hoverFrame), whose cover test is remembered (covered).
    pickAt(x, y, cover = true) {
      const input = this.pickInput;
      if (!input || this.destroyed) return null;
      const cache = this.pickCache;
      if (cache && cache.x === x && cache.y === y && cache.version === this.pickVersion && cache.top === this.topFrames && cache.cover === cover) return cache.hit;
      // The card is DOM over the canvas: an event on the canvas (cover false) is not over it.
      const started = performance.now(), card = cover ? this.cardAt(x, y) : null;
      if (card) { this.pickMs = performance.now() - started; this.pickCache = { x, y, version: this.pickVersion, top: this.topFrames, cover, hit: card }; return card; }
      let hit = TauGLPick.at(input, x, y);
      if (hit && cover && this.covered(x, y, cover === 'resting')) hit = null;
      this.pickMs = performance.now() - started;
      this.pickCache = { x, y, version: this.pickVersion, top: this.topFrames, cover, hit };
      return hit;
    }
    // Whether something outside the box lies over its point x, y (CSS px from its corner): the page's controls, a dialog.
    // Through the frame's place of the box (frameRect), not a fresh layout read. remember (the resting mouse, hoverFrame):
    // the answer is kept for the same client point until the next mouse event (coverMemo), so a mouse resting over a
    // control above a mark costs one elementFromPoint, not one a frame.
    covered(x, y, remember) {
      if (this.testPick && this.testPick.cover === false) return false;
      const box = this.frameRect || this.container.getBoundingClientRect(), cx = box.left + x, cy = box.top + y, memo = this.coverMemo;
      if (remember && memo && memo.x === cx && memo.y === cy) return memo.covered;
      const top = document.elementFromPoint(cx, cy), covered = !top || !this.container.contains(top);
      if (remember) this.coverMemo = { x: cx, y: cy, covered };
      return covered;
    }
    pick(x, y) { const hit = this.pickAt(x, y); return hit ? { id: hit.id, kind: hit.kind, tier: hit.tier } : null; }
    // The card at a point of the box: only inside the card's kept rect (relative to the box: true after a scroll),
    // where the topmost element decides (graph.js, pickOf: an end's node, or the card); null elsewhere, with no layout read.
    cardAt(x, y) {
      const card = this.card, rect = card && card.shown ? card.rect() : null;
      if (!rect) return null;
      if (x < rect.left - 1 || x > rect.right + 1 || y < rect.top - 1 || y > rect.bottom + 1) return null;  // a gate only, 1 px wide of the box: its stroke's outer half px picks too, and the DOM decides below
      const box = this.frameRect || this.container.getBoundingClientRect(), cx = box.left + x, cy = box.top + y;
      const top = document.elementFromPoint(cx, cy);
      return top && card.contains(top) ? TauGLCard.pickOf(top) : null;
    }
    // The selected link's card (card.js; graph.js, renderLinkCard): made again when its content changes, placed beside
    // the link's middle and kept on the chart (graph.js 2325-2327), removed with no link selected. testCard (checks
    // only): { shift } px added to its place, { noCount } the caption's count dropped, { arrowPrefix } a reference's
    // prefix → in place of ↔.
    cardPass() {
      const st = this.linkState, id = this.selectedLinkId, i = st && id ? this.linkIndex(id) : -1, test = this.testCard || {};
      if (i < 0) { if (this.card.shown) this.card.update(null); return; }
      const L = TauGLLinks, link = st.links[i], name = nid => { const n = this.universe.byId.get(nid); return (n && (n.label || n.title)) || nid; }, pre = L.prefixes(link);
      let caption = L.caption(link);
      if (test.noCount) caption = caption.replace(/ · .*$/, '');
      const size = this.card.update({ linkId: id, coarse: this.isCoarse, caption, ends: [[link.source, pre[0], name(link.source)], [link.target, test.arrowPrefix && link.reference ? '→ ' : pre[1], name(link.target)]] }, this.fontsVersion);
      const t = this.transform, sx = link.mid[0] * t.k + t.x, sy = link.mid[1] * t.k + t.y, shift = test.shift || 0;
      this.card.place(Math.max(4, Math.min(this.width - size.w - 4, sx + 12)) + shift, Math.max(4, Math.min(this.height - size.h - 4, sy + 12)));
    }
    // Where an object's mark is drawn, { x, y, r } in the box's pixels (graph.js, screenOf): the sun's disc while its
    // corona is within the view and 15% round it; a roadmap's disc (1.12 r) once resolved, else its beacon; a layer's
    // disc; a paper's diamond (6 px to its points); null when the last frame did not draw it.
    screenOf(id) {
      const u = this.universe, scene = this.scene;
      if (!u || !scene || id == null) return null;
      const t = this.transform, k = t.k, fit = this.boxFit(), at = (x, y, r) => ({ x: fit.x + (x * k + t.x) * fit.fit, y: fit.y + (y * k + t.y) * fit.fit, r: r * fit.fit });
      const sun = scene.sun;
      if (sun && id === sun.id) {
        const rect = this.visibleRect(.15), reach = sun.r * 2.1;
        return sun.x + reach > rect.x && sun.x - reach < rect.x + rect.w && sun.y + reach > rect.y && sun.y - reach < rect.y + rect.h ? at(sun.x, sun.y, sun.r * k) : null;
      }
      // An open pull request's star (graph.js 2652-2656): its halo, unless faded or beyond the stars' reach of the box.
      if (!u.byId.has(id)) {
        const star = (this.liveStars || []).find(s => s.key === id);
        if (!star || !this.liveClocks.has(id) || this.liveFaded(id)) return null;
        const LS = TauGLLiveStars, grow = LS.grow(k), place = at(star.x, star.y, LS.LIVE_HALO * grow), [width, height] = this.box || [0, 0], reach = LS.LIVE_HALO * grow * 2.3 * fit.fit + 2;
        return place.x + reach < 0 || place.y + reach < 0 || place.x - reach > width || place.y - reach > height ? null : place;
      }
      // A disk item (graph.js, screenOf): at the disk's scale as drawn, its core's half width, while the last frame drew it.
      const disk = scene.disk;
      if (disk && disk.index.has(id)) {
        const i = disk.index.get(id), n = this.diskCount || 0;
        if (!n || (this.diskState === 'closed' && !this.diskAnimating) || !this.diskWhere || !this.diskWhere[i]) return null;
        const look = this.diskDrawn || TauGLDisk.look(this.diskState), active = this.activeId();
        // The dot keeps its width on screen at any fit (graph.js: a non-scaling stroke); only its place is fitted.
        return { ...at(disk.x[i] * look.s, disk.y[i] * look.s, 0), r: disk.width[i] * TauGLDisk.grow(k, this.diskScale()) * (id === active ? 1.25 : 1) / 2 };
      }
      const drawn = this.drawnMark(id);
      if (!drawn) return null;
      const node = u.byId.get(id);
      if (drawn.tier === 'roadmap') return at(node.x, node.y, drawn.resolved ? node.r * 1.12 * k : TauGLPick.roadmapBeaconR(node.r, !!node.unmapped, false, k) * k);
      if (drawn.tier === 'star') return at(node.x, node.y, node.r * k);
      return at(node.x, node.y, 6);
    }
    // An object's mark as the last frame drew it: { tier, index, resolved }, or null.
    drawnMark(id) {
      const base = this.pickBase, input = this.pickInput, where = base && base.scene === this.scene && base.index.get(id);
      if (!where || !input) return null;
      const [tier, index] = where, off = input.offsets[tier === 'roadmap' ? 'roadmaps' : tier === 'star' ? 'stars' : 'artefacts'], flag = input.flags[(off + index) * 2];
      return flag & TauGLPass.SHOWN ? { tier, index, resolved: !!(flag & TauGLPass.RESOLVED) } : null;
    }
    // A paper's or roadmap's progress words as given with its progress ({ progress, progressLabel }), else its own
    // (graph.js's setProgress writes progressLabel only for an object value).
    progressLabelOf(node) {
      const value = this.progressValues.get(node.id);
      return value && typeof value === 'object' ? value.progressLabel : node.progressLabel;
    }
    // What an object is called (its mark's aria-label) and its tooltip (its <title>), kept per id for the progress known
    // now (pick.js, labelOf, titleOf).
    textsOf(id) {
      if (this.textsVersion !== this.progressVersion || this.textsUniverse !== this.universe) { this.texts = new Map(); this.textsVersion = this.progressVersion; this.textsUniverse = this.universe; }
      let texts = this.texts.get(id);
      if (!texts) {
        const node = this.universe.byId.get(id), progress = this.progressOf(node), label = this.progressLabelOf(node), normalize = TauGLNameStyles.normalizeText;
        texts = { label: TauGLPick.labelOf(node, progress, label, normalize), title: TauGLPick.titleOf(node, progress, label, normalize) };
        this.texts.set(id, texts);
      }
      return texts;
    }
    // ----- keyboard stops -----------------------------------------------------------------------------------------
    // After a drawn frame: a refresh is due when the lists, the progress, the disk or the universe changed (stopsKey), or
    // the camera, the view or the fit since the last placement; it runs once things are still (scheduleStops). The
    // focused stop follows a moving camera meanwhile. testStops.key 'pickVersion' (checks only): due at every frame.
    stopsFrame() {
      const t = this.transform, fit = this.boxFit(), test = this.testStops || {};
      const key = [this.listsVersion, this.linksVersion, this.progressVersion, this.diskState, this.universe, test.key === 'pickVersion' ? this.pickVersion : 0, this.diskVersion];
      // The disk's scale as drawn (its items' boxes move with it while it opens or closes): a refresh is due again after
      // its tween, so that no box of a mid-tween frame is kept.
      const placement = [t.x, t.y, t.k, this.width, this.height, fit.fit, fit.x, fit.y, this.diskDrawn ? this.diskDrawn.s : 0];
      const same = (a, b) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);
      if (!same(this.stopsKey, key) || !same(this.stopsPlacement, placement)) { this.stopsWanted = [key, placement]; this.scheduleStops(); }
      const focused = document.activeElement;
      if (focused && focused.__stop && this.stops.elements.get(focused.__stop.id) === focused) this.stops.place(focused.__stop.id, focused.__stop.kind === 'link' ? this.linkBox(focused.__stop.id) : this.screenOf(focused.__stop.id));
    }
    // 90 ms after the last change, then when the browser is idle (at most 200 ms on), and only with no gesture, travel or
    // frame under way; the layer's elements are then made, written and ordered in slices of a few ms of idle time
    // (stops.js, steps), so that a rest after a zoom over a thousand objects does not hold the page for one long task. A
    // change, a gesture or a travel before the last slice drops the work and starts again; a refresh asked for at once
    // (flushStops: Tab, tabStops; a stop wanted that is not there yet) is done whole, as before.
    scheduleStops() {
      // A placing of boxes still under way (placeStops) is of an older refresh: dropped, so it writes no stale box.
      this.stopsPending = true; this.stopsJob = null; this.dropPlacing();
      clearTimeout(this.stopsTimer);
      if (this.stopsIdle && window.cancelIdleCallback) window.cancelIdleCallback(this.stopsIdle);
      this.stopsIdle = null;
      this.stopsTimer = setTimeout(() => {
        if (this.destroyed) return;
        const run = () => { this.stopsIdle = null; if (this.destroyed || !this.stopsPending) return; if (this.stopsHeld() || this.busy || this.renderScheduled || this.diskAnimating) { this.scheduleStops(); return; } this.sliceStops(); };
        if (window.requestIdleCallback) this.stopsIdle = window.requestIdleCallback(run, { timeout: 200 }); else run();
      }, 90);
    }
    // The stops of the last drawn frame, in Tab order (stops.js, order).
    stopEntries() {
      const u = this.universe, base = this.markBase(), test = this.testStops || {};
      const open = this.diskState === 'open', sun = u.core && u.disk ? { id: u.core.id, label: TauGLPick.sunLabel(open), title: TauGLPick.SUN_TITLE, expanded: String(open) } : null;
      const st = this.linkState, name = id => { const n = u.byId.get(id); return (n && (n.label || n.title)) || id; };
      const links = st ? st.links.map(l => ({ id: l.id, label: TauGLLinks.label(l, name), box: this.linkBox(l.id) })) : [];
      return TauGLStops.order({ disk: this.diskStops(), sun, ids: base.ids, lists: this.visibleMarks, links, textsOf: id => this.textsOf(id), boxOf: id => this.screenOf(id), test });
    }
    // The refresh (stops.js) whole, now: the stops of the last drawn frame.
    // Thousands of stops (the open disk's items at a fine scale): the flush makes, names and
    // orders them, and their boxes are placed in idle slices after it (placeStops), so that a Tab or tabStops() is not
    // one long task. Fewer: placed at once, as before.
    refreshStops() {
      if (!this.pickInput || !this.universe || this.destroyed) return;
      const started = performance.now(), entries = this.stopEntries(), later = entries.length > STOPS_PLACE_LATER;
      this.stopsJob = null; this.dropPlacing();
      this.stops.refresh(entries, (this.testStops || {}).reorder === 'rebuild', later);
      this.stopsDone(entries.length, performance.now() - started);
      if (later) this.placeStops(entries);
    }
    placeStops(entries) {
      const job = this.stopsPlacing = { entries, next: 0 };
      const slice = deadline => {
        if (this.destroyed || this.stopsPlacing !== job) return;
        // As sliceStops: nothing placed during a gesture or a travel; the slice asked for again (a camera moved by it asks
        // for a new refresh, which drops this job).
        if (this.stopsHeld() || this.busy) { later(50); return; }
        const from = performance.now(), budget = Math.max(3, Math.min(8, deadline && deadline.timeRemaining ? deadline.timeRemaining() : 8));
        while (job.next < entries.length && performance.now() - from < budget) for (let n = 0; n < 200 && job.next < entries.length; n++, job.next++) this.stops.place(entries[job.next].id, entries[job.next].box);
        if (job.next < entries.length) later(0);
        else this.stopsPlacing = null;
      };
      const later = ms => { if (window.requestIdleCallback) job.idle = window.requestIdleCallback(slice, { timeout: 100 }); else job.timer = setTimeout(slice, ms); };
      later(0);
    }
    // A placing of boxes under way given up (a newer refresh, destroy): its next slice cancelled.
    dropPlacing() {
      const job = this.stopsPlacing;
      this.stopsPlacing = null;
      if (job) { if (job.idle && window.cancelIdleCallback) window.cancelIdleCallback(job.idle); clearTimeout(job.timer); }
    }
    // The refresh in slices of idle time (scheduleStops): each slice works until the idle period's time is used (3 to 8
    // ms) or it has changed STOPS_SLICE_CHANGES elements, then asks for the next; without requestIdleCallback, whole.
    sliceStops() {
      if (!this.pickInput || !this.universe || this.destroyed) return;
      this.dropPlacing();
      if (!window.requestIdleCallback) { this.refreshStops(); return; }
      const started = performance.now(), entries = this.stopEntries();
      const job = this.stopsJob = { steps: this.stops.steps(entries, (this.testStops || {}).reorder === 'rebuild'), count: entries.length, ms: performance.now() - started };
      const slice = deadline => {
        this.stopsIdle = null;
        if (this.destroyed || this.stopsJob !== job) return;
        if (this.stopsHeld() || this.busy) { this.scheduleStops(); return; }
        const from = performance.now(), budget = Math.max(3, Math.min(8, deadline && deadline.timeRemaining ? deadline.timeRemaining() : 0));
        let step, changes = 0;
        do { step = job.steps.next(); if (step.value === true) changes++; } while (!step.done && changes < STOPS_SLICE_CHANGES && performance.now() - from < budget);
        job.ms += performance.now() - from;
        if (step.done) this.stopsDone(job.count, job.ms);
        else this.stopsIdle = window.requestIdleCallback(slice, { timeout: 100 });
      };
      slice(null);
    }
    stopsDone(count, ms) {
      clearTimeout(this.stopsTimer);
      if (this.stopsIdle && window.cancelIdleCallback) window.cancelIdleCallback(this.stopsIdle);
      this.stopsIdle = null; this.stopsPending = false; this.stopsJob = null;
      if (this.stopsWanted) { [this.stopsKey, this.stopsPlacement] = this.stopsWanted; this.stopsWanted = null; }
      this.stopsStats = { count, refreshes: this.stopsStats.refreshes + 1, ms };
    }
    // A stop's focus: the object hovered (graph.js, bindInteractions), on coarse pointers too; the sun's shows its ring
    // while its focus is visible (by the keyboard, or by script where :focus-visible matches; not by a press).
    stopFocus(id, el) {
      // Its box at once: a stop of a refresh whose boxes are still being placed in idle slices (placeStops)
      // may have none yet; stopsFrame keeps it in place from the next frame on, as before.
      if (el && el.__stop && this.stops.elements.get(id) === el) this.stops.place(id, el.__stop.kind === 'link' ? this.linkBox(id) : this.screenOf(id));
      // A link's stop: no hover; its focus band while its focus shows (by the keyboard, as :focus-visible).
      if (el && el.__stop && el.__stop.kind === 'link') {
        let visible = false;
        try { visible = !this.pressFocusing && el.matches(':focus-visible'); } catch (error) { visible = !this.pressFocusing; }
        this.bandId = visible ? id : null; this.scheduleRender();
        return;
      }
      if (this.universe && this.universe.core && id === this.universe.core.id) {
        let visible = false;
        try { visible = !this.pressFocusing && el.matches(':focus-visible'); } catch (error) { visible = !this.pressFocusing; }
        this.sunRing = visible;
      } else { this.hoveredId = id; this.focusHover = true; }
      this.scheduleRender();
    }
    stopBlur(id, el) {
      if (el && el.__stop && el.__stop.kind === 'link') { if (this.bandId === id) { this.bandId = null; this.scheduleRender(); } return; }
      if (this.universe && this.universe.core && id === this.universe.core.id) this.sunRing = false;
      else { this.hoveredId = null; this.focusHover = false; }
      this.scheduleRender();
    }
    // Enter or Space: the object selected, the selected one opened (choose); the sun's disk opened or closed.
    stopKey(id, event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      // A link's (graph.js 2281): selected, not toggled, the event not stopped.
      const el = this.stops.elements.get(id);
      if (el && el.__stop.kind === 'link') {
        event.preventDefault();
        // Enter on the selected link rides it, as a second click does (a held Enter's repeats select it, as graph.js's do).
        if (this.linkRide && this.selectedLinkId === id && !event.repeat && this.rideLink(id)) return;
        this.selectedLinkId = id; this.pinLinks(); this.scheduleRender(); return;
      }
      event.preventDefault(); event.stopPropagation();
      const u = this.universe;
      if (!u) return;
      if (u.core && id === u.core.id) { this.toggleDisk(); return; }
      this.choose(u.byId.get(id));
    }
    // The objects Tab walks through, in its order, with their names (graph.js, tabStops): a due refresh flushed first.
    tabStops() {
      this.flushStops();
      return this.stops.list();
    }
    // A due refresh run now (Tab, tabStops), outside a gesture: a frame still to come (a camera, a progress or a disk set
    // since the last) is drawn first, so that the stops are those of the present camera, not of the last frame.
    flushStops() {
      if (this.destroyed || this.stopsHeld()) return;
      if (this.renderScheduled) this.render();
      if (this.stopsPending) this.refreshStops();
    }
    // The object of an element of the chart (graph.js, pickOf): a stop's.
    pickOf(element) {
      const stop = element && element.__stop;
      if (!stop || this.stops.elements.get(stop.id) !== element) return element === this.container || element === this.canvas ? null : undefined;
      return { id: stop.id, kind: stop.kind, tier: { constellation: 'roadmap', star: 'star', artefact: 'artefact', core: 'core', link: 'link', mathlib: 'disk' }[stop.kind] };
    }
    // The text the browser shows over an object as its tooltip (graph.js, tooltipOf): a roadmap's, layer's or paper's
    // drawn in the last frame, the sun's while there is a disk; else null.
    tooltipOf(id) {
      const u = this.universe;
      if (!u || id == null) return null;
      if (u.core && id === u.core.id) return u.disk ? TauGLPick.SUN_TITLE : null;
      if (!u.byId.has(id)) { const star = (this.liveStars || []).find(s => s.key === id); return star && this.liveClocks.has(id) && !this.liveFaded(id) ? star.title : null; }
      return this.drawnMark(id) ? this.textsOf(id).title : null;
    }

    // The same shape as TauGraph's captureState (graph.js): camera, selection, hover, references, disk, landed counts,
    // open pull requests and each star's state, age and time shown.
    // The open pull requests' stars' clock: graph.testClock (checks only) when set, else
    // performance.now(), as graph.js's now(). Every reader of the stars' clocks uses it; nothing else does.
    now() { return this.testClock != null ? this.testClock : performance.now(); }
    captureState() {
      const now = this.now(), stars = {};
      this.liveClocks.forEach((clock, key) => { stars[key] = { state: clock.state, age: now - clock.since, born: now - clock.born }; });
      return JSON.parse(JSON.stringify({ camera: this.captureCamera(), selectedId: this.selectedId, selectedLinkId: this.selectedLinkId, hoveredId: this.hoveredId, hoveredLinkId: this.hoveredLinkId,
        linkPin: this.linkPin || null, focusHover: !!this.focusHover, liveRingKey: this.liveHoverKey || null, showReferences: !!this.showReferences, diskState: this.diskState || null, landed: Object.fromEntries(this.landedCounts), live: this.liveItems, stars }));
    }
    restoreState(state) {
      if (!state || !this.universe) return this;
      this.setLanded(state.landed || {});
      this.showReferences = !!state.showReferences;
      if (state.diskState) this.setDisk(state.diskState, false);
      this.selectedId = this.universe.byId.has(state.selectedId) ? state.selectedId : null;
      const lists = { star: u => u.starEdges, roadmap: u => u.constellationEdges, related: u => u.relatedEdges, paper: u => u.artefactEdges };
      const linkOf = id => { const link = /^(\w+):(\d+)$/.exec(id || ''), edges = link && lists[link[1]] && lists[link[1]](this.universe); return edges && +link[2] < edges.length ? id : null; };
      this.hoveredId = this.universe.byId.has(state.hoveredId) ? state.hoveredId : null; this.hoveredLinkId = linkOf(state.hoveredLinkId);
      this.selectedLinkId = linkOf(state.selectedLinkId);
      // Whose links are drawn, and the star under the mouse (graph.js's restoreState).
      this.linkPin = this.selectedLinkId && this.universe.byId.has(state.linkPin) ? state.linkPin : null;
      this.focusHover = !!state.focusHover && this.hoveredId != null;
      this.setLive(state.live || []);
      this.liveHoverKey = state.liveRingKey != null && this.liveClocks.has(state.liveRingKey) ? state.liveRingKey : null;
      const now = this.now(), saved = state.stars || {};
      this.liveClocks.forEach((clock, key) => {
        const was = saved[key];
        if (!was || was.state !== clock.state || !Number.isFinite(was.age)) return;
        clock.since = now - was.age; clock.born = now - (Number.isFinite(was.born) ? was.born : was.age);
      });
      this.restoreCamera(state.camera);
      this.render();
      return this;
    }

    // ----- timing (a diagnostic, off unless asked for) ------------------------------------------------------------------
    // graph.timing() starts timing each frame's phases (main-thread ms) and, where EXT_disjoint_timer_query_webgl2 is
    // offered, the GPU's ms for the whole frame (graph.timing('passes'): the GPU's ms for each draw pass instead);
    // graph.timingReport(n) prints and returns the last n frames' mean, 90th percentile and largest ms per phase, the
    // slowest frames whole, and the gaps between animation frames; graph.timing(false) stops. An address with ?timing
    // starts it with the page, and a report is printed to the console after each burst of frames. Nothing of it runs
    // while it is off.
    timing(mode = true) {
      const t = this.timingState;
      if (t) { t.undo.forEach(f => f()); if (t.ext) t.pending.forEach(([, q]) => this.gl.deleteQuery(q)); cancelAnimationFrame(t.raf); clearInterval(t.timer); if (t.observer) t.observer.disconnect(); this.timingState = null; }
      if (!mode) return;
      const gl = this.gl, passes = mode === 'passes'; let ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');  // fetched again for a restored context
      const st = this.timingState = { mode, ext: !!ext, frames: [], gaps: [], long: [], pending: [], undo: [], current: null, raf: 0, timer: 0, lastAt: 0, printedAt: 0 };
      const wrap = (owner, name, key, gpu) => {
        const original = owner[name], own = Object.prototype.hasOwnProperty.call(owner, name);
        if (typeof original !== 'function' || original.timed) return;
        const timed = function (...args) {
          const frame = st.current, started = performance.now();
          let query = null;
          if (gpu && passes && ext && frame && !frame.query && !gl.isContextLost()) { query = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, query); frame.query = query; }
          try { return original.apply(this, args); } finally {
            if (query) { gl.endQuery(ext.TIME_ELAPSED_EXT); frame.query = null; st.pending.push([frame, query, 'gpu ' + key]); }
            if (frame) frame[key] = (frame[key] || 0) + performance.now() - started;
          }
        };
        timed.timed = true; owner[name] = timed;
        st.undo.push(() => { if (own) owner[name] = original; else delete owner[name]; });
      };
      const wrapPrograms = () => {
        const p = this.programs;
        if (!p || st.programs === p) return;
        st.programs = p; ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
        for (const [name, program] of Object.entries(p)) for (const way of ['draw', 'drawFigures', 'drawRoutes', 'fill', 'upload']) wrap(program, way, name + '.' + way, way.startsWith('draw'));
        if (this.mapCopy) wrap(this.mapCopy, 'copy', 'copy', true);
        if (this.textAtlas) wrap(this.textAtlas, 'frame', 'atlas.frame', false);
      };
      ['frameCamera', 'galaxyTable', 'markColours', 'markPass', 'linkPass', 'cardPass', 'markHighlight', 'diskPass', 'drawDisk', 'namesPass', 'solveNames', 'pickFrame', 'topPass', 'livePass', 'hoverFrame', 'stopsFrame', 'refreshStops', 'sliceStops', 'scheduleFocus']
        .forEach(name => wrap(this, name, name, false));
      const render = this.render;
      this.render = function (part) {
        if (st.current) return render.call(this, part);
        wrapPrograms();
        const frame = st.current = { at: performance.now(), part: part === 'top' && !this.loop.map && this.mapValid ? 'top' : 'map' };
        let query = null;
        if (!passes && ext && !this.lost && !gl.isContextLost()) { query = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, query); }
        try { return render.call(this, part); } finally {
          if (query) { gl.endQuery(ext.TIME_ELAPSED_EXT); st.pending.push([frame, query, 'gpu frame']); }
          frame.total = performance.now() - frame.at; st.current = null;
          const f = this.lastFrame, sun = this.scene && this.scene.sun;
          if (f && sun) frame.sunPx = Math.round(sun.r * f.k);
          frame.k = +this.transform.k.toPrecision(4);
          st.frames.push(frame); if (st.frames.length > 2000) st.frames.splice(0, 1000);
          st.lastAt = performance.now();
        }
      };
      st.undo.push(() => { delete this.render; });
      const tick = now => {
        st.pending = gl.isContextLost() ? [] : st.pending.filter(([frame, query, key]) => {
          if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return true;
          if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) frame[key] = (frame[key] || 0) + gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
          gl.deleteQuery(query); return false;
        });
        if (st.lastRaf) { st.gaps.push([now, now - st.lastRaf]); if (st.gaps.length > 4000) st.gaps.splice(0, 2000); }
        st.lastRaf = now; st.raf = requestAnimationFrame(tick);
      };
      st.raf = requestAnimationFrame(tick);
      try { st.observer = new PerformanceObserver(list => list.getEntries().forEach(e => st.long.push([e.startTime, e.duration]))); st.observer.observe({ entryTypes: ['longtask'] }); } catch (error) { st.observer = null; }
      // After each burst of frames (none for 1.5 s), its report.
      if (mode === 'auto') st.timer = setInterval(() => { if (st.lastAt > st.printedAt && performance.now() - st.lastAt > 1500) { st.printedAt = performance.now(); this.timingReport(st.frames.filter(f => f.at > st.burstFrom).length || 120); st.burstFrom = st.printedAt; } }, 500);
      st.burstFrom = performance.now();
      console.info('Atlas GL timing on' + (ext ? '' : ' (no GPU timer on this browser)') + ': zoom, then TauExplorer.graph.timingReport()');
    }
    timingReport(n = 120) {
      const st = this.timingState;
      if (!st) { console.info('Atlas GL timing is off: TauExplorer.graph.timing() starts it'); return null; }
      const frames = st.frames.slice(-n), from = frames.length ? frames[0].at : performance.now();
      const pct = (list, p) => { const s = list.slice().sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))] : 0; };
      const keys = [...new Set(frames.flatMap(f => Object.keys(f).filter(k => typeof f[k] === 'number' && !['at', 'sunPx', 'k'].includes(k))))];
      const table = {};
      for (const key of keys) {
        const list = frames.map(f => f[key] || 0), mean = list.reduce((a, b) => a + b, 0) / (list.length || 1);
        table[key] = { mean: +mean.toFixed(2), p90: +pct(list, .9).toFixed(2), max: +Math.max(0, ...list).toFixed(2) };
      }
      const gaps = st.gaps.filter(([at]) => at >= from).map(([, gap]) => gap);
      const slowest = frames.slice().sort((a, b) => b.total - a.total).slice(0, 5).map(f => Object.fromEntries(Object.entries(f).filter(([k, v]) => typeof v === 'number' && k !== 'at' && (v >= .5 || k === 'sunPx' || k === 'k')).map(([k, v]) => [k, +v.toFixed(2)])));
      const report = { frames: frames.length, mapFrames: frames.filter(f => f.part === 'map').length, gpuTimer: st.ext, mode: st.mode,
        animationFrameGaps: { count: gaps.length, p50: +pct(gaps, .5).toFixed(1), p90: +pct(gaps, .9).toFixed(1), max: +Math.max(0, ...gaps).toFixed(1), over34: gaps.filter(g => g > 34).length },
        longTasks: st.long.filter(([at]) => at >= from).map(([, d]) => Math.round(d)), phases: table, slowest };
      console.log('Atlas GL timing over the last ' + frames.length + ' frames (ms); animation frame gaps', report.animationFrameGaps, 'long tasks', report.longTasks);
      console.table(table);
      console.log('The slowest frames (ms; sunPx: the sun\'s radius on screen, k: the zoom)'); console.table(slowest);
      return report;
    }

    // TauGraph's debugState, from the last frame drawn (a frame due, or names not yet placed for the camera, are drawn
    // first: labelBoxes). gl: the renderer's own figures (frames drawn, draw calls in the last, its time in ms).
    debugState(options) {
      const universe = this.universe || { galaxies: [], constellations: [], stars: [], planets: [], routes: [] }, k = this.transform.k;
      // What the last frame's pass drew (pass.js); its lists are indices into the scene's marks.
      const labelBoxes = this.labelBoxes();
      const seen = this.visibleMarks || { areas: [], roadmaps: [], resolved: [], stars: [], artefacts: [] };
      // The names' flags as graph.js writes them onto the universe (names.js keeps them in arrays).
      const st = this.nameState, roadmapIndex = this.scene ? this.scene.marks.roadmapIndex : new Map(), flag = (list, i) => !!(list && i !== undefined && list[i]);
      // graph.js's resolved flags as written onto the universe: kept by the pass (pass.js) for a roadmap out of the cull.
      const resolvedKept = this.scene ? this.scene.marks.pass.resolved : null;
      const out = {
        layout: 'universe', width: this.width, height: this.height, transform: { x: this.transform.x, y: this.transform.y, k },
        selectedId: this.selectedId, hoveredId: this.hoveredId, focus: this.focus(), lastFocus: this.lastFocus, busy: this.busy, clicksSuppressed: Date.now() < this.suppressClicksUntil,
        counts: { galaxies: universe.galaxies.length, constellations: universe.constellations.length, stars: universe.stars.length, planets: universe.planets.length, routes: universe.routes.length, strongRoutes: universe.routes.filter(r => r.strong).length },
        visible: { galaxies: seen.areas.length, constellations: seen.roadmaps.length, resolved: seen.resolved.length, stars: seen.stars.length, planets: 0, artefacts: seen.artefacts.length, labels: labelBoxes.length },
        artefacts: (universe.artefacts || []).map(a => ({ id: a.id, constellationId: a.constellationId, x: a.x, y: a.y, progress: TauGLScene.progressValue(this.progressOf(a)), unlocked: this.unlockedOf(a) })),
        rendered: 0,
        fields: (universe.fields || []).map((f, i) => ({ id: f.id, label: f.label, galaxyIds: f.galaxyIds, labelVisible: flag(st && st.labelVisible, i) })),
        galaxies: universe.galaxies.map((g, i) => ({ id: g.id, label: g.label, fieldId: g.fieldId || null, x: g.x, y: g.y, rx: g.rx, ry: g.ry, count: g.count, headingVisible: flag(st && st.headingVisible, i) })),
        constellations: universe.constellations.map(c => { const progress = this.progressOf(c), node = { progress };
          return { id: c.id, galaxyId: c.galaxyId, x: c.x, y: c.y, r: c.r, stars: c.starIds.length, resolved: flag(resolvedKept, roadmapIndex.get(c.id)), nameVisible: flag(st && st.nameVisible, roadmapIndex.get(c.id)), progress: TauGLScene.progressValue(progress), hasProgress: hasProgress(node), accent: accentOf(node), unmapped: !!c.unmapped }; }),
        stars: universe.stars.map(s => { const progress = this.progressOf(s), node = { progress };
          return { id: s.id, constellationId: s.constellationId, x: s.x, y: s.y, r: s.r, room: s.room, planets: s.planetIds.length, rank: s.rank, dependencyOrderValid: s.dependencyOrderValid, progress: TauGLScene.progressValue(progress), accent: accentOf(node) }; }),
        routes: universe.routes.map(({ source, target, dependencies, witnesses, strong }) => ({ source, target, dependencies, witnesses, strong: !!strong })),
        labelBoxes,
        diskState: this.diskState || null,
        // The links drawn, the card, the open pull requests' stars.
        links: this.linksState(), card: this.card ? this.card.state(this.boxFit()) : null,
        live: this.liveShown().stars.map(({ key, state, x, y, r, opacity, scale, group }) => ({ key, state, x, y, r, opacity, scale, group })),
        gl: { links: this.linkStats(), live: this.liveStats ? { ...this.liveStats } : null, topFrames: this.topFrames || 0, topMs: this.topMs === undefined ? null : this.topMs, copy: this.copyMethod || null,
          memory: { mapTexture: this.mapTex ? this.mapTex.bytes : 0, scratch: this.scratch ? this.scratch.bytes : 0, links: this.programs && this.programs.links ? this.programs.links.bytes() : 0, live: this.programs && this.programs.live ? this.programs.live.bytes() : 0,
            atlasTexels: this.nameStats ? this.nameStats.texels : null, disk: this.programs && this.programs.disk ? this.programs.disk.bytes : 0 },
          frames: this.frames, draws: this.draws, frameMs: this.lastFrameMs, passMs: this.passMs === undefined ? null : this.passMs, lost: this.lost, failed: this.failed, buffer: [this.gl.drawingBufferWidth, this.gl.drawingBufferHeight], twinMs: this.twinMs === undefined ? null : this.twinMs, twinLabelsDue: this.twinLabelsDue === undefined ? null : this.twinLabelsDue, routeMs: this.programs && this.programs.strokes ? this.programs.strokes.buildMs : null, keepMs: this.keepMs === undefined ? null : this.keepMs, names: this.nameStats || null, tooltip: this.tooltip ? this.tooltip.state() : null, stops: { count: this.stopsStats.count, pending: !!this.stopsPending, refreshes: this.stopsStats.refreshes, ms: this.stopsStats.ms }, pick: { ms: this.moveMs === undefined ? null : this.moveMs, pickMs: this.pickMs === undefined ? null : this.pickMs, version: this.pickVersion || 0 } }
      };
      // Opt-in: the disk as the last frame drew it.
      if (options && options.disk) out.disk = this.diskQuery();
      return out;
    }
    // The disk as drawn: null without one; else its state, whether it moves, its scale, opacity and
    // whether it shows, the sector rules' inner end now (map units; null without guides), its rules ({ angle (radians, in
    // (-π, π] as atan2 gives it), major } in drawn order) and its items drawn ({ id, tier, x, y (box px), r (half the core's width, which
    // the box's fit does not scale), ring (its ring's radius in box px, or 0) } in drawn order). A frame still to come is drawn first.
    diskQuery() {
      const disk = this.scene && this.scene.disk;
      if (!disk) return null;
      if (this.renderScheduled && !this.destroyed && !this.lost) this.render();
      const look = this.diskDrawn || TauGLDisk.look(this.diskState || 'closed'), fit = this.boxFit(), t = this.transform, k = t.k;
      const grow = TauGLDisk.grow(k, this.diskScale()), active = this.activeId(), ai = active != null && disk.index.has(active) ? disk.index.get(active) : -1;
      const si = this.selectedId != null && disk.index.has(this.selectedId) ? disk.index.get(this.selectedId) : -1, items = [], n = this.diskCount || 0;
      for (let p = 0; p < n; p++) {
        const i = this.diskItems[p], c = disk.width[i] * grow * (i === ai ? 1.25 : 1);
        items.push({ id: disk.ids[i], tier: disk.tier[i], x: fit.x + (disk.x[i] * look.s * k + t.x) * fit.fit, y: fit.y + (disk.y[i] * look.s * k + t.y) * fit.fit, r: c / 2,
          ring: i === ai || i === si ? (c * 1.6 + 3) * look.s * fit.fit : 0 });
      }
      return { state: this.diskState || 'closed', animating: !!this.diskAnimating, scale: look.s, opacity: look.o, shown: this.diskState !== 'closed' || !!this.diskTween,
        ruleInner: this.universe.guides ? this.ruleInnerAt(this.now()) : null, rules: disk.rules.map(r => ({ angle: Math.atan2(Math.sin(r.angle), Math.cos(r.angle)), major: r.major })), items };
    }
    // What the last frame's pass drew, by id, in the scene's order: areas, roadmaps, resolved roadmaps, layers, papers (as
    // graph.js's visible scene lists them: its galaxies, constellations, those resolved, stars and artefacts).
    visibleIds() {
      const seen = this.visibleMarks, m = this.scene && this.scene.marks, u = this.universe;
      if (!seen || !m) return null;
      const id = list => i => list[i].id;
      return { areas: seen.areas.map(i => u.galaxies[i].id), roadmaps: seen.roadmaps.map(id(m.roadmaps)), resolved: seen.resolved.map(id(m.roadmaps)), stars: seen.stars.map(id(m.stars)), artefacts: seen.artefacts.map(id(m.artefacts)) };
    }
    progressOf(node) {
      if (!this.progressValues.has(node.id)) return node.progress;
      const value = this.progressValues.get(node.id);
      return value && typeof value === 'object' ? value.progress : value;
    }
    // A paper's unlocked flag as given with its progress ({ progress, progressLabel, unlocked }), else its own.
    unlockedOf(node) {
      const value = this.progressValues.get(node.id);
      return !!(value && typeof value === 'object' && 'unlocked' in value ? value.unlocked : node.unlocked);
    }

    // ----- export and print through the SVG renderer -----------------------------------------------------------------
    // A TauGraph in a hidden box beside this one's, of its size and at its place (its code reads computed styles, measures
    // text and reads the page's controls over the map), handed this renderer's state and progress as a renderer switch
    // hands them (app.js, fallBack), and drawn at once until its names are settled. It shares the universe: this
    // renderer keeps nothing on the universe's objects. { graph, box, destroy() }, or null with no universe or once
    // this renderer is destroyed.
    svgTwin() {
      const host = this.container.parentNode, mine = this.container;
      if (this.destroyed || !host || !this.universe || !window.TauGraph) return null;
      const box = document.createElement('div');
      box.className = 'tau-gl-twin'; box.setAttribute('aria-hidden', 'true');
      // Placed as the box is: as a share of the containing block when they share it (#graph in .graph-shell), so that a
      // print layout sizes both alike; else in pixels.
      const own = mine.getBoundingClientRect(), outer = host.getBoundingClientRect(), style = window.getComputedStyle(host);
      if (mine.offsetParent === host) {
        const left = outer.left + parseFloat(style.borderLeftWidth), top = outer.top + parseFloat(style.borderTopWidth);
        const width = outer.width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth), height = outer.height - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth);
        const share = (value, whole) => (whole > 0 ? value / whole * 100 : 0) + '%';
        Object.assign(box.style, { left: share(own.left - left, width), top: share(own.top - top, height), width: share(own.width, width), height: share(own.height, height) });
      }
      else Object.assign(box.style, { left: mine.offsetLeft + 'px', top: mine.offsetTop + 'px', width: own.width + 'px', height: own.height + 'px' });
      // Hidden, not undisplayed, so that it has a size; before the box in the page, so that the box (positioned) lies over
      // it and takes the pointer.
      Object.assign(box.style, { position: 'absolute', visibility: 'hidden', pointerEvents: 'none' });
      host.insertBefore(box, mine);
      let graph = null;
      const restore = this.keepUniverse();
      try {
        graph = new TauGraph(box, {});
        // Seeded with this renderer's widths of the names: the twin places the names as the screen shows them.
        this.seedWidths(graph);
        // The twin's clock held at this renderer's moment of capture (graph.js reads its test clock where it reads the
        // time: the twinkle in starLook, restoreState's stamps), so that its export shows the stars as they are now on
        // this page, as the SVG page's own export does at its call; its making (names settled again, settleTwin) takes
        // long enough to move a twinkle (.97 written as .83). It also asks for no star frames (paintStars).
        const at = this.now(), state = this.captureState();
        graph.testClock = at;
        graph.setUniverse(this.universe, { selectedId: state.selectedId, showReferences: state.showReferences, camera: state.camera });
        if (this.progressValues.size) graph.setProgress(this.progressValues);
        graph.restoreState(state);
        this.settleTwin(graph);
      } catch (error) { try { if (graph) graph.destroy(); } finally { box.remove(); restore(); } throw error; }
      // Each step of the clean-up runs whatever the one before it did.
      return { graph, box, destroy: () => { try { graph.destroy(); } finally { try { box.remove(); } finally { restore(); } } } };
    }
    // Names measured for the first time move others: the hidden graph is drawn again until none is (graph.js does it in
    // later frames, which a print does not wait for: it rasterises as soon as beforeprint returns), at most 16 times.
    // twinLabelsDue (debugState): whether names were still to settle after that (never seen; the checks hold it false).
    settleTwin(graph) {
      for (let i = 0; i < 16 && graph.labelsDue; i++) graph.render();
      this.twinLabelsDue = !!graph.labelsDue;
    }
    // The SVG renderer writes onto the universe's objects (graph.js, by grep for writes onto them: setProgress's progress,
    // progressLabel and unlocked on the objects given; collectScene's labelVisible on fields, headingVisible on
    // galaxies, resolved and nameVisible on roadmaps, systemVisible and nameVisible on layers, nameVisible, kindVisible,
    // cardVisible, moonsVisible and moonNamesVisible on planets, x, y, r, planetId and id on their moons; collectDisk's
    // __named on disk items), which this renderer and a later fallback would then read. Those fields of those objects
    // are kept before a hidden SVG graph is made, and the returned function puts back those that differ when it goes
    // (a field that was absent is removed): the universe is left as it was found. Fields nobody else writes are
    // not rewound. Two hidden graphs on one universe (a page with two renderers printing): only the first keeps and
    // only the last puts back, so the order they go in does not matter. keepMs: the cost of keeping and putting back.
    keepUniverse() {
      const u = this.universe, holder = KEPT.get(u);
      if (holder) { holder.count++; return () => { if (--holder.count === 0) { KEPT.delete(u); holder.restore(); } }; }
      const started = performance.now(), objects = [], own = Object.prototype.hasOwnProperty;
      const add = (list, keys) => (list || []).forEach(o => { if (o) objects.push([o, keys]); });
      add(u.fields, SCENE_KEYS); add(u.galaxies, SCENE_KEYS); add(u.constellations, SCENE_KEYS); add(u.stars, SCENE_KEYS); add(u.planets, SCENE_KEYS);
      (u.planets || []).forEach(planet => add(planet.moons, MOON_KEYS));
      if (u.disk) add(u.disk.items, ['__named']);
      this.progressValues.forEach((value, id) => add([u.byId.get(id)], PROGRESS_KEYS));
      add(u.artefacts, PROGRESS_KEYS);
      const kept = objects.map(([o, keys]) => [o, keys, keys.map(key => own.call(o, key) ? [true, o[key]] : [false])]);
      const entry = {
        count: 1,
        restore: () => {
          const back = performance.now();
          kept.forEach(([o, keys, was]) => keys.forEach((key, index) => {
            const [had, value] = was[index];
            if (had && o[key] !== value) o[key] = value;
            else if (!had && own.call(o, key)) delete o[key];
          }));
          this.keepMs = (this.keepMs || 0) + performance.now() - back;
        }
      };
      KEPT.set(u, entry);
      this.keepMs = performance.now() - started;
      return () => { if (--entry.count === 0) { KEPT.delete(u); entry.restore(); } };
    }
    // The file the SVG renderer would give for this state (graph.js, exportSVG), from a hidden SVG graph made for it and
    // destroyed at once. twinMs: what that took, in ms.
    exportSVG() {
      const started = performance.now(), twin = this.svgTwin();
      if (!twin) return null;
      // The file takes each element's computed look: the box is shown while it is written (in this one task, so never on
      // screen), or every element would be written as hidden.
      try { twin.box.style.visibility = 'visible'; return twin.graph.exportSVG(); } finally { twin.destroy(); this.twinMs = performance.now() - started; }
    }
    // Print (beforeprint, afterprint): the same hidden SVG graph, made at once, with what its own print step writes
    // (graph.js, beforePrint); a print-only style shows it and hides the canvas. Both go when printing ends.
    printStart() {
      if (this.destroyed || this.printTwin) return;
      const started = performance.now(), twin = this.svgTwin();
      if (!twin) return;
      let style = null;
      try {
        twin.graph.beforePrint(); this.settleTwin(twin.graph);
        style = document.createElement('style');
        style.className = 'tau-gl-print';
        // The link card (card.js) too: the twin draws its own (restored with the selected link), the only one printed.
        style.textContent = '@media print { canvas.tau-graph-gl { display: none !important; } svg.tau-gl-card { display: none !important; } .tau-gl-twin { visibility: visible !important; } }';
        document.head.appendChild(style);
      } catch (error) { if (style) style.remove(); twin.destroy(); throw error; }  // nothing is left half made
      this.printTwin = twin; this.printStyle = style; this.twinMs = performance.now() - started;
    }
    printEnd() {
      const twin = this.printTwin, style = this.printStyle;
      this.printTwin = null; this.printStyle = null;
      try { if (twin) twin.destroy(); } finally { if (style) style.remove(); }
    }

    // Also undoes a constructor that failed part-way: each step is undone only if it was made.
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true; this.loop.stop(); cancelAnimationFrame(this.revealJob);
      if (this.timingState) this.timing(false);
      clearTimeout(this.focusTimer); clearTimeout(this.lostTimer); clearTimeout(this.diskTimer); clearTimeout(this.pressTimer); clearTimeout(this.stopsTimer); clearTimeout(this.liveTimer);
      if (this.stopsIdle && window.cancelIdleCallback) window.cancelIdleCallback(this.stopsIdle);
      if (this.stopsPlacing) this.dropPlacing();
      if (this.idleNamesJob) { if (this.idleNamesTimer) clearTimeout(this.idleNamesJob); else if (window.cancelIdleCallback) window.cancelIdleCallback(this.idleNamesJob); }
      if (this.observer) this.observer.disconnect();
      if (this.pixelObserver) this.pixelObserver.disconnect();
      if (this.overlayWatch) this.overlayWatch.disconnect();
      if (this.overlayMutations) this.overlayMutations.disconnect();
      if (this.resize) window.removeEventListener('resize', this.resize);
      if (this.unlisten) this.unlisten();
      this.printEnd();
      if (this.zoomHost) TauGLCamera.unbindZoom(this);
      const gl = this.gl;
      if (!gl.isContextLost()) {
        if (this.programs) Object.values(this.programs).forEach(p => p.destroy());
        if (this.scratch) this.scratch.release();
        if (this.mapTex) this.mapTex.release();
        if (this.mapCopy) this.mapCopy.destroy();
        if (this.textAtlas) this.textAtlas.destroy();
        if (this.table) gl.deleteTexture(this.table);
        if (this.state) this.state.release();
        // The browser keeps only so many contexts: this one is given back now rather than when it is collected. Its
        // loss event finds no listener (unlisten) and the renderer destroyed.
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      }
      this.table = null; this.state = null; this.scene = null;
      this.canvas.remove(); if (this.scale) this.scale.remove(); if (this.stops) this.stops.destroy(); if (this.card) this.card.destroy(); if (this.tooltip) this.tooltip.destroy();
      if (this.containerPosition !== undefined) this.container.style.position = this.containerPosition;
      if (this.containerOverflow !== undefined) this.container.style.overflow = this.containerOverflow;
    }

    static progressColor(value) { return TauGLScene.progressColor(value); }
  }
  Object.assign(TauGraphGL.prototype, TauGLCamera.methods);
  window.TauGraphGL = TauGraphGL;
})();
