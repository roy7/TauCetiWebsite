#!/usr/bin/env python3
"""GL's live names (graph-gl.js, liveNames) in the browser: the release of a drag changes no name, and a drag starts
from the names a fresh settled page shows.

  python3 atlas/tests/validate_gl_live_names_browser.py SITE [--chrome GPU_CHROME] [--vp 1280x800] [--report FILE]

SITE is a built site (the folder holding atlas/index.html). Two GL pages: the live page (live names on, its default)
and today's (window.TauGLLiveNames = false). At three zoom levels, a real mouse drag across the map in eight steps; at
each step, the mouse still down, the names (labelBoxes: ids, kinds, lines, boxes, fallback) are read, then the mouse is
released: on the live page the names must be unchanged and no solve may have run (then the drag goes on with a new
press). Before the drag, at rest, the live page's names must equal a fresh page's at that camera. At each step the
names are also compared with the other page's at rest at the same camera (a camera set without a gesture: the fresh
choice): reported, not checked, as with live names the sectors' fallback names keep their spots from the frames before
(at rest too), so they may differ from a fresh choice. The same drags on today's page show what its release changes.
Then a slow drag (2 px a frame, 150 frames) per zoom on the live page, on the same page with the hold off (testNoHold:
every frame chooses afresh) and on today's page counts the names that blink (shown, hidden, shown again within two
frames, or the reverse) and those that take another spot. Per-frame render time and long tasks during the drags are
reported (on a shared machine: for information). Exit 0 when the live page's checks hold, 1 otherwise.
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
  for (let r = 0; r < Math.max(b.width, b.height); r += 7) for (let a = 0; a < 16; a++) { const x = b.width * fx + Math.cos(a * Math.PI / 8) * r, y = b.height * fy + Math.sin(a * Math.PI / 8) * r;
    if (x > 30 && y > 30 && x < b.width - 30 && y < b.height - 30 && !g.pick(x, y)) return [b.left + x, b.top + y]; }
  return null; }"""
# Per solve (names.js place): the ids shown and the fallbacks' spots (map units); per frame: render's time.
PROBE = """() => { const g = TauExplorer.graph; window.__solves = []; window.__frames = []; window.__long = [];
  if (!window.__probe) {
    window.__probe = true;
    const solve = g.solveNames;
    g.solveNames = function () { const did = solve.call(this); if (did && window.__solves) { const st = this.nameState, p = this.namePlacement, shown = {};
      for (let i = 0; i < st.count; i++) if (p.shown[i]) { const m = p.memory && p.memory.spots.get(st.records[i].id); shown[st.records[i].id] = p.fallback[i] ? 'F ' + (m ? m.key : '?') : m ? 'C ' + m.key : 'N'; }
      window.__solves.push(shown); } return did; };
    const render = g.render;
    g.render = function () { const t0 = performance.now(); const out = render.apply(this, arguments); const s = this.nameStats || {};
      if (window.__frames) window.__frames.push([performance.now() - t0, (s.ms || 0) + (s.measureMs || 0), (s.rasterMs || 0) + (s.uploadMs || 0)]); return out; };
    try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__long && window.__long.push(e.duration))).observe({ type: 'longtask' }); } catch (e) {}
  } }"""
TAKE = """() => { const out = { solves: window.__solves, frames: window.__frames, long: window.__long }; window.__solves = []; window.__frames = []; window.__long = []; return out; }"""


# The GL feel options off (graph-gl.js; validate_gl_browser.py, FEEL_OFF): the same switches.
FEEL_OFF = 'window.TauGLEasedWheel = false; window.TauGLTimedTravel = false; window.TauGLQuickFocus = false; window.TauGLSpeckSpread = false; window.TauGLIdleNames = false; window.TauGLDiskNameFade = false; window.TauGLTapReveal = false; window.TauGLDragNoHover = false;'


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=root))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f'http://127.0.0.1:{s.server_address[1]}'


