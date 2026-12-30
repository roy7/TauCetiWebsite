#!/usr/bin/env python3
"""Browser checks for the GL renderer, chosen with #renderer=gl:

- screenshots at fixed cameras against the SVG renderer of the same page with every layer GL does not draw yet hidden
  (the overview, two sector zooms, one of them with its area highlighted, a deep zoom at zone 8-10 and scale 900, the
  same across the angle's ±π cut, a field star close up, the inside of an area at scale 3 where only its tint shows,
  the near dust alone at scale 0.75, a phone held sideways whose chart is under 160 px, the overview at a device pixel
  ratio of 1.25), with a control for every layer drawn that must fail (that layer hidden on the SVG side: dust, near
  dust, the outline, the rules, the rings, the field's stars, the tints; and the GL camera moved by 3 px);
- the sun and the landed clouds against the SVG's (the overview, a cloud whole and close up, the sun whole,
  small, at its limb at scale 900, its granules at 25), each with a control that must
  fail; the light of the landed clouds and of the far dust against the SVG's; no frame while idle with either in view;
- export through a hidden SVG graph: the SVG renderer's file for the same state, element by element but for the
  declared differences, well-formed, nothing left behind (nodes, listeners), the Download button's file; print:
  beforeprint builds the graph, print shows it and hides the canvas, afterprint removes everything;
- the outline of a wedge wider than π (a test-only universe in a GL graph of its own), every piece of it drawn;
- the camera after the same gestures on both renderers (wheel, drag, zoom buttons, a roadmap opened, fit, a resize, an
  address change), and the same focus;
- no frame drawn while nothing changes;
- the fallback to the SVG renderer without WebGL2, when the GL renderer fails part-way through its constructor (a
  clean box), with forced colours at start-up and turned on at run time (waiting for a drag to end), and after a context
  lost for good, keeping the state captureState() hands over (camera, selection, references, disk, landed counts, open
  pull requests) and the progress given; no fallback when the context comes back in time, several times in a row;
- the canvas on whole device pixels at pixel ratios 1, 1.25, 1.5, 1.75 and 2 and after a resize to an odd size: its box
  in device pixels is whole and its drawing buffer's size, and a pattern of one-device-pixel lines drawn into the
  buffer comes out of the browser's screenshot unblurred (control: the alignment switched off blurs it at 1.25, 1.5
  and 1.75);
- a camera travel stopped before its first step leaves no input held off;
- a device pixel ratio changed at run time (DevTools' device metrics) sizes the canvas again (where the browser fires
  no media query change for an emulated ratio, as headless Chromium does, at the next resize);
- #renderer=gl kept in the address through navigation;
- no console errors through a short session.

Usage: validate_gl_browser.py [PAGE_URL] [--shots DIR] [--only PART] [--no-stop] [--gpu [--chrome PATH]]   (default
page: index.html beside atlas/, as the other suites). --shots DIR keeps each camera's svg, gl and diff images there (PNG).
--only runs one part: screenshots, clouds, pixels, export, shapes, camera, fallback or session. --no-stop reports
every failed check and goes on (for measuring).
--fixed-settle: every settle a fixed wait, as before the quiet settles (for comparing).
--smoke: a part ends after its first camera's checks (SMOKE_UNTIL);
recorded SVG references are played where they answer, never recorded.
--svg-refs auto|record|use|off (default auto): recorded SVG references (svg_tape.py). Each part's conversation with its
SVG pages is kept on disk (ATLAS_SVG_REFS, else tmp/svg-refs) under a key of the SVG page without its GL scripts, the
browser, its flags and the drawing mode; a later run plays it back instead of opening the SVG pages, call by call, and
runs the part live (recording it again) at the first call that differs from the record or if a file the SVG page
loaded changed. auto: play back where a record is, else run live and record; record: always live, recording; use:
play back where a record is, else live without recording; off: always live. The timing parts are always live.
--svg-refs-check N: N of the parts played back (chosen at random) run again live afterwards; the check fails if any
check's outcome differs or a compared number differs from the played-back one by more than that check's own limit. --gpu draws both pages
on the machine's GPU (ANGLE over its GL driver) instead of SwiftShader, in the Chrome at --chrome PATH (or $GL_CHROME;
else Playwright's own); the thresholds are those measured in software, so this is for looking, not for passing.
Needs a WebGL2 context: headless Chromium gives one through SwiftShader (--enable-unsafe-swiftshader)."""
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from io import BytesIO
from playwright.sync_api import sync_playwright, Page

# ----- timing (always on, cheap) -----------------------------------------------------------------------------------------
# Where the suite's time goes, per part and per check: page loads (open_page whole: the context, goto, the app and
# its lazy data, the first settle), waits (fixed timeouts,
# settle), screenshots, evaluate (page scripts, frames waited for in them), comparison (numpy) and the rest. Each moment
# counts once, for the innermost of these it is in. Printed at the end ("timing") and kept in numbers['timing'].
import time as _time
# The parts of links, the link card and open pull requests' stars (run_gl_parts.py PARTS_LINKS): their GL pages keep
# the links.
LINK_PARTS = ('linkmeasure', 'links', 'picking-links', 'card', 'stops-links', 'liveclock', 'fboidentity', 'live', 'livetiming', 'picking-live')
PROFILE = {'stack': [], 'part': 'start', 'parts': {}, 'checks': [], 'since': {}, 'last': None}


def _charge(kind, seconds):
    for bucket in (PROFILE['parts'].setdefault(PROFILE['part'], {}), PROFILE['since']):
        bucket[kind] = bucket.get(kind, 0.) + seconds


def timed(kind):
    def wrap(fn):
        def inner(*a, **k):
            now = _time.perf_counter(); stack = PROFILE['stack']
            if any(entry[0] == 'load' for entry in stack):  # a page load takes everything inside it
                return fn(*a, **k)
            if stack:
                _charge(stack[-1][0], now - stack[-1][1])
            stack.append([kind, now])
            try:
                return fn(*a, **k)
            finally:
                end = _time.perf_counter(); _charge(kind, end - stack.pop()[1])
                if end - now > 2 and kind in ('evaluate', 'wait'):  # the slow calls, with what they ran and where
                    where = a[0].url.split('#')[-1][:40] if a and hasattr(a[0], 'url') else ''
                    PROFILE.setdefault('slow calls', []).append({'part': PROFILE['part'], 'kind': kind, 's': round(end - now, 2), 'page': where,
                                                                 'what': str(a[1] if len(a) > 1 else '')[:100]})
                if stack:
                    stack[-1][1] = end
        return inner
    return wrap


for _name, _kind in (('goto', 'load'), ('wait_for_function', 'load'), ('wait_for_timeout', 'wait'), ('screenshot', 'shot'), ('evaluate', 'evaluate')):
    setattr(Page, _name, timed(_kind)(getattr(Page, _name)))


def profile_mark(part=None):
    """Closes the time since the last mark (a check or a part's start), charging what no kind took to 'other'."""
    now = _time.perf_counter()
    if PROFILE['last'] is not None:
        spent = now - PROFILE['last']
        rest = spent - sum(PROFILE['since'].values())
        if rest > 0:
            _charge('other', rest)
        PROFILE['done'] = spent
    PROFILE['last'] = now
    if part:
        PROFILE['part'] = part; PROFILE['since'] = {}


def profile_summary():
    parts = {name: {**{k: round(v, 1) for k, v in kinds.items()}, 'wall': round(sum(kinds.values()), 1)} for name, kinds in PROFILE['parts'].items()}
    slow = sorted(PROFILE['checks'], key=lambda c: -c['s'])[:25]
    calls = sorted(PROFILE.get('slow calls', []), key=lambda c: -c['s'])
    return {'parts': parts, 'slowest checks': slow, 'checks timed': len(PROFILE['checks']), 'slow calls (over 2 s)': len(calls),
            'slow calls, seconds': round(sum(c['s'] for c in calls), 1), 'slowest calls': calls[:40]}

REPO = Path(__file__).resolve().parents[1]
args = sys.argv[1:]
shots = Path(args[args.index('--shots') + 1]) if '--shots' in args else None
only = args[args.index('--only') + 1] if '--only' in args else None
no_stop = '--no-stop' in args
FIXED_SETTLE = '--fixed-settle' in args  # every settle a fixed wait, as before the quiet settles (for comparing)
positional = [a for i, a in enumerate(args) if not a.startswith('--') and (i == 0 or args[i - 1] not in ('--shots', '--only', '--chrome', '--svg-refs', '--svg-refs-check'))]
SVG_REFS = args[args.index('--svg-refs') + 1] if '--svg-refs' in args else 'auto'
if SVG_REFS not in ('auto', 'record', 'use', 'off'):
    sys.exit('--svg-refs takes auto, record, use or off')
SVG_REFS_CHECK = int(args[args.index('--svg-refs-check') + 1]) if '--svg-refs-check' in args else 0
# --smoke (run_gl_parts.py --smoke; not a gate): a part ends after the check whose name starts with
# its marker here (its first camera's picture or picks); recorded SVG references are played, never recorded.
SMOKE = '--smoke' in args
SMOKE_UNTIL = {'screenshots': 'Screenshot Overview within', 'clouds': 'Screenshot Landed overview with the sun within',
               'marks-core': 'Screenshot Marks overview within', 'highlight': 'Screenshot Highlight roadmap at the overview within',
               'namepix': 'Namepix overview ratio 1', 'names-place': 'Names overview ratio 1', 'picking': 'Picking overview: screenOf',
               'stops': 'Stops at the overview', 'links': 'Links overview heads', 'picking-links': 'Picking links overview',
               'card': 'Card roadmap link', 'live': 'Screenshot Live ratio 1, overview, twinkle a', 'picking-live': 'Picking live roadmap framed: tooltipOf',
               'disk': 'Disk smoke done'}


# GL pages' pictures read from the canvas (readback) instead of taken as screenshots, in the parts where the two were
# shown bit-equal on GPU and in software (READBACK_PARTS). --no-readback: screenshots
# everywhere; --readback-proof: screenshots, each compared with the canvas read back at once (numbers['readback proof']).
READBACK_ON = '--no-readback' not in args
READBACK_PROOF = '--readback-proof' in args
# Proven bit-equal (GPU and SwiftShader, --readback-proof, every shot): highlight 32/32, marks-core 26/26. links
# 48 of 52: at ratio 2 and on the phone the canvas has a row more than the screenshot's box (760 vs 758, 89 vs 88 rows).
# Switched on for highlight and marks-core it gave the same outcomes and pictures but no time back (software, jobs 4:
# their shots' 45 s became 56 s more of evaluate: the frame drawn again, read and sent as base64; GPU shots were ~2 s
# a part anyway), so no part reads back for now: screenshots everywhere, the proof mode kept for a later try.
READBACK_PARTS = set()


class SmokeDone(Exception):
    """--smoke: the part's marker check is done."""
gpu = '--gpu' in args
chrome = args[args.index('--chrome') + 1] if '--chrome' in args else __import__('os').environ.get('GL_CHROME')
url = (positional[0] if positional else (REPO / 'index.html').as_uri()).split('#')[0]
checks, errors, numbers, failed = [], [], {}, []
outcomes = []  # (check, passed) in order: the stale check of the recorded SVG references compares them
LAUNCH = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']
if gpu:
    LAUNCH = ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu']

# Pass thresholds for a screenshot against the SVG renderer, over the chart's box: the largest mean absolute difference
# of a channel (of 255) and the share of pixels whose largest channel difference is over 24, 12 or 8. Antialiasing
# differs along every edge: the shaders' coverage is exact in area, while the SVG renderer's (Skia's software
# rasteriser, here) comes in quarter steps and leaves out faint edge pixels, so its specks of dust carry about 12% less
# light (median, in this headless Chromium) and differ pixel by pixel. Cameras where dust shows allow that (the phone's
# chart, all dust, shows it most); cameras with only the guides and an area's outline are held much tighter, as a
# missing 1 px line changes few pixels; the faint layers (a distance ring at 10% opacity differs from the background by
# at most 21, a tint at 1.4% by 2 or 3) are held by the share over 8 or 12 or by the mean, and the near dust alone (a
# speck of .9 px at a third of its opacity, a few levels) by the mean over 8 by 8 blocks (block8), as its specks'
# antialiasing differs pixel by pixel as much as the specks are bright. Every layer drawn has a
# control that must fail: it is hidden on the SVG side at a camera where it shows (or the camera is 3 px off).
DUSTY = {'mean': 3., 'share24': .02}
# The deep cameras (zone 10 and the ±π cut, scale 900): the SVG page's sector rule lies .4-.56 px off the exact line
# there (merge data, 2026-12-17: per column, GL's line within .013 px of the camera's exact geometry, the SVG's .38-.56
# px off, as Skia's float device coordinates at 4-6 million px allow), so every pixel along it differs by 15-21 levels
# (share12 .00057 and .0018; were 1e-6 and 0 with the rules the earlier data put there). share12 per camera, at about
# 1.2-1.4 times that, each camera's controls judged by its own limits (control's `of`) and still failing
# (zone: rings hidden .0014, rules hidden share24; cut: 3 px right and down). Was share12 .0002 for both.
LIMITS = {'Sector zoom highlighted': {'mean': .2, 'share24': .0012}, 'Deep zoom zone': {'mean': .1, 'share24': .0002, 'share12': .0008},
          'Deep zoom across': {'mean': .1, 'share24': .0002, 'share12': .0022}, 'Deep zoom': {'mean': .1, 'share24': .0002, 'share12': .0002},
          'Field star': {'mean': .03, 'share8': .0004}, 'Inside an area': {'mean': .5}, 'Near dust': {'block8': .03, 'share12': .004},
          # The sun and the landed clouds, from the software measurements (each about 1.3 to 2 times what was measured, each control at least
          # 1.5 times over): the landed clouds (whose faint .8 px specks Skia draws fainter, as the dust's), the sun.
          'Landed overview': {'mean': 1.8, 'share24': .012}, 'Landed cloud whole': {'mean': 1.5, 'share24': .02}, 'Landed cloud close': {'mean': .15, 'share24': .002},
          'Sun whole': {'mean': .3, 'share12': .0005}, 'Sun small, its square': {'mean': 2., 'share24': .03}, 'Sun small': {'mean': 3., 'share24': .02}, 'Sun limb': {'mean': .5, 'share8': .001},
          'Sun granules': {'mean': .6, 'share8': .001}, 'Sun with the disk': {'mean': 1.8, 'share24': .02},
          'Disk open, the rules at its rim': {'mean': .012, 'share12': .0002}, 'Landed sector zoom': {'mean': 2., 'share24': .02},
          'Sun at 11 px, its square': {'mean': 2., 'share24': .03},
          }

# Every layer of the SVG renderer that a part does not compare, and the page's own controls over the
# map (on both pages, so that the whole chart is compared). The Mathlib disk is shown on
# the SVG side everywhere (closed, it is display: none there anyway).
HIDE_SVG = """.tau-layer-core, .tau-layer-landed, .tau-layer-route, .tau-layer-constellation, .tau-layer-figure,
  .tau-layer-link, .tau-layer-star, .tau-layer-planet, .tau-layer-artefact, .tau-layer-live, .tau-ring-label, canvas.tau-live-canvas,
  svg.tau-above { display: none !important; }"""
