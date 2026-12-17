#!/usr/bin/env python3
"""GL's feel options (graph-gl.js; DESIGN-GL-LOOK-IDEAS.md, "Roy's picks from the speed audit") in the browser, each
with its option on (the page's default) against the same page with it off (the tests' switch, FEEL_OFF):

  python3 atlas/tests/validate_gl_feel_browser.py SITE [--chrome GPU_CHROME] [--vp 1280x800] [--report FILE] [--only wheel,travel,...]

SITE is a built site (the folder holding atlas/index.html). Motion allowed (reduced_motion no-preference) unless said.

wheel (easedWheel): real wheel notches (Playwright's mouse.wheel: deltaY 100, Chrome's notch) at three places and
  rhythms; every frame's camera sampled. The camera at rest equals the page with the option off after the same notches
  (exactly); the map point under the still pointer stays within 1 px of it on every frame; the frames show scales
  between the notches' (it eased); no long task. A trackpad's stream (deltaY 4 every 16 ms) and reduced motion: no ease.
travel (timedTravel): travels from the overview of growing length (a quarter view's pan to a roadmap's close-up) take
  longer as the path grows (240 ms for the shortest, at most about 1 s) and end on the camera asked for; with the
  option off every one takes 240 ms. A wheel notch, a key and a press during a long travel each stop it at once where
  it is (the wheel's zoom then applies); with the option off the wheel is held off as before.
Exit 0 when every check holds, 1 otherwise.
"""
import functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

SITE = sys.argv[1]
args = sys.argv[2:]
CHROME = args[args.index('--chrome') + 1] if '--chrome' in args else os.environ.get('GL_CHROME')
VP = tuple(map(int, (args[args.index('--vp') + 1] if '--vp' in args else '1280x800').split('x')))
REPORT = args[args.index('--report') + 1] if '--report' in args else None
ONLY = set((args[args.index('--only') + 1] if '--only' in args else 'wheel,travel').split(','))

BASE = ['--hide-scrollbars', '--disable-dev-shm-usage', '--disable-background-timer-throttling', '--disable-renderer-backgrounding']
GL_GPU = ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu']
GL_SW = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']

INFLIGHT = """(() => { window.__inflight = 0; const f = window.fetch;
  window.fetch = function () { window.__inflight++; return f.apply(this, arguments).finally(() => window.__inflight--); }; })();"""
IDLE = """async () => { const frame = () => new Promise(r => requestAnimationFrame(r)), g = TauExplorer.graph;
  let last = null, stable = 0;
  for (let i = 0; i < 900; i++) { await frame();
    const now = JSON.stringify([g.width, g.height, g.transform.x, g.transform.y, g.transform.k, g.diskState, g.busy, !!g.wheelEase]);
    if (now === last && !g.renderScheduled && !g.diskAnimating && !g.busy && !window.__inflight) { if (++stable >= 6) return i; } else stable = 0;
    last = now; }
  return -1; }"""
# Every frame's camera (after the renderer's own frame: its rAF was asked for first), long tasks, and the ease's state.
PROBE = """() => { const g = TauExplorer.graph; window.__cams = []; window.__long = [];
  if (!window.__probe) {
    window.__probe = true;
    const tick = () => { if (window.__cams) { const t = g.transform; window.__cams.push([performance.now(), t.x, t.y, t.k, g.wheelEase ? 1 : 0, g.busy ? 1 : 0]); } requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__long && window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask' }); } catch (e) {}
  }
  window.__cams = []; window.__long = []; }"""
TAKE = """() => { const out = { cams: window.__cams, long: window.__long }; window.__cams = []; window.__long = []; return out; }"""
CAM = """() => { const g = TauExplorer.graph, t = g.transform, z = g.container.__zoom; return { t: [t.x, t.y, t.k], zoom: [z.x, z.y, z.k] }; }"""
SET = """([x, y, k]) => { const g = TauExplorer.graph; g.zoomHost.interrupt(); g.zoomHost.call(g.zoom.transform, d3.zoomIdentity.translate(x, y).scale(k)); }"""
BOX = """() => { const b = TauExplorer.graph.chartBox(); return [b.left, b.top, b.width, b.height]; }"""

