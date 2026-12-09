#!/usr/bin/env python3
"""Browser checks for the GL renderer's first step (DESIGN-V2.md, step G1a), chosen with #renderer=gl:

- screenshots at fixed cameras against the SVG renderer of the same page with every layer GL does not draw yet hidden
  (the overview, two sector zooms, one of them with its area highlighted, a deep zoom at zone 8-10 and scale 900, a
  phone held sideways whose chart is under 160 px, the overview at a device pixel ratio of 1.25), with two controls that
  must fail (the SVG's dust hidden, and the GL camera moved by 3 px);
- the camera after the same gestures on both renderers (wheel, drag, zoom buttons, a roadmap opened, fit, a resize, an
  address change), and the same focus;
- no frame drawn while nothing changes;
- the fallback to the SVG renderer without WebGL2, and after a context lost for good (keeping camera and selection),
  and no fallback when the context comes back in time;
- #renderer=gl kept in the address through navigation;
- no console errors through a short session.

Usage: validate_gl_browser.py [PAGE_URL] [--shots DIR] [--only PART]   (default page: index.html beside atlas/, as the
other suites). --shots DIR keeps each camera's svg, gl and diff images there (PNG). --only runs one part: screenshots,
camera, fallback or session.
Needs a WebGL2 context: headless Chromium gives one through SwiftShader (--enable-unsafe-swiftshader)."""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from io import BytesIO
from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
args = sys.argv[1:]
shots = Path(args[args.index('--shots') + 1]) if '--shots' in args else None
only = args[args.index('--only') + 1] if '--only' in args else None
positional = [a for i, a in enumerate(args) if not a.startswith('--') and (i == 0 or args[i - 1] not in ('--shots', '--only'))]
url = (positional[0] if positional else (REPO / 'index.html').as_uri()).split('#')[0]
checks, errors, numbers = [], [], {}
LAUNCH = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']

# Pass thresholds for a screenshot against the SVG renderer, over the chart's box: the largest mean absolute difference
# of a channel (of 255) and the share of pixels whose largest channel difference is over 24. Antialiasing differs along
# every edge: the shaders' coverage is exact in area, while the SVG renderer's (Skia's software rasteriser, here)
# comes in quarter steps and leaves out faint edge pixels, so its specks of dust carry about 12% less light (median, in
# this headless Chromium) and differ pixel by pixel. Cameras where dust shows allow that (the phone's chart, all dust,
# shows it most); cameras with only the guides and an area's outline are held much tighter, as a missing 1 px line
# changes few pixels. Each kind has a control that must fail: dust hidden, a camera 3 px off, the outline hidden, the
# rules hidden; the dusty controls come out at about twice the dusty limits.
DUSTY = (3., .02)
LINES = {'Sector zoom highlighted': (.2, .0012), 'Deep zoom': (.1, .0002)}

# Every layer of the SVG renderer that the GL renderer does not draw in this step, and the page's own controls over the
# map (on both pages, so that the whole chart is compared).
HIDE_SVG = """.tau-layer-disk, .tau-layer-core, .tau-layer-landed, .tau-layer-route, .tau-layer-constellation, .tau-layer-figure,
  .tau-layer-link, .tau-layer-star, .tau-layer-planet, .tau-layer-artefact, .tau-layer-live, .tau-ring-label, canvas.tau-live-canvas,
  svg.tau-above { display: none !important; }"""
HIDE_CONTROLS = """.graph-tools, .graph-hint, .atlas-progress, #graph-empty { display: none !important; }"""


def record(name, ok, detail=None):
    checks.append(name)
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok or detail is None else ': ' + json.dumps(detail, default=str)[:2000]), flush=True)
    if not ok:
        print(json.dumps({'failedCheck': name, 'detail': detail, 'checks': checks, 'pageErrors': errors}, indent=2, default=str))
        raise AssertionError(name)


def settle(page, ms=400):
    page.wait_for_timeout(ms)
    page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")


