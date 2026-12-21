#!/usr/bin/env python3
"""Records the fixture of the GL renderer's per-frame pass (atlas/src/gl/pass.js): the pass's
inputs as the GL scene packs them (scene.js, layoutMarks) and, at a few cameras, the SVG renderer's own decisions (its
visible areas, roadmaps, resolved roadmaps, layers and papers, by id, from collectScene), from the SVG page in a browser.
gl-pass.test.mjs replays them through pass.js in plain Node, with no GL.

  python3 atlas/tests/record_gl_pass_fixture.py [PAGE_URL] [OUT]   (default: index.html beside atlas/ as the browser
  suites, and atlas/tests/fixtures/gl/pass.json)

Only what the cameras need is kept: every area and roadmap, and the layers and papers of the roadmaps that some camera
resolves (the pass reads no other). Needs Playwright's Chromium."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
args = [a for a in sys.argv[1:]]
url = (args[0] if args else (REPO / 'index.html').as_uri()).split('#')[0]
# The fixture's shape: raised when it changes, and checked first by the Node test that reads it.
FIXTURE_VERSION = 1
out = Path(args[1]) if len(args) > 1 else REPO / 'tests' / 'fixtures' / 'gl' / 'pass.json'

# Cameras: the overview, an area framed, a roadmap framed, the same roadmap just under and just over the resolve
# threshold (18 px), and scale 900 on one of its layers.
CAMERAS = """() => { const g = TauExplorer.graph, u = TauExplorer.getUniverse(), W = g.width, H = g.height;
  const at = (x, y, k) => ({ x: W / 2 - x * k, y: H / 2 - y * k, k, width: W, height: H });
  const frame = (id, top) => { const t = g.transformWithHeadroom(g.footprint(id), top, 8); return { x: t.x, y: t.y, k: t.k, width: W, height: H }; };
  const c = u.constellations.filter(c => !c.unmapped && c.starIds.length >= 8).sort((a, b) => b.starIds.length - a.starIds.length || (a.id < b.id ? -1 : 1))[0];
  const o = g.overviewTransform(), s = u.byId.get(c.starIds[0]);
  return [c.id, [['overview', { x: o.x, y: o.y, k: o.k, width: W, height: H }], ['area', frame(c.galaxyId, 44)], ['roadmap', frame(c.id, 36)],
    ['under the resolve threshold', at(c.x, c.y, 17.9 / c.r)], ['over the resolve threshold', at(c.x, c.y, 18.1 / c.r)], ['scale 900 on a layer', at(s.x + s.r, s.y, 900)]]]; }"""
SCENE = """() => { const g = TauExplorer.graph, v = g.visible, rect = g.cullRect();
  return { rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h }, k: g.transform.k,
    areas: v.galaxies.map(d => d.id), roadmaps: v.constellations.map(d => d.id), resolved: v.constellations.filter(d => d.resolved).map(d => d.id),
    stars: v.stars.map(d => d.id), artefacts: (v.artefacts || []).map(d => d.id) }; }"""
# The pass's inputs as the GL renderer packs them, kept for the roadmaps resolved somewhere (keep: their ids).
INPUTS = """keep => { const u = TauExplorer.getUniverse(), m = TauGLScene.pack(u, n => n.progress).marks, p = m.pass, wanted = new Set(keep);
  const list = a => Array.from(a);
  const stars = [], artefacts = [], starFirst = [], starCount = [], artFirst = [], artCount = [];
  m.roadmaps.forEach((c, i) => {
    const take = wanted.has(c.id);
    starFirst.push(stars.length); artFirst.push(artefacts.length);
    if (take) {
      for (let s = p.roadmaps.starFirst[i]; s < p.roadmaps.starFirst[i] + p.roadmaps.starCount[i]; s++) stars.push([m.stars[s].id, p.stars.x[s], p.stars.y[s], p.stars.room[s]]);
      for (let a = p.roadmaps.artFirst[i]; a < p.roadmaps.artFirst[i] + p.roadmaps.artCount[i]; a++) artefacts.push([m.artefacts[a].id, p.artefacts.x[a], p.artefacts.y[a]]);
    }
    starCount.push(stars.length - starFirst[i]); artCount.push(artefacts.length - artFirst[i]);
  });
  return { areas: { ids: u.galaxies.map(g => g.id), x: list(p.areas.x), y: list(p.areas.y), reach: list(p.areas.reach), first: list(p.areas.first), count: list(p.areas.count) },
    roadmaps: { ids: m.roadmaps.map(c => c.id), x: list(p.roadmaps.x), y: list(p.roadmaps.y), r: list(p.roadmaps.r), unmapped: list(p.roadmaps.unmapped), starFirst, starCount, artFirst, artCount },
    stars: { ids: stars.map(s => s[0]), x: stars.map(s => s[1]), y: stars.map(s => s[2]), room: stars.map(s => s[3]) },
    artefacts: { ids: artefacts.map(a => a[0]), x: artefacts.map(a => a[1]), y: artefacts.map(a => a[2]) } }; }"""

with sync_playwright() as p:
    browser = p.chromium.launch(args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'])
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    if url.startswith('file:'):
        page.route('http://**/*', lambda route: route.abort()); page.route('https://**/*', lambda route: route.abort())
    page.goto(url + '#renderer=svg', wait_until='load')
    page.wait_for_function('!!window.TauExplorer', timeout=15000)
    page.evaluate('() => TauExplorer.lazy.all()')
    page.evaluate("TauExplorer.navigate({view:'all',id:null,layer:null,selected:null})")
    page.wait_for_timeout(1000)
    cameras = []
    subject, chosen = page.evaluate(CAMERAS)
    for name, camera in chosen:
        page.evaluate("c => { const g = TauExplorer.graph; g.restoreCamera(c); g.render(); }", camera)
        page.wait_for_timeout(300)
        cameras.append({'name': name, **page.evaluate(SCENE)})
    inputs = page.evaluate(INPUTS, sorted({c for camera in cameras for c in camera['resolved']}))
    browser.close()
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps({'source': 'record_gl_pass_fixture.py: the SVG renderer\'s collectScene at each camera, and the GL scene\'s pass inputs', 'version': FIXTURE_VERSION,
                           'resolve': 18, 'subject': subject, 'inputs': inputs, 'cameras': cameras}, separators=(',', ':')) + '\n')
print('wrote', out, out.stat().st_size, 'bytes,', [(c['name'], len(c['roadmaps']), len(c['resolved']), len(c['stars'])) for c in cameras])
