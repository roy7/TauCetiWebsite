#!/usr/bin/env python3
"""GL's live names (graph-gl.js, liveNames) in the browser: a drag shows at every frame the names a settled page shows
at that camera, and the release changes none.

  python3 atlas/tests/validate_gl_live_names_browser.py SITE [--chrome GPU_CHROME] [--vp 1280x800] [--report FILE]

SITE is a built site (the folder holding atlas/index.html). Two GL pages: the drag page (live names on, its default) and
the reference (window.TauGLLiveNames = false: today's renderer, never dragged; each camera set without a gesture, so
its names are the settled choice). At three zoom levels, a real mouse drag in several steps across the map: at each
step, the mouse still down, the drag page's names (labelBoxes: ids, lines, boxes, fallback) must equal the reference's
at the same camera; after the release they must be unchanged and no solve may have run. Then a slow drag (2 px a frame)
on a live page and on a held page (live names off) counts the names that blink (shown, hidden, shown again within two
frames, or the reverse) and the fallback names that hop to another spot. Per-frame render time and long tasks during the
drags are reported (on a shared machine: for information). Exit 0 when every step is equal, 1 otherwise.
"""
import functools, http.server, json, sys, threading
from playwright.sync_api import sync_playwright

SITE = sys.argv[1]
args = sys.argv[2:]
CHROME = args[args.index('--chrome') + 1] if '--chrome' in args else None
VP = tuple(map(int, (args[args.index('--vp') + 1] if '--vp' in args else '1280x800').split('x')))
REPORT = args[args.index('--report') + 1] if '--report' in args else None

BASE = ['--hide-scrollbars', '--disable-dev-shm-usage', '--disable-background-timer-throttling', '--disable-renderer-backgrounding']
GL_GPU = ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu']
GL_SW = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']

INFLIGHT = """(() => { window.__inflight = 0; const f = window.fetch;
  window.fetch = function () { window.__inflight++; return f.apply(this, arguments).finally(() => window.__inflight--); }; })();"""
IDLE = """async () => { const frame = () => new Promise(r => requestAnimationFrame(r)), g = TauExplorer.graph;
  let last = null, stable = 0;
  for (let i = 0; i < 900; i++) { await frame();
    const now = JSON.stringify([g.width, g.height, g.transform.x, g.transform.y, g.transform.k, g.diskState, g.overlaysVersion]);
    if (now === last && !g.renderScheduled && !g.diskAnimating && !window.__inflight) { if (++stable >= 6) return i; } else stable = 0;
    last = now; }
  return -1; }"""
# Mid-drag: the focus timer (90 ms) and two frames, the mouse still down.
SETTLE = """async () => { const frame = () => new Promise(r => requestAnimationFrame(r)); await new Promise(r => setTimeout(r, 150)); await frame(); await frame(); }"""
FRAME = """() => new Promise(r => requestAnimationFrame(() => r()))"""
# The names drawn now, rounded to 1/100 px, and what decides them.
NAMES = """() => { const g = TauExplorer.graph, r = v => Math.round(v * 100) / 100, t = g.transform;
  return { t: [t.x, t.y, t.k], active: g.activeId(), hovered: g.hoveredId, solve: g.solveVersion, holding: !!g.holding, live: !!g.liveNames,
    names: g.labelBoxes().map(b => [b.id, b.kind, b.lines.join('|'), r(b.x), r(b.y), r(b.w), r(b.h), b.fallback ? 1 : 0]) }; }"""
SET = """([x, y, k]) => { const g = TauExplorer.graph; g.zoomHost.call(g.zoom.transform, d3.zoomIdentity.translate(x, y).scale(k)); }"""
ZOOM = """(f) => { const g = TauExplorer.graph, t = g.transform, cx = g.width / 2, cy = g.height / 2;
  g.zoomHost.call(g.zoom.transform, d3.zoomIdentity.translate(cx - (cx - t.x) * f, cy - (cy - t.y) * f).scale(t.k * f)); }"""
# A point of the box with nothing under it that takes the pointer (the same map point stays under the mouse in a pan).
EMPTY = """([fx, fy]) => { const g = TauExplorer.graph, b = g.chartBox();
  for (let r = 0; r < 300; r += 9) for (let a = 0; a < 16; a++) { const x = b.width * fx + Math.cos(a * Math.PI / 8) * r, y = b.height * fy + Math.sin(a * Math.PI / 8) * r;
    if (x > 30 && y > 30 && x < b.width - 30 && y < b.height - 30 && !g.pick(x, y)) return [b.left + x, b.top + y]; }
  return null; }"""