def open_page(browser, renderer, record_errors=True, init=None, **context):
    ctx = browser.new_context(**context)
    if init:
        ctx.add_init_script(init)
    page = ctx.new_page()
    if record_errors:
        page.on('pageerror', lambda error: errors.append('pageerror: ' + str(error)))
        # Resource loads the offline page cannot make (the site bar's files, the network) fail on either renderer.
        page.on('console', lambda m: errors.append('console: ' + m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    if url.startswith('file:'):
        page.route('http://**/*', lambda route: route.abort())
        page.route('https://**/*', lambda route: route.abort())
    page.goto(url + ('#renderer=' + renderer if renderer else ''), wait_until='load')
    page.wait_for_function('!!window.TauExplorer', timeout=15000)
    page.evaluate('() => TauExplorer.lazy.all()')
    settle(page, 800)
    return ctx, page


def drawing(page):
    return page.evaluate("() => TauExplorer.renderer.drawing")


def home(page):
    page.evaluate("TauExplorer.navigate({view:'all',id:null,layer:null,selected:null})")
    settle(page, 500)
    page.evaluate("() => TauExplorer.graph.fitAll(false)")
    settle(page, 300)


# ----- screenshots -----------------------------------------------------------------------------------------------------
def shot(page):
    box = page.evaluate("() => { const b = TauExplorer.graph.chartBox(); return { x: b.left, y: b.top, width: b.width, height: b.height }; }")
    return np.asarray(Image.open(BytesIO(page.screenshot(clip=box))).convert('RGB')).astype(np.int16)


def compare(name, svg, gl, keep=True):
    if svg.shape != gl.shape:
        record(name + ': the two screenshots have the same size', False, [svg.shape, gl.shape])
    diff = np.abs(svg - gl)
    result = {'mean': [round(float(diff[..., c].mean()), 4) for c in range(3)], 'share24': round(float((diff.max(axis=2) > 24).mean()), 6),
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


def limits(name):
    return next((v for k, v in LINES.items() if name.startswith(k)), DUSTY)


def passes(result, name):
    mean, share = limits(name)
    return max(result['mean']) <= mean and result['share24'] <= share


def camera_to(page, camera):
    page.evaluate("c => { const g = TauExplorer.graph; g.restoreCamera(c); }", camera)


def screenshot_pair(svg_page, gl_page, name, camera, highlight=None):
    for page in (svg_page, gl_page):
        page.evaluate("id => TauExplorer.graph.select(id)", highlight)
        camera_to(page, camera)
        settle(page, 500)
    same = svg_page.evaluate("() => TauExplorer.graph.captureCamera()") == gl_page.evaluate("() => TauExplorer.graph.captureCamera()")
    record(name + ': both renderers have the same camera', same)
    return compare(name, shot(svg_page), shot(gl_page))


CAMERAS = """() => { const g = TauExplorer.graph, u = TauExplorer.getUniverse(), W = g.width, H = g.height;
  const at = (x, y, k) => ({ x: W / 2 - x * k, y: H / 2 - y * k, k, width: W, height: H });
  const sectors = u.galaxies.filter(x => x.sector).sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1));
  const frame = id => { const t = g.transformWithHeadroom(g.footprint(id), 44, 8); return { x: t.x, y: t.y, k: t.k, width: W, height: H }; };
  const o = g.overviewTransform();
  // Deep: the outermost even ring (zone 8 or 10) where it crosses a major rule, at scale 900, both in view.
  const ring = u.guides.rings.filter(r => r.distance % 2 === 0).pop(), rule = u.guides.rules.filter(r => r.major)[3] || u.guides.rules[0];
  const c = Math.cos(rule.angle), s = Math.sin(rule.angle), R = ring.radius + .25;
  return { overview: { x: o.x, y: o.y, k: o.k, width: W, height: H }, sectorLarge: frame(sectors[0].id), sectorSmall: frame(sectors[sectors.length - 1].id),
    smallId: sectors[sectors.length - 1].id, largeId: sectors[0].id, deep: at(c * R - s * .2, s * R + c * .2, 900), ring: ring.distance, rule: rule.angle }; }"""


def screenshots(browser):
    ctx_svg, svg = open_page(browser, 'svg', viewport={'width': 1440, 'height': 900})
    ctx_gl, gl = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900})
    record('Screenshots: the GL page draws with GL', drawing(gl) == 'gl', gl.evaluate("() => TauExplorer.renderer"))
    svg.add_style_tag(content=HIDE_SVG + HIDE_CONTROLS); gl.add_style_tag(content=HIDE_CONTROLS)
    home(svg); home(gl)
    cams = svg.evaluate(CAMERAS)
    numbers['cameras'] = cams
    deep = 'Deep zoom zone %d scale 900' % cams['ring']
    for name, camera, highlight in (('Overview', cams['overview'], None), ('Sector zoom', cams['sectorLarge'], None),
                                    ('Sector zoom highlighted', cams['sectorSmall'], cams['smallId']), (deep, cams['deep'], None)):
        result = screenshot_pair(svg, gl, name, camera, highlight)
        if name == deep:
            numbers['GL frame at the deep camera (software GL)'] = gl.evaluate("() => TauExplorer.graph.debugState().gl")
        record('Screenshot %s within the thresholds (mean <= %s, share over 24 <= %s)' % ((name,) + limits(name)), passes(result, name), result)
    # Controls: a layer missing or misplaced must fail the thresholds of its camera.
    def control(name, camera, highlight, hide, shift=0):
        for page in (svg, gl):
            page.evaluate("id => TauExplorer.graph.select(id)", highlight)
        moved = dict(camera); moved['x'] += shift
        camera_to(svg, camera); camera_to(gl, moved)
        style = svg.add_style_tag(content=hide + ' { display: none !important; }') if hide else None
        settle(svg, 500); settle(gl, 500)
        result = compare('Control ' + name, shot(svg), shot(gl), keep=False)
        if style:
            style.evaluate("e => e.remove()")
        record('Control %s fails the thresholds of its camera' % name, not passes(result, name), result)
    control('Overview, the SVG dust hidden', cams['overview'], None, '.tau-dust')
    control('Sector zoom, the GL camera 3 px right', cams['sectorLarge'], None, None, 3)
    control('Sector zoom highlighted, the SVG outline hidden', cams['sectorSmall'], cams['smallId'], '.tau-galaxy-ring')
    control('Deep zoom, the SVG rules hidden', cams['deep'], None, '.tau-sector-rule')
    ctx_svg.close(); ctx_gl.close()

    # A phone held sideways with a roadmap open: the chart is under 160 px and the map is drawn at 160 and scaled into it.
    for scale, viewport, label in ((1, {'width': 568, 'height': 320}, 'Phone landscape roadmap open'), (1.25, {'width': 1440, 'height': 900}, 'Overview at pixel ratio 1.25')):
        ctx_svg, svg = open_page(browser, 'svg', viewport=viewport, device_scale_factor=scale)
        ctx_gl, gl = open_page(browser, 'gl', viewport=viewport, device_scale_factor=scale)
        svg.add_style_tag(content=HIDE_SVG + HIDE_CONTROLS); gl.add_style_tag(content=HIDE_CONTROLS)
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
        record('Screenshot %s within the thresholds (mean <= %s, share over 24 <= %s)' % ((label,) + limits(label)), passes(result, label), result)
        ctx_svg.close(); ctx_gl.close()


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
        ('fitAll', lambda p: p.evaluate("() => TauExplorer.graph.fitAll(true)")),
        ('resize (aspect change)', lambda p: p.set_viewport_size({'width': 900, 'height': 900})),
        ('address change to an area', lambda p: p.evaluate("id => { location.hash = '#view=group&id=' + encodeURIComponent(id) + '&renderer=' + TauExplorer.renderer.asked; }", group)),
        ('resize back', lambda p: p.set_viewport_size({'width': 1440, 'height': 900})),
        ('zoomTo the roadmap without animation', lambda p: p.evaluate("id => TauExplorer.graph.zoomTo(id, false)", roadmap)),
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
    gl.evaluate("() => TauExplorer.graph.zoomIn()"); settle(gl, 600)
    moved = gl.evaluate("() => TauExplorer.graph.frames") - after['frames']
    numbers['frames for a 140 ms zoom'] = moved
    record('A camera change draws frames (and only while it lasts)', 1 <= moved <= 40, moved)
    ctx_svg.close(); ctx_gl.close()


# ----- fallback, navigation, errors -----------------------------------------------------------------------------------------
NO_WEBGL2 = """(() => { const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === 'webgl2' ? null : get.call(this, type, ...rest); }; })();"""


def fallback(browser):
    ctx, page = open_page(browser, 'gl', init=NO_WEBGL2, viewport={'width': 1440, 'height': 900})
    info = page.evaluate("() => ({ renderer: TauExplorer.renderer, svg: !!document.querySelector('#graph svg.tau-graph'), canvas: !!document.querySelector('#graph canvas.tau-graph-gl'), visible: TauExplorer.graph.debugState().visible })")
    record('Without WebGL2, #renderer=gl draws with the SVG renderer', info['renderer']['drawing'] == 'svg' and info['svg'] and not info['canvas'] and info['visible']['constellations'] > 0, info)
    ctx.close()

    ctx, page = open_page(browser, 'gl', viewport={'width': 1440, 'height': 900})
    roadmap = page.evaluate("() => TauExplorer.getUniverse().constellations.filter(c => !c.unmapped && c.starIds.length >= 3)[5].id")
    page.evaluate("id => TauExplorer.openItem(id)", roadmap); settle(page, 1000)
    # Lost and given back within the grace: the GL renderer stays and draws again.
    page.evaluate("() => { const g = TauExplorer.graph; window.__lose = g.gl.getExtension('WEBGL_lose_context'); window.__lose.loseContext(); }")
    page.wait_for_timeout(500)
    lost = page.evaluate("() => ({ lost: TauExplorer.graph.lost, drawing: TauExplorer.renderer.drawing })")
    page.evaluate("() => window.__lose.restoreContext()"); page.wait_for_timeout(2500)
    back = page.evaluate("() => ({ drawing: TauExplorer.renderer.drawing, lost: TauExplorer.graph.lost, frames: TauExplorer.graph.frames })")
    record('A context lost and given back within 2 s: still GL, drawing again', lost['lost'] and back['drawing'] == 'gl' and not back['lost'] and back['frames'] > 0, [lost, back])
    gl_image = shot(page)
    record('After the context came back the chart is not blank', int(gl_image.max()) > 40, int(gl_image.max()))
    # Lost for good: the SVG renderer takes over with the same camera and selection.
    before = page.evaluate("() => { const g = TauExplorer.graph; return { camera: g.captureCamera(), selectedId: g.selectedId, state: TauExplorer.getState().selected }; }")
    page.evaluate("() => TauExplorer.graph.gl.getExtension('WEBGL_lose_context').loseContext()")
    page.wait_for_timeout(1500)
    still = page.evaluate("() => TauExplorer.renderer.drawing")
    page.wait_for_timeout(1300)
    after = page.evaluate("() => { const g = TauExplorer.graph; return { renderer: TauExplorer.renderer, camera: g.captureCamera(), selectedId: g.selectedId, canvas: !!document.querySelector('#graph canvas.tau-graph-gl'), svg: !!document.querySelector('#graph svg.tau-graph'), visible: g.debugState().visible, hash: location.hash }; }")
    record('A context lost for good: GL until 2 s have passed', still == 'gl', still)
    record('A context lost for good: then the SVG renderer, in the same box', after['renderer']['drawing'] == 'svg' and after['svg'] and not after['canvas'] and after['visible']['constellations'] > 0, after)
    record('A context lost for good: the camera is kept', close(before['camera'], after['camera']), [before, after])
    record('A context lost for good: the selection is kept', before['selectedId'] == roadmap and after['selectedId'] == roadmap, [before, after])
    page.evaluate("() => TauExplorer.graph.zoomIn()"); settle(page, 500)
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
    page.evaluate("() => TauExplorer.graph.toggleDisk()"); settle(page, 900)
    disk = page.evaluate("() => TauExplorer.graph.diskState")
    page.evaluate("() => TauExplorer.graph.toggleDisk()"); settle(page, 900)
    page.click('[data-view="subjects"]'); settle(page, 600)
    page.click('[data-view="all"]'); settle(page, 900)
    page.evaluate("() => { TauExplorer.graph.setReferences(true); TauExplorer.graph.setProgress({}); TauExplorer.graph.tabStops(); TauExplorer.graph.pick(10, 10); TauExplorer.graph.screenOf('x'); TauExplorer.graph.tooltipOf('x'); TauExplorer.graph.debugState(); TauExplorer.graph.restoreState(TauExplorer.graph.captureState()); }")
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


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=LAUNCH)
    probe = browser.new_page()
    info = probe.evaluate("() => { const gl = document.createElement('canvas').getContext('webgl2'); const d = gl && gl.getExtension('WEBGL_debug_renderer_info'); return gl ? (d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : null; }")
    probe.close()
    numbers['context'] = info
    record('A WebGL2 context is available', bool(info), info)
    for part, run in (('screenshots', screenshots), ('camera', camera_parity), ('fallback', fallback), ('session', navigation_and_errors)):
        if only in (None, part):
            run(browser)
    browser.close()
record('No page errors', not errors, errors)
print(json.dumps({'checks': len(checks), 'numbers': numbers, 'passed': True}, indent=2, default=str))
