#!/usr/bin/env python3
"""Browser checks for the GL renderer's first step (DESIGN-V2.md, step G1a), chosen with #renderer=gl:

- screenshots at fixed cameras against the SVG renderer of the same page with every layer GL does not draw yet hidden
  (the overview, two sector zooms, one of them with its area highlighted, a deep zoom at zone 8-10 and scale 900, the
  same across the angle's ±π cut, a field star close up, the inside of an area at scale 3 where only its tint shows,
  the near dust alone at scale 0.75, a phone held sideways whose chart is under 160 px, the overview at a device pixel
  ratio of 1.25), with a control for every layer drawn that must fail (that layer hidden on the SVG side: dust, near
  dust, the outline, the rules, the rings, the field's stars, the tints; and the GL camera moved by 3 px);
- the outline of a wedge wider than π (a test-only universe in a GL graph of its own), every piece of it drawn;
- the camera after the same gestures on both renderers (wheel, drag, zoom buttons, a roadmap opened, fit, a resize, an
  address change), and the same focus;
- no frame drawn while nothing changes;
- the fallback to the SVG renderer without WebGL2, when the GL renderer fails part-way through its constructor (a
  clean box), with forced colours at start-up and turned on at run time (waiting for a drag to end), and after a context
  lost for good, keeping the state captureState() hands over (camera, selection, references, disk, landed counts, open
  pull requests) and the progress given; no fallback when the context comes back in time, several times in a row;
- a device pixel ratio changed at run time (DevTools' device metrics) sizes the canvas again (where the browser fires
  no media query change for an emulated ratio, as headless Chromium does, at the next resize);
- #renderer=gl kept in the address through navigation;
- no console errors through a short session.

Usage: validate_gl_browser.py [PAGE_URL] [--shots DIR] [--only PART] [--no-stop]   (default page: index.html beside
atlas/, as the other suites). --shots DIR keeps each camera's svg, gl and diff images there (PNG). --only runs one part:
screenshots, shapes, camera, fallback or session. --no-stop reports every failed check and goes on (for measuring).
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
no_stop = '--no-stop' in args
positional = [a for i, a in enumerate(args) if not a.startswith('--') and (i == 0 or args[i - 1] not in ('--shots', '--only'))]
url = (positional[0] if positional else (REPO / 'index.html').as_uri()).split('#')[0]
checks, errors, numbers, failed = [], [], {}, []
LAUNCH = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']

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
LIMITS = {'Sector zoom highlighted': {'mean': .2, 'share24': .0012}, 'Deep zoom': {'mean': .1, 'share24': .0002, 'share12': .0002},
          'Field star': {'mean': .03, 'share8': .0004}, 'Inside an area': {'mean': .5}, 'Near dust': {'block8': .03, 'share12': .004}}

# Every layer of the SVG renderer that the GL renderer does not draw in this step, and the page's own controls over the
# map (on both pages, so that the whole chart is compared).
HIDE_SVG = """.tau-layer-disk, .tau-layer-core, .tau-layer-landed, .tau-layer-route, .tau-layer-constellation, .tau-layer-figure,
  .tau-layer-link, .tau-layer-star, .tau-layer-planet, .tau-layer-artefact, .tau-layer-live, .tau-ring-label, canvas.tau-live-canvas,
  svg.tau-above { display: none !important; }"""
HIDE_CONTROLS = """.graph-tools, .graph-hint, .atlas-progress, #graph-empty { display: none !important; }"""


def record(name, ok, detail=None):
    checks.append(name)
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok or detail is None else ': ' + json.dumps(detail, default=str)[:2000]), flush=True)
    if not ok and no_stop:
        failed.append(name)
    elif not ok:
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


def passes(result, name):
    return all((max(result['mean']) if key == 'mean' else result[key]) <= limit for key, limit in limits(name).items())