# The GL feel options off (graph-gl.js; validate_gl_browser.py, FEEL_OFF): the same switches.
FEEL_OFF = 'window.TauGLEasedWheel = false; window.TauGLTimedTravel = false;'

results, failures = {}, []


def record(name, ok, detail=None):
    results.setdefault('checks', []).append({'name': name, 'ok': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + json.dumps(detail)[:600]), flush=True)
    if not ok: failures.append(name)


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=root))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f'http://127.0.0.1:{s.server_address[1]}'


def open_page(browser, origin, on, reduced=False, init=''):
    ctx = browser.new_context(viewport={'width': VP[0], 'height': VP[1]}, device_scale_factor=1, reduced_motion='reduce' if reduced else 'no-preference')
    # Sticky focus and live names as the page has them; the feel options on (default) or off (FEEL_OFF).
    ctx.add_init_script(('' if on else FEEL_OFF) + init)
    ctx.route(lambda url: not url.startswith(origin), lambda route: route.abort())
    ctx.add_init_script(INFLIGHT)
    page = ctx.new_page(); errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(origin + '/atlas/index.html#renderer=gl')
    page.wait_for_function('window.TauExplorer && TauExplorer.graph && TauExplorer.graph.universe && TauExplorer.lazy && (!TauExplorer.lazy.enabled || TauExplorer.lazy.complete())', timeout=240000)
    page.evaluate(IDLE)
    page.evaluate(PROBE)
    return ctx, page, errs


def notches(page, at, ticks, gap):
    """Real wheel events at the box's fraction `at`: ticks (deltaY each, a list), gap ms apart; then the page at rest."""
    left, top, w, h = page.evaluate(BOX)
    x, y = left + w * at[0], top + h * at[1]
    page.mouse.move(x, y)
    page.evaluate(TAKE)
    for i, dy in enumerate(ticks):
        page.mouse.wheel(0, dy)
        if i < len(ticks) - 1: page.wait_for_timeout(gap)
    page.evaluate(IDLE)
    return [x - left, y - top], page.evaluate(TAKE)