# The sun and the landed clouds: shown on the SVG side too.
HIDE_SVG_ABOVE_CLOUDS = HIDE_SVG.replace('.tau-layer-core, .tau-layer-landed, ', '')
HIDE_CONTROLS = """.graph-tools, .graph-hint, .atlas-progress, #graph-empty { display: none !important; }"""
# The roadmaps' marks: routes, roadmaps, figures, layers' stars, papers (shown on the
# SVG side in the part that compares them, marks). The parts of the background compare the background, the sun and the clouds:
# there GL's mark programs are switched off (MARKS_GL), as the SVG's layers are hidden.
HIDE_SVG_ABOVE_MARKS = HIDE_SVG_ABOVE_CLOUDS.replace('.tau-layer-route, .tau-layer-constellation, .tau-layer-figure,\n  .tau-layer-link, .tau-layer-star, ', '.tau-layer-link, ').replace('.tau-layer-planet, .tau-layer-artefact, ', '.tau-layer-planet, ')
MARK_LAYERS = '.tau-layer-route, .tau-layer-constellation, .tau-layer-figure, .tau-layer-star, .tau-layer-artefact'
MARKS_GL = """arg => { const g = TauExplorer.graph, kept = g.__marks || (g.__marks = {}), [on, names] = Array.isArray(arg) ? arg : [arg, ['strokes', 'roadmaps', 'stars', 'artefacts']];
  names.forEach(n => { const p = g.programs[n]; if (!p) return; const ways = ['draw', 'drawFigures', 'drawRoutes'].filter(w => typeof p[w] === 'function' || (kept[n] && kept[n].p === p && kept[n][w]));
    if (!kept[n] || kept[n].p !== p) { kept[n] = { p }; ways.forEach(w => { kept[n][w] = p[w]; }); }
    ways.forEach(w => { p[w] = on ? kept[n][w] : () => 0; }); });
  g.render(); }"""


def record(name, ok, detail=None):
    checks.append(name)
    outcomes.append((name, bool(ok)))
    profile_mark()
    PROFILE['checks'].append({'part': PROFILE['part'], 'check': name[:90], 's': round(PROFILE.get('done', 0.), 2), **{k: round(v, 2) for k, v in PROFILE['since'].items() if v >= .01}})
    PROFILE['since'] = {}
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok or detail is None else ': ' + json.dumps(detail, default=str)[:2000]), flush=True)
    if not ok and no_stop:
        failed.append(name)
    elif not ok:
        print(json.dumps({'failedCheck': name, 'detail': detail, 'checks': checks, 'pageErrors': errors}, indent=2, default=str))
        raise AssertionError(name)
    if SMOKE and name.startswith(SMOKE_UNTIL.get(PROFILE['part'], '\0')):
        raise SmokeDone(name)


# A settle that ends when the page is at rest rather than after a fixed time: no
# frame asked for, no labels or release due, no idle, focus, stops or disk timer, the camera not travelling, the fonts
# loaded, for two frames in a row (those are the two frames the fixed settle ended with). At most ms, then two
# frames (as the fixed wait). Used where the step before is synchronous (a camera set, a style tag, a test switch,
# a render): the pictures are those of the same state as after the fixed wait.
SETTLE_QUIET = """ms => new Promise(done => { const t0 = performance.now(); let calm = 0; const check = () => {
  const p = window.TauExplorer && TauExplorer.graph, gs = p ? [p, p.printTwin && p.printTwin.graph].filter(Boolean) : [];
  const quiet = document.fonts.status === 'loaded' && gs.every(g => !g.labelsDue && !g.renderScheduled && !g.idleTimer && !g.releaseDue && !g.busy && !g.diskAnimating && !g.focusTimer && !g.stopsTimer);
  calm = quiet ? calm + 1 : 0;
  if (calm >= 2) return done(true);  // two calm frames already passed
  if (performance.now() - t0 > ms) return requestAnimationFrame(() => requestAnimationFrame(() => done(false)));
  requestAnimationFrame(check); }; requestAnimationFrame(check); })"""


def settle(page, ms=400, quiet=False):
    """ms of waiting, then two frames; quiet: until the page is at rest (SETTLE_QUIET), at most ms, then two frames."""
    if quiet and not FIXED_SETTLE:
        page.evaluate(SETTLE_QUIET, ms)
        return
    page.wait_for_timeout(ms)
    page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")


# The page's GL graph made with live names and the feel options off (graph-gl.js reads window.TauGLLiveNames and
# FEEL_OFF's switches in its constructor): GL follows the SVG renderer's rules.
FEEL_OFF = 'window.TauGLEasedWheel = false; window.TauGLTimedTravel = false; window.TauGLQuickFocus = false; window.TauGLSpeckSpread = false; window.TauGLIdleNames = false; window.TauGLDiskNameFade = false; window.TauGLTapReveal = false; window.TauGLDragNoHover = false;'
OPTIONS_OFF = 'window.TauGLLiveNames = false; ' + FEEL_OFF


@timed('load')
def open_page(browser, renderer, record_errors=True, init=None, **context):
    # An SVG page of a part with a recorded SVG reference (svg_tape.py): opened through the part's tape (live and
    # recorded, or played back).
    if renderer == 'svg' and TAPE[0] is not None:
        return TAPE[0].open([renderer, record_errors, init, context],
                            lambda on_error, on_request: _open_page(browser, renderer, record_errors, init, on_error, on_request, **context))
    return _open_page(browser, renderer, record_errors, init, errors.append, None, **context)


