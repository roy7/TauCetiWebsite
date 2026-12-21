#!/usr/bin/env python3
"""Records the fixture of the GL renderer's Mathlib disk: from the SVG renderer's
page, at a dozen cameras (the peek, the open disk framed, finer, with an item selected or hovered, crowded at the rim,
mid-animation, a phone, a small chart), what its collectDisk was given (the scale, the cull, the item highlighted, the
thresholds), the items it returned and the names it collected (copied as it pushed them), with the chart's size, the
camera, the view (visibleRect(0)), the disk's state and whether it moves; and the disk itself (its sectors and items as
the page has them; the dust left out). gl-disk.test.mjs replays them in plain Node.

  python3 atlas/tests/record_gl_disk_fixture.py [PAGE_URL] [OUT]   (default: index.html beside atlas/, and
  atlas/tests/fixtures/gl/disk.json). Needs Playwright's Chromium; run it on a machine for browser runs."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
args = [a for a in sys.argv[1:]]
url = (args[0] if args else (REPO / 'index.html').as_uri()).split('#')[0]
# The fixture's shape: raised when it changes, and checked first by the Node test that reads it.
FIXTURE_VERSION = 1
out = Path(args[1]) if len(args) > 1 else REPO / 'tests' / 'fixtures' / 'gl' / 'disk.json'

# collectDisk's call at this camera, its inputs and outputs copied (a render, as a frame makes it).
CAPTURE = """() => { const g = TauExplorer.graph, original = g.collectDisk; let got = null;
  g.collectDisk = function (k, rect, labels, active, T) { const from = labels.length; const items = original.call(this, k, rect, labels, active, T);
    got = { k, rect: { ...rect }, activeId: active, T: { ...T }, items: items.map(d => d.id), labels: JSON.parse(JSON.stringify(labels.slice(from))) }; return items; };
  try { g.settlePan(true); g.render(); } finally { g.collectDisk = original; }
  const t = g.transform, chart = g.visibleRect(0), sel = g.selectedId, u = TauExplorer.getUniverse();
  const active = got.activeId != null && u.disk.items.some(d => d.id === got.activeId) ? got.activeId : null;
  return { ...got, width: g.width, height: g.height, x: t.x, y: t.y, chart: { ...chart }, state: g.diskState, animating: !!g.diskAnimating,
    selected: sel, active }; }"""
CAMERAS = """() => { const g = TauExplorer.graph, u = TauExplorer.getUniverse(), W = g.width, H = g.height, t = g.diskTransform(), o = g.overviewTransform(), d = u.disk;
  const cam = (x, y, k) => ({ x: W / 2 - x * k, y: H / 2 - y * k, k, width: W, height: H });
  const best = d.sectors.slice().sort((a, b) => b.items - a.items || (a.id < b.id ? -1 : 1))[0], m = (best.a0 + best.a1) / 2;
  const at = (f, k) => cam(Math.cos(m) * d.outer * f, Math.sin(m) * d.outer * f, k);
  return { overview: { x: o.x, y: o.y, k: o.k, width: W, height: H }, framed: { x: t.x, y: t.y, k: t.k, width: W, height: H },
    fine3: at(.62, t.k * 3), fine12: at(.55, t.k * 12), rim: at(.97, t.k * 6), closeIn: at(.4, t.k * 40) }; }"""


def open_page(browser, w, h):
    page = browser.new_page(viewport={'width': w, 'height': h})
    if url.startswith('file:'):
        page.route('http://**/*', lambda route: route.abort()); page.route('https://**/*', lambda route: route.abort())
    page.goto(url + '#renderer=svg', wait_until='load')
    page.wait_for_function('!!window.TauExplorer', timeout=30000)
    page.evaluate('() => TauExplorer.lazy.all()')
    page.evaluate("TauExplorer.navigate({view:'all',id:null,layer:null,selected:null})")
    page.wait_for_timeout(1000)
    page.evaluate("() => { TauExplorer.graph.fitAll(false); }")
    page.wait_for_timeout(500)
    return page


def at(page, name, camera, state='open', selected=None, hovered=None, animating=False):
    page.evaluate("""([c, state, s, h, animating]) => { const g = TauExplorer.graph; g.select(s); g.setDisk(state, false); g.hoveredId = h; g.restoreCamera(c);
      if (animating) g.diskAnimating = true; }""", [camera, state, selected, hovered, animating])
    got = page.evaluate(CAPTURE)
    page.evaluate("() => { const g = TauExplorer.graph; g.diskAnimating = false; g.hoveredId = null; }")
    return {'name': name, **got}


with sync_playwright() as p:
    browser = p.chromium.launch(args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'])
    page = open_page(browser, 1440, 900)
    cams = page.evaluate(CAMERAS)
    cameras = [at(page, 'peek over the overview', cams['overview'], 'peek'), at(page, 'open at the overview', cams['overview']), at(page, 'open framed', cams['framed']),
               at(page, 'open fine 3', cams['fine3']), at(page, 'open fine 12', cams['fine12']), at(page, 'rim crowd', cams['rim']), at(page, 'close in', cams['closeIn']),
               at(page, 'framed, mid-animation', cams['framed'], animating=True), at(page, 'closed', cams['framed'], 'closed')]
    items = page.evaluate("c => { const g = TauExplorer.graph; g.setDisk('open', false); g.restoreCamera(c); g.settlePan(true); g.render(); return g.visible.disk.map(d => [d.id, d.tier]); }", cams['fine3'])
    header = next(i for i, t in items[40:] if t != 1)
    landmark = next(i for i, t in items[10:] if t == 1)
    far = page.evaluate("() => TauExplorer.getUniverse().disk.items.find(d => d.tier !== 1 && Math.hypot(d.x, d.y) > 900).id")
    cameras += [at(page, 'fine 3, a header item selected', cams['fine3'], selected=header), at(page, 'fine 3, a landmark hovered', cams['fine3'], hovered=landmark),
                at(page, 'fine 3, hovered and selected', cams['fine3'], selected=landmark, hovered=header), at(page, 'framed, a far header item hovered', cams['framed'], hovered=far),
                at(page, 'peek, a far header item hovered', cams['overview'], 'peek', hovered=far)]
    disk = page.evaluate("""() => { const u = TauExplorer.getUniverse(), d = u.disk;
      return { core: { id: u.core.id, x: u.core.x, y: u.core.y, r: u.core.r }, disk: { inner: d.inner, outer: d.outer, dust: [],
        sectors: d.sectors.map(s => ({ id: s.id, sectorId: s.sectorId, label: s.label, short: s.short, code: s.code, a0: s.a0, a1: s.a1, items: s.items })),
        items: d.items.map(x => ({ id: x.id, name: x.name, title: x.title, tier: x.tier, importance: x.importance, x: x.x, y: x.y, theorem: x.theorem })) } }; }""")
    page.close()
    for w, h, name in ((390, 844, 'phone framed'), (560, 900, 'small chart framed')):
        page = open_page(browser, w, h)
        c = page.evaluate("() => { const g = TauExplorer.graph, t = g.diskTransform(); return { x: t.x, y: t.y, k: t.k, width: g.width, height: g.height }; }")
        cameras.append(at(page, name, c))
        page.close()
    browser.close()
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps({'source': 'record_gl_disk_fixture.py: the SVG renderer\'s collectDisk at each camera', 'version': FIXTURE_VERSION, **disk, 'cameras': cameras}, separators=(',', ':')) + '\n')
print('wrote', out, out.stat().st_size, 'bytes;', [(c['name'], len(c['items']), len(c['labels'])) for c in cameras])