def within(name):
    return 'Screenshot %s within the thresholds (%s)' % (name, ', '.join('%s <= %s' % item for item in limits(name).items()))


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
    svg.add_style_tag(content=HIDE_SVG + HIDE_CONTROLS); gl.add_style_tag(content=HIDE_CONTROLS)
    home(svg); home(gl)
    cams = svg.evaluate(CAMERAS)
    numbers['cameras'] = cams
    deep = 'Deep zoom zone %d scale 900' % cams['ring']
    record('A major or minor rule lies outside (-π, π] (the cut camera)', cams['cut'] is not None, cams['cutRule'])
    for name, camera, highlight in (('Overview', cams['overview'], None), ('Sector zoom', cams['sectorLarge'], None),
                                    ('Sector zoom highlighted', cams['sectorSmall'], cams['smallId']), (deep, cams['deep'], None),
                                    ('Deep zoom across the ±π cut, rule at %.4f' % cams['cutRule'], cams['cut'], None),
                                    ('Field star at scale 15', cams['field'], None), ('Inside an area at scale 3', cams['tint'], None),
                                    ('Near dust at scale 0.75', cams['near'], None)):
        result = screenshot_pair(svg, gl, name, camera, highlight)
        if name == deep:
            numbers['GL frame at the deep camera (software GL)'] = gl.evaluate("() => TauExplorer.graph.debugState().gl")
        record(within(name), passes(result, name), result)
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
    control('Deep zoom, the SVG distance rings hidden', cams['deep'], None, '.tau-distance-ring')
    control('Deep zoom across the cut, the GL camera 1 px right', cams['cut'], None, None, 1)
    control('Field star, the SVG field stars hidden', cams['field'], None, '.tau-field')
    control('Inside an area, the SVG tints hidden', cams['tint'], None, '.tau-galaxy-disc')
    # The near dust alone is a few faint specks among the rules: its light is compared where it is. The SVG chart with
    # and without its near dust gives the pixels it covers and its light there; the GL chart's light over the same
    # base (the SVG without near dust) must come to the same within a factor of 2. A near speck is .9 px wide: the
    # shaders keep its area (.64 px² of light), while Skia draws so small a round cap with about a pixel's, so here the
    # SVG's carry about 1.5 times the GL's (the far specks, 1.2 to 2 px, about 12% less). The control is the SVG's near
    # dust hidden: its light is 0.
    for page in (svg, gl):
        page.evaluate("() => TauExplorer.graph.select(null)")
        camera_to(page, cams['near'])
    settle(svg, 500); settle(gl, 500)
    with_dust, gl_image = shot(svg), shot(gl)
    style = svg.add_style_tag(content='.tau-dust-near { display: none !important; }'); settle(svg, 300)
    base = shot(svg)
    style.evaluate("e => e.remove()")
    mask = (np.abs(with_dust - base).max(axis=2) > 2) | (np.abs(gl_image - base).max(axis=2) > 2)
    light = lambda image: float((image - base)[mask].mean(axis=1).sum())
    ratio = round(light(with_dust) / max(1., light(gl_image)), 3)
    hidden = round(light(base) / max(1., light(gl_image)), 3)
    numbers['near dust light, SVG over GL'] = {'pixels': int(mask.sum()), 'svg': round(light(with_dust), 1), 'gl': round(light(gl_image), 1), 'ratio': ratio, 'ratio with the SVG near dust hidden': hidden}
    record('Near dust: the GL near dust carries the SVG\'s light within a factor of 2', .5 <= ratio <= 2, numbers['near dust light, SVG over GL'])
    record('Control Near dust, the SVG near dust hidden fails the light ratio', not (.5 <= hidden <= 2), numbers['near dust light, SVG over GL'])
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
        record(within(label), passes(result, label), result)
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


def same_state(name, before, after, roadmap):
    a, b = dict(before['state']), dict(after['state'])
    ca, cb = a.pop('camera'), b.pop('camera')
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
    b = page.evaluate("() => TauExplorer.graph.chartBox()")
    page.mouse.move(b['left'] + 600, b['top'] + 400); page.mouse.down(); page.mouse.move(b['left'] + 560, b['top'] + 380, steps=6)
    page.emulate_media(forced_colors='active'); page.wait_for_timeout(400)
    during = page.evaluate(SNAP, roadmap)
    record('Forced colours turned on during a drag: GL until the drag ends', during['drawing'] == 'gl' and page.evaluate("() => TauExplorer.graph.failed") == 'forced colours', during)
    page.mouse.up(); settle(page, 600)
    after = page.evaluate(SNAP, roadmap)
    record('Forced colours turned on during a drag: then the SVG renderer', after['drawing'] == 'svg' and after['note'] == 'forced colours', after)
    same_state('Forced colours at run time', during, after, roadmap)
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
    for part, run in (('screenshots', screenshots), ('shapes', shapes), ('camera', camera_parity), ('fallback', fallback), ('session', navigation_and_errors)):
        if only in (None, part):
            run(browser)
    browser.close()
record('No page errors', not errors, errors)
print(json.dumps({'checks': len(checks), 'numbers': numbers, 'failed': failed, 'passed': not failed}, indent=2, default=str))
sys.exit(1 if failed else 0)