def _open_page(browser, renderer, record_errors, init, on_error, on_request, **context):
    ctx = browser.new_context(**context)
    # GL as the SVG renderer: its own options off. Not part of a tape's key (svg_tape.py): an SVG page reads nothing of them.
    ctx.add_init_script(OPTIONS_OFF)
    if init:
        ctx.add_init_script(init)
    page = ctx.new_page()
    if on_request:
        page.on('request', lambda request: on_request(request.url))
    if record_errors:
        page.on('pageerror', lambda error: on_error('pageerror: ' + str(error)))
        # Resource loads the offline page cannot make (the site bar's files, the network) fail on either renderer.
        page.on('console', lambda m: on_error('console: ' + m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    if url.startswith('file:'):
        page.route('http://**/*', lambda route: route.abort())
        page.route('https://**/*', lambda route: route.abort())
    # Under load (8 browsers starting together) a load took over 30 s (parts were rerun for a goto timeout).
    page.goto(url + ('#renderer=' + renderer if renderer else ''), wait_until='load', timeout=120000)
    page.wait_for_function('!!window.TauExplorer', timeout=60000)
    page.evaluate('() => TauExplorer.lazy.all()')
    # The parts that compare other layers than the names run with the SVG's names hidden (HIDE_SVG):
    # there GL draws none either (graph-gl.js, testNames). The names' own parts set it as they need.
    if renderer == 'gl' and PROFILE['part'] not in ('names', 'names-place', 'names-more', 'names-atlas', 'namestiming', 'namepix', 'picking', 'picking-links', 'disk-pointer'):
        page.evaluate("() => { const g = TauExplorer.graph; if (g && g.render) { g.testNames = false; g.scheduleRender(); } }")
    # The parts other than the links' compare GL with SVG pages that draw no links (NO_LINKS, or the link layer hidden):
    # GL draws and picks none there either (testLinks.none). The links' own parts (PARTS_LINKS) have them.
    if renderer == 'gl' and PROFILE['part'] not in LINK_PARTS:
        page.evaluate("() => { const g = TauExplorer.graph; if (g && g.render) { g.testLinks = { none: true }; g.scheduleRender(); } }")
    settle(page, 800, quiet=True)
    return ctx, page


def drawing(page):
    return page.evaluate("() => TauExplorer.renderer.drawing")


def home(page):
    page.evaluate("TauExplorer.navigate({view:'all',id:null,layer:null,selected:null})")
    settle(page, 500, quiet=True)
    page.evaluate("() => { TauExplorer.graph.fitAll(false); }")
    settle(page, 300, quiet=True)


# ----- screenshots -----------------------------------------------------------------------------------------------------
# A GL page's picture read from its canvas: the frame drawn again (render(), as the
# fboidentity part reads it) and read back in the same task (preserveDrawingBuffer is off), as base64 RGBA rows, bottom
# row first. (render('top') alone read back dark.) None if the renderer cannot draw.
READBACK = """() => { const g = TauExplorer.graph, gl = g && g.gl; if (!gl || g.lost || g.destroyed || TauExplorer.renderer.drawing !== 'gl') return null;
  g.render(); const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); let s = '';
  for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000));
  return [w, h, btoa(s)]; }"""


def readback(page):
    got = page.evaluate(READBACK)
    if not got:
        return None
    w, h, data = got
    import base64
    return np.flipud(np.frombuffer(base64.b64decode(data), np.uint8).reshape(h, w, 4))[..., :3].astype(np.int16)


def readback_proof(page, image):
    """--readback-proof: the screenshot taken (image) against the canvas read back at once; counted in
    numbers['readback proof'] (shots, bit-equal, the largest difference, the first differences)."""
    other = readback(page)
    p = numbers.setdefault('readback proof', {'shots': 0, 'equal': 0, 'max': 0, 'differ': []})
    p['shots'] += 1
    if other is not None and other.shape == image.shape and (other == image).all():
        p['equal'] += 1
        return
    if other is None or other.shape != image.shape:
        what = {'check': checks[-1][:80] if checks else None, 'shapes': [list(image.shape), None if other is None else list(other.shape)]}
    else:
        d = np.abs(other - image).max(axis=2)
        p['max'] = max(p['max'], int(d.max()))
        what = {'check': checks[-1][:80] if checks else None, 'max': int(d.max()), 'pixels over 0': int((d > 0).sum()), 'over 2': int((d > 2).sum()), 'of': int(d.size)}
    if len(p['differ']) < 12:
        p['differ'].append(what)


def shot(page, timeout=90000):  # 90 s: an SVG page at scale 900 with dashed links took over 30 s to paint under load
    """The chart's picture. The page's background is never pure black, so a full row of pure black pixels is a part of
    the page not yet painted (seen on the real GPU: the SVG page's top 167 rows black in one picture of a deep zoom): the
    picture is taken again after a frame, up to 5 times. On the real GPU a part of the page can also be stale rather
    than black (the SVG page's top 167 rows without their marks, seen once on area unmapped), so there the picture is
    taken until two in a row agree (no pixel apart by more than 24 in more than 1 in 10,000), up to 6 pictures.
    numbers['pictures retaken'] counts the extra pictures. The stale band was seen on SVG pages only: a page drawing with
    GL (its canvas) is taken once if painted."""
    box = page.evaluate("() => { const b = TauExplorer.graph.chartBox(); return { x: b.left, y: b.top, width: b.width, height: b.height, gl: TauExplorer.renderer.drawing === 'gl' }; }")
    is_gl = box.pop('gl')
    if is_gl and READBACK_ON and not READBACK_PROOF and PROFILE['part'] in READBACK_PARTS:
        image = readback(page)
        if image is not None:
            return image
    twice = gpu and not is_gl
    last = None
    for attempt in range(6):
        image = np.asarray(Image.open(BytesIO(page.screenshot(clip=box, timeout=timeout))).convert('RGB')).astype(np.int16)
        painted = not (image == 0).all(axis=2).all(axis=1).any()
        settled = not twice or (last is not None and last.shape == image.shape
                              and (np.abs(image - last).max(axis=2) > 24).mean() <= 1e-4)
        if attempt == 5 or (painted and settled):
            if is_gl and READBACK_PROOF:
                readback_proof(page, image)
            return image
        last = image if painted else None
        if not painted or last is None or attempt > 0:
            numbers['pictures retaken'] = numbers.get('pictures retaken', 0) + 1
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")


@timed('compare')
def compare(name, svg, gl, keep=True):
    if svg.shape != gl.shape:
        record(name + ': the two screenshots have the same size', False, [svg.shape, gl.shape])
        # Under --no-stop record() returns: a result that fails every threshold, not a numpy error that ends the part.
        inf = float('inf')
        result = {'mean': [inf, inf, inf], 'share24': inf, 'share12': inf, 'share8': inf, 'block8': inf, 'max': 255, 'size': [list(svg.shape[1::-1]), list(gl.shape[1::-1])], 'error': 'sizes differ'}
        numbers[name] = result
        return result
    diff = np.abs(svg - gl)
    worst = diff.max(axis=2)
    result = {'mean': [round(float(diff[..., c].mean()), 4) for c in range(3)], 'share24': round(float((worst > 24).mean()), 6),
              'share12': round(float((worst > 12).mean()), 6), 'share8': round(float((worst > 8).mean()), 6), 'block8': block_mean(svg, gl),
              'max': int(diff.max()), 'size': list(svg.shape[1::-1])}
    numbers[name] = result
    print(name, json.dumps(result), flush=True)
    if shots and keep:
        shots.mkdir(parents=True, exist_ok=True)
        slug = name.lower().replace(' ', '-').replace(',', '').replace('.', '')
        Image.fromarray(svg.astype(np.uint8)).save(shots / (slug + '-svg.png'), optimize=True)
        Image.fromarray(gl.astype(np.uint8)).save(shots / (slug + '-gl.png'), optimize=True)
        # The difference, four times brighter so that faint layers show.
        Image.fromarray(np.clip(diff * 4, 0, 255).astype(np.uint8)).save(shots / (slug + '-diff.png'), optimize=True)
    return result


def block_mean(svg, gl, size=8):
    """The largest mean absolute difference of a channel between the two images averaged over blocks of size by size
    pixels: the specks' antialiasing, which differs speck by speck, mostly cancels; the light of a layer does not."""
    h, w = svg.shape[0] // size * size, svg.shape[1] // size * size
    blocks = lambda a: a[:h, :w].astype(float).reshape(h // size, size, w // size, size, 3).mean(axis=(1, 3))
    return round(float(np.abs(blocks(svg) - blocks(gl)).mean(axis=(0, 1)).max()), 4)


def limits(name):
    return next((v for k, v in LIMITS.items() if name.startswith(k)), DUSTY)


def measure(result, key):
    # light: how far GL's light (the marks' own, mark_compare) is from the SVG's, as a share of it.
    if key == 'light':
        return abs(1 - result['light gl'] / result['light svg']) if result.get('light svg') else float('inf')
    return max(result['mean']) if key == 'mean' else result[key]


def passes(result, name):
    return all(measure(result, key) <= limit for key, limit in limits(name).items())


def within(name):
    return 'Screenshot %s within the thresholds (%s)' % (name, ', '.join('%s <= %s' % item for item in limits(name).items()))


def camera_to(page, camera):
    page.evaluate("c => { const g = TauExplorer.graph; g.restoreCamera(c); }", camera)


def screenshot_pair(svg_page, gl_page, name, camera, highlight=None, pics=None):
    """pics: a dict, given the two pictures ('svg', 'gl') for a later use at the same camera and state."""
    for page in (svg_page, gl_page):
        page.evaluate("id => { TauExplorer.graph.select(id); }", highlight)
        camera_to(page, camera)
        settle(page, 500, quiet=True)
    same = svg_page.evaluate("() => TauExplorer.graph.captureCamera()") == gl_page.evaluate("() => TauExplorer.graph.captureCamera()")
    record(name + ': both renderers have the same camera', same)
    a, b = shot(svg_page), shot(gl_page)
    if pics is not None:
        pics.update(svg=a, gl=b)
    return compare(name, a, b)


CAMERAS = """() => { const g = TauExplorer.graph, u = TauExplorer.getUniverse(), W = g.width, H = g.height;
  const at = (x, y, k) => ({ x: W / 2 - x * k, y: H / 2 - y * k, k, width: W, height: H });
  const sectors = u.galaxies.filter(x => x.sector).sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1));
  const frame = id => { const t = g.transformWithHeadroom(g.footprint(id), 44, 8); return { x: t.x, y: t.y, k: t.k, width: W, height: H }; };
  const o = g.overviewTransform();
  // Deep: the outermost even ring (zone 8 or 10) where it crosses a major rule, at scale 900, both in view.
  const ring = u.guides.rings.filter(r => r.distance % 2 === 0).pop(), rule = u.guides.rules.filter(r => r.major)[3] || u.guides.rules[0];
  const deepAt = rule => { const c = Math.cos(rule.angle), s = Math.sin(rule.angle), R = ring.radius + .25; return at(c * R - s * .2, s * R + c * .2, 900); };
  // Across the cut: the same at the rule nearest the angle ±π whose angle lies outside (−π, π], where the camera's
  // angle (atan2) and the rule's differ by about 2π, so the shader turns one by 2π before it can subtract them.
  const outside = a => a > Math.PI || a <= -Math.PI, offCut = a => Math.abs(Math.abs(a) - Math.PI);
  const cut = u.guides.rules.filter(r => outside(r.angle)).sort((a, b) => offCut(a.angle) - offCut(b.angle))[0] || null;
  // A field star close up: the first of graph.js's 64, which is of the largest size and opacity, at scale 15.
  const b = u.bounds, star = { x: b.x + (89 / 2017) * b.w, y: b.y + (53 / 1877) * b.h };
  // Inside the largest area at a scale where no dust shows (3: its tint alone); inside the area whose dust is densest
  // where only the near dust shows (.75: the far dust has faded out, scale 22/30).
  const middle = g => ({ x: Math.cos((g.b0 + g.b1) / 2) * (g.t0 + g.r1) / 2, y: Math.sin((g.b0 + g.b1) / 2) * (g.t0 + g.r1) / 2 });
  const density = g => (g.dust || []).length / ((g.r1 * g.r1 - g.t0 * g.t0) * (g.b1 - g.b0) / 2);
  const mid = middle(sectors[0]), dense = middle(sectors.slice().sort((a, b) => density(b) - density(a))[0]);
  return { overview: { x: o.x, y: o.y, k: o.k, width: W, height: H }, sectorLarge: frame(sectors[0].id), sectorSmall: frame(sectors[sectors.length - 1].id),
    smallId: sectors[sectors.length - 1].id, largeId: sectors[0].id, deep: deepAt(rule), ring: ring.distance, rule: rule.angle,
    cut: cut && deepAt(cut), cutRule: cut && cut.angle, field: at(star.x, star.y, 15), tint: at(mid.x, mid.y, 3), near: at(dense.x, dense.y, .75) }; }"""


def screenshots(browser):
    ctx_svg, svg = open_page(browser, 'svg', viewport={'width': 1440, 'height': 900})
    ctx_gl, gl = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900})
    record('Screenshots: the GL page draws with GL', drawing(gl) == 'gl', gl.evaluate("() => TauExplorer.renderer"))
    svg.add_style_tag(content=HIDE_SVG_ABOVE_CLOUDS + HIDE_CONTROLS); gl.add_style_tag(content=HIDE_CONTROLS); gl.evaluate(MARKS_GL, False)
    # The landed clouds swamp these cameras' faint layers: none on either side here (they have their own, clouds).
    for page in (svg, gl):
        page.evaluate("() => { TauExplorer.graph.setLanded({}); }")
    home(svg); home(gl)
    cams = svg.evaluate(CAMERAS)
    numbers['cameras'] = cams
    deep = 'Deep zoom zone %d scale 900' % cams['ring']
    record('A major or minor rule lies outside (-π, π] (the cut camera)', cams['cut'] is not None, cams['cutRule'])
    taken = {}  # the cameras' own pictures, by [camera, selection], for the controls
    for name, camera, highlight in (('Overview', cams['overview'], None), ('Sector zoom', cams['sectorLarge'], None),
                                    ('Sector zoom highlighted', cams['sectorSmall'], cams['smallId']), (deep, cams['deep'], None),
                                    ('Deep zoom across the ±π cut, rule at %.4f' % cams['cutRule'], cams['cut'], None),
                                    ('Field star at scale 15', cams['field'], None), ('Inside an area at scale 3', cams['tint'], None),
                                    ('Near dust at scale 0.75', cams['near'], None)):
        pics = {}
        result = screenshot_pair(svg, gl, name, camera, highlight, pics=pics)
        taken[json.dumps([camera, highlight], sort_keys=True)] = pics
        if name == deep:
            numbers['GL frame at the deep camera (software GL)'] = gl.evaluate("() => TauExplorer.graph.debugState().gl")
        record(within(name), passes(result, name), result)
    # Controls: a layer missing or misplaced must fail the thresholds of its camera.
    def control(name, camera, highlight, hide, shift=0, of=None, down=0):
        for page in (svg, gl):
            page.evaluate("id => { TauExplorer.graph.select(id); }", highlight)
        moved = dict(camera); moved['x'] += shift; moved['y'] += down
        camera_to(svg, camera); camera_to(gl, moved)
        style = svg.add_style_tag(content=hide + ' { display: none !important; }') if hide else None
        settle(svg, 500, quiet=True); settle(gl, 500, quiet=True)
        # The page the control does not change is the camera's own picture (taken by its screenshot_pair at the same
        # camera and selection), not taken again: an SVG layer hidden changes the SVG page only, a GL shift GL's only.
        own = taken.get(json.dumps([camera, highlight], sort_keys=True))
        a = own['svg'] if own and not hide else shot(svg)
        b = own['gl'] if own and not (shift or down) else shot(gl)
        result = compare('Control ' + name, a, b, keep=False)
        if style:
            style.evaluate("e => e.remove()")
        record('Control %s fails the thresholds of its camera' % name, not passes(result, of or name), result)
    control('Overview, the SVG dust hidden', cams['overview'], None, '.tau-dust')
    control('Sector zoom, the GL camera 3 px right', cams['sectorLarge'], None, None, 3)
    control('Sector zoom highlighted, the SVG outline hidden', cams['sectorSmall'], cams['smallId'], '.tau-galaxy-ring')
    control('Deep zoom, the SVG rules hidden', cams['deep'], None, '.tau-sector-rule', of=deep)
    control('Deep zoom, the SVG distance rings hidden', cams['deep'], None, '.tau-distance-ring', of=deep)
    # Down as well as right: the rule nearest the cut lies almost level, so a step right moves only the ring. By 3 px, so
    # that line and moved line do not overlap: 1 px right failed only where the SVG's own rule was .5 px off (LIMITS).
    control('Deep zoom across the cut, the GL camera 3 px right and down', cams['cut'], None, None, 3, of='Deep zoom across the cut', down=3)
    control('Field star, the SVG field stars hidden', cams['field'], None, '.tau-field')
    control('Inside an area, the SVG tints hidden', cams['tint'], None, '.tau-galaxy-disc')
    # The near dust alone is a few faint specks among the rules: its light is compared. Each chart is taken with and
    # without its near dust (the GL one by skipping its near pass), and each's light is summed over the whole chart
    # against its own base. (A shared base, the SVG's, counted the two bases' differences along the rules as light, and
    # a mask of the pixels lifted by more than 2 leaves out most of the dimmed GL dust, which lifts a pixel by 1 or 2:
    # SVG/GL 2.6 on the GPU and 3.4 in software that way, 2026-12-10.) GL draws the near dust at a third of its specks'
    # light (NEAR_LIGHT, program-dust.js). Software and GPU agree: before that third SVG/GL was about .4 in both (the
    # old software pass, 1.4, was the shared base's artefact); after it, 1.26 on the GPU (RTX 5060 Ti) and 1.24 to 1.79
    # in software. The software sum varies from run to run because the SVG near dust also darkens a few thousand pixels
    # by up to 1 level, mostly blue, next to its specks (cause unconfirmed, likely its order against the rules; GL
    # darkens none). So the ratio SVG/GL must be 1 within a factor of 2, on the GPU and in software alike. The control
    # is the SVG's near dust hidden: its light is 0.
    for page in (svg, gl):
        page.evaluate("() => { TauExplorer.graph.select(null); }")
        camera_to(page, cams['near'])
    settle(svg, 500, quiet=True); settle(gl, 500, quiet=True)
    with_dust, gl_image = shot(svg), shot(gl)
    style = svg.add_style_tag(content='.tau-dust-near { display: none !important; }'); settle(svg, 300)
    base = shot(svg)
    style.evaluate("e => e.remove()")
    no_near = """on => { const d = TauExplorer.graph.programs.dust; if (!d.__draw) d.__draw = d.draw;
      d.draw = on ? d.__draw : function (f, which, t) { return which === 'near' ? 0 : d.__draw.call(this, f, which, t); }; TauExplorer.graph.render(); }"""
    gl.evaluate(no_near, False); settle(gl, 300)
    gl_base = shot(gl)
    gl.evaluate(no_near, True); settle(gl, 300)
    light = lambda image, under: float((image - under).mean(axis=2).sum())
    svg_light, gl_light = light(with_dust, base), light(gl_image, gl_base)
    ratio = round(svg_light / max(1., gl_light), 3)
    hidden = round(light(base, base) / max(1., gl_light), 3)
    aim = 1.
    lifted = lambda image, under: int((np.abs(image - under).max(axis=2) > 2).sum())
    numbers['near dust light, SVG over GL'] = {'svg': round(svg_light, 1), 'gl': round(gl_light, 1), 'ratio': ratio, 'ratio with the SVG near dust hidden': hidden, 'aim': aim,
                                                'pixels lifted over 2, svg and gl': [lifted(with_dust, base), lifted(gl_image, gl_base)],
                                                'bases, mean difference': round(float(np.abs(base - gl_base).mean()), 3)}
    record('Near dust: the GL near dust carries the SVG\'s light within a factor of 2', aim / 2 <= ratio <= aim * 2, numbers['near dust light, SVG over GL'])
    record('Control Near dust, the SVG near dust hidden fails the light ratio', not (aim / 2 <= hidden <= aim * 2), numbers['near dust light, SVG over GL'])
    ctx_svg.close(); ctx_gl.close()

    # A phone held sideways with a roadmap open: the chart is under 160 px and the map is drawn at 160 and scaled into it.
    for scale, viewport, label in ((1, {'width': 568, 'height': 320}, 'Phone landscape roadmap open'), (1.25, {'width': 1440, 'height': 900}, 'Overview at pixel ratio 1.25')):
        ctx_svg, svg = open_page(browser, 'svg', viewport=viewport, device_scale_factor=scale)
        ctx_gl, gl = open_page(browser, 'gl', viewport=viewport, device_scale_factor=scale)
        svg.add_style_tag(content=HIDE_SVG_ABOVE_CLOUDS + HIDE_CONTROLS); gl.add_style_tag(content=HIDE_CONTROLS); gl.evaluate(MARKS_GL, False)
        # The landed clouds swamp these cameras' faint layers: none on either side here (they have their own, clouds).
        for page in (svg, gl):
            page.evaluate("() => { TauExplorer.graph.setLanded({}); }")
        home(svg); home(gl)
        if scale == 1:
            # A roadmap open beside the chart leaves it under 160 px tall (as in the query checks).
            roadmap = svg.evaluate("() => TauExplorer.getUniverse().constellations.filter(c => !c.unmapped && c.starIds.length >= 5)[0].id")
            for page in (svg, gl):
                page.evaluate("id => TauExplorer.openItem(id)", roadmap)
                settle(page, 1200)
            fit = gl.evaluate("() => ({ box: TauExplorer.graph.box, fit: TauExplorer.graph.boxFit() })")
            numbers['phone box'] = fit
            record('Phone landscape: the GL chart is scaled into a box under 160 px', fit['fit']['fit'] < 1, fit)
        camera = svg.evaluate("() => TauExplorer.graph.captureCamera()")
        result = screenshot_pair(svg, gl, label, camera)
        record(within(label), passes(result, label), result)
        ctx_svg.close(); ctx_gl.close()


# ----- the canvas on whole device pixels ------------------------------------------------------------------------------------
# The canvas's box on the page and its drawing buffer: device pixels of its edges, of the box's, and the browser's count.
PLACEMENT = """() => { const g = TauExplorer.graph, r = devicePixelRatio, c = g.canvas.getBoundingClientRect(), b = g.container.getBoundingClientRect();
  return { ratio: r, canvas: [c.left * r, c.top * r, c.width * r, c.height * r], box: [b.left * r, b.top * r, b.width * r, b.height * r],
    buffer: [g.canvas.width, g.canvas.height], counted: g.counted ? g.counted.size : null, aligned: g.alignCanvas }; }"""
# One-device-pixel white lines two apart drawn into the buffer over the map's background, after every frame: rows at
# buffer rows 100-139 (columns 100-179), columns at buffer columns 220-259 (rows 100-179).
PATTERN = """() => { const g = TauExplorer.graph; if (!g.__pattern) { g.__pattern = true; const render = g.render;
  g.render = function () { render.call(this); const gl = this.gl, H = gl.drawingBufferHeight; if (!(H > 200)) return;
    gl.clearColor(11 / 255, 16 / 255, 22 / 255, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST); gl.clearColor(1, 1, 1, 1);
    for (let i = 0; i < 40; i += 2) { gl.scissor(100, H - (100 + i) - 1, 80, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.scissor(220 + i, H - 180, 1, 80); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.disable(gl.SCISSOR_TEST); }; }
  g.render(); }"""


def whole(values):
    return all(abs(v - round(v)) <= .01 for v in values)


def pattern_contrast(page):
    """The pattern as the browser shows it: the mean grey of its white and its dark rows, and of its columns, read from a
    screenshot in device pixels where the canvas's box puts the buffer's pixels."""
    page.evaluate(PATTERN); settle(page, 300)
    at = page.evaluate(PLACEMENT)
    image = np.asarray(Image.open(BytesIO(page.screenshot())).convert('RGB')).astype(float).mean(axis=2)
    x0, y0 = int(round(at['canvas'][0])), int(round(at['canvas'][1]))
    rows = image[y0 + 102:y0 + 138, x0 + 110:x0 + 170].mean(axis=1)
    cols = image[y0 + 110:y0 + 170, x0 + 222:x0 + 258].mean(axis=0)
    split = lambda a: [round(float(a[0::2].mean()), 1), round(float(a[1::2].mean()), 1)]
    return {'rows': split(rows), 'columns': split(cols), 'placement': at}


def sharp(result):
    return all(white >= 240 and dark <= 30 for white, dark in (result['rows'], result['columns']))


def step(ratio):
    """The step between device pixels that are 64ths of a CSS pixel (graph-gl.js, sizeCanvas)."""
    return next((n for n in range(1, 17) if abs(n / ratio * 64 - round(n / ratio * 64)) <= 1e-6), 1)


def placed(at):
    """The canvas's box on whole device pixels, its size the buffer's, covering the chart's box and past it by less than
    a step on each side."""
    c, b, s = at['canvas'], at['box'], step(at['ratio'])
    over = (b[0] - c[0], b[1] - c[1], c[0] + c[2] - b[0] - b[2], c[1] + c[3] - b[1] - b[3])
    return whole(c) and abs(c[2] - at['buffer'][0]) <= .01 and abs(c[3] - at['buffer'][1]) <= .01 and all(-.01 <= d < s for d in over)



# The published page's site bar (49 px) above the chart: its box then starts at 137 CSS px, a fraction of a device pixel
# at 1.25, 1.5 and 1.75.
SITE_BAR = 'body { padding-top: 49px !important; box-sizing: border-box; }'


# A travel stopped in the turn it was started in, before its first step (by a restored state; by another travel; by the
# zoom button), at the fixed time and at the timed one (timedTravel): the camera asked for last, and no input held off.
# (The button zooms from where the travel's first step left the camera, whose path dips a little in scale.)
TRAVEL_STOPPED = """async timed => { const g = TauExplorer.graph, wait = ms => new Promise(done => setTimeout(done, ms)), out = {}, was = g.timedTravel;
  const { x, y, k } = g.transform, saved = g.captureState(), to = (dx, dy, s) => d3.zoomIdentity.translate(x + dx, y + dy).scale(k * s), off = t => Math.max(Math.abs(g.transform.x - t.x), Math.abs(g.transform.y - t.y), Math.abs(g.transform.k / t.k - 1));
  g.timedTravel = timed;
  try {
    g.travel(to(-200, -90, 1.5), true); out.started = g.busy; g.restoreState(saved); out.restored = [g.busy, off({ x, y, k })];
    await wait(1200); out.restoredLater = [g.busy, off({ x, y, k })];
    g.travel(to(-200, 0, 1), true); g.travel(to(-40, 0, 1), true); out.replaced = g.busy;
    await wait(1200); out.replacedLater = [g.busy, off(to(-40, 0, 1))];
    g.restoreState(saved); g.travel(to(-200, 0, 1), true); g.zoomIn();
    await wait(1200); out.zoomed = [g.busy, g.transform.k / k];
  } finally { g.timedTravel = was; g.restoreState(saved); }
  return out; }"""


def travel_stopped(page):
    for timed_travel in (False, True):
        out = page.evaluate(TRAVEL_STOPPED, timed_travel)
        record('A %s travel stopped before its first step: the camera asked for last, and the map takes input again' % ('timed' if timed_travel else '240 ms'),
               out['started'] and all(not out[at][0] and out[at][1] < 1e-6 for at in ('restored', 'restoredLater', 'replacedLater')) and out['replaced']
               and not out['zoomed'][0] and abs(out['zoomed'][1] - 2.4) < .01, out)


# A closed and a merged pull request's stars, faded out on the GL page's clock, handed to the SVG renderer: its hidden twin
# (export, print) and the one that takes over when the context is lost. Both must show them faded, as they were, their hits
# out of the pointer's way, and the open one as it was. The page's own look for pull requests (live.js) is left out: it
# would replace these.
NO_LOOK = "Object.defineProperty(window, 'TauLive', { get: () => undefined, set() {} })"
LIVE_GIVE = """states => { const g = TauExplorer.graph, id = g.universe.constellations.find(c => c.starIds.length).id;
  g.setLive(states.map((state, i) => ({ key: (9900 + i) + '@' + id, roadmapId: id, number: 9900 + i, title: 'Handed over ' + i, url: 'https://example.invalid/', user: 'checker', state, fresh: false }))); }"""
LIVE_SEEN = """g => [...g.layers.live.node().children].map(star => { const d = star.__data__, hit = [...g.layers.liveHit.node().children].find(h => h.__data__.key === d.key);
  return { number: d.number, state: star.__state, faded: g.liveFaded(star), hit: !!hit && getComputedStyle(hit).display !== 'none', age: g.now() - star.__since }; })"""


def live_handed_over(browser):
    ctx, page = open_page(browser, 'gl', init=NO_LOOK, viewport={'width': 1440, 'height': 900})
    page.evaluate(LIVE_GIVE, ['open', 'open', 'open']); settle(page, 300)
    page.evaluate(LIVE_GIVE, ['closed', 'merged', 'open'])
    settle(page, 8600)  # a closed star's fade ends after 4 s, a merged one's after 8
    good = lambda seen: [[s['number'], s['faded'], s['hit']] for s in seen] == [[9900, True, False], [9901, True, False], [9902, False, True]] and all(s['age'] >= 8000 for s in seen)
    twin = page.evaluate("() => { const twin = TauExplorer.graph.svgTwin(); try { return (" + LIVE_SEEN + ")(twin.graph); } finally { twin.destroy(); } }")
    record('Export and print: stars faded out on the GL page stay faded on the SVG twin, their hits hidden', good(twin), twin)
    page.evaluate("() => TauExplorer.graph.gl.getExtension('WEBGL_lose_context').loseContext()")
    page.wait_for_function("() => TauExplorer.renderer.drawing === 'svg'", timeout=30000)
    settle(page, 300)
    after = page.evaluate("() => (" + LIVE_SEEN + ")(TauExplorer.graph)")
    record('The SVG renderer taking over: the same', good(after), after)
    ctx.close()


def pixels(browser):
    for ratio, viewport in ((1, {'width': 1440, 'height': 900}), (1.25, {'width': 1440, 'height': 900}), (1.5, {'width': 1440, 'height': 900}),
                            (1.75, {'width': 1301, 'height': 847}), (2, {'width': 1440, 'height': 900})):
        ctx, page = open_page(browser, 'gl', viewport=viewport, device_scale_factor=ratio)
        page.add_style_tag(content=HIDE_CONTROLS + SITE_BAR); settle(page, 300)
        result = pattern_contrast(page)
        name = 'pixel ratio %g, %dx%d' % (ratio, viewport['width'], viewport['height'])
        numbers['pattern ' + name] = result
        print('pattern', name, json.dumps(result), flush=True)
        record('Canvas at %s: its box is on whole device pixels, the buffer\'s size, covering the chart\'s' % name, placed(result['placement']), result['placement'])
        record('Canvas at %s: one-device-pixel lines come out unblurred (white >= 240, dark <= 30)' % name, sharp(result), result)
        # The canvas filling the box as before (alignment off): resampled where the box is off whole device pixels. At
        # 1.25 this is the control, which must blur.
        page.evaluate("() => { const g = TauExplorer.graph; g.alignCanvas = false; g.resize(); }"); settle(page, 300)
        off = pattern_contrast(page)
        numbers['pattern ' + name + ', alignment off'] = off
        print('pattern', name, 'alignment off', json.dumps(off), flush=True)
        page.evaluate("() => { const g = TauExplorer.graph; g.alignCanvas = true; g.resize(); }"); settle(page, 300)
        if ratio in (1.25, 1.5, 1.75):
            record('Control: at pixel ratio %g with the alignment off the lines blur' % ratio, not sharp(off), off)
        if ratio == 1.25:
            # After a resize to an odd size, and back.
            for size in ({'width': 1367, 'height': 771}, viewport):
                page.set_viewport_size(size); settle(page, 600)
                again = pattern_contrast(page)
                label = 'pixel ratio 1.25 resized to %dx%d' % (size['width'], size['height'])
                numbers['pattern ' + label] = again
                print('pattern', label, json.dumps(again), flush=True)
                record('Canvas at %s: on whole device pixels and unblurred' % label, placed(again['placement']) and sharp(again), again)
        if ratio == 1: travel_stopped(page)
        ctx.close()


# ----- the sun and the landed clouds ------------------------------------------------------------------------------------------
# The same comparison with the SVG renderer's sun (its core layer) and landed clouds shown too; every other layer GL does
# not draw stays hidden. Each camera has a control with that layer hidden on the SVG side, which must fail.
CLOUD_CAMERAS = """() => { const g = TauExplorer.graph, u = TauExplorer.getUniverse(), W = g.width, H = g.height, c = u.core;
  const at = (x, y, k) => ({ x: W / 2 - x * k, y: H / 2 - y * k, k, width: W, height: H });
  const o = g.overviewTransform();
  // The roadmap with the most landed pull requests, its cloud's reach (graph.js, cloudShape), framed whole and close up.
  const [id, count] = [...g.landedOwners].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0], node = u.byId.get(id);
  const reach = Math.sqrt(node.r * node.r + 120 * Math.max(count, 4) / Math.PI) - node.r * .92, whole = Math.min(W, H) / (2 * (node.r + 1.6 * reach));
  return { overview: { x: o.x, y: o.y, k: o.k, width: W, height: H }, landedId: id, landedCount: count, landedOwners: g.landedOwners.size,
    landedWhole: at(node.x, node.y, whole), landedClose: at(node.x + node.r + .45 * reach, node.y, Math.max(12, whole * 4)),
    sunWhole: at(c.x, c.y, Math.min(W, H) / (2 * 2.1 * c.r) * .95), sunSmall: at(c.x, c.y, 6 / c.r), sunLimb: at(c.x + c.r, c.y + .01, 900),
    sunGranules: at(c.x - .36 * c.r, c.y + .22 * c.r, 25), sunEleven: at(c.x, c.y, 11 / c.r),
    landedSector: (() => { const t = g.transformWithHeadroom(g.footprint(node.galaxyId), 44, 8); return { x: t.x, y: t.y, k: t.k, width: W, height: H }; })() }; }"""


def sun_crop(name, svg, gl, keep=True, pics=None):
    """The comparison over the 48 px square round the sun only. pics: the pictures screenshot_pair just took at this
    camera and state (none taken again)."""
    place = svg.evaluate("() => TauExplorer.graph.screenOf(TauExplorer.getUniverse().core.id)")
    x, y = int(round(place['x'])), int(round(place['y']))
    a, b = (pics['svg'], pics['gl']) if pics else (shot(svg), shot(gl))
    return compare(name, a[y - 24:y + 24, x - 24:x + 24], b[y - 24:y + 24, x - 24:x + 24], keep)


def light(image, base, mask):
    return float((image - base)[mask].mean(axis=1).sum())


def light_ratio(svg, gl, hide_css, name):
    """GL's light over SVG's for a layer: the pixels where either image differs by more than 2 from the SVG with that layer
    hidden, and the light above that base there (as the near dust's measure)."""
    with_layer, gl_image = shot(svg), shot(gl)
    style = svg.add_style_tag(content=hide_css + ' { display: none !important; }'); settle(svg, 300)
    base = shot(svg)
    style.evaluate("e => e.remove()"); settle(svg, 300)
    mask = (np.abs(with_layer - base).max(axis=2) > 2) | (np.abs(gl_image - base).max(axis=2) > 2)
    result = {'pixels': int(mask.sum()), 'svg': round(light(with_layer, base, mask), 1), 'gl': round(light(gl_image, base, mask), 1)}
    result['gl over svg'] = round(result['gl'] / max(1., result['svg']), 3)
    numbers[name] = result
    print(name, json.dumps(result), flush=True)
    return result


def clouds(browser):
    ctx_svg, svg = open_page(browser, 'svg', viewport={'width': 1440, 'height': 900})
    ctx_gl, gl = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900})
    svg.add_style_tag(content=HIDE_SVG_ABOVE_CLOUDS + HIDE_CONTROLS); gl.add_style_tag(content=HIDE_CONTROLS); gl.evaluate(MARKS_GL, False)
    home(svg); home(gl)
    cams = svg.evaluate(CLOUD_CAMERAS)
    numbers['cloud cameras'] = cams
    owners = gl.evaluate("() => [...TauExplorer.graph.landedOwners]")
    record('Landed: both renderers place the same counts on the same roadmaps', owners == svg.evaluate("() => [...TauExplorer.graph.landedOwners]") and len(owners) > 0, len(owners))
    taken = {}  # the cameras' own pictures, by camera, for the controls
    named = (('Landed overview with the sun', cams['overview']), ('Landed sector zoom', cams['landedSector']), ('Landed cloud whole', cams['landedWhole']), ('Landed cloud close', cams['landedClose']),
             ('Sun whole', cams['sunWhole']), ('Sun small', cams['sunSmall']), ('Sun limb at scale 900', cams['sunLimb']), ('Sun granules and a spot at scale 25', cams['sunGranules']))
    for name, camera in named:
        pics = {}
        result = screenshot_pair(svg, gl, name, camera, pics=pics)
        taken[json.dumps(camera, sort_keys=True)] = pics
        record(within(name), passes(result, name), result)
        if name == 'Sun small':
            # The sun at 6 px: the 48 px square round it alone, as the dust round it outweighs it in the whole chart.
            result = sun_crop('Sun small, its square', svg, gl, pics=pics)
            record(within('Sun small, its square'), passes(result, 'Sun small, its square'), result)
    # A sun of 11 px: the square round it, granules under a pixel there.
    pics = {}
    screenshot_pair(svg, gl, 'Sun at 11 px', cams['sunEleven'], pics=pics)
    result = sun_crop('Sun at 11 px, its square', svg, gl, pics=pics)
    record(within('Sun at 11 px, its square'), passes(result, 'Sun at 11 px, its square'), result)

    def control(name, camera, hide):
        for page in (svg, gl):
            camera_to(page, camera)
        style = svg.add_style_tag(content=hide + ' { display: none !important; }')
        settle(svg, 500, quiet=True); settle(gl, 500, quiet=True)
        # An SVG layer hidden changes the SVG page only: GL's picture is the camera's own (same camera, disk closed).
        own = taken.get(json.dumps(camera, sort_keys=True))
        result = compare('Control ' + name, shot(svg), own['gl'] if own else shot(gl), keep=False)
        style.evaluate("e => e.remove()")
        record('Control %s fails the thresholds of its camera' % name, not passes(result, name), result)
    control('Landed overview with the sun, the SVG landed clouds hidden', cams['overview'], '.tau-layer-landed')
    control('Landed cloud whole, the SVG landed clouds hidden', cams['landedWhole'], '.tau-layer-landed')
    control('Landed cloud close, the SVG landed clouds hidden', cams['landedClose'], '.tau-layer-landed')
    control('Landed sector zoom, the SVG landed clouds hidden', cams['landedSector'], '.tau-layer-landed')
    control('Sun whole, the SVG sun hidden', cams['sunWhole'], '.tau-layer-core')
    for page in (svg, gl):
        camera_to(page, cams['sunSmall'])
    style = svg.add_style_tag(content='.tau-layer-core { display: none !important; }'); settle(svg, 500, quiet=True); settle(gl, 500, quiet=True)
    result = sun_crop('Control Sun small, its square, the SVG sun hidden', svg, gl, keep=False)
    style.evaluate("e => e.remove()")
    record('Control Sun small, its square, the SVG sun hidden fails the thresholds of its camera', not passes(result, 'Sun small, its square'), result)
    control('Sun limb at scale 900, the SVG sun hidden', cams['sunLimb'], '.tau-layer-core')
    control('Sun granules and a spot at scale 25, the SVG granules hidden', cams['sunGranules'], '.tau-core-granule, .tau-core-spot')
    # Light: the landed clouds' and the far dust's, GL over SVG, where they lie.
    for page in (svg, gl):
        camera_to(page, cams['landedWhole'])
    settle(svg, 500, quiet=True); settle(gl, 500, quiet=True)
    result = light_ratio(svg, gl, '.tau-layer-landed', 'landed light, GL over SVG (cloud whole)')
    # GL's specks carry their area's light; Skia's do not, and by how much depends on the path's size on screen (it picks
    # its rasteriser by the path's points and bounds): measured on isolated round dots, a path of 1,444 dots across the
    # chart gives .89-.93 of the area at 1.2-2.3 px, paths of 36 dots 130 px across give .62-.82, and dots of 1 px or
    # less 1.5-1.7 times the area. Each cloud is one path per brightness, so its light against GL's follows its size on
    # screen and the specks' growth: about 1.3 here, 1.2 at the area's zoom, 1.0-1.07 at the overview (where the faint
    # sub-pixel specks are the brighter ones) and 1.02-1.04 close up. The same on a GPU. A declared difference.
    record("Landed: the GL clouds' light is the software SVG's times 1.15 to 1.45", 1.15 <= result['gl over svg'] <= 1.45, result)
    for page in (svg, gl):
        camera_to(page, cams['overview'])
    settle(svg, 500, quiet=True); settle(gl, 500, quiet=True)
    result = light_ratio(svg, gl, '.tau-dust-far', 'far dust light, GL over SVG (overview)')
    # The far dust is scaled to the GPU-rasterised SVG's light (FAR_LIGHT, program-dust.js: GL/SVG 1.15 there before);
    # software Skia gives less light than the GPU's, so here GL still comes out about 4% over (1.20 before the scaling).
    record("Far dust: the GL dust's light is the software SVG's times 0.97 to 1.11", .97 <= result['gl over svg'] <= 1.11, result)
    # Idle with the sun and the landed clouds in view: no frame (nothing there animates in the SVG renderer either).
    for page in (svg, gl):
        page.evaluate("() => { TauExplorer.graph.setDisk('closed', false); }")
    camera_to(gl, cams['landedWhole']); settle(gl, 600)
    before = gl.evaluate("() => TauExplorer.graph.frames"); gl.wait_for_timeout(2000)
    after = gl.evaluate("() => ({ frames: TauExplorer.graph.frames, pending: TauExplorer.graph.renderScheduled })")
    camera_to(gl, cams['sunWhole']); settle(gl, 600)
    before_sun = gl.evaluate("() => TauExplorer.graph.frames"); gl.wait_for_timeout(2000)
    after_sun = gl.evaluate("() => ({ frames: TauExplorer.graph.frames, pending: TauExplorer.graph.renderScheduled })")
    numbers['idle frames over 2 s, landed cloud and sun'] = [after['frames'] - before, after_sun['frames'] - before_sun]
    record('Idle with landed clouds or the sun in view: no frame over 2 s', after['frames'] == before and after_sun['frames'] == before_sun and not after['pending'] and not after_sun['pending'], numbers['idle frames over 2 s, landed cloud and sun'])
    numbers['GL frame at the sun (software GL)'] = gl.evaluate("() => { TauExplorer.graph.render(); return TauExplorer.graph.debugState().gl; }")
    ctx_svg.close(); ctx_gl.close()