def check_wheel(b, origin):
    on, onp, onerr = open_page(b, origin, True)
    off, offp, offerr = open_page(b, origin, False)
    record('wheel: the option is on by default and off with the switch', onp.evaluate('TauExplorer.graph.easedWheel') is True and offp.evaluate('TauExplorer.graph.easedWheel') is False)
    home = onp.evaluate("() => { const t = TauExplorer.graph.transform; return [t.x, t.y, t.k]; }")
    cases = [('in at the centre, 3 notches 60 ms apart', home, (.5, .5), [-100] * 3, 60),
             ('in off the centre, 6 notches 25 ms apart (fast)', home, (.68, .35), [-100] * 6, 25),
             ('out, 4 notches 120 ms apart', None, (.3, .62), [100] * 4, 120),
             ('in then out, 5 notches 40 ms apart', None, (.55, .45), [-100, -100, -100, 100, 100], 40)]
    for name, start, at, ticks, gap in cases:
        cams = {}
        for page in (onp, offp):
            if start is None:
                start = onp.evaluate("() => { const t = TauExplorer.graph.transform; return [t.x, t.y, t.k]; }")
            page.evaluate(SET, start); page.evaluate(IDLE)
            p, taken = notches(page, at, ticks, gap)
            cams[page is onp] = (p, taken, page.evaluate(CAM))
        (p, taken, end_on), (_, taken_off, end_off) = cams[True], cams[False]
        record('wheel %s: the camera at rest equals the option off\'s (exactly)' % name, end_on['t'] == end_off['t'] and end_on['zoom'] == end_on['t'], {'on': end_on, 'off': end_off})
        # The map point under the pointer at the start, on every frame: within 1 px of the pointer.
        frames = taken['cams']
        x0, y0, k0 = start
        m = [(p[0] - x0) / k0, (p[1] - y0) / k0]
        worst = max((abs(c[1] + m[0] * c[3] - p[0]) + 0) for c in frames) if frames else None
        worst = max(worst, max(abs(c[2] + m[1] * c[3] - p[1]) for c in frames)) if frames else None
        record('wheel %s: the map point under the pointer stays under it (within 1 px) on every frame' % name, worst is not None and worst <= 1, {'worst px': worst, 'frames': len(frames)})
        ks_on = sorted({round(c[3], 9) for c in frames}); ks_off = sorted({round(c[3], 9) for c in taken_off['cams']})
        eased = sum(1 for c in frames if c[4])
        record('wheel %s: eased (more scales drawn than notches; the ease ran)' % name, len(ks_on) > len(ks_off) and eased > 0, {'scales on': len(ks_on), 'scales off': len(ks_off), 'eased frames': eased})
        record('wheel %s: no long task' % name, not taken['long'], taken['long'])
        start = None
    # A trackpad's stream: small steps every 16 ms (direct, no ease), the same camera as the option off.
    cams = {}
    for page in (onp, offp):
        page.evaluate(SET, home); page.evaluate(IDLE)
        p, taken = notches(page, (.5, .5), [-4] * 30, 16)
        cams[page is onp] = (taken, page.evaluate(CAM))
    record('wheel: a trackpad\'s stream (deltaY 4 every 16 ms) is not eased and ends where the option off does',
           not any(c[4] for c in cams[True][0]['cams']) and cams[True][1]['t'] == cams[False][1]['t'], {'eased frames': sum(c[4] for c in cams[True][0]['cams']), 'on': cams[True][1], 'off': cams[False][1]})
    # A press during an ease: the drag starts from the camera drawn (no jump to the target).
    onp.evaluate(SET, home); onp.evaluate(IDLE)
    left, top, w, h = onp.evaluate(BOX)
    onp.mouse.move(left + w * .5, top + h * .5); onp.evaluate(TAKE)
    onp.mouse.wheel(0, -100); onp.wait_for_timeout(30)
    before = onp.evaluate(CAM)
    onp.mouse.down(); after = onp.evaluate(CAM); onp.mouse.up(); onp.evaluate(IDLE)
    record('wheel: a press during an ease stops it where it is drawn (d3-zoom takes that camera)', after['zoom'] == after['t'] and abs(after['t'][2] / before['t'][2] - 1) < .3, {'before': before, 'after': after})
    on.close(); off.close()
    # Reduced motion: no ease.
    rm, rmp, rmerr = open_page(b, origin, True, reduced=True)
    rmp.evaluate(SET, home); rmp.evaluate(IDLE)
    p, taken = notches(rmp, (.5, .5), [-100] * 3, 60)
    record('wheel: with reduced motion no ease', not any(c[4] for c in taken['cams']), {'eased frames': sum(c[4] for c in taken['cams'])})
    rm.close()
    record('wheel: no page errors', not (onerr or offerr or rmerr), onerr + offerr + rmerr)


# A travel from the camera `start` to a camera `views` view widths to the right and `zoom` times the scale; the time from
# the call to the end of busy (frames), the travel's own time, and the camera at the end against the target.
TRAVEL = """async ([start, views, zoom]) => { const g = TauExplorer.graph, frame = () => new Promise(r => requestAnimationFrame(r));
  g.zoomHost.interrupt(); g.zoomHost.call(g.zoom.transform, d3.zoomIdentity.translate(start[0], start[1]).scale(start[2])); await frame(); await frame();
  const k = start[2] * zoom, cx = (g.width / 2 - start[0]) / start[2] + views * g.width / start[2], cy = (g.height / 2 - start[1]) / start[2];
  const target = d3.zoomIdentity.translate(g.width / 2 - cx * k, g.height / 2 - cy * k).scale(k);
  const t0 = performance.now(); g.travel(target, true); const planned = g.travelMs;
  while (g.busy && performance.now() - t0 < 5000) await frame();
  const t = g.transform; return { ms: Math.round(performance.now() - t0), planned, end: Math.abs(t.x - target.x) < 1e-6 && Math.abs(t.y - target.y) < 1e-6 && Math.abs(t.k / target.k - 1) < 1e-9 }; }"""
