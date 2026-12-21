/* Atlas GL zoom bench. Open the atlas with #renderer=gl, then in the console import this file
   where it is served, e.g.  import('/glbench.js')
   About 4 minutes; keep the tab visible and the mouse off the map. Results: the overlay's table, its "copy results"
   button (JSON), and the console. It drives the camera itself with wheel events on the chart (d3-zoom's own path),
   one tick every 33 ms, the same way every time, and times each frame with the renderer's timing() (main-thread ms per
   phase, GPU ms per frame with EXT_disjoint_timer_query_webgl2). Each configuration changes one thing against the
   baseline (a draw pass off, the map cache off, half the device pixel ratio). Two Mathlib disk scenarios (E: zoom in
   the open disk; F: the sun clicked open and shut) with their own configurations. window.glbenchOnly = 'E,F' before
   the import runs those alone (about 1 minute). The eased wheel (graph-gl.js, easedWheel) is off while the bench runs,
   so that a tick is one camera step as before; window.glbenchEase = true before the import keeps it on. */
(async function () {
  'use strict';
  const RUN_MS = 5000, SETTLE_MS = 1000, TICK_MS = 33, DELTA = 100;
  const g = window.TauExplorer && TauExplorer.graph;
  if (!g || !g.gl) { alert('glbench: open the atlas with #renderer=gl first'); return; }
  // A build without graph.timing (an older site): the frame's total and GPU ms only, no phases.
  const phaseTimers = typeof g.timing === 'function';
  if (!phaseTimers) g.timing = function (on) {
    const old = this.timingState;
    if (old) { delete this.render; cancelAnimationFrame(old.raf); if (old.observer) old.observer.disconnect(); old.pending.forEach(([, q]) => this.gl.deleteQuery(q)); this.timingState = null; }
    if (!on) return;
    const gl = this.gl, ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), st = this.timingState = { frames: [], gaps: [], long: [], pending: [] }, render = Object.getPrototypeOf(this).render;
    this.render = function (part) {
      const frame = { at: performance.now(), part: part === 'top' && !this.loop.map && this.mapValid ? 'top' : 'map' }; let q = null;
      if (ext) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
      try { return render.call(this, part); } finally { if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); st.pending.push([frame, q]); } frame.total = performance.now() - frame.at; st.frames.push(frame); }
    };
    const tick = now => { st.pending = st.pending.filter(([f, q]) => { if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return true; if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) f['gpu frame'] = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(q); return false; });
      if (st.last) st.gaps.push([now, now - st.last]); st.last = now; st.raf = requestAnimationFrame(tick); };
    st.raf = requestAnimationFrame(tick);
    try { st.observer = new PerformanceObserver(l => l.getEntries().forEach(e => st.long.push([e.startTime, e.duration]))); st.observer.observe({ entryTypes: ['longtask'] }); } catch (e) { st.observer = null; }
  };
  if (window.__glbenchRunning) { console.warn('glbench is already running'); return; }
  window.__glbenchRunning = true;
  const gl = g.gl, sleep = ms => new Promise(r => setTimeout(r, ms)), frame = () => new Promise(r => requestAnimationFrame(r));
  const noop = () => 0;

  // ----- the overlay -----
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2147483647;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;background:rgba(0,0,0,.85);color:#e8e8e8;font:12px/1.35 ui-monospace,Consolas,monospace;padding:8px 10px;border:1px solid #666;border-radius:4px;white-space:pre;pointer-events:auto';
  const line = document.createElement('div'), table = document.createElement('div'), buttons = document.createElement('div');
  box.append(line, table, buttons); document.body.appendChild(box);
  const say = text => { line.textContent = text; };

  // ----- the configurations: one change each against the baseline -----
  const patch = (owner, name, value) => { const own = Object.prototype.hasOwnProperty.call(owner, name), old = owner[name]; owner[name] = value; return () => { if (own) owner[name] = old; else delete owner[name]; }; };
  const drawsOff = names => () => names.flatMap(n => g.programs[n] ? ['draw', 'drawFigures', 'drawRoutes'].filter(w => typeof g.programs[n][w] === 'function').map(w => patch(g.programs[n], w, noop)) : []);
  const CONFIGS = [
    ['baseline', () => []],
    ['sun off', drawsOff(['sun'])],
    ['names off', () => [patch(g, 'namesPass', noop), ...drawsOff(['names'])()]],
    ['map cache off', () => [patch(g, 'testNoMapCache', true)]],
    ['links+live off', () => [patch(g, 'linkPass', noop), patch(g, 'livePass', noop), ...drawsOff(['links', 'live'])()]],
    ['dust off', drawsOff(['dust'])],
    ['landed off', drawsOff(['landed'])],
    ['marks off', drawsOff(['roadmaps', 'stars', 'artefacts', 'strokes'])],
    ['half pixel ratio', () => {
      const own = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio'), ratio = window.devicePixelRatio || 1;
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => ratio / 2 });
      g.sizeCanvas();
      return [() => { if (own) Object.defineProperty(window, 'devicePixelRatio', own); else delete window.devicePixelRatio; g.sizeCanvas(); }];
    }],
    // The work done when a zoom comes to rest: the keyboard stops' layer, and the page's panels (app.js, onFocus).
    ['stops off', () => [patch(g, 'scheduleStops', noop)]],
    // The Mathlib disk's drawing (its passes; its list, names and stops are still made).
    ['disk drawing off', () => [patch(g, 'drawDisk', noop)]],
    ['panel off', () => g.options && g.options.onFocus ? [patch(g.options, 'onFocus', noop)] : []]
  ];

  // ----- the scenarios: a start camera (map point at the box's centre, scale), the zoom's point, ticks in then out -----
  const sun = g.scene && g.scene.sun ? g.scene.sun : { x: 0, y: 0, r: 60 };
  const fit = g.boxFit ? g.boxFit().fit : 1, halfDiag = Math.hypot(g.width, g.height) / 2;
  const tickFactor = Math.pow(2, DELTA * .002 * 3.2);
  const ticksFor = (from, to) => Math.max(1, Math.round(Math.log(to / from) / Math.log(tickFactor)));
  // A: about the sun's centre, from the sun 6 px across in radius to 40% of the box's height.
  const aLow = 6 / (sun.r * fit), aHigh = .4 * g.height / (sun.r * fit), aTicks = ticksFor(aLow, aHigh);
  // B: a point far from the centre, the same number of ticks from a scale where the sun stays out of view.
  const far = { x: 2400, y: -1700 }, farDist = Math.hypot(far.x - sun.x, far.y - sun.y);
  const bLow = 1.2 * halfDiag / Math.max(1, farDist - 2.1 * sun.r) / fit;
  // C: from the overview to a deep zoom (scale 300) on a roadmap and back.
  const over = g.overviewTransform(), roadmaps = (g.universe.constellations || []).slice().sort((p, q) => Math.hypot(p.x, p.y) - Math.hypot(q.x, q.y));
  const road = roadmaps[Math.floor(roadmaps.length * .6)] || { x: 1500, y: 800 };
  const SCENARIOS = [
    ['A sun in/out', { x: sun.x, y: sun.y, k: aLow }, { x: sun.x, y: sun.y }, aTicks],
    ['B away', { x: far.x, y: far.y, k: bLow }, { x: far.x, y: far.y }, aTicks],
    ['C way in/out', null, { x: road.x, y: road.y }, ticksFor(over.k, 300)],
    // D: as a hand zooms: bursts of 6 ticks, in then out, with 250 ms pauses (a wheel gesture ends 150 ms after its
    // last event), from the overview about a point off the centre.
    ['D bursts with pauses', null, 'offset', 6, 250]
  ];
  // The Mathlib disk: E, the open disk from its framing to 12 times it and back about its
  // densest area's middle; F, the sun clicked every 1.2 s (the disk opens with its travel, then closes back to the
  // overview): the opening's frames, its names' first frame and the stops' refresh after it.
  const disk = g.universe.disk;
  if (disk && g.diskTransform) {
    const framing = g.diskTransform(), best = disk.sectors.slice().sort((p, q) => q.items - p.items)[0], mid = (best.a0 + best.a1) / 2;
    const at = { x: Math.cos(mid) * disk.outer * .6, y: Math.sin(mid) * disk.outer * .6 };
    const open = { setup: () => { g.setDisk('open', false); }, teardown: () => { g.setDisk('closed', false); }, configs: ['baseline', 'names off', 'disk drawing off', 'stops off'] };
    SCENARIOS.push(['E disk zoom', { x: at.x, y: at.y, k: framing.k }, at, ticksFor(framing.k, framing.k * 12), 0, open]);
    SCENARIOS.push(['F disk toggle', null, null, 0, 0, { configs: ['baseline', 'names off', 'stops off'], run: async t0 => { let n = 0; while (performance.now() - t0 < RUN_MS) { g.toggleDisk(); n++; await sleep(1200); } if (g.diskState === 'open') g.toggleDisk(); return n; } }]);
  }
  const WARM = [SCENARIOS[0][1], SCENARIOS[0][2], SCENARIOS[0][3], SCENARIOS[2][2]];
  // window.glbenchOnly = 'D' (or 'A,D') before the import: only those scenarios.
  if (window.glbenchOnly) { const keep = String(window.glbenchOnly).split(',').map(x => x.trim().toUpperCase()); for (let i = SCENARIOS.length - 1; i >= 0; i--) if (!keep.includes(SCENARIOS[i][0][0])) SCENARIOS.splice(i, 1); }
  // window.glbenchQuick = true before the import: only the baseline and 'panel off' configurations.
  if (window.glbenchQuick) for (let i = CONFIGS.length - 1; i >= 0; i--) if (!['baseline', 'panel off'].includes(CONFIGS[i][0])) CONFIGS.splice(i, 1);
  const place = start => {
    const t = start ? d3.zoomIdentity.translate(g.width / 2 - start.x * start.k, g.height / 2 - start.y * start.k).scale(start.k) : over;
    g.travel(t, false); g.render();
  };
  const clientOf = p => { if (p === 'offset') { const r = g.container.getBoundingClientRect(); return [r.left + r.width * .62, r.top + r.height * .4]; } const r = g.container.getBoundingClientRect(), t = g.transform; return [r.left + t.x + p.x * t.k, r.top + t.y + p.y * t.k]; };
  const wheel = (x, y, dy) => g.container.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaMode: 0, clientX: x, clientY: y, bubbles: true, cancelable: true, view: window }));

  const pct = (list, p) => { if (!list.length) return null; const s = list.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))]; };
  const r1 = v => v == null ? null : Math.round(v * 10) / 10, r2 = v => v == null ? null : Math.round(v * 100) / 100;
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const result = {
    bench: 'atlas-gl-zoom-2', at: new Date().toISOString(), userAgent: navigator.userAgent,
    renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    gpuTimer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2'), phaseTimers, page: location.pathname, devicePixelRatio: window.devicePixelRatio, box: [g.width, g.height], canvas: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    runMs: RUN_MS, tickMs: TICK_MS, scenarios: SCENARIOS.map(([name, start, at, ticks, pause]) => ({ name, start, at, ticks, pause: pause || 0 })), runs: []
  };
  const total = SCENARIOS.reduce((sum, sc) => sum + CONFIGS.filter(([name]) => !(sc[5] && sc[5].configs) || sc[5].configs.includes(name)).length, 0), seconds = Math.round(total * (RUN_MS + SETTLE_MS + 300) / 1000) + 6;
  say(`glbench: ${total} runs, about ${Math.round(seconds / 6) / 10} min. Keep this tab visible and the mouse off the map.` + (result.gpuTimer ? '' : '\nNo GPU timer (EXT_disjoint_timer_query_webgl2) in this browser: GPU ms not measured.'));
  console.log('glbench: starting', result);
  await sleep(1500);

  let n = 0;
  const easeWas = g.easedWheel;
  if (easeWas !== undefined) g.easedWheel = !!window.glbenchEase;
  result.easedWheel = !!g.easedWheel;
  try {
    // A warm-up (not reported): the first zoom through these scales rasterises names and compiles what it must.
    say('glbench: warming up (4 s)');
    { const [start, sunAt, ticks, roadAt] = WARM; place(start); await frame(); const t0 = performance.now(); let i = 0;
      while (performance.now() - t0 < 4000) { const [x, y] = clientOf(i < 4 * ticks ? sunAt : roadAt); wheel(x, y, (i % (2 * ticks)) < ticks ? -DELTA : DELTA); i++; await sleep(TICK_MS); } }
    for (const [scName, start, at, ticks, pause, opts = {}] of SCENARIOS) for (const [cfName, apply] of CONFIGS) {
      if (opts.configs && !opts.configs.includes(cfName)) continue;
      n++;
      say(`glbench ${n}/${total}: ${scName}, ${cfName}  (about ${Math.round((total - n + 1) * (RUN_MS + SETTLE_MS + 300) / 1000)} s left; keep the tab visible)`);
      const undo = apply();
      if (opts.setup) opts.setup();
      place(start); await frame(); await sleep(SETTLE_MS);
      g.timing(true);
      const st = g.timingState, t0 = performance.now();
      let i = 0;
      if (opts.run) i = await opts.run(t0);
      else while (performance.now() - t0 < RUN_MS) {
        const [x, y] = clientOf(at), inward = (i % (2 * ticks)) < ticks;
        wheel(x, y, inward ? -DELTA : DELTA); i++;
        await sleep(pause && i % ticks === 0 ? pause : TICK_MS);
      }
      const t1 = performance.now(), buffer = [gl.drawingBufferWidth, gl.drawingBufferHeight];
      await sleep(300);
      // The GPU timer's answers come a few frames late: waited for, up to 3 s.
      for (let w = 0; w < 30 && st.pending && st.pending.length; w++) await sleep(100);
      const frames = st.frames.filter(f => f.at >= t0 && f.at <= t1), gaps = st.gaps.filter(([t]) => t >= t0 && t <= t1).map(([, d]) => d);
      const cpu = frames.map(f => f.total), gpu = frames.map(f => f['gpu frame']).filter(v => v != null);
      const phases = {};
      frames.forEach(f => Object.entries(f).forEach(([k, v]) => { if (typeof v === 'number' && !['at', 'k', 'sunPx', 'total', 'gpu frame'].includes(k)) (phases[k] = phases[k] || []).push(v); }));
      const top = Object.entries(phases).map(([k, list]) => [k, list.reduce((a, b) => a + b, 0) / frames.length, Math.max(...list)]).sort((p, q) => q[1] - p[1]).slice(0, 6).map(([k, mean, max]) => ({ phase: k, mean: r2(mean), max: r1(max) }));
      result.runs.push({ scenario: scName, config: cfName, buffer, ticks: i, renders: frames.length, mapRenders: frames.filter(f => f.part === 'map').length,
        frames: gaps.length, gapMedian: r1(pct(gaps, .5)), gapP90: r1(pct(gaps, .9)), gapP99: r1(pct(gaps, .99)), gapMax: r1(gaps.length ? Math.max(...gaps) : null),
        gapsOver34: gaps.filter(d => d > 34).length, gapsOver100: gaps.filter(d => d > 100).length,
        cpuMedian: r2(pct(cpu, .5)), cpuP90: r2(pct(cpu, .9)), cpuMax: r1(cpu.length ? Math.max(...cpu) : null),
        gpuMedian: r2(pct(gpu, .5)), gpuP90: r2(pct(gpu, .9)), gpuMax: r1(gpu.length ? Math.max(...gpu) : null), gpuFrames: gpu.length,
        longTasks: st.long.filter(([t]) => t >= t0 && t <= t1).map(([, d]) => Math.round(d)), topPhases: top });
      const last = result.runs[result.runs.length - 1]; last.longCount = last.longTasks.length; last.longMax = last.longTasks.length ? Math.max(...last.longTasks) : 0;
      g.timing(false);
      if (opts.teardown) opts.teardown();
      undo.forEach(f => f());
      g.render();
    }
  } catch (error) {
    result.error = String(error && error.stack || error); console.error('glbench', error);
  } finally {
    g.timing(false); window.__glbenchRunning = false;
    if (easeWas !== undefined) g.easedWheel = easeWas;
    if (!phaseTimers) delete g.timing;
    place(null);
  }

  // ----- the report -----
  const head = ['scenario', 'config', 'frames', 'gap p50', 'p90', 'p99', 'max', '>34', '>100', 'cpu p50', 'cpu max', 'gpu p50', 'gpu p90', 'gpu max', 'long', 'long max', 'top phase (mean ms)'];
  const rows = result.runs.map(r => [r.scenario, r.config, r.frames, r.gapMedian, r.gapP90, r.gapP99, r.gapMax, r.gapsOver34, r.gapsOver100, r.cpuMedian, r.cpuMax, r.gpuMedian, r.gpuP90, r.gpuMax, r.longCount, r.longMax, r.topPhases[0] ? r.topPhases[0].phase + ' ' + r.topPhases[0].mean : '']);
  const widths = head.map((h, i) => Math.max(String(h).length, ...rows.map(r => String(r[i] == null ? '-' : r[i]).length)));
  const fmt = r => r.map((v, i) => String(v == null ? '-' : v)[i < 2 || i === 16 ? 'padEnd' : 'padStart'](widths[i])).join('  ');
  table.textContent = '\n' + [fmt(head), ...rows.map(fmt)].join('\n') + '\n\n' + result.renderer + '  dpr ' + result.devicePixelRatio + '  canvas ' + result.canvas.join('x') + (result.gpuTimer ? '' : '  (no GPU timer)') + (result.error ? '\nERROR: ' + result.error : '');
  const json = JSON.stringify(result);
  window.glbenchResult = result;
  const copy = document.createElement('button'); copy.textContent = 'copy results';
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(json); copy.textContent = 'copied'; }
    catch (e) { const area = document.createElement('textarea'); area.value = json; document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove(); copy.textContent = 'copied'; }
  };
  const close = document.createElement('button'); close.textContent = 'close'; close.style.marginLeft = '8px'; close.onclick = () => box.remove();
  buttons.append(copy, close);
  say('glbench done: press "copy results" and paste it to us (also in the console as glbenchResult).');
  console.log('glbench results (JSON):\n' + json);
  console.table(result.runs.map(r => Object.fromEntries(head.map((h, i) => [h, rows[result.runs.indexOf(r)][i]]))));
})();