# ----- export and print through the SVG renderer ---------------------------------------------------------------------------
# The same state on both pages: a roadmap with landed pull requests opened (selected, framed), references shown, the disk
# peeking. GL's file must be the SVG renderer's but for the gradients' ids (tau-graph-N, each SVG graph's own number).
DRESS_EXPORT = """id => { TauExplorer.openItem(id); const g = TauExplorer.graph; g.setReferences(true); g.setDisk('peek', false); }"""
LEFT = """() => { const box = document.getElementById('graph'), shell = box.parentNode;
  return { nodes: document.querySelectorAll('*').length, twins: document.querySelectorAll('.tau-gl-twin').length, graphs: document.querySelectorAll('svg.tau-graph').length,
    styles: document.querySelectorAll('style.tau-gl-print').length, shellChildren: shell.children.length, boxStyle: box.getAttribute('style') }; }"""


def listener_counts(cdp, page):
    out = {}
    for name, expression in (('window', 'window'), ('document', 'document'), ('box', "document.getElementById('graph')"), ('shell', "document.getElementById('graph').parentNode")):
        target = cdp.send('Runtime.evaluate', {'expression': expression})['result']['objectId']
        out[name] = sorted(l['type'] for l in cdp.send('DOMDebugger.getEventListeners', {'objectId': target})['listeners'])
        cdp.send('Runtime.releaseObject', {'objectId': target})
    return out