START = """([start, views, zoom]) => { const g = TauExplorer.graph;
  g.zoomHost.interrupt(); g.zoomHost.call(g.zoom.transform, d3.zoomIdentity.translate(start[0], start[1]).scale(start[2]));
  const k = start[2] * zoom, cx = (g.width / 2 - start[0]) / start[2] + views * g.width / start[2], cy = (g.height / 2 - start[1]) / start[2];
  window.__target = [g.width / 2 - cx * k, g.height / 2 - cy * k, k];
  g.travel(d3.zoomIdentity.translate(window.__target[0], window.__target[1]).scale(k), true); window.__t0 = performance.now(); return g.travelMs; }"""
AFTER = """async () => { const g = TauExplorer.graph, frame = () => new Promise(r => requestAnimationFrame(r)); await frame(); await frame();
  const t = g.transform; return { busy: g.busy, travelling: !!g.travelling, at: Math.round(performance.now() - window.__t0), t: [t.x, t.y, t.k], target: window.__target }; }"""


def check_travel(b, origin):
    on, onp, onerr = open_page(b, origin, True)
    off, offp, offerr = open_page(b, origin, False)
    record('travel: the option is on by default and off with the switch', onp.evaluate('TauExplorer.graph.timedTravel') is True and offp.evaluate('TauExplorer.graph.timedTravel') is False)
    home = onp.evaluate("() => { const t = TauExplorer.graph.transform; return [t.x, t.y, t.k]; }")
    rows, last = [], 0
    for name, views, zoom in [('a quarter view', .25, 1), ('one view', 1, 1), ('three views', 3, 1), ('zoom by 5', 0, 5), ('a roadmap close-up (zoom by 200, a view off)', 1, 200)]:
        a = onp.evaluate(TRAVEL, [home, views, zoom]); z = offp.evaluate(TRAVEL, [home, views, zoom])
        rows.append({'travel': name, 'on ms': a['ms'], 'planned': a['planned'], 'off ms': z['ms']})
        record('travel %s: ends on the camera asked for (option on and off)' % name, a['end'] and z['end'], [a, z])
        record('travel %s: takes its planned time (within a frame or two) and no less than the last, shorter one' % name, a['planned'] >= last and a['planned'] - 20 <= a['ms'] <= a['planned'] + 80, a)
        record('travel %s: 240 ms with the option off' % name, z['planned'] == 240 and z['ms'] <= 240 + 80, z)
        last = a['planned']
    results['travel times'] = rows
    print(json.dumps(rows), flush=True)
    record('travel: the shortest stays at 240 ms, the longest at most 1 s', rows[0]['planned'] == 240 and rows[-1]['planned'] <= 1000 and rows[-1]['planned'] >= 800, rows)
    left, top, w, h = onp.evaluate(BOX)
    for how in ('wheel', 'key', 'press'):
        for page, opt in ((onp, True), (offp, False)):
            if how != 'wheel' and not opt: continue
            page.mouse.move(left + w * .4, top + h * .55)
            planned = page.evaluate(START, [home, 1, 200])
            page.wait_for_timeout(250)
            if how == 'wheel': page.mouse.wheel(0, -100)
            elif how == 'key': page.keyboard.press('Shift')
            else: page.mouse.down()
            got = page.evaluate(AFTER)
            if how == 'press': page.mouse.up()
            page.evaluate(IDLE)
            end = page.evaluate(CAM)['t']
            if opt:
                record('travel: a %s during a long travel (%d ms) stops it at once, short of its target' % (how, planned), not got['busy'] and not got['travelling'] and got['at'] < planned and abs(end[2] / got['target'][2] - 1) > .01, {'after': got, 'end': end})
            else:
                record('travel (option off): a wheel during the travel is held off; it ends on its target', abs(end[2] / got['target'][2] - 1) < 1e-9, {'after': got, 'end': end})
    on.close(); off.close()
    record('travel: no page errors', not (onerr or offerr), onerr + offerr)


def main():
    server, origin = serve(SITE)
    with sync_playwright() as p:
        b = p.chromium.launch(args=BASE + (GL_GPU if CHROME else GL_SW), **({'executable_path': CHROME} if CHROME else {}))
        if 'wheel' in ONLY: check_wheel(b, origin)
        if 'travel' in ONLY: check_travel(b, origin)
        b.close()
    server.shutdown()
    if REPORT:
        with open(REPORT, 'w') as f: json.dump(results, f, indent=1)
    print('all: %d pass, %d fail' % (len(results.get('checks', [])) - len(failures), len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