def open_page(browser, origin, live):
    ctx = browser.new_context(viewport={'width': VP[0], 'height': VP[1]}, device_scale_factor=1, reduced_motion='reduce')
    # Sticky focus off on both (not what is checked here); live names off on the reference.
    ctx.add_init_script('window.TauGLLinkRide = false; window.TauGLLiveRing = false; ' + FEEL_OFF + ('' if live else ' window.TauGLLiveNames = false;'))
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
    took another spot (or went between its own spots and a fallback spot) between two solves while shown in both."""
    ids = set().union(*[set(s) for s in solves]) if solves else set()
    blink, hop, who, hops = 0, 0, {}, {}
    for i in ids:
        seq = [i in s for s in solves]
        for a in range(len(seq) - 2):
            for gap in (1, 2):
                if a + gap + 1 < len(seq) and seq[a] == seq[a + gap + 1] and all(seq[a + 1 + j] != seq[a] for j in range(gap)) :
                    blink += 1; who[i] = who.get(i, 0) + 1
        for a in range(len(solves) - 1):
            p, q = solves[a].get(i), solves[a + 1].get(i)
            if p is not None and q is not None and p != q: hop += 1; hops[i] = hops.get(i, 0) + 1
    return {'blinks': blink, 'hops': hop, 'solves': len(solves), 'blinking': sorted(who.items(), key=lambda kv: -kv[1])[:8], 'hopping': sorted(hops.items(), key=lambda kv: -kv[1])[:8],
            'fallbacks seen': sorted({i for s in solves for i, v in s.items() if v.startswith('F')})}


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
                first = drag.evaluate(NAMES); ref.evaluate(SET, first['t']); ref.evaluate(IDLE)
                zone['at rest before, equal to a fresh page'] = first['names'] == ref.evaluate(NAMES)['names']
                if not zone['at rest before, equal to a fresh page'] and mode == 'live': ok = False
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
                        step['kinds differing'] = sorted({n[1] for n in (a ^ c)})
                    # The release: nothing may change on the live page (then a new press, the drag goes on).
                    drag.mouse.up(); drag.evaluate(IDLE)
                    after = drag.evaluate(NAMES)
                    gone, came = set(map(tuple, mine['names'])) - set(map(tuple, after['names'])), set(map(tuple, after['names'])) - set(map(tuple, mine['names']))
                    step['release'] = {'equal': after['names'] == mine['names'], 'solves': after['solve'] - mine['solve'], 'same camera': after['t'] == mine['t'], 'hovered after': after['hovered']}
                    if gone or came: step['release']['changed'] = [['-'] + list(n) for n in sorted(gone)][:8] + [['+'] + list(n) for n in sorted(came)][:8]
                    if mode == 'live' and not (step['release']['equal'] and step['release']['solves'] == 0): ok = False
                    if si < len(path) - 1: drag.mouse.down()
                    zone['steps'].append(step)
                took = drag.evaluate(TAKE)
                zone['frames ms'] = stats([f[0] for f in took['frames']]); zone['names ms'] = stats([f[1] for f in took['frames']]); zone['raster+upload ms'] = stats([f[2] for f in took['frames']])
                zone['long tasks'] = [round(v) for v in took['long']]
                results['zooms'].append(zone)
                print(json.dumps({k: v for k, v in zone.items() if k != 'steps'}), flush=True)
                for s in zone['steps']: print('  ', json.dumps(s), flush=True)
        # Slow drags (2 px a frame, 150 frames) at each zoom: live (this page) and held (the reference page, dragged).
        for factor, start in [(1, (.5, .5)), (6, (.45, .5)), (40, (.5, .45))]:
            row = {'zoom': factor}
            for name, page in (('live', dragp), ('unheld', dragp), ('held', refp)):
                page.evaluate(PROBE)
                page.evaluate("(off) => { TauExplorer.graph.testNoHold = off || null; }", name == 'unheld')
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
                page.evaluate("() => { TauExplorer.graph.testNoHold = null; }")
                gone, came = set(map(tuple, before['names'])) - set(map(tuple, after['names'])), set(map(tuple, after['names'])) - set(map(tuple, before['names']))
                row[name] = blinks(took['solves'])
                row[name]['release changed'] = [['-'] + list(n) for n in sorted(gone)][:10] + [['+'] + list(n) for n in sorted(came)][:10]
                if name != 'held' and (gone or came): ok = False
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
        results['summary'][mode] = {'steps equal to a fresh page': sum(s['equal'] for z in zs for s in z['steps']), 'steps': sum(len(z['steps']) for z in zs),
                                    'releases unchanged': sum(1 for z in zs for s in z['steps'] if s['release']['equal']), 'releases with no solve': sum(1 for z in zs for s in z['steps'] if s['release']['solves'] == 0),
                                    'starts equal to a fresh page': sum(1 for z in zs if z.get('at rest before, equal to a fresh page')), 'drags': len(zs)}
    results['summary']['ok'] = ok
    print('summary', json.dumps(results['summary']), flush=True)
    if REPORT:
        with open(REPORT, 'w') as f: json.dump(results, f, indent=1)
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