def normalise(text):
    import re
    return re.sub(r'tau-graph-\d+', 'tau-graph-N', text)


# The universe's objects as the page has them (each one's own fields, objects by kind only): a hidden SVG graph made for
# export or print must leave them as it found them.
FINGERPRINT = """() => { const u = TauExplorer.getUniverse(), seen = new Set(u.byId.values());
  if (u.core) seen.add(u.core); if (u.disk) (u.disk.items || []).forEach(o => seen.add(o));
  (u.planets || []).forEach(p => (p.moons || []).forEach(m => seen.add(m)));
  Object.values(u).forEach(l => { if (Array.isArray(l)) l.forEach(o => { if (o && typeof o === 'object' && !Array.isArray(o)) seen.add(o); }); });
  let hash = 0, length = 0;
  seen.forEach(o => { const text = Object.keys(o).sort().map(k => { const v = o[k]; return k + (v !== null && typeof v === 'object' ? ':o' : '=' + String(v)); }).join(',') + '|';
    length += text.length; for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0; });
  return { objects: seen.size, length, hash }; }"""
# GL's view of the state: its debugState but its own frame figures.
GL_VIEW = "() => { const d = TauExplorer.graph.debugState(); delete d.gl; return JSON.stringify(d); }"


# Name hit boxes allowed to differ in the export (same_file); re-measured with the GL renderer's widths handed over.
LABEL_HIT_BOXES = 3


def same_file(name, a, b):
    """Element by element: the same elements in the same order, and where an attribute differs, which. Declared:
    a link's hit path (tau-link-hit) is cut at each end by a clearance that reads the end roadmap's `resolved` flag, which
    graph.js writes onto the universe's objects only for those in its scene and leaves stale for the rest (from an
    earlier camera), so the page's long-lived SVG graph and a fresh one can cut a hit path whose end is out of view
    differently; unseen (a transparent stroke). And a name's hit box (tau-label-hit, its width and so its x): graph.js's
    widthCache is keyed by font size and text but not style, so the page's graph, which measured that
    text earlier as another kind of name, keeps that width, while a fresh graph measures it for this one; and the GL
    renderer hands its hidden graph its own widths (measureText), which differ from
    getComputedTextLength's by a fraction of a pixel. A few such boxes are allowed (LABEL_HIT_BOXES, measured)."""
    import xml.etree.ElementTree as ET
    ea, eb = list(ET.fromstring(normalise(a).encode('utf-8')).iter()), list(ET.fromstring(normalise(b).encode('utf-8')).iter())
    differing = []
    for x, y in zip(ea, eb):
        if x.tag != y.tag or (x.text or '') != (y.text or ''):
            differing.append({'tag': x.tag, 'other': y.tag, 'class': x.get('class')})
            continue
        keys = sorted(k for k in set(x.attrib) | set(y.attrib) if x.get(k) != y.get(k))
        if keys:
            differing.append({'tag': x.tag.split('}')[-1], 'class': x.get('class'), 'attributes': keys})
    declared = [d for d in differing if (d.get('class') == 'tau-link-hit' and d.get('attributes') == ['d']) or (d.get('class') == 'tau-label-hit' and d.get('attributes') in (['width'], ['width', 'x']))]
    numbers[name + ': element differences'] = {'elements': [len(ea), len(eb)], 'differing': len(differing), 'declared': declared, 'other': [d for d in differing if d not in declared][:10]}
    ok = len(ea) == len(eb) and len(declared) == len(differing) and sum(d.get('class') == 'tau-label-hit' for d in declared) <= LABEL_HIT_BOXES
    record(name + ": GL's file is the SVG renderer's for the same state, element by element, but for the declared differences (ids' graph number, stale link-hit cuts, up to %d name hit boxes)" % LABEL_HIT_BOXES,
           ok, numbers[name + ': element differences'])
    return ok


# The SVG page's names measured afresh at its camera, as the hidden SVG graph's are: graph.js keeps each name's width
# from the first time it measured it (widthCache), which on the page may have been at another scale during a travel
# (its text lengths move with the scale by up to a pixel), so its names' boxes, and sometimes their places, depended on
# the timing of earlier frames (a flake: 5 name hit boxes against 3 allowed in the export; 76 levels in the printed
# chart). Settled as the hidden graph is for print (graph.js beforePrint: settlePan(true)), and its names as graph.js
# settles them, in further draws.
FRESH_NAMES = "() => { const g = TauExplorer.graph; g.widthCache.clear(); g.settlePan(true); g.render(); for (let i = 0; i < 16 && g.labelsDue; i++) g.render(); return !!g.labelsDue; }"
# Quiet: no names due, no frame asked for, no pan idle timer, no release draw due, on the page's graph and on the GL
# page's hidden print graph if there is one. Waited for (frame by frame, at most ms); returns whether it came.
QUIET = """ms => new Promise(done => { const t0 = performance.now(), check = () => {
  const p = TauExplorer.graph, graphs = [p, p.printTwin && p.printTwin.graph].filter(Boolean);
  if (graphs.every(g => !g.labelsDue && !g.renderScheduled && !g.idleTimer && !g.releaseDue)) return done(true);
  if (performance.now() - t0 > ms) return done(false);
  requestAnimationFrame(check); }; check(); })"""
TWO_FRAMES = "() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))"
# What a failure of the export or print comparisons is looked at with: each graph's own state.
GRAPH_STATE = """() => { const p = TauExplorer.graph, out = {};
  const of = g => { let d = null; try { d = g.debugState(); } catch (_) {}
    return { labelBoxes: d && d.labelBoxes, transform: g.transform && { x: g.transform.x, y: g.transform.y, k: g.transform.k }, size: [g.width, g.height],
      widthCache: g.widthCache ? g.widthCache.size : null, labelsDue: !!g.labelsDue, renderScheduled: !!g.renderScheduled, idleTimer: !!g.idleTimer, releaseDue: !!g.releaseDue }; };
  out.page = of(p); if (p.printTwin) out.twin = of(p.printTwin.graph); return out; }"""
FAILURES = Path(__import__('os').environ.get('GL_FAILURES') or (REPO / 'tmp' / 'gl-failures'))


