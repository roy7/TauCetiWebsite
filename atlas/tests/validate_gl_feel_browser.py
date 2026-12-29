#!/usr/bin/env python3
"""GL's feel options (graph-gl.js) in the browser, each
with its option on (the page's default) against the same page with it off (the tests' switch, FEEL_OFF):

  python3 atlas/tests/validate_gl_feel_browser.py SITE [--chrome GPU_CHROME] [--vp 1280x800] [--report FILE] [--only wheel,travel,...]

SITE is a built site (the folder holding atlas/index.html). Motion allowed (reduced_motion no-preference) unless said.

wheel (easedWheel): real wheel notches (Playwright's mouse.wheel: deltaY 100, Chrome's notch) at three places and
  rhythms; every frame's camera sampled. The camera at rest equals the page with the option off after the same notches
  (within 1e-9); the map point under the still pointer stays within 1 px of it on every frame; the frames show scales
  between the notches' (it eased); no long task. A trackpad's stream (deltaY 4 every 16 ms) and reduced motion: no ease.
travel (timedTravel): travels from the overview of growing length (a quarter view's pan to a roadmap's close-up) take
  longer as the path grows (240 ms for the shortest, at most about 1 s) and end on the camera asked for; with the
  option off every one takes 240 ms. A wheel notch, a key and a press during a long travel each stop it at once where
  it is (the wheel's zoom then applies); with the option off the wheel is held off as before.
focus (quickFocus): wheel notches 100 ms apart (one gesture) into an area from the overview, then on into a roadmap,
  and a long drag across areas: every frame's place (focus()), breadcrumbs, address and gesture recorded. With the option
  on the breadcrumbs follow a change of place within about two checks (under 250 ms) while the gesture goes on, the
  address is written at most once a second while it moves and once it rests; with it off they follow 90 ms after the
  camera stops (between notches, or after the drag). Both end on the same address and breadcrumbs; no long task.
specks (speckSpread): at the overview, an area, a roadmap's landed cloud and the open disk, the canvas read back after a
  frame on both pages: the specks' light (the picture's mean, the same names and marks on both) within 3% of the option
  off's, the pictures not the same (the spread is drawn), the same number of draws; the frame's time reported.
fade (diskNameFade): the disk opened (animated) at its own camera, every frame's fade state sampled: with the option on
  the disk's names come at the opening's end at opacity 0 as their own group and rise to 1 over about 180 ms, then go
  back among the others (their group empty) and the frames stop; the names at rest are the option off's. Off and with
  reduced motion: no fade, the group never used.
idle (idleNames): the disk opened at its own camera; with the option on every item's name is measured in idle time after
  the opening, with it off none; the names at rest are the same.
reveal (tapReveal): a phone (390x844, touch): a roadmap low on the map tapped from the overview; with the option on the
  camera pans (no zoom) until it is above the details sheet by more than 24 px; off: the camera stays and it is hidden
  (past the map's box). A desktop (1280x800): the same kind of tap, no pan. The
  phone again with the page busy for 1.2 s after the tap (past app.js's keepCamera): the same.
Checks bound to the frame rate (a travel's length, the fade's frames, the breadcrumbs changing mid-gesture) are judged on
the GPU (--chrome) only; in software they are reported, not judged.
Exit 0 when every check holds, 1 otherwise.
"""
import functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