# Per solve (names.js place): the ids shown and the fallbacks' spots (map units); per frame: render's time.
PROBE = """() => { const g = TauExplorer.graph; window.__solves = []; window.__frames = []; window.__long = [];
  if (!window.__probe) {
    window.__probe = true;
    const solve = g.solveNames;
    g.solveNames = function () { const did = solve.call(this); if (did && window.__solves) { const st = this.nameState, p = this.namePlacement, shown = {};
      for (let i = 0; i < st.count; i++) if (p.shown[i]) shown[st.records[i].id] = p.fallback[i] ? [Math.round(p.x[i] * 1e3) / 1e3, Math.round(p.y[i] * 1e3) / 1e3] : 1;
      window.__solves.push(shown); } return did; };
    const render = g.render;
    g.render = function () { const t0 = performance.now(); const out = render.apply(this, arguments); const s = this.nameStats || {};
      if (window.__frames) window.__frames.push([performance.now() - t0, (s.ms || 0) + (s.measureMs || 0), (s.rasterMs || 0) + (s.uploadMs || 0)]); return out; };
    try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__long && window.__long.push(e.duration))).observe({ type: 'longtask' }); } catch (e) {}
  } }"""
TAKE = """() => { const out = { solves: window.__solves, frames: window.__frames, long: window.__long }; window.__solves = []; window.__frames = []; window.__long = []; return out; }"""


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=root))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f'http://127.0.0.1:{s.server_address[1]}'


def open_page(browser, origin, live):
    ctx = browser.new_context(viewport={'width': VP[0], 'height': VP[1]}, device_scale_factor=1, reduced_motion='reduce')
    # Sticky focus off on both (not what is checked here); live names off on the reference.
    ctx.add_init_script('window.TauGLStickyFocus = false;' + ('' if live else ' window.TauGLLiveNames = false;'))
    ctx.route(lambda url: not url.startswith(origin), lambda route: route.abort())
    ctx.add_init_script(INFLIGHT)
    page = ctx.new_page(); errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(origin + '/atlas/index.html#renderer=gl')
    page.wait_for_function('window.TauExplorer && TauExplorer.graph && TauExplorer.graph.universe && TauExplorer.lazy && (!TauExplorer.lazy.enabled || TauExplorer.lazy.complete())', timeout=240000)
    page.evaluate(IDLE)
    return ctx, page, errs