def failure_dir(name):
    import time
    folder = FAILURES / ('%s-%d' % (name.lower().replace(' ', '-').replace(',', '').replace("'", ''), int(time.time() * 1000)))
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def diff_boxes(over, cell=8, most=20):
    """The boxes (x0, y0, x1, y1 px) round the groups of 8 px cells holding a pixel over the limit, largest first."""
    h, w = over.shape
    cells = np.zeros(((h + cell - 1) // cell, (w + cell - 1) // cell), bool)
    ys, xs = np.nonzero(over)
    cells[ys // cell, xs // cell] = True
    seen, boxes = np.zeros_like(cells), []
    for cy, cx in zip(*np.nonzero(cells)):
        if seen[cy, cx]:
            continue
        stack, box, n = [(cy, cx)], [cx, cy, cx, cy], 0
        seen[cy, cx] = True
        while stack:
            y, x = stack.pop(); n += 1
            box = [min(box[0], x), min(box[1], y), max(box[2], x), max(box[3], y)]
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < cells.shape[0] and 0 <= xx < cells.shape[1] and cells[yy, xx] and not seen[yy, xx]:
                        seen[yy, xx] = True; stack.append((yy, xx))
        boxes.append({'box': [box[0] * cell, box[1] * cell, (box[2] + 1) * cell, (box[3] + 1) * cell], 'cells': n})
    return sorted(boxes, key=lambda b: -b['cells'])[:most]


def diagnose_pictures(name, svg, gl, a, b):
    """A failed picture comparison kept: both pictures and their difference (x4), where it lies, what is under its worst
    pixels on each page, each graph's state, and the pictures taken again after another second, with their difference."""
    folder = failure_dir(name)
    d = np.abs(a - b).max(axis=2)
    Image.fromarray(a.astype(np.uint8)).save(folder / 'svg.png'); Image.fromarray(b.astype(np.uint8)).save(folder / 'gl.png')
    Image.fromarray(np.clip(np.abs(a - b) * 4, 0, 255).astype(np.uint8)).save(folder / 'diff.png')
    box = svg.evaluate("() => TauExplorer.graph.chartBox()")
    ratio = a.shape[1] / box['width']
    worst = []
    for index in np.argsort(d, axis=None)[::-1][:400]:
        y, x = divmod(int(index), d.shape[1])
        if all(abs(x - u) + abs(y - v) > 6 for u, v, _ in worst):
            worst.append((x, y, int(d[y, x])))
        if len(worst) == 5:
            break
    under = "([x, y]) => document.elementsFromPoint(x, y).slice(0, 6).map(e => e.tagName.toLowerCase() + (e.getAttribute('class') ? '.' + e.getAttribute('class').split(' ').join('.') : '') + (e.textContent && e.children.length === 0 ? ' ' + JSON.stringify(e.textContent.slice(0, 40)) : ''))"
    report = {'over 24': int((d > 24).sum()), 'boxes': diff_boxes(d > 24),
              'worst': [{'px': [x, y], 'diff': v, 'svg': svg.evaluate(under, [box['left'] + x / ratio, box['top'] + y / ratio]), 'gl': gl.evaluate(under, [box['left'] + x / ratio, box['top'] + y / ratio])} for x, y, v in worst],
              'state': {'svg': svg.evaluate(GRAPH_STATE), 'gl': gl.evaluate(GRAPH_STATE)}}
    settle(svg, 1000); settle(gl, 1000)
    a2, b2 = shot(svg, 180000), shot(gl, 180000)
    Image.fromarray(np.clip(np.abs(a2 - b2) * 4, 0, 255).astype(np.uint8)).save(folder / 'diff-again.png')
    d2 = np.abs(a2 - b2).max(axis=2)
    report['again after 1 s'] = {'max': int(d2.max()), 'over 24': int((d2 > 24).sum()), 'boxes': diff_boxes(d2 > 24), 'svg moved': int(np.abs(a2 - a).max()), 'gl moved': int(np.abs(b2 - b).max())}
    (folder / 'report.json').write_text(json.dumps(report, indent=1, default=str))
    numbers[name + ': failure kept'] = {'folder': str(folder), **{k: report[k] for k in ('over 24', 'again after 1 s')}, 'boxes': report['boxes'][:5]}
    print('failure kept', folder, json.dumps(numbers[name + ': failure kept'], default=str), flush=True)


def diagnose_files(name, svg, gl, a, b):
    """A failed file comparison kept: both files and each graph's state."""
    folder = failure_dir(name)
    (folder / 'svg.svg').write_text(a or '', encoding='utf-8'); (folder / 'gl.svg').write_text(b or '', encoding='utf-8')
    (folder / 'state.json').write_text(json.dumps({'svg': svg.evaluate(GRAPH_STATE), 'gl': gl.evaluate(GRAPH_STATE), 'differences': numbers.get(name + ': element differences')}, indent=1, default=str))
    numbers[name + ': failure kept'] = str(folder)
    print('failure kept', folder, flush=True)


def export_and_print(browser):
    import re
    import xml.etree.ElementTree as ET
    ctx_svg, svg = open_page(browser, 'svg', viewport={'width': 1440, 'height': 900})
    ctx_gl, gl = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    roadmap = gl.evaluate("() => [...TauExplorer.graph.landedOwners].sort((a, b) => b[1] - a[1])[0][0]")
    for page in (svg, gl):
        page.mouse.move(2, 2)
        page.evaluate(DRESS_EXPORT, roadmap)
        settle(page, 1200)
    camera = svg.evaluate("() => TauExplorer.graph.captureCamera()")
    camera_to(gl, camera); settle(gl, 400)
    record('Export: both pages in the same state', svg.evaluate("() => { const s = TauExplorer.graph.captureState(); delete s.stars; return s; }") == gl.evaluate("() => { const s = TauExplorer.graph.captureState(); delete s.stars; return s; }"))
    cdp = ctx_gl.new_cdp_session(gl)
    left_before, heard_before = gl.evaluate(LEFT), listener_counts(cdp, gl)
    print_before, view_before = gl.evaluate(FINGERPRINT), gl.evaluate(GL_VIEW)
    files = {}
    svg.evaluate(FRESH_NAMES)
    numbers['export: pages quiet before the files (svg, gl)'] = [svg.evaluate(QUIET, 5000), gl.evaluate(QUIET, 5000)]
    for label, page in (('svg', svg), ('gl', gl)):
        files[label] = page.evaluate("() => TauExplorer.graph.exportSVG()")
    cost = gl.evaluate("() => TauExplorer.graph.debugState().gl.twinMs")
    record("Export: the hidden SVG graph's names settled before its file was written (twinLabelsDue false)", gl.evaluate("() => TauExplorer.graph.debugState().gl.twinLabelsDue") is False)
    costs = [cost] + [gl.evaluate("() => { TauExplorer.graph.exportSVG(); return TauExplorer.graph.debugState().gl.twinMs; }") for _ in range(2)]
    numbers['export: hidden SVG graph built, drawn, exported and destroyed (ms, software)'] = [round(c, 1) for c in costs]
    left_after, heard_after = gl.evaluate(LEFT), listener_counts(cdp, gl)
    a, b = files['svg'], files['gl']
    numbers['export sizes'] = {'svg': len(a or ''), 'gl': len(b or '')}
    record('Export: GL gives an SVG file', isinstance(b, str) and b.startswith('<?xml') and 'tau-viewport' in b, (b or '')[:200])
    try:
        root = ET.fromstring(b.encode('utf-8'))
        well = root.tag.endswith('svg')
    except ET.ParseError as error:
        well = str(error)
    record('Export: the GL file is well-formed XML with an svg root', well is True, well)
    ids = sorted(set(re.findall(r'tau-graph-\d+', a))), sorted(set(re.findall(r'tau-graph-\d+', b)))
    numbers['export ids'] = ids
    exact = a == b
    same = normalise(a) == normalise(b)
    numbers['export equal'] = {'exactly': exact, 'but for the graph number in ids': same}
    if not same:
        # Where they first differ, for the record.
        na, nb = normalise(a), normalise(b)
        at = next((i for i in range(min(len(na), len(nb))) if na[i] != nb[i]), min(len(na), len(nb)))
        numbers['export first difference'] = {'at': at, 'svg': na[max(0, at - 200):at + 200], 'gl': nb[max(0, at - 200):at + 200]}
    if not same_file('Export', a, b):
        diagnose_files('Export', svg, gl, a, b)
    numbers['export: keeping and putting back the universe\'s fields (ms, software)'] = gl.evaluate("() => TauExplorer.graph.debugState().gl.keepMs")
    record('Export: the universe and the GL renderer\'s state are as before', gl.evaluate(FINGERPRINT) == print_before and gl.evaluate(GL_VIEW) == view_before, [print_before, gl.evaluate(FINGERPRINT)])
    record('Export: nothing left behind (no hidden graph, no nodes, no listeners)', left_before == left_after and heard_before == heard_after and left_after['twins'] == 0 and left_after['graphs'] == 0,
           {'before': left_before, 'after': left_after, 'listeners before': heard_before, 'listeners after': heard_after})
    # The page's Download button saves that file.
    with gl.expect_download() as info:
        gl.click('#export-graph')
    saved = Path(info.value.path()).read_text(encoding='utf-8')
    record('Export: the Download button under #renderer=gl saves the SVG file', normalise(saved) == normalise(b), {'name': info.value.suggested_filename, 'size': len(saved)})
    # Progress given to the renderers (setProgress) is in the file.
    for page in (svg, gl):
        page.evaluate("id => { TauExplorer.graph.setProgress({ [id]: 37 }); }", roadmap)
        settle(page, 600)
    view_before = gl.evaluate(GL_VIEW)
    svg.evaluate(FRESH_NAMES); svg.evaluate(QUIET, 5000); gl.evaluate(QUIET, 5000)
    a, b = svg.evaluate("() => TauExplorer.graph.exportSVG()"), gl.evaluate("() => TauExplorer.graph.exportSVG()")
    if not same_file('Export after setProgress', a, b):
        diagnose_files('Export after setProgress', svg, gl, a, b)
    record('Export after setProgress: the universe and the GL renderer\'s state (its progress 37) are as before', gl.evaluate(FINGERPRINT) == print_before and gl.evaluate(GL_VIEW) == view_before
           and gl.evaluate("id => TauExplorer.graph.debugState().constellations.find(c => c.id === id).progress", roadmap) == 37)
    # With the context lost, and during a drag: the same file, nothing left behind.
    lost = gl.evaluate("""() => { const g = TauExplorer.graph, lose = g.gl.getExtension('WEBGL_lose_context'); window.__lose = lose; lose.loseContext();
      return { lost: g.gl.isContextLost(), file: g.exportSVG() }; }""")
    gl.evaluate("() => window.__lose.restoreContext()"); settle(gl, 1200)
    record('Export with the context lost: the same file', lost['lost'] and normalise(lost['file'] or '') == normalise(b), {'lost': lost['lost'], 'size': len(lost['file'] or '')})
    box = gl.evaluate("() => TauExplorer.graph.chartBox()")
    gl.mouse.move(box['left'] + 600, box['top'] + 400); gl.mouse.down(); gl.mouse.move(box['left'] + 560, box['top'] + 380, steps=5)
    during = gl.evaluate("() => ({ gesture: TauExplorer.graph.gesturing(), file: TauExplorer.graph.exportSVG(), again: TauExplorer.graph.exportSVG() })")
    gl.mouse.up(); settle(gl, 500)
    record('Export during a drag: a file for the camera then, nothing left behind', during['gesture'] and normalise(during['file'] or '') == normalise(during['again'] or '') and 'tau-viewport' in (during['file'] or '') and gl.evaluate(LEFT)['twins'] == 0, {'gesture': during['gesture'], 'size': len(during['file'] or '')})
    camera_to(gl, camera); settle(gl, 400)
    # Both mice off the chart: what lies under a mouse may be the sun, whose hover peeks the disk (picking gives the GL page
    # the SVG page's hover rules), and the two mice were left at different places (the drag above is the GL page's).
    for page in (svg, gl):
        page.mouse.move(2, 2)
    settle(gl, 500); settle(svg, 500)

    # Print: beforeprint builds the hidden SVG graph, a print-only rule shows it and hides the canvas; afterprint removes all.
    gl.add_style_tag(content=HIDE_CONTROLS); svg.add_style_tag(content=HIDE_CONTROLS)
    left_before, heard_before = gl.evaluate(LEFT), listener_counts(cdp, gl)
    gl.evaluate("() => window.dispatchEvent(new Event('beforeprint'))")
    during = gl.evaluate(LEFT)
    numbers['print: hidden SVG graph built and drawn (ms, software)'] = round(gl.evaluate("() => TauExplorer.graph.debugState().gl.twinMs"), 1)
    record("Print: the hidden SVG graph's names settled within beforeprint (twinLabelsDue false)", gl.evaluate("() => TauExplorer.graph.debugState().gl.twinLabelsDue") is False)
    look = "() => { const c = document.querySelector('#graph canvas.tau-graph-gl'), t = document.querySelector('.tau-gl-twin'); return { canvas: c && getComputedStyle(c).display, twin: t && getComputedStyle(t).visibility, twinBox: t && t.getBoundingClientRect().toJSON(), box: document.getElementById('graph').getBoundingClientRect().toJSON() }; }"
    screen_look = gl.evaluate(look)
    for page in (svg, gl):
        page.emulate_media(media='print')
    settle(gl, 300); settle(svg, 300)
    print_look = gl.evaluate(look)
    for page in (svg, gl):
        page.emulate_media(media='screen')
    for page in (svg, gl):
        page.evaluate(TWO_FRAMES)
    numbers['print: pages quiet back on screen (svg, gl)'] = [svg.evaluate(QUIET, 5000), gl.evaluate(QUIET, 5000)]
    # The printed picture: headless Chromium does not take screenshots in print media (they time out), so the print rule
    # is applied on screen for the picture, and compared with the SVG page's chart.
    shown = gl.add_style_tag(content='canvas.tau-graph-gl { display: none !important; } .tau-gl-twin { visibility: visible !important; }'); settle(gl, 300)
    svg.evaluate(FRESH_NAMES); settle(svg, 300)
    numbers['print: pages quiet before the pictures (svg, gl)'] = [svg.evaluate(QUIET, 5000), gl.evaluate(QUIET, 5000)]
    states = [page.evaluate("() => { const s = TauExplorer.graph.captureState(); delete s.stars; return s; }") for page in (svg, gl)]
    record('Print: both pages in the same state before the printed chart is compared', states[0] == states[1], states)
    # Both pages' pictures are taken up to 6 times, 150 ms apart, until they match. The same SVG is drawn on both (only
    # the stale cuts of the transparent link-hit paths and the dust of areas out of view differ), in the same box at whole
    # pixels that do not move, yet headless Chromium now and then gives the thin link lines another antialiasing, on
    # either page, for a frame or longer (the same 1,430 pixels over 24, max 76, the light along them equal), and later
    # frames give them back. A real difference stays in every picture. The hidden graph's box and the chart's box are
    # kept at each picture and must be equal.
    boxes = "() => { const t = document.querySelector('.tau-gl-twin'), b = document.getElementById('graph'), r = e => e && Object.values(e.getBoundingClientRect().toJSON()).slice(0, 4); return [r(t), r(b)]; }"
    tries = []
    for attempt in range(6):
        if attempt:
            gl.wait_for_timeout(150)
        a, b = shot(svg, 180000), shot(gl, 180000)
        at = gl.evaluate(boxes)
        tries.append({'max': int(np.abs(a - b).max()), 'boxes equal': at[0] == at[1]})
        print('print pictures', attempt + 1, json.dumps(tries[-1]), flush=True)
        if tries[-1]['max'] <= 2:
            break
    numbers['print: pictures taken (max each, boxes equal)'] = tries
    pictures = a, b
    result = compare('Print GL page against the SVG page', *pictures)
    record('Print: the hidden graph\'s box is the chart\'s at each picture', all(t['boxes equal'] for t in tries), tries)
    if result['max'] > 2:
        diagnose_pictures('Print', svg, gl, *pictures)
    shown.evaluate("e => e.remove()")
    gl.evaluate("() => window.dispatchEvent(new Event('afterprint'))")
    settle(gl, 300)
    left_after, heard_after = gl.evaluate(LEFT), listener_counts(cdp, gl)
    numbers['print'] = {'during': during, 'screen': screen_look, 'print': print_look}
    record('Print: beforeprint builds one hidden SVG graph beside the box, the size of the box', during['twins'] == 1 and during['graphs'] == 1 and during['styles'] == 1 and all(abs(screen_look['twinBox'][k] - screen_look['box'][k]) < .01 for k in ('x', 'y', 'width', 'height')), numbers['print'])
    record('Print: on screen the canvas shows and the SVG graph is hidden', screen_look['canvas'] == 'block' and screen_look['twin'] == 'hidden', screen_look)
    record('Print: in print the SVG graph shows and the canvas is hidden', print_look['canvas'] == 'none' and print_look['twin'] == 'visible', print_look)
    record('Print: the printed chart is the SVG page\'s (max difference 2)', result['max'] <= 2, result)
    record('Print: afterprint removes the graph, the style and its listeners', left_before == left_after and heard_before == heard_after and left_after['twins'] == 0 and left_after['styles'] == 0,
           {'before': left_before, 'after': left_after})
    record('Print: the GL renderer draws on after printing', drawing(gl) == 'gl' and gl.evaluate("() => getComputedStyle(TauExplorer.graph.canvas).display") == 'block')
    record('Print: the universe is as before', gl.evaluate(FINGERPRINT) == print_before, [print_before, gl.evaluate(FINGERPRINT)])
    # beforeprint twice, afterprint alone, destroy() while printing, the SVG graph's print step throwing.
    twins = "() => document.querySelectorAll('.tau-gl-twin').length + '/' + document.querySelectorAll('style.tau-gl-print').length"
    gl.evaluate("() => { window.dispatchEvent(new Event('beforeprint')); window.dispatchEvent(new Event('beforeprint')); }")
    twice = gl.evaluate(twins)
    gl.evaluate("() => { window.dispatchEvent(new Event('afterprint')); window.dispatchEvent(new Event('afterprint')); }")
    alone = gl.evaluate(twins)
    destroyed = gl.evaluate("""() => { const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px';
      document.querySelector('.graph-shell').appendChild(box);
      const g = new TauGraphGL(box, {}); g.setUniverse(TauExplorer.getUniverse(), { camera: TauExplorer.graph.captureCamera() });
      window.dispatchEvent(new Event('beforeprint')); const both = document.querySelectorAll('.tau-gl-twin').length;
      g.destroy(); const one = document.querySelectorAll('.tau-gl-twin').length; window.dispatchEvent(new Event('afterprint')); box.remove();
      return [both, one, document.querySelectorAll('.tau-gl-twin').length + '/' + document.querySelectorAll('style.tau-gl-print').length, g.exportSVG()]; }""")
    # The SVG graph's print step (graph.js: beforePrint, an own function) settles a pan at once (settlePan(true)), which is
    # made to throw; settlePan(false), which the graph's making calls, still runs.
    throws = gl.evaluate("""() => { const step = TauGraph.prototype.settlePan; TauGraph.prototype.settlePan = function (now) { if (now === true) throw new Error('test: print step fails'); return step.call(this, now); };
      let caught = null; try { TauExplorer.graph.printStart(); } catch (error) { caught = String(error.message); } finally { TauGraph.prototype.settlePan = step; }
      return { caught, left: document.querySelectorAll('.tau-gl-twin').length + '/' + document.querySelectorAll('style.tau-gl-print').length, printing: !!TauExplorer.graph.printTwin }; }""")
    numbers['print lifecycle'] = {'beforeprint twice': twice, 'afterprint twice': alone, 'destroy while printing': destroyed, 'print step throws': throws}
    record('Print: beforeprint twice makes one graph, afterprint (also alone) removes it', twice == '1/1' and alone == '0/0', numbers['print lifecycle'])
    record('Print: destroy() while printing removes that renderer\'s graph only; a destroyed renderer exports nothing', destroyed[0] == 2 and destroyed[1] == 1 and destroyed[2] == '0/0' and destroyed[3] is None, numbers['print lifecycle'])
    record('Print: the SVG graph\'s print step throwing leaves nothing behind', throws['caught'] == 'test: print step fails' and throws['left'] == '0/0' and not throws['printing'], throws)
    record('Print: after all that the universe is as before', gl.evaluate(FINGERPRINT) == print_before, [print_before, gl.evaluate(FINGERPRINT)])
    cdp.detach()
    ctx_svg.close(); ctx_gl.close()


# ----- shapes the atlas's data does not have ----------------------------------------------------------------------------
# A wedge wider than π, highlighted, in a GL graph of its own on a test-only universe: its tint and each piece of its
# outline (both arcs, near either ray and in the middle, and both rays) must be drawn. Measured in the drawing buffer
# just after a frame: the largest red value in a 5 px square round each point, against the background's 11.
REFLEX = """() => {
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:400px;z-index:99';
  document.body.appendChild(box);
  const id = 'test-reflex', b0 = -.5, b1 = 4, t0 = 40, r1 = 100, k = 1.8;
  const wedge = { id, level: 'galaxy', label: 'test', sector: true, outline: 'M0 0', t0, r1, b0, b1, dust: [], constellationIds: [], x: 0, y: 0, rx: 1, ry: 1 };
  const u = { layout: 'sectors', galaxies: [wedge], constellations: [], stars: [], planets: [], routes: [], byId: new Map([[id, wedge]]), bounds: { x: 5000, y: 5000, w: 1, h: 1 }, guides: null };  // the field's stars far off screen
  const g = new TauGraphGL(box, {});
  g.setUniverse(u, { selectedId: id, camera: { x: 200, y: 200, k, width: 400, height: 400 } });
  g.render();
  const gl = g.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4), s = w / 400;
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const red = (a, r) => { const x = Math.round((200 + Math.cos(a) * r * k) * s), y = h - 1 - Math.round((200 + Math.sin(a) * r * k) * s); let best = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) best = Math.max(best, px[(Y * w + X) * 4]); } return best; };
  const mid = (b0 + b1) / 2, points = { 'inner arc near the first ray': [.2, t0], 'inner arc, middle': [mid, t0], 'inner arc near the last ray': [3.7, t0],
    'outer arc near the first ray': [.2, r1], 'outer arc, middle': [mid, r1], 'outer arc near the last ray': [3.7, r1], 'first ray': [b0, 70], 'last ray': [b1, 70],
    'inside (tint only)': [mid, 70], 'outside': [(b1 + b0 + 2 * Math.PI) / 2, 70] };
  const out = {}; Object.entries(points).forEach(([name, [a, r]]) => { out[name] = red(a, r); });
  g.destroy(); box.remove();
  return out; }"""


def shapes(browser):
    ctx, page = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900})
    found = page.evaluate(REFLEX)
    numbers['wedge wider than pi (red, background 11)'] = found
    pieces = {k: v for k, v in found.items() if k not in ('inside (tint only)', 'outside')}
    record('A wedge wider than π: every piece of its outline is drawn', all(v >= 60 for v in pieces.values()), found)
    record('A wedge wider than π: its tint inside, nothing outside', 11 < found['inside (tint only)'] < 30 and found['outside'] <= 12, found)
    ctx.close()


# ----- camera parity -----------------------------------------------------------------------------------------------------
STATE = """() => { const g = TauExplorer.graph, s = TauExplorer.getState();
  return { t: { x: g.transform.x, y: g.transform.y, k: g.transform.k }, focus: g.lastFocus, view: s.view, id: s.id, layer: s.layer, hash: location.hash.replace(/&?renderer=(gl|svg)/, '') }; }"""


def close(a, b):
    return all(abs(a[key] - b[key]) <= 1e-6 * max(1, abs(a[key]), abs(b[key])) for key in ('x', 'y', 'k'))


def camera_parity(browser):
    pages = [open_page(browser, r, viewport={'width': 1440, 'height': 900}) for r in ('svg', 'gl')]
    (ctx_svg, svg), (ctx_gl, gl) = pages
    record('Camera parity: GL page draws with GL', drawing(gl) == 'gl')
    roadmap = svg.evaluate("""() => { const u = TauExplorer.getUniverse(); return u.constellations.filter(c => !c.unmapped && c.starIds.length >= 3).sort((a, b) => b.starIds.length - a.starIds.length || (a.id < b.id ? -1 : 1))[0].id; }""")
    group = svg.evaluate("() => TauExplorer.getUniverse().galaxies.filter(g => g.sector)[2].id")

    def box(page):
        return page.evaluate("() => TauExplorer.graph.chartBox()")

    steps = [
        ('home', lambda p: home(p)),
        ('wheel in at a point', lambda p: (p.mouse.move(box(p)['left'] + 700, box(p)['top'] + 300), p.mouse.wheel(0, -240))),
        ('wheel out at another point', lambda p: (p.mouse.move(box(p)['left'] + 300, box(p)['top'] + 500), p.mouse.wheel(0, 120))),
        ('drag', lambda p: (p.mouse.move(box(p)['left'] + 600, box(p)['top'] + 400), p.mouse.down(), p.mouse.move(box(p)['left'] + 520, box(p)['top'] + 350, steps=8), p.mouse.move(box(p)['left'] + 450, box(p)['top'] + 330, steps=8), p.mouse.up())),
        ('zoom in button', lambda p: p.click('#zoom-in')),
        ('zoom out button twice', lambda p: (p.click('#zoom-out'), p.wait_for_timeout(300), p.click('#zoom-out'))),
        ('open a roadmap (zoomTo, animated)', lambda p: p.evaluate("id => TauExplorer.openItem(id)", roadmap)),
        ('fit button', lambda p: p.click('#fit-graph')),
        ('fitAll', lambda p: p.evaluate("() => { TauExplorer.graph.fitAll(true); }")),
        ('resize (aspect change)', lambda p: p.set_viewport_size({'width': 900, 'height': 900})),
        ('address change to an area', lambda p: p.evaluate("id => { location.hash = '#view=group&id=' + encodeURIComponent(id) + '&renderer=' + TauExplorer.renderer.asked; }", group)),
        ('resize back', lambda p: p.set_viewport_size({'width': 1440, 'height': 900})),
        ('zoomTo the roadmap without animation', lambda p: p.evaluate("id => { TauExplorer.graph.zoomTo(id, false); }", roadmap)),
        ('wheel out far', lambda p: (p.mouse.move(box(p)['left'] + 640, box(p)['top'] + 360), [p.mouse.wheel(0, 400) for _ in range(4)])),
    ]
    compared = 0
    for name, act in steps:
        for page in (svg, gl):
            act(page)
        for page in (svg, gl):
            settle(page, 900)
        a, b = svg.evaluate(STATE), gl.evaluate(STATE)
        compared += 1
        record('Camera parity after %s: the same transform within 1e-6' % name, close(a['t'], b['t']), {'svg': a, 'gl': b})
        record('Camera parity after %s: the same focus, view and address' % name, {k: a[k] for k in ('focus', 'view', 'id', 'layer', 'hash')} == {k: b[k] for k in ('focus', 'view', 'id', 'layer', 'hash')}, {'svg': a, 'gl': b})
    numbers['camera steps'] = compared

    # No frame without a change: two seconds idle draw nothing.
    gl.mouse.move(5, 5); settle(gl, 600)
    before = gl.evaluate("() => TauExplorer.graph.frames")
    gl.wait_for_timeout(2000)
    after = gl.evaluate("() => ({ frames: TauExplorer.graph.frames, pending: TauExplorer.graph.renderScheduled })")
    numbers['idle frames over 2 s'] = after['frames'] - before
    record('Idle: no frame drawn over 2 s with nothing changing', after['frames'] == before and not after['pending'], [before, after])
    gl.evaluate("() => { TauExplorer.graph.zoomIn(); }"); settle(gl, 600)
    moved = gl.evaluate("() => TauExplorer.graph.frames") - after['frames']
    numbers['frames for a 140 ms zoom'] = moved
    record('A camera change draws frames (and only while it lasts)', 1 <= moved <= 40, moved)
    ctx_svg.close(); ctx_gl.close()


# ----- fallback, navigation, errors -----------------------------------------------------------------------------------------
NO_WEBGL2 = """(() => { const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === 'webgl2' ? null : get.call(this, type, ...rest); }; })();"""


# The GL renderer's constructor fails after it has put its canvas in the box (its camera cannot bind): the box is left
# clean for the SVG renderer.
BIND_FAILS = """(() => { let camera; Object.defineProperty(window, 'TauGLCamera', { configurable: true, get: () => camera,
  set: value => { camera = Object.assign({}, value, { bindZoom: () => { throw new Error('test: bindZoom fails'); } }); } }); })();"""
# What a fallback must hand over: the state captureState() gives, but the stars' ages (they move on), and the progress.
SNAP = """id => { const g = TauExplorer.graph, s = g.captureState(), c = g.debugState().constellations.find(c => c.id === id);
  s.stars = Object.fromEntries(Object.entries(s.stars).map(([key, star]) => [key, star.state])); return { state: s, progress: c && c.progress, drawing: TauExplorer.renderer.drawing, note: TauExplorer.renderer.note }; }"""
# Something of each kind to hand over, set on the GL renderer: a roadmap selected, references shown, the disk open,
# landed counts and progress.
DRESS = """id => { const g = TauExplorer.graph; TauExplorer.openItem(id); g.setReferences(true); g.setDisk('open', false); g.setLanded({ [id]: 3 }); g.setProgress({ [id]: 37 }); }"""


def same_state(name, before, after, roadmap, hover=True):
    a, b = dict(before['state']), dict(after['state'])
    ca, cb = a.pop('camera'), b.pop('camera')
    # hover False: the pointer rests on a mark after the swap, and the SVG renderer built under it hovers that mark, as
    # its own rules have it (bindInteractions: a mouseenter, which the browser gives new marks under a resting pointer,
    # hovers unless the camera travelled since the pointer last moved, and a new graph has had no travel).
    if not hover:
        a.pop('hoveredId', None); b.pop('hoveredId', None)
    record(name + ': the camera is kept', close(ca, cb), [ca, cb])
    record(name + ': selection, references, disk, landed counts and open pull requests are kept', a == b and a['selectedId'] == roadmap and a['diskState'] == 'open' and a['showReferences'] and a['landed'] == {roadmap: 3}, [a, b])
    record(name + ': the progress given is kept', before['progress'] == 37 and after['progress'] == 37, [before['progress'], after['progress']])


def fallback(browser):
    ctx, page = open_page(browser, 'gl', init=NO_WEBGL2, viewport={'width': 1440, 'height': 900})
    info = page.evaluate("() => ({ renderer: TauExplorer.renderer, svg: !!document.querySelector('#graph svg.tau-graph'), canvas: !!document.querySelector('#graph canvas.tau-graph-gl'), visible: TauExplorer.graph.debugState().visible })")
    record('Without WebGL2, #renderer=gl draws with the SVG renderer', info['renderer']['drawing'] == 'svg' and info['svg'] and not info['canvas'] and info['visible']['constellations'] > 0, info)
    ctx.close()

    errors_before = len(errors)
    ctx, page = open_page(browser, 'gl', init=BIND_FAILS, viewport={'width': 1440, 'height': 900})
    info = page.evaluate("""() => { const box = document.getElementById('graph'); return { renderer: TauExplorer.renderer, canvases: box.querySelectorAll('canvas.tau-graph-gl').length,
      graphs: box.querySelectorAll('svg.tau-graph').length, hidden: box.querySelectorAll(':scope > svg[aria-hidden="true"]').length, visible: TauExplorer.graph.debugState().visible }; }""")
    record('A GL constructor failing part-way: the SVG renderer in a clean box', info['renderer']['drawing'] == 'svg' and 'bindZoom fails' in (info['renderer']['note'] or '') and info['canvases'] == 0 and info['graphs'] == 1 and info['hidden'] == 0 and info['visible']['constellations'] > 0, info)
    page.wait_for_timeout(2500)
    record('A GL constructor failing part-way: no error afterwards (its context let go)', len(errors) == errors_before, errors[errors_before:])
    ctx.close()

    ctx, page = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900}, forced_colors='active')
    info = page.evaluate("() => ({ renderer: TauExplorer.renderer, canvas: !!document.querySelector('#graph canvas.tau-graph-gl') })")
    record('Forced colours at start-up: the SVG renderer', info['renderer']['drawing'] == 'svg' and info['renderer']['note'] == 'forced colours' and not info['canvas'], info)
    ctx.close()

    # Forced colours turned on during a drag: the swap waits for the drag's end, then hands everything over.
    ctx, page = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900})
    roadmap = page.evaluate("() => TauExplorer.getUniverse().constellations.filter(c => !c.unmapped && c.starIds.length >= 3)[5].id")
    page.evaluate(DRESS, roadmap); settle(page, 800)
    # Something hovered to hand over (the GL renderer has no marks to hover yet), and a drag that ends near the chart's
    # top-left corner, where the pointer should rest over empty space after the swap.
    page.evaluate("id => { TauExplorer.graph.hoveredId = id; }", roadmap)
    b = page.evaluate("() => TauExplorer.graph.chartBox()")
    page.mouse.move(b['left'] + 400, b['top'] + 300); page.mouse.down(); page.mouse.move(b['left'] + 200, b['top'] + 150, steps=6); page.mouse.move(b['left'] + 10, b['top'] + 10, steps=6)
    # (GL draws the open disk, whose items the drag's path may cross, entering and leaving them as the SVG page's
    # DOM would: the hover to hand over is set again where the drag rests.)
    page.evaluate("id => { TauExplorer.graph.hoveredId = id; }", roadmap)
    page.emulate_media(forced_colors='active'); page.wait_for_timeout(400)
    during = page.evaluate(SNAP, roadmap)
    record('Forced colours turned on during a drag: GL until the drag ends', during['drawing'] == 'gl' and page.evaluate("() => TauExplorer.graph.failed") == 'forced colours', during)
    page.mouse.up(); settle(page, 600)
    after = page.evaluate(SNAP, roadmap)
    record('Forced colours turned on during a drag: then the SVG renderer', after['drawing'] == 'svg' and after['note'] == 'forced colours', after)
    under = page.evaluate("() => TauExplorer.graph.pick(10, 10)")
    numbers['after the drag, under the resting pointer (SVG)'] = under
    same_state('Forced colours at run time', during, after, roadmap, hover=under is None)
    record('Forced colours at run time: the hover handed over (the pointer resting over empty space)', under is not None or after['state']['hoveredId'] == roadmap, [under, after['state']['hoveredId']])
    ctx.close()

    # The device pixel ratio changed at run time (DevTools' device metrics): the canvas is sized again and drawn.
    ctx, page = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900})
    # Whether the browser tells a page of the change at all: a query for the present ratio, as graph.js and graph-gl.js watch.
    before = page.evaluate("""() => { window.__ratioTold = false; const q = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      q.addEventListener('change', () => { window.__ratioTold = true; });
      return { width: TauExplorer.graph.canvas.width, frames: TauExplorer.graph.frames, ratio: devicePixelRatio }; }""")
    cdp = ctx.new_cdp_session(page)
    cdp.send('Emulation.setDeviceMetricsOverride', {'width': 1440, 'height': 900, 'deviceScaleFactor': 1.5, 'mobile': False})
    settle(page, 600)
    after = page.evaluate("() => ({ width: TauExplorer.graph.canvas.width, box: TauExplorer.graph.chartBox().width, frames: TauExplorer.graph.frames, ratio: devicePixelRatio, drawing: TauExplorer.renderer.drawing, told: window.__ratioTold })")
    numbers['pixel ratio change'] = [before, after]
    if after['told']:
        record('A device pixel ratio changed at run time: the canvas is sized for it and drawn', after['ratio'] == 1.5 and after['width'] == round(after['box'] * 1.5) and after['frames'] > before['frames'] and after['drawing'] == 'gl', [before, after])
    else:
        # This browser does not tell a page that the emulated ratio changed (no media query change event, the watch's
        # only signal), so the watch cannot be checked here; the canvas must still take the new ratio at the next resize.
        numbers['pixel ratio change'].append('the browser fired no media query change for the emulated ratio: the watch is not checked')
        cdp.send('Emulation.setDeviceMetricsOverride', {'width': 1400, 'height': 900, 'deviceScaleFactor': 1.5, 'mobile': False}); settle(page, 600)
        resized = page.evaluate("() => ({ width: TauExplorer.graph.canvas.width, box: TauExplorer.graph.chartBox().width, ratio: devicePixelRatio, drawing: TauExplorer.renderer.drawing })")
        numbers['pixel ratio change'].append(resized)
        record('A device pixel ratio changed at run time: the canvas takes it at the next resize (the change event cannot be emulated)', resized['ratio'] == 1.5 and resized['width'] == round(resized['box'] * 1.5) and resized['drawing'] == 'gl', [before, after, resized])
    cdp.detach()
    ctx.close()

    ctx, page = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900})
    roadmap = page.evaluate("() => TauExplorer.getUniverse().constellations.filter(c => !c.unmapped && c.starIds.length >= 3)[5].id")
    page.evaluate("id => TauExplorer.openItem(id)", roadmap); settle(page, 1000)
    # The page's own things over the map (the legend's twinkling swatch among them) are left out of the pictures.
    page.add_style_tag(content=HIDE_CONTROLS + " .graph-shell > :not(#graph) { display: none !important; }")
    # Lost and given back within the grace: the GL renderer stays and draws again.
    page.evaluate("() => { const g = TauExplorer.graph; window.__lose = g.gl.getExtension('WEBGL_lose_context'); window.__lose.loseContext(); }")
    page.wait_for_timeout(500)
    lost = page.evaluate("() => ({ lost: TauExplorer.graph.lost, drawing: TauExplorer.renderer.drawing })")
    page.evaluate("() => window.__lose.restoreContext()"); page.wait_for_timeout(2500)
    back = page.evaluate("() => ({ drawing: TauExplorer.renderer.drawing, lost: TauExplorer.graph.lost, frames: TauExplorer.graph.frames })")
    record('A context lost and given back within 2 s: still GL, drawing again', lost['lost'] and back['drawing'] == 'gl' and not back['lost'] and back['frames'] > 0, [lost, back])
    gl_image = shot(page)
    record('After the context came back the chart is not blank', int(gl_image.max()) > 40, int(gl_image.max()))
    # Lost and given back three times in a row, each within the grace: still GL, drawing, and the picture the same.
    cycles = []
    for _ in range(3):
        page.evaluate("() => window.__lose.loseContext()"); page.wait_for_timeout(300)
        page.evaluate("() => window.__lose.restoreContext()"); page.wait_for_timeout(700)
        cycles.append(page.evaluate("() => ({ drawing: TauExplorer.renderer.drawing, lost: TauExplorer.graph.lost, frames: TauExplorer.graph.frames, failed: TauExplorer.graph.failed })"))
    page.wait_for_timeout(1600)
    again = shot(page)
    cycles.append(page.evaluate("() => ({ drawing: TauExplorer.renderer.drawing, lost: TauExplorer.graph.lost, frames: TauExplorer.graph.frames, failed: TauExplorer.graph.failed })"))
    record('A context lost and given back three times in a row: still GL, drawing, never failed', all(c['drawing'] == 'gl' and not c['lost'] and not c['failed'] for c in cycles) and cycles[-1]['frames'] > back['frames'], cycles)
    if shots:
        compare('Context restored once and after three losses', gl_image, again)
    record('After three losses the picture is the one before', int(np.abs(again - gl_image).max()) <= 2, int(np.abs(again - gl_image).max()))
    # Lost for good: the SVG renderer takes over with everything captureState() hands over, and the progress.
    page.evaluate(DRESS, roadmap); settle(page, 800)
    before = page.evaluate(SNAP, roadmap)
    page.evaluate("() => TauExplorer.graph.gl.getExtension('WEBGL_lose_context').loseContext()")
    page.wait_for_timeout(1500)
    still = page.evaluate("() => TauExplorer.renderer.drawing")
    page.wait_for_timeout(1300)
    after = page.evaluate("() => { const g = TauExplorer.graph; return { renderer: TauExplorer.renderer, camera: g.captureCamera(), canvas: !!document.querySelector('#graph canvas.tau-graph-gl'), svg: !!document.querySelector('#graph svg.tau-graph'), visible: g.debugState().visible, hash: location.hash }; }")
    record('A context lost for good: GL until 2 s have passed', still == 'gl', still)
    record('A context lost for good: then the SVG renderer, in the same box', after['renderer']['drawing'] == 'svg' and after['svg'] and not after['canvas'] and after['visible']['constellations'] > 0, after)
    same_state('A context lost for good', before, page.evaluate(SNAP, roadmap), roadmap)
    page.evaluate("() => { TauExplorer.graph.zoomIn(); }"); settle(page, 500)
    record('After the fallback the SVG map answers the camera', page.evaluate("() => TauExplorer.graph.transform.k") > after['camera']['k'])
    ctx.close()