SITE = sys.argv[1]
args = sys.argv[2:]
CHROME = args[args.index('--chrome') + 1] if '--chrome' in args else os.environ.get('GL_CHROME')
VP = tuple(map(int, (args[args.index('--vp') + 1] if '--vp' in args else '1280x800').split('x')))
REPORT = args[args.index('--report') + 1] if '--report' in args else None
ONLY = set((args[args.index('--only') + 1] if '--only' in args else 'wheel,travel,focus,specks,fade,idle,reveal,drag').split(','))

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
    // The pointer as d3-zoom reads it (d3.mouse: whole client pixels in Chrome, less the box's place and border).
    g.container.addEventListener('wheel', e => { const c = g.container, r = c.getBoundingClientRect(); window.__p = [e.clientX - r.left - c.clientLeft, e.clientY - r.top - c.clientTop]; }, true);
  }
  window.__cams = []; window.__long = []; }"""
TAKE = """() => { const out = { cams: window.__cams, long: window.__long, p: window.__p }; window.__cams = []; window.__long = []; return out; }"""
CAM = """() => { const g = TauExplorer.graph, t = g.transform, z = g.container.__zoom; return { t: [t.x, t.y, t.k], zoom: [z.x, z.y, z.k] }; }"""
SET = """([x, y, k]) => { const g = TauExplorer.graph; g.zoomHost.interrupt(); g.zoomHost.call(g.zoom.transform, d3.zoomIdentity.translate(x, y).scale(k)); }"""
# A wheel event dispatched on the box at 55%, 45% (whole client pixels), its fields from a JS object literal.
WHEEL_EVENT = """(src) => { const o = (new Function('return ' + src))(), g = TauExplorer.graph, b = g.container.getBoundingClientRect();
  g.container.dispatchEvent(new WheelEvent('wheel', Object.assign({ deltaMode: 0, clientX: Math.round(b.left + b.width * .55), clientY: Math.round(b.top + b.height * .45), bubbles: true, cancelable: true, view: window }, o))); }"""
BOX = """() => { const b = TauExplorer.graph.chartBox(); return [b.left, b.top, b.width, b.height]; }"""

# The GL feel options off (graph-gl.js; validate_gl_browser.py, FEEL_OFF): the same switches.
FEEL_OFF = 'window.TauGLEasedWheel = false; window.TauGLTimedTravel = false; window.TauGLQuickFocus = false; window.TauGLSpeckSpread = false; window.TauGLIdleNames = false; window.TauGLDiskNameFade = false; window.TauGLTapReveal = false; window.TauGLDragNoHover = false;'

results, failures = {}, []


def record(name, ok, detail=None):
    results.setdefault('checks', []).append({'name': name, 'ok': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + json.dumps(detail)[:600]), flush=True)
    if not ok: failures.append(name)


def timed(name, ok, detail=None):
    """A check bound to the frame rate (a travel's length, the fade's frames): judged on the GPU (--chrome), where the
    frames come on time; in software (SwiftShader) a frame can take longer than its margin: reported, not judged."""
    if CHROME: record(name, ok, detail); return
    results.setdefault('software, not judged', []).append({'name': name, 'ok': bool(ok), 'detail': detail})
    print('SOFTWARE, NOT JUDGED ' + ('(would pass) ' if ok else '(would fail) ') + name, flush=True)


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=root))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f'http://127.0.0.1:{s.server_address[1]}'


def open_page(browser, origin, on, reduced=False, init='', vp=None, phone=False):
    vp = vp or VP
    ctx = browser.new_context(viewport={'width': vp[0], 'height': vp[1]}, device_scale_factor=1, reduced_motion='reduce' if reduced else 'no-preference',
                              **({'is_mobile': True, 'has_touch': True} if phone else {}))
    # Live names as the page has them; the feel options on (default) or off (FEEL_OFF).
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
    taken = page.evaluate(TAKE)
    return taken['p'], taken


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
        near = lambda a, b: all(abs(u - v) <= 1e-9 for u, v in zip(a, b))
        record('wheel %s: the camera at rest equals the option off\'s (within 1e-9)' % name, near(end_on['t'], end_off['t']) and near(end_on['zoom'], end_on['t']), {'on': end_on, 'off': end_off})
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
           not any(c[4] for c in cams[True][0]['cams']) and near(cams[True][1]['t'], cams[False][1]['t']), {'eased frames': sum(c[4] for c in cams[True][0]['cams']), 'on': cams[True][1], 'off': cams[False][1]})
    # Review N1: a ctrl+wheel pinch with a notch-sized step, and a fractional trackpad flick, dispatched as such (Chrome's
    # own ctrl+wheel would zoom the page): no ease, the option off's camera.
    for name, init in (('a ctrl+wheel pinch (deltaY -100, ctrlKey)', "{ deltaY: -100, ctrlKey: true }"), ('a fractional trackpad flick (deltaY -57.5 then -31.25)', None)):
        cams = {}
        for page in (onp, offp):
            page.evaluate(SET, home); page.evaluate(IDLE); page.evaluate(TAKE)
            steps = [init] * 3 if init else ["{ deltaY: -57.5 }", "{ deltaY: -31.25 }"]
            for st in steps:
                page.evaluate(WHEEL_EVENT, st)
                page.wait_for_timeout(40)
            page.evaluate(IDLE)
            cams[page is onp] = (page.evaluate(TAKE), page.evaluate(CAM))
        record('wheel: %s is not eased and ends where the option off does' % name, not any(c[4] for c in cams[True][0]['cams']) and cams[True][1]['t'] == cams[False][1]['t'] and cams[True][1]['t'] != home,
               {'eased frames': sum(c[4] for c in cams[True][0]['cams']), 'on': cams[True][1], 'off': cams[False][1]})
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
    for name, views, zoom in [('a quarter view', .25, 1), ('zoom by 5', 0, 5), ('one view', 1, 1), ('three views', 3, 1), ('a roadmap close-up (zoom by 200, a view off)', 1, 200)]:
        a = onp.evaluate(TRAVEL, [home, views, zoom]); z = offp.evaluate(TRAVEL, [home, views, zoom])
        rows.append({'travel': name, 'on ms': a['ms'], 'planned': a['planned'], 'off ms': z['ms']})
        record('travel %s: ends on the camera asked for (option on and off)' % name, a['end'] and z['end'], [a, z])
        timed('travel %s: takes its planned time (within a frame or two) and no less than the last, shorter one' % name, a['planned'] >= last and a['planned'] - 20 <= a['ms'] <= a['planned'] + 80, a)
        timed('travel %s: 240 ms with the option off' % name, z['planned'] == 240 and z['ms'] <= 240 + 80, z)
        last = a['planned']
    results['travel times'] = rows
    print(json.dumps(rows), flush=True)
    record('travel: the shortest stays at 240 ms, the longest at most 1 s', rows[0]['planned'] == 240 and rows[-1]['planned'] <= 1000 and rows[-1]['planned'] >= 800, rows)
    left, top, w, h = onp.evaluate(BOX)
    # Review S5: a held key's repeat and a modifier alone do not stop a travel; it ends on its target.
    for how in ('repeat', 'modifier'):
        onp.mouse.move(left + w * .4, top + h * .55)
        planned = onp.evaluate(START, [home, 1, 200])
        onp.wait_for_timeout(250)
        if how == 'repeat': onp.evaluate("() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', repeat: true, bubbles: true }))")
        else: onp.keyboard.press('Shift')
        got = onp.evaluate(AFTER); onp.evaluate(IDLE); end = onp.evaluate(CAM)['t']
        record('travel: a %s during a long travel (%d ms) does not stop it; it ends on its target' % ('held Enter\'s repeat' if how == 'repeat' else 'modifier alone (Shift)', planned),
               got['busy'] and abs(end[2] / got['target'][2] - 1) < 1e-9 and abs(end[0] - got['target'][0]) < 1e-6, {'after': got, 'end': end})
    for how in ('wheel', 'key', 'press'):
        for page, opt in ((onp, True), (offp, False)):
            if how != 'wheel' and not opt: continue
            page.mouse.move(left + w * .4, top + h * .55)
            planned = page.evaluate(START, [home, 1, 200])
            page.wait_for_timeout(250 if opt else 80)
            if how == 'wheel': page.mouse.wheel(0, -100)
            elif how == 'key': page.keyboard.press('ArrowRight')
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


# Every frame: the place, the breadcrumbs' text, the address, a gesture under way; history writes counted.
FOCUS_PROBE = """() => { const g = TauExplorer.graph; window.__fr = []; window.__writes = 0;
  if (!window.__fprobe) {
    window.__fprobe = true;
    const replace = history.replaceState.bind(history), push = history.pushState.bind(history);
    history.replaceState = function () { window.__writes++; return replace.apply(null, arguments); };
    history.pushState = function () { window.__writes++; return push.apply(null, arguments); };
    const tick = () => { if (window.__fr) { const f = g.focus(); window.__fr.push([performance.now(), f.level + ':' + f.id, document.getElementById('breadcrumbs').textContent, location.hash, g.gesturing() ? 1 : 0, window.__writes]); } requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  window.__fr = []; window.__writes = 0; }"""
AREA = """() => { const g = TauExplorer.graph, t = g.transform, b = g.chartBox();
  const gs = g.universe.galaxies.map(a => ({ a, x: t.x + a.x * t.k, y: t.y + a.y * t.k })).filter(p => p.x > b.width * .25 && p.x < b.width * .75 && p.y > b.height * .25 && p.y < b.height * .75);
  gs.sort((p, q) => Math.hypot(p.x - b.width / 2, p.y - b.height / 2) - Math.hypot(q.x - b.width / 2, q.y - b.height / 2));
  const best = gs.find(p => (p.a.constellationIds || []).length) || gs[0], c = best && g.universe.byId.get((best.a.constellationIds || [])[0]);
  const at = c ? { x: t.x + c.x * t.k, y: t.y + c.y * t.k } : best;
  return [b.left + at.x, b.top + at.y, best.a.id]; }"""


# The drag's step [dx, dy] (80 of them): the one of eight directions whose path crosses the most places, each for at least
# 6 steps (what lies along one direction changes with the site's data); the first of equals.
DRAG_WAY = """() => { const g = TauExplorer.graph, t = g.transform; let best = null, most = -1;
  for (const [dx, dy] of [[-13, -6], [13, 6], [-13, 6], [13, -6], [-13, 0], [13, 0], [0, -6], [0, 6]]) {
    const runs = [];
    for (let i = 0; i <= 80; i++) { const f = g.focus.call(Object.create(g, { transform: { value: { x: t.x + dx * i, y: t.y + dy * i, k: t.k } } })), id = f.level + ':' + f.id;
      if (runs.length && runs[runs.length - 1][0] === id) runs[runs.length - 1][1]++; else runs.push([id, 1]); }
    const n = runs.filter(r => r[1] >= 6).length;
    if (n > most) { most = n; best = [dx, dy]; } }
  return best; }"""


def focus_run(page, how):
    """One gesture from the overview: 'wheel' (14 notches 100 ms apart into an area and on into a roadmap) or 'drag' (zoomed
    in 4 times about the chart's centre, a drag across the map in 80 moves 16 ms apart, DRAG_WAY); every frame recorded."""
    page.evaluate(FOCUS_PROBE)
    if how == 'wheel':
        x, y, area = page.evaluate(AREA)
        page.mouse.move(x, y)
        page.evaluate(PROBE); page.evaluate(FOCUS_PROBE)
        for i in range(14):
            page.mouse.wheel(0, -100); page.wait_for_timeout(100)
    else:
        page.evaluate("() => { const g = TauExplorer.graph, t = g.overviewTransform(), cx = g.width / 2, cy = g.height / 2; g.zoomHost.call(g.zoom.transform, d3.zoomIdentity.translate(cx - (cx - t.x) * 3, cy - (cy - t.y) * 3).scale(t.k * 3)); }")
        page.evaluate(IDLE)
        left, top, w, h = page.evaluate(BOX)
        dx, dy = page.evaluate(DRAG_WAY)
        x, y = left + w * (.5 - .4 * (dx > 0) + .4 * (dx < 0)), top + h * (.5 - .3 * (dy > 0) + .3 * (dy < 0))
        page.mouse.move(x, y)
        page.evaluate(PROBE); page.evaluate(FOCUS_PROBE)
        page.wait_for_function('window.__fr && window.__fr.length >= 2')  # the place it starts from
        page.mouse.down()
        for i in range(80):
            page.mouse.move(x + dx * (i + 1), y + dy * (i + 1)); page.wait_for_timeout(16)
        page.mouse.up()
    page.evaluate(IDLE); page.wait_for_timeout(1200); page.evaluate(IDLE)
    fr = page.evaluate("() => { const out = window.__fr; window.__fr = null; return out; }")
    return fr, page.evaluate(TAKE)['long']


def focus_report(fr, long):
    changes, last = [], None
    for row in fr:
        if row[1] != last: changes.append(row); last = row[1]
    # For each change of place: how long until the breadcrumbs showed what they show at the end of that place's stretch.
    lags, during = [], 0
    for i, row in enumerate(changes[1:], 1):
        t0 = row[0]; t1 = changes[i + 1][0] if i + 1 < len(changes) else fr[-1][0] + 1
        span = [r for r in fr if t0 <= r[0] < t1]
        crumbs = span[-1][2]
        first = next((r for r in span if r[2] == crumbs), None)
        if first is not None and crumbs != changes[i - 1][2]:
            lags.append(round(first[0] - t0)); during += first[4]
    moving_writes, prev = 0, fr[0][3]
    for r in fr:
        if r[3] != prev and r[4]: moving_writes += 1
        prev = r[3]
    gesture = [r[0] for r in fr if r[4]]
    return {'places': [c[1] for c in changes], 'crumb lags ms': lags, 'crumbs changed while moving': during, 'address changes while moving': moving_writes, 'writes': fr[-1][5],
            'end': {'hash': fr[-1][3], 'crumbs': fr[-1][2]}, 'gesture ms': round(gesture[-1] - gesture[0]) if gesture else 0, 'long': long}


def check_focus(b, origin):
    pages = {on: open_page(b, origin, on) for on in (True, False)}
    for how in ('wheel', 'drag'):
        report = {}
        for on, (ctx, page, errs) in pages.items():
            report[on] = focus_report(*focus_run(page, how))
        results['focus ' + how] = report
        print(how, json.dumps(report), flush=True)
        on, off = report[True], report[False]
        record('focus %s: the camera crossed at least one place' % how, len(on['places']) >= 2, on['places'])
        record('focus %s: the same address and breadcrumbs at the end with the option on and off' % how, on['places'][-1] == off['places'][-1] and on['end'] == off['end'], [on['end'], off['end'], on['places'], off['places']])
        record('focus %s (on): the breadcrumbs follow each change of place within 250 ms' % how, on['crumb lags ms'] and max(on['crumb lags ms']) <= 250, on['crumb lags ms'])
        timed('focus %s (on): the breadcrumbs change while the camera moves' % how, on['crumbs changed while moving'] >= 1, on)
        record('focus %s (on): the address is written at most once a second while the camera moves' % how, on['address changes while moving'] <= on['gesture ms'] / 1000, on)
        record('focus %s: no long task' % how, not on['long'] and not off['long'], [on['long'], off['long']])
    errs = pages[True][2] + pages[False][2]
    for ctx, page, e in pages.values(): ctx.close()
    record('focus: no page errors', not errs, errs)


# The picture after one direct frame: mean of each channel over the canvas, a coarse 64 by 40 grid of means (to tell
# the pictures apart), the frame's draws and time.
READ = """() => { const g = TauExplorer.graph, gl = g.gl; const t0 = performance.now(); g.render(); const ms = performance.now() - t0;
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const sum = [0, 0, 0], grid = new Float64Array(64 * 40);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, l = px[i] + px[i + 1] + px[i + 2]; sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2]; grid[Math.floor(y * 40 / h) * 64 + Math.floor(x * 64 / w)] += l; }
  return { mean: sum.map(v => v / (w * h)), grid: Array.from(grid), draws: g.draws, ms }; }"""
SPOTS = """(which) => { const g = TauExplorer.graph, o = g.overviewTransform(), cx = g.width / 2, cy = g.height / 2;
  if (which === 'disk') { g.setDisk('open', false); g.zoomHost.call(g.zoom.transform, g.diskTransform()); return; }
  if (g.diskState === 'open') g.setDisk('closed', false);
  if (which === 'overview') { g.zoomHost.call(g.zoom.transform, o); return; }
  const f = which === 'area' ? 3 : 40, roads = (g.universe.constellations || []).filter(c => (g.landedCounts.get(c.id) || 0) > 3);
  const at = which === 'area' ? { x: (cx - o.x) / o.k, y: (cy - o.y) / o.k } : roads[0] || g.universe.constellations[0], k = o.k * f;
  g.zoomHost.call(g.zoom.transform, d3.zoomIdentity.translate(cx - at.x * k, cy - at.y * k).scale(k)); }"""


def check_specks(b, origin):
    pages = {on: open_page(b, origin, on) for on in (True, False)}
    record('specks: the option is on by default and off with the switch', pages[True][1].evaluate('TauExplorer.graph.speckSpread') is True and pages[False][1].evaluate('TauExplorer.graph.speckSpread') is False)
    rows = []
    for spot in ('overview', 'area', 'roadmap', 'disk'):
        got = {}
        for on, (ctx, page, errs) in pages.items():
            page.evaluate(SPOTS, spot); page.evaluate(IDLE)
            reads = [page.evaluate(READ) for _ in range(5)]
            got[on] = dict(reads[-1], ms=sorted(r['ms'] for r in reads)[2])
        a, z = got[True], got[False]
        light = sum(a['mean']) / max(1e-9, sum(z['mean']))
        diff = sum(abs(p - q) for p, q in zip(a['grid'], z['grid'])) / max(1e-9, sum(z['grid']))
        rows.append({'spot': spot, 'light on/off': round(light, 4), 'grid difference': round(diff, 4), 'draws': [a['draws'], z['draws']], 'frame ms': [round(a['ms'], 2), round(z['ms'], 2)]})
        record('specks %s: the light within 3%% of the option off\'s' % spot, abs(light - 1) <= .03, rows[-1])
        record('specks %s: the spread is drawn (the pictures differ) with the same draws' % spot, diff > 0 and a['draws'] == z['draws'], rows[-1])
    results['specks'] = rows
    print(json.dumps(rows), flush=True)
    errs = pages[True][2] + pages[False][2]
    for ctx, page, e in pages.values(): ctx.close()
    record('specks: no page errors', not errs, errs)


# Every frame from now: [ms, fading, the disk names' group count, the fade's opacity, disk animating, map frames, top frames].
FADE_PROBE = """() => { const g = TauExplorer.graph; window.__fade = [];
  if (!window.__fadeProbe) {
    window.__fadeProbe = true;
    const tick = () => { if (window.__fade) { const now = performance.now(); window.__fade.push([now, g.nameFadeAt != null ? 1 : 0, g.programs.names.groups.disk.count, TauGLDisk.nameFade(g.nameFadeAt, now), g.diskAnimating ? 1 : 0, g.frames, g.topFrames || 0]); } requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  g.setDisk('closed', false); g.zoomHost.call(g.zoom.transform, g.diskTransform()); }"""
QUIET = """async () => { const g = TauExplorer.graph, a = [g.frames, g.topFrames || 0];
  await new Promise(r => setTimeout(r, 600)); return { before: a, after: [g.frames, g.topFrames || 0], pending: g.loop.pending, dirty: g.loop.dirty }; }"""
NAMES = "() => TauExplorer.graph.labelBoxes().map(b => b.id + '@' + Math.round(b.x) + ',' + Math.round(b.y)).sort()"


def check_fade(b, origin):
    pages = {name: open_page(b, origin, on, reduced=reduced) for name, on, reduced in (('on', True, False), ('off', False, False), ('reduced', True, True))}
    record('fade: the option is on by default and off with the switch', pages['on'][1].evaluate('TauExplorer.graph.diskNameFade') is True and pages['off'][1].evaluate('TauExplorer.graph.diskNameFade') is False)
    got, names = {}, {}
    for name, (ctx, page, errs) in pages.items():
        page.evaluate(FADE_PROBE); page.evaluate(IDLE)
        page.evaluate("() => { window.__fade = []; TauExplorer.graph.setDisk('open'); }")
        page.wait_for_timeout(1200); page.evaluate(IDLE)
        got[name] = {'frames': page.evaluate("() => { const f = window.__fade; window.__fade = null; return f; }"), 'quiet': page.evaluate(QUIET)}
        names[name] = page.evaluate(NAMES)
    on = got['on']['frames']
    fading = [f for f in on if f[1]]
    if fading:
        first = on.index(fading[0]); after = next((f for f in on[first:] if not f[1]), None)
        alphas = [round(f[3], 3) for f in fading]
        ms = (after[0] - fading[0][0]) if after else None
        row = {'fade frames': len(fading), 'alphas': alphas, 'ms': ms and round(ms), 'first': fading[0], 'group counts': sorted(set(f[2] for f in fading))}
        print(json.dumps(row), flush=True); results['fade'] = row
        record('fade on: the names fade in after the opening ends (none while it runs)', not fading[0][4] and all(not f[1] for f in on[:first] if f[4]), row)
        timed('fade on: the first frame of the fade is near 0', alphas[0] < .25, row)  # (a software frame can take most of the 180 ms)
        timed('fade on: the opacity rises frame by frame to 1 (several steps between)', all(q >= p for p, q in zip(alphas, alphas[1:])) and len([a for a in alphas if 0 < a < 1]) >= 3, row)
        record('fade on: the disk names are their own group while fading', all(f[2] > 0 for f in fading[1:]), row)
        timed('fade on: it lasts about 180 ms (150-320 ms of frames)', ms is not None and 150 <= ms <= 320, row)
        record('fade on: after it the group is empty (the names back among the others)', on[-1][2] == 0 and not on[-1][1], on[-3:])
    else:
        record('fade on: the names fade in after the opening ends', False, on[-5:])
    for name in ('on', 'off', 'reduced'):
        q = got[name]['quiet']
        record('fade %s: the frames stop once the disk is open (no frame in 600 ms, none asked for)' % name, q['before'] == q['after'] and not q['pending'] and not q['dirty'], q)
    for name in ('off', 'reduced'):
        fr = got[name]['frames']
        record('fade %s: no fade, the group never used' % name, not any(f[1] or f[2] for f in fr), fr[-3:])
    record('fade: the names at rest are the option off\'s', names['on'] == names['off'] and len(names['on']) > 10, {'on': len(names['on']), 'off': len(names['off']), 'diff': sorted(set(names['on']) ^ set(names['off']))[:10]})
    errs = sum((e for _, _, e in pages.values()), [])
    for ctx, page, e in pages.values(): ctx.close()
    record('fade: no page errors', not errs, errs)


# A roadmap drawn low on the map (its point between 70% and 88% of the box's height, clear of the sides), and picked
# there: [client x, client y, id], or null.
LOW = """() => { const g = TauExplorer.graph, b = g.chartBox();
  const cs = (g.universe.constellations || []).map(c => ({ c, p: g.screenOf(c.id) })).filter(o => o.p && o.p.y > b.height * .7 && o.p.y < b.height * .88 && o.p.x > b.width * .15 && o.p.x < b.width * .85);
  for (const o of cs) { const hit = g.pick(o.p.x, o.p.y); if (hit && hit.id === o.c.id) return [b.left + o.p.x, b.top + o.p.y, o.c.id]; }
  return null; }"""
# After a tap on id: the camera, whether it was revealed, the item's client y against the box and the panel.
WHERE = """(id) => { const g = TauExplorer.graph, t = g.transform, b = g.container.getBoundingClientRect(), p = document.querySelector('.inspector'), r = p && !p.hidden ? p.getBoundingClientRect() : null;
  const n = g.universe.byId.get(id), fit = g.boxFit();
  return { t: [t.x, t.y, t.k], y: b.top + fit.y + (n.y * t.k + t.y) * fit.fit, box: [b.top, b.bottom], panel: r && [r.left, r.top, r.right, r.bottom], selected: g.selectedId, revealed: g.revealed }; }"""


def check_reveal(b, origin):
    for label, vp, phone, busy in (('phone', (390, 844), True, False), ('phone, a busy page', (390, 844), True, True), ('desktop', (1280, 800), False, False)):
        pages = {on: open_page(b, origin, on, vp=vp, phone=phone) for on in (True, False)}
        if label == 'phone':
            record('reveal: the option is on by default and off with the switch', pages[True][1].evaluate('TauExplorer.graph.tapReveal') is True and pages[False][1].evaluate('TauExplorer.graph.tapReveal') is False)
        rows = {}
        for on, (ctx, page, errs) in pages.items():
            page.evaluate(IDLE)
            low = page.evaluate(LOW)
            if not low:
                rows[on] = None; continue
            before = page.evaluate(CAM)['t']
            page.evaluate('() => { const g = TauExplorer.graph, own = g.travel; window.__travels = 0; g.travel = function () { window.__travels++; return own.apply(this, arguments); }; }')
            if busy: page.evaluate("() => window.addEventListener('click', () => { const end = performance.now() + 1200; while (performance.now() < end); }, { once: true })")
            if phone: page.touchscreen.tap(low[0], low[1])
            else: page.mouse.click(low[0], low[1])
            page.wait_for_timeout(150); page.evaluate(IDLE); page.wait_for_timeout(100)
            rows[on] = dict(page.evaluate(WHERE, low[2]), id=low[2], tapped=low[:2], before=before, travels=page.evaluate('window.__travels'))
        print(json.dumps({label: rows}), flush=True); results.setdefault('reveal', {})[label] = rows
        a, z = rows[True], rows[False]
        if not (a and z):
            record('reveal %s: a roadmap found low on the map on both pages' % label, False, rows); continue
        record('reveal %s: the tap selected it on both pages' % label, a['selected'] == a['id'] and z['selected'] == z['id'], rows)
        if phone:
            edge_on = min(a['box'][1], a['panel'][1]) if a['panel'] else a['box'][1]
            edge_off = min(z['box'][1], z['panel'][1]) if z['panel'] else z['box'][1]
            record('reveal %s (option off): the camera stays and the item is hidden by the sheet (the scene this is for)' % label, z['t'] == z['before'] and z['y'] > edge_off - 24 and not z['revealed'], z)
            record('reveal %s (on): the camera panned, no zoom, and the item is above the sheet by more than 24 px, inside the box' % label, a['revealed'] and a['t'][2] == a['before'][2] and a['t'][0] == a['before'][0] and a['t'][1] < a['before'][1]
                   and a['box'][0] < a['y'] <= edge_on - 24, a)
            record('reveal %s: the tap moves the map once with the option on, never with it off' % label, a['travels'] == 1 and z['travels'] == 0, rows)
        else:
            record('reveal desktop: no pan with the option on or off (the panel beside the map)', a['t'] == a['before'] and z['t'] == z['before'] and not a['revealed'], rows)
        errs = pages[True][2] + pages[False][2]
        for ctx, page, e in pages.values(): ctx.close()
        record('reveal %s: no page errors' % label, not errs, errs)


# Drag, no hover: a roadmap in the middle of the box that picks as itself, and an empty spot left of it from which a
# straight jump of the pointer lands on it: [roadmap x, y, id, empty x, y] in client pixels, or null.
DRAG_SPOT = """() => { const g = TauExplorer.graph, b = g.chartBox();
  for (const c of g.universe.constellations || []) { const p = g.screenOf(c.id); if (!p || p.x < b.width * .4 || p.x > b.width * .8 || p.y < b.height * .25 || p.y > b.height * .75) continue;
    const hit = g.pick(p.x, p.y); if (!hit || hit.id !== c.id) continue;
    for (let d = 60; d < b.width * .35; d += 7) { const ex = p.x - d; if (g.pick(ex, p.y) == null && g.pick(ex - 4, p.y) == null && g.pick(ex + 4, p.y) == null) return [b.left + p.x, b.top + p.y, c.id, b.left + ex, b.top + p.y]; } }
  return null; }"""
HOVER_STATE = """() => { const g = TauExplorer.graph, u = g.hover.under, lit = window.__lit || []; window.__lit = [];
  return { hovered: g.hoveredId, under: u ? u.id : null, cursor: g.canvas.style.cursor || '', selected: g.selectedId, lit: [...new Set(lit)] }; }"""
# Every hover the page applies, between two reads (a flash lasts a frame, shorter than a read's round trip).
LIT_LOG = """() => { const g = TauExplorer.graph; if (g.__litLog) return; g.__litLog = true; const own = g.applyHover;
  g.applyHover = function (w) { own.call(this, w); const u = this.hover.under; if (this.hoveredId || u || this.canvas.style.cursor) (window.__lit = window.__lit || []).push(this.hoveredId || (u && u.id) || 'cursor'); }; }"""


def check_drag(b, origin):
    pages = {on: open_page(b, origin, on) for on in (True, False)}
    record('drag: the option is on by default and off with the switch', pages[True][1].evaluate('TauExplorer.graph.dragNoHover') is True and pages[False][1].evaluate('TauExplorer.graph.dragNoHover') is False)
    rows = {}
    for on, (ctx, page, errs) in pages.items():
        page.evaluate(IDLE)
        spot = page.evaluate(DRAG_SPOT)
        if not spot: rows[on] = None; continue
        rx, ry, rid, ex, ey = spot; row = {'id': rid}
        home = page.evaluate(CAM)['t']; page.evaluate(LIT_LOG)
        # (1) Press on the empty spot, one quick jump of the pointer onto the roadmap (picked against the frame drawn
        # before d3-zoom moves the camera for it: the roadmap is what the pointer passes), then steps on: the states seen.
        page.mouse.move(ex, ey); page.evaluate(IDLE); page.evaluate(HOVER_STATE); page.mouse.down()
        seen = []
        page.mouse.move(rx, ry); seen.append(page.evaluate(HOVER_STATE))
        for i in range(1, 6):
            page.mouse.move(rx + 8 * i, ry); seen.append(page.evaluate(HOVER_STATE))
            page.wait_for_timeout(20); seen.append(page.evaluate(HOVER_STATE))
        page.mouse.up(); page.wait_for_timeout(60); page.evaluate(IDLE)
        row['jump'] = seen; row['jump_after'] = page.evaluate(HOVER_STATE)
        # (2) Press on the roadmap, a drag of 5 steps (the map moves with the pointer, the roadmap stays under it), release
        # with no move after: the hover during and after.
        page.evaluate(SET, home); page.evaluate(IDLE)
        page.mouse.move(rx, ry); page.evaluate(IDLE); row['rest'] = page.evaluate(HOVER_STATE)
        page.mouse.down(); row['pressed'] = page.evaluate(HOVER_STATE); page.evaluate(HOVER_STATE)
        during = []
        for i in range(1, 6):
            page.mouse.move(rx + 9 * i, ry + 3 * i); page.wait_for_timeout(20); during.append(page.evaluate(HOVER_STATE))
        page.mouse.up(); row['during'] = during; row['released'] = page.evaluate(HOVER_STATE)
        page.wait_for_timeout(60); page.evaluate(IDLE); row['after'] = page.evaluate(HOVER_STATE)
        # (3) Press and release on the roadmap (a click): it is selected, its hover kept.
        page.evaluate(SET, home); page.evaluate(IDLE)
        page.mouse.move(rx, ry); page.evaluate(IDLE); page.mouse.down(); row['click_pressed'] = page.evaluate(HOVER_STATE)
        page.mouse.up(); page.wait_for_timeout(150); page.evaluate(IDLE); row['click'] = page.evaluate(HOVER_STATE)
        # (4) Press on the roadmap, then moves past the click distance with no button and no release (a lost release;
        # d3-zoom pans on, the roadmap stays under the pointer): held let go, the roadmap hovered (held, the moves would
        # count as a drag and clear it).
        page.evaluate(SET, home); page.evaluate(IDLE)
        cdp = ctx.new_cdp_session(page)
        d = lambda **k: cdp.send('Input.dispatchMouseEvent', k)
        d(type='mouseMoved', x=rx, y=ry, buttons=0, button='none'); page.evaluate(IDLE)
        d(type='mousePressed', x=rx, y=ry, button='left', buttons=1, clickCount=1)
        for i in range(1, 4): d(type='mouseMoved', x=rx + 8 * i, y=ry, buttons=0, button='none'); page.wait_for_timeout(40)
        page.evaluate(IDLE); row['lost_held'] = page.evaluate('TauExplorer.graph.held'); row['lost'] = page.evaluate(HOVER_STATE)
        d(type='mouseReleased', x=rx + 24, y=ry, button='left', buttons=0, clickCount=1); page.wait_for_timeout(60)
        cdp.detach()
        # (5) Press and release on the roadmap with a covering element put over it before the release (an overlay):
        # the release clears the hover.
        page.evaluate(SET, home); page.evaluate(IDLE)
        page.mouse.move(rx, ry); page.evaluate(IDLE); page.mouse.down()
        page.evaluate('''([x, y]) => { const o = document.createElement('div'); o.id = '__cover'; Object.assign(o.style, { position: 'fixed', left: (x - 30) + 'px', top: (y - 30) + 'px', width: '60px', height: '60px', zIndex: 99999 }); document.body.appendChild(o); }''', [rx, ry])
        page.mouse.up(); page.wait_for_timeout(60); page.evaluate(IDLE); row['overlay'] = page.evaluate(HOVER_STATE)
        page.evaluate("() => document.getElementById('__cover').remove()")
        rows[on] = row
    print(json.dumps({'drag': rows}), flush=True); results['drag'] = rows
    a, z = rows[True], rows[False]
    if not (a and z):
        record('drag: a roadmap and an empty spot found on both pages', False, rows)
    else:
        lit = lambda st: st['hovered'] or st['under'] or st['cursor'] or st['lit']
        record('drag (on): a quick jump of the held pointer over a roadmap lights nothing during the drag', not any(lit(st) for st in a['jump']), a['jump'])
        record('drag (off, as before): the same jump lights what the pointer passes (the reported flash)', any(lit(st) for st in z['jump']), z['jump'])
        record('drag (on): a press on the roadmap keeps its hover until the drag, none during it', a['rest']['hovered'] == a['id'] and a['pressed']['hovered'] == a['id'] and not any(lit(st) for st in a['during']), a)
        record('drag (on): the release picks at once, the roadmap under the resting pointer hovered again', a['released']['hovered'] == a['id'] and a['released']['under'] == a['id'] and a['after']['hovered'] == a['id'], a)
        record('drag (off, as before): the roadmap hovered during and after the drag', all(st['hovered'] == z['id'] for st in z['during']) and z['after']['hovered'] == z['id'], z)
        record('drag (on): a lost release (moves with no button) lets the press go, the roadmap under the pointer hovered', a['lost_held'] is None and a['lost']['hovered'] == a['id'], {'held': a['lost_held'], 'state': a['lost']})
        record('drag (on): a release over an overlay on the roadmap clears its hover', not a['overlay']['hovered'] and not a['overlay']['under'], a['overlay'])
        record('drag: press and release on the roadmap selects it, its hover kept, with the option on and off',
               all(r['click']['selected'] == r['id'] and r['click_pressed']['hovered'] == r['id'] and r['click']['hovered'] == r['id'] for r in (a, z)), {'on': a['click'], 'off': z['click']})
    errs = pages[True][2] + pages[False][2]
    for ctx, page, e in pages.values(): ctx.close()
    record('drag: no page errors', not errs, errs)


# Idle names (idleNames): the disk opened at its own camera; with the option on its items' names are measured in idle time
# after the opening (every item, in a few slices), with it off none are; the names drawn at rest are the same.
IDLE_STATE = "() => { const g = TauExplorer.graph, d = g.scene && g.scene.disk; return { n: d ? d.n : 0, done: g.idleNamesDone, all: !!d && g.idleNamesFor === d, stats: g.idleNamesStats || null }; }"


def check_idle(b, origin):
    pages = {name: open_page(b, origin, on) for name, on in (('on', True), ('off', False))}
    record('idle: the option is on by default and off with the switch', pages['on'][1].evaluate('TauExplorer.graph.idleNames') is True and pages['off'][1].evaluate('TauExplorer.graph.idleNames') is False)
    got, names = {}, {}
    for name, (ctx, page, errs) in pages.items():
        page.evaluate("() => { const g = TauExplorer.graph; g.zoomHost.call(g.zoom.transform, g.diskTransform()); g.setDisk('open'); }")
        page.wait_for_function("() => { const g = TauExplorer.graph, d = g.scene.disk; return !g.diskAnimating && (!g.idleNames || g.idleNamesFor === d); }", timeout=30000)
        page.wait_for_timeout(300); page.evaluate(IDLE)
        got[name] = page.evaluate(IDLE_STATE); names[name] = page.evaluate(NAMES)
    on, off = got['on'], got['off']
    print(json.dumps({'idle': got}), flush=True); results['idle'] = got
    record('idle on: every item of the open disk measured in idle time after the opening', on['all'] and on['done'] == on['n'] > 0 and on['stats'] and on['stats']['items'] == on['n'], on)
    record('idle off: none measured in idle time', not off['all'] and not off['done'] and off['stats'] is None, off)
    record('idle: the names at rest are the option off\'s', names['on'] == names['off'] and len(names['on']) > 10, {'on': len(names['on']), 'off': len(names['off'])})
    errs = [e for _, _, es in pages.values() for e in es]
    for ctx, page, e in pages.values(): ctx.close()
    record('idle: no page errors', not errs, errs)


def main():
    server, origin = serve(SITE)
    with sync_playwright() as p:
        b = p.chromium.launch(args=BASE + (GL_GPU if CHROME else GL_SW), **({'executable_path': CHROME} if CHROME else {}))
        if 'wheel' in ONLY: check_wheel(b, origin)
        if 'travel' in ONLY: check_travel(b, origin)
        if 'focus' in ONLY: check_focus(b, origin)
        if 'specks' in ONLY: check_specks(b, origin)
        if 'fade' in ONLY: check_fade(b, origin)
        if 'idle' in ONLY: check_idle(b, origin)
        if 'reveal' in ONLY: check_reveal(b, origin)
        if 'drag' in ONLY: check_drag(b, origin)
        b.close()
    server.shutdown()
    if REPORT:
        with open(REPORT, 'w') as f: json.dump(results, f, indent=1)
    print('all: %d pass, %d fail' % (len(results.get('checks', [])) - len(failures), len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