def stats(xs):
    xs = sorted(xs)
    if not xs: return None
    return {'n': len(xs), 'median': round(xs[len(xs) // 2], 2), 'p95': round(xs[min(len(xs) - 1, int(len(xs) * .95))], 2), 'max': round(xs[-1], 2)}


def blinks(solves):
    """Names shown, hidden, shown again within two solves (or hidden, shown, hidden), and fallback names whose map spot
    changed between two solves while shown in both."""
    ids = set().union(*[set(s) for s in solves]) if solves else set()
    blink, hop, who = 0, 0, {}
    for i in ids:
        seq = [i in s for s in solves]
        for a in range(len(seq) - 2):
            for gap in (1, 2):
                if a + gap + 1 < len(seq) and seq[a] == seq[a + gap + 1] and all(seq[a + 1 + j] != seq[a] for j in range(gap)) :
                    blink += 1; who[i] = who.get(i, 0) + 1
        for a in range(len(solves) - 1):
            p, q = solves[a].get(i), solves[a + 1].get(i)
            if isinstance(p, list) and isinstance(q, list) and p != q: hop += 1; who[i] = who.get(i, 0) + 1
    return {'blinks': blink, 'hops': hop, 'solves': len(solves), 'names': sorted(who.items(), key=lambda kv: -kv[1])[:8]}


def main():
    server, origin = serve(SITE)
    results, ok = {'zooms': [], 'slow': []}, True
    with sync_playwright() as p:
        b = p.chromium.launch(args=BASE + (GL_GPU if CHROME else GL_SW), **({'executable_path': CHROME} if CHROME else {}))
        dctx, dragp, derrs = open_page(b, origin, True)
        rctx, refp, rerrs = open_page(b, origin, False)
        home = dragp.evaluate("() => { const t = TauExplorer.graph.transform; return [t.x, t.y, t.k]; }")
        dragp.evaluate(PROBE); refp.evaluate(PROBE)
        # Each mode: the page dragged and the page at rest it is compared with. live: the drag page (must equal at every
        # step and at the release); held: today's renderer dragged (live names off), the live page at rest as the
        # reference (differences expected: they show what the hold changes and what the release changes).
        for mode, drag, ref in (('live', dragp, refp), ('held', refp, dragp)):
            # Three zoom levels about the chart's centre (the overview, an area, roadmaps and layers), each dragged from a
            # point with nothing under it in eight steps across the map.
            for zi, (factor, start, path) in enumerate([(1, (.5, .5), [(140, 0), (140, 60), (0, 140), (-160, 80), (-200, -60), (-120, -160), (100, -120), (160, 40)]),
                                                         (6, (.45, .5), [(160, 30), (160, 30), (90, 120), (-60, 160), (-200, 20), (-200, -40), (-40, -180), (120, -140)]),
                                                         (40, (.5, .45), [(120, 0), (120, 80), (40, 140), (-140, 100), (-180, -20), (-120, -140), (60, -140), (160, -40)])]):
                drag.evaluate(SET, home); drag.evaluate(ZOOM, factor); drag.evaluate(IDLE)
                at = drag.evaluate(EMPTY, list(start))
                zone = {'mode': mode, 'zoom': factor, 'k': drag.evaluate("() => TauExplorer.graph.transform.k"), 'start': at, 'steps': []}
                if not at: zone['error'] = 'no empty point'; ok = ok and mode != 'live'; results['zooms'].append(zone); continue
                drag.evaluate(TAKE)
                x, y = at
                drag.mouse.move(x, y); drag.evaluate(SETTLE); drag.mouse.down()
                last = None
                for si, (dx, dy) in enumerate(path):
                    x, y = x + dx, y + dy
                    drag.mouse.move(x, y, steps=8); drag.evaluate(SETTLE)
                    mine = drag.evaluate(NAMES)
                    ref.evaluate(SET, mine['t']); ref.evaluate(IDLE)
                    theirs = ref.evaluate(NAMES)
                    same = mine['names'] == theirs['names']
                    step = {'step': si, 't': [round(v, 3) for v in mine['t']], 'names': len(mine['names']), 'equal': same, 'holding': mine['holding'], 'active': [mine['active'], theirs['active']]}
                    if not same:
                        a, c = set(map(tuple, mine['names'])), set(map(tuple, theirs['names']))
                        step['only drag'] = sorted(a - c)[:6]; step['only reference'] = sorted(c - a)[:6]
                        ok = ok and mode != 'live'
                    zone['steps'].append(step); last = mine
                drag.mouse.up(); drag.evaluate(IDLE)
                after = drag.evaluate(NAMES)
                gone, came = set(map(tuple, last['names'])) - set(map(tuple, after['names'])), set(map(tuple, after['names'])) - set(map(tuple, last['names']))
                zone['release'] = {'changed': [['-'] + list(n) for n in sorted(gone)][:10] + [['+'] + list(n) for n in sorted(came)][:10], 'equal': after['names'] == last['names'], 'same camera': after['t'] == last['t'], 'solves at release': after['solve'] - last['solve'], 'hovered after': after['hovered']}
                if not zone['release']['equal'] and mode == 'live': ok = False
                took = drag.evaluate(TAKE)
                zone['frames ms'] = stats([f[0] for f in took['frames']]); zone['names ms'] = stats([f[1] for f in took['frames']]); zone['raster+upload ms'] = stats([f[2] for f in took['frames']])
                zone['long tasks'] = [round(v) for v in took['long']]
                results['zooms'].append(zone)
                print(json.dumps({k: v for k, v in zone.items() if k != 'steps'}), flush=True)
                for s in zone['steps']: print('  ', json.dumps(s), flush=True)
        # Slow drags (2 px a frame, 150 frames) at each zoom: live (this page) and held (the reference page, dragged).
        for factor, start in [(1, (.5, .5)), (6, (.45, .5)), (40, (.5, .45))]:
            row = {'zoom': factor}
            for name, page in (('live', dragp), ('held', refp)):
                page.evaluate(PROBE)
                page.evaluate(SET, home); page.evaluate(ZOOM, factor); page.evaluate(IDLE)
                at = page.evaluate(EMPTY, list(start))
                if not at: row[name] = 'no empty point'; continue
                page.evaluate(TAKE)
                x, y = at
                page.mouse.move(x, y); page.mouse.down()
                for i in range(150):
                    dx, dy = (2, .7) if i < 75 else (-.6, 2)
                    x, y = x + dx, y + dy
                    page.mouse.move(x, y); page.evaluate(FRAME)
                before = page.evaluate(NAMES)
                page.mouse.up(); page.evaluate(IDLE)
                after = page.evaluate(NAMES)
                took = page.evaluate(TAKE)
                gone, came = set(map(tuple, before['names'])) - set(map(tuple, after['names'])), set(map(tuple, after['names'])) - set(map(tuple, before['names']))
                row[name] = blinks(took['solves'])
                row[name]['release changed'] = [['-'] + list(n) for n in sorted(gone)][:10] + [['+'] + list(n) for n in sorted(came)][:10]
                if name == 'live' and (gone or came): ok = False
                row[name]['frames ms'] = stats([f[0] for f in took['frames']]); row[name]['names ms'] = stats([f[1] for f in took['frames']])
                row[name]['long tasks'] = [round(v) for v in took['long']]
            results['slow'].append(row)
            print('slow', json.dumps(row), flush=True)
        results['errors'] = derrs + rerrs
        if derrs or rerrs: ok = False
        b.close()
    server.shutdown()
    results['summary'] = {}
    for mode in ('live', 'held'):
        zs = [z for z in results['zooms'] if z['mode'] == mode]
        results['summary'][mode] = {'steps equal': sum(s['equal'] for z in zs for s in z['steps']), 'steps': sum(len(z['steps']) for z in zs), 'releases unchanged': sum(1 for z in zs if z.get('release', {}).get('equal')), 'drags': len(zs)}
    results['summary']['ok'] = ok
    print('summary', json.dumps(results['summary']), flush=True)
    if REPORT:
        with open(REPORT, 'w') as f: json.dump(results, f, indent=1)
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