def navigation_and_errors(browser):
    errors.clear()
    ctx, page = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900})
    record('Session: drawing with GL', drawing(page) == 'gl')
    u = page.evaluate("""() => { const u = TauExplorer.getUniverse(); return { roadmap: u.constellations.filter(c => !c.unmapped && c.starIds.length >= 3)[0].id, group: u.galaxies[0].id }; }""")
    page.evaluate("id => TauExplorer.openItem(id)", u['roadmap']); settle(page, 900)
    record('Navigation: opening a roadmap keeps renderer=gl in the address', 'renderer=gl' in page.evaluate("location.hash"), page.evaluate("location.hash"))
    page.click('#close-inspector'); settle(page, 300)
    page.evaluate("id => TauExplorer.navigate({view:'group',id,selected:null})", u['group']); settle(page, 900)
    record('Navigation: an area keeps renderer=gl in the address', 'renderer=gl' in page.evaluate("location.hash"), page.evaluate("location.hash"))
    page.evaluate("() => TauExplorer.ascend()"); settle(page, 900)
    record('Navigation: back to the atlas keeps renderer=gl', 'renderer=gl' in page.evaluate("location.hash"), page.evaluate("location.hash"))
    page.go_back(); settle(page, 900)
    record('Navigation: the browser back button keeps renderer=gl', 'renderer=gl' in page.evaluate("location.hash"), page.evaluate("location.hash"))
    # A short session: select, clear, zoom, resize, the disk opened and closed, the sidebar.
    page.evaluate("id => TauExplorer.openItem(id)", u['roadmap']); settle(page, 700)
    page.keyboard.press('Escape'); settle(page, 300)
    page.click('#zoom-in'); settle(page, 300); page.click('#zoom-out'); settle(page, 300)
    b = page.evaluate("() => TauExplorer.graph.chartBox()")
    page.mouse.move(b['left'] + 500, b['top'] + 300); page.mouse.wheel(0, -200); settle(page, 300)
    page.mouse.click(b['left'] + 500, b['top'] + 300); settle(page, 300)
    page.set_viewport_size({'width': 1000, 'height': 700}); settle(page, 600)
    page.set_viewport_size({'width': 1440, 'height': 900}); settle(page, 600)
    page.evaluate("() => { TauExplorer.graph.toggleDisk(); }"); settle(page, 900)
    disk = page.evaluate("() => TauExplorer.graph.diskState")
    page.evaluate("() => { TauExplorer.graph.toggleDisk(); }"); settle(page, 900)
    page.click('[data-view="subjects"]'); settle(page, 600)
    page.click('[data-view="all"]'); settle(page, 900)
    page.evaluate("() => { TauExplorer.graph.setReferences(true); TauExplorer.graph.setProgress({}); TauExplorer.graph.debugState(); TauExplorer.graph.restoreState(TauExplorer.graph.captureState()); }")
    settle(page, 500)
    record('Session: the disk opened (its state) and closed', disk == 'open' and page.evaluate("() => TauExplorer.graph.diskState") == 'closed', disk)
    record('Session: still drawing with GL', drawing(page) == 'gl')
    record('Session: no console errors with #renderer=gl', not errors, errors)
    ctx.close()
    # The default is the SVG renderer, and an address without the parameter does not gain it.
    ctx, page = open_page(browser, None, viewport={'width': 1440, 'height': 900})
    page.evaluate("id => TauExplorer.openItem(id)", u['roadmap']); settle(page, 700)
    record('Default: no renderer in the address draws with SVG and adds no parameter', drawing(page) == 'svg' and 'renderer=' not in page.evaluate("location.hash"), page.evaluate("location.hash"))
    ctx.close()


# ----- recorded SVG references (svg_tape.py, --svg-refs) ---------------------------------------------------------------
import io as _io
import random as _random

import urllib.parse as _urlparse
sys.path.insert(0, str(Path(__file__).resolve().parent))
import svg_tape  # noqa: E402

TAPE = [None]  # the running part's tape, if any (open_page goes through it for SVG pages)
TIMING_PARTS = ('hovercost', 'namestiming', 'livetiming')  # measure milliseconds: always live
PAGE_FILE = Path(_urlparse.unquote(_urlparse.urlparse(url).path)) if url.startswith('file:') else None
REFS_ROOT = svg_tape.default_root(REPO)
REPLAYED = []  # [part, outcomes, numbers]: the parts played back in this run (for --svg-refs-check)


def refs_path(part, browser):
    """The tape of a part: keyed by the SVG page without its GL scripts, the browser, its flags and the drawing mode."""
    key = svg_tape.key_of(['gl-suite', part, svg_tape.file_hash(PAGE_FILE), browser.version, chrome if gpu else None, LAUNCH,
                           'gpu' if gpu else 'software', FIXED_SETTLE])
    return REFS_ROOT / ('gpu' if gpu else 'software') / ('%s-%s.zip' % (part, key))


def refs_file(request_url):
    """A file the SVG page loaded: (its name for the record, its path), or (None, None) for what is not a file."""
    if not request_url.startswith('file:'):
        return None, None
    path = Path(_urlparse.unquote(_urlparse.urlparse(request_url).path))
    try:
        return str(path.relative_to(PAGE_FILE.parent)), path
    except ValueError:
        return str(path), path


def part_state():
    return {'checks': len(checks), 'outcomes': len(outcomes), 'failed': len(failed), 'errors': len(errors), 'numbers': dict(numbers),
            'profile': len(PROFILE['checks'])}


def restore_state(st):
    del checks[st['checks']:]; del outcomes[st['outcomes']:]; del failed[st['failed']:]; del errors[st['errors']:]
    numbers.clear(); numbers.update(st['numbers']); del PROFILE['checks'][st['profile']:]


def close_contexts(browser):
    for c in list(browser.contexts):
        try:
            c.close()
        except Exception:
            pass


def smoke_part(part, run, browser):
    """--smoke: the part up to its marker (SMOKE_UNTIL), its recorded SVG references played if there are any (a miss,
    or none: its SVG pages live, nothing recorded)."""
    t0, how = _time.time(), 'live'
    ended = None
    if SVG_REFS != 'off' and PAGE_FILE is not None:
        tape, why = svg_tape.Tape.load(refs_path(part, browser), on_error=errors.append, resolve=lambda rel: PAGE_FILE.parent / rel)
        if tape is not None:
            st, out, real = part_state(), _io.StringIO(), sys.stdout
            sys.stdout, TAPE[0] = out, tape
            try:
                run(browser)
            except SmokeDone as e:
                ended = str(e)
            except svg_tape.TapeMiss:
                pass
            finally:
                TAPE[0], sys.stdout = None, real
                tape.close()
                if tape.missed is None:
                    real.write(out.getvalue()); real.flush()
            close_contexts(browser)
            if tape.missed is None:
                how = 'played back'
            else:
                restore_state(st)
                why = 'the record did not answer (%s)' % tape.missed[:200]
        if how == 'live':
            print('svg-refs %s: %s; SVG pages live (smoke records nothing)' % (part, why), flush=True)
    if how == 'live':
        try:
            run(browser)
        except SmokeDone as e:
            ended = str(e)
        close_contexts(browser)
    print('smoke %s: %s, %s (%.0f s)' % (part, 'ended at ' + repr(ended[:60]) if ended else 'NO MARKER MET: the whole part ran',
                                          how, _time.time() - t0), flush=True)


def run_part(part, run, browser):
    if SMOKE:
        return smoke_part(part, run, browser)
    if SVG_REFS == 'off' or part in TIMING_PARTS or PAGE_FILE is None:
        return run(browser)
    path = refs_path(part, browser)
    if SVG_REFS in ('auto', 'use'):
        tape, why = svg_tape.Tape.load(path, on_error=errors.append, resolve=lambda rel: PAGE_FILE.parent / rel)
        if tape is not None:
            st, t0, out, real = part_state(), _time.time(), _io.StringIO(), sys.stdout
            # The part's output held until it is known the record answered every call (else it runs again live and
            # only that run's checks are printed).
            sys.stdout, TAPE[0] = out, tape
            try:
                run(browser)
                tape.finish()
            except svg_tape.TapeMiss:
                pass
            finally:
                TAPE[0], sys.stdout = None, real
                tape.close()
                if tape.missed is None:
                    real.write(out.getvalue()); real.flush()
            if tape.missed is None:
                print('svg-refs %s: played back (%d of %d SVG calls, %.0f s)' % (part, tape.pos, len(tape.entries), _time.time() - t0), flush=True)
                REPLAYED.append([part, outcomes[st['outcomes']:], {k: v for k, v in numbers.items() if k not in st['numbers']}])
                return
            restore_state(st)
            close_contexts(browser)
            why = 'the record did not answer (%s)' % tape.missed[:400]
        print('svg-refs %s: %s; running live' % (part, why), flush=True)
    if SVG_REFS == 'use':
        return run(browser)
    tape = svg_tape.Tape('record', path, meta={'part': part, 'test': svg_tape.source_hash(__file__, svg_tape.__file__), 'browser': browser.version,
                                               'recorded': _time.strftime('%Y-%m-%dT%H:%M:%SZ', _time.gmtime())}, on_error=errors.append)
    TAPE[0], ok = tape, False
    try:
        run(browser)
        ok = True
    finally:
        TAPE[0] = None
        if ok:
            tape.save(refs_file)
            print('svg-refs %s: recorded (%d SVG calls, %d pictures)%s' % (part, len(tape.entries), tape.blobs,
                  '; not replayable, live every time: ' + tape.cannot_why if tape.cannot_why else ''), flush=True)
        else:
            tape.discard()


def refs_check(browser):
    """--svg-refs-check N: N parts played back run again live; their checks' outcomes and compared numbers must agree."""
    if not SVG_REFS_CHECK or not REPLAYED:
        return
    runs = dict(PARTS_RUN)
    for part, got, nums in _random.sample(REPLAYED, min(SVG_REFS_CHECK, len(REPLAYED))):
        st, out, real = part_state(), _io.StringIO(), sys.stdout
        # The played-back run's numbers taken out, so that what the live run sets is its own.
        before = set(st['numbers']) - set(nums)
        for k in nums:
            numbers.pop(k, None)
        sys.stdout = out
        try:
            profile_mark(part)  # (the part's own name: open_page sets the GL page up by it)
            runs[part](browser)
        except Exception as e:  # noqa: BLE001
            outcomes.append(('(the live run raised %s: %s)' % (type(e).__name__, str(e)[:200]), False))
        finally:
            sys.stdout = real
        live, live_numbers = outcomes[st['outcomes']:], {k: v for k, v in numbers.items() if k not in before}
        restore_state(st)
        close_contexts(browser)
        a, b = dict(got), dict(live)
        problems = ['%s: played back %s, live %s' % (n, a.get(n, 'absent'), b.get(n, 'absent')) for n in list(a) + [n for n in b if n not in a] if a.get(n) != b.get(n)]
        worst = {}
        for name in set(nums) & set(live_numbers):
            x, y = nums[name], live_numbers[name]
            if not (isinstance(x, dict) and isinstance(y, dict) and 'mean' in x and 'mean' in y):
                continue
            for key, limit in limits(name).items():
                try:
                    d = abs(measure(x, key) - measure(y, key))
                except (KeyError, TypeError, ZeroDivisionError):
                    continue
                if d == d:
                    worst[name + ' ' + key] = round(d / limit, 3) if limit else d
                if d > limit:
                    problems.append('%s %s: played back %.4g, live %.4g (limit %s)' % (name, key, measure(x, key), measure(y, key), limit))
        top = sorted(worst.items(), key=lambda kv: -kv[1])[:5]
        print('svg-refs check %s: %d checks, %d compared numbers; largest differences as a share of their limits: %s' % (part, len(a), len(worst), top), flush=True)
        record('Recorded SVG references of %s: a live run agrees (outcomes, and numbers within their limits)' % part, not problems, problems[:20])


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=LAUNCH, **({'executable_path': chrome} if gpu and chrome else {}))
    probe = browser.new_page()
    info = probe.evaluate("() => { const gl = document.createElement('canvas').getContext('webgl2'); const d = gl && gl.getExtension('WEBGL_debug_renderer_info'); return gl ? (d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : null; }")
    probe.close()
    numbers['context'] = info
    record('A WebGL2 context is available', bool(info), info)
    PARTS_RUN = (('screenshots', screenshots), ('clouds', clouds), ('pixels', pixels), ('export', export_and_print), ('shapes', shapes), ('camera', camera_parity), ('fallback', fallback), ('session', navigation_and_errors), ('livehandover', live_handed_over))
    if only is not None and only not in dict(PARTS_RUN):
        sys.exit('validate_gl_browser.py: --only %s: no such part (parts: %s)' % (only, ', '.join(dict(PARTS_RUN))))
    for part, run in PARTS_RUN:
        if only == part or only is None:
            profile_mark(part)
            run_part(part, run, browser)
    refs_check(browser)
    profile_mark('end')
    browser.close()
record('No page errors', not errors, errors)
numbers['timing'] = profile_summary()
print('timing', json.dumps(numbers['timing']), flush=True)
print(json.dumps({'checks': len(checks), 'numbers': numbers, 'failed': failed, 'passed': not failed}, indent=2, default=str))
sys.exit(1 if failed else 0)
