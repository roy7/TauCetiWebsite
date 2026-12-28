#!/usr/bin/env python3
"""Records the fixture of the GL renderer's names: from the SVG renderer's page, fully measured
(every name's lines measured, as the GL renderer measures them), at about ten cameras:
  - the universe's parts the names read (fields, areas, empty sectors, the core; every roadmap; the layers and papers of
    the roadmaps some camera resolves), the chart's size, the camera, thresholds(), the scale that frames each field, the
    control boxes (overlayBoxes) and the SVG's measured widths (widthCache) of every candidate's lines;
  - the candidates as collectScene made them (copied as renderLabels receives them, before it changes them), and its
    placement (shown, fallback, box, x, y, anchor, above), with the flags debugState() reports;
  - at the camera with a fallback name, six solves made while holding (as during a drag, at successive cameras of the
    same scale), with the hold memory before and after each;
gl-names.test.mjs replays them in plain Node.

  python3 atlas/tests/record_gl_names_fixture.py [PAGE_URL] [OUT]   (default: index.html beside atlas/, and
  atlas/tests/fixtures/gl/names.json). Needs Playwright's Chromium; run it on a machine for browser runs."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
args = [a for a in sys.argv[1:]]
url = (args[0] if args else (REPO / 'index.html').as_uri()).split('#')[0]
# The fixture's shape: raised when it changes, and checked first by the Node test that reads it.
FIXTURE_VERSION = 1
out = Path(args[1]) if len(args) > 1 else REPO / 'tests' / 'fixtures' / 'gl' / 'names.json'

# Every line measured: names placed once more after measuring the ones left out (settleNames), until none is due.
SETTLE = """() => { const g = TauExplorer.graph; for (let i = 0; i < 12; i++) { g.settleNames = true; g.render(); if (!g.labelsDue) break; } return !g.labelsDue; }"""
# The renderer's solve at this camera, its candidates copied on the way in, its placement on the way out.
CAPTURE = """() => { const g = TauExplorer.graph, original = g.renderLabels, copy = l => JSON.parse(JSON.stringify({ ...l, members: l.members ? [...l.members] : undefined }));
  let got = null;
  g.renderLabels = function (labels, k) { const before = labels.map(copy); const result = original.call(this, labels, k);
    got = { labels: before, placed: labels.map(l => ({ id: l.id, shown: !!l.shown, fallback: !!l.fallback, box: l.box || null, x: l.x, y: l.y, anchor: l.anchor, above: !!l.above })) }; return result; };
  try { g.render(); } finally { g.renderLabels = original; }
  const v = g.visible, d = g.debugState ? null : null, u = TauExplorer.getUniverse(), w = {};
  got.labels.forEach(l => l.lines.forEach((line, i) => { const key = l.font + (l.kind === 'card' && i === 0 ? 'u' : 'n') + '|' + line; if (g.widthCache.has(key)) w[key] = g.widthCache.get(key); }));
  const t = g.transform;
  return { ...got, widths: w, width: g.width, height: g.height, transform: { x: t.x, y: t.y, k: t.k }, T: g.thresholds(), active: g.activeId(), overlays: g.overlayBoxes(),
    rect: g.cullRect(), framed: (u.fields || []).map(f => g.transformFor(g.footprint(f.id)).k),
    visible: { galaxies: v.galaxies.map(x => x.id), constellations: v.constellations.map(x => [x.id, !!x.resolved]), stars: v.stars.map(x => x.id) },
    flags: { labelVisible: (u.fields || []).map(f => !!f.labelVisible), headingVisible: u.galaxies.map(x => !!x.headingVisible), nameVisible: u.constellations.map(x => !!x.nameVisible), starNameVisible: [], starNamed: u.stars.filter(x => x.nameVisible).map(x => x.id) },
    memory: g.fallbackSpots ? { k: g.fallbackSpots.k, width: g.fallbackSpots.width, height: g.fallbackSpots.height, spots: [...g.fallbackSpots.spots] } : null }; }"""
CAMERAS = """() => { const g = TauExplorer.graph, u = TauExplorer.getUniverse(), W = g.width, H = g.height, o = g.overviewTransform();
  const cam = t => ({ x: t.x, y: t.y, k: t.k, width: W, height: H });
  const frame = (id, top) => cam(g.transformWithHeadroom(g.footprint(id), top, 8));
  const sectors = u.galaxies.filter(x => x.sector).sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1));
  const member = u.galaxies.filter(x => x.fieldId).sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1))[0];
  const roadmap = u.constellations.filter(c => !c.unmapped).sort((a, b) => b.starIds.length - a.starIds.length || (a.id < b.id ? -1 : 1))[0];
  const core = u.core, k = o.k * 2.5;
  // The roadmap with most papers, close enough that they are named (r·k at 1.25 times graph.js's artefactName).
  const papers = u.constellations.filter(c => !c.unmapped && (c.artefactIds || []).length).sort((a, b) => b.artefactIds.length - a.artefactIds.length || (a.id < b.id ? -1 : 1))[0];
  const pk = papers ? 1.25 * g.thresholds().artefactName / papers.r : 1;
  return { papers: papers ? { x: W / 2 - papers.x * pk, y: H / 2 - papers.y * pk, k: pk, width: W, height: H } : null, overview: cam(o), sector: frame(sectors[0].id, 44), area: frame(member.id, 44), roadmap: frame(roadmap.id, 36), roadmapId: roadmap.id, memberId: member.id,
    edges: { x: W / 2 - core.x * k, y: H / 2 - core.y * k, k, width: W, height: H } }; }"""
UNIVERSE = """keep => { const u = TauExplorer.getUniverse(), wanted = new Set(keep), pick = (o, keys) => { const out = {}; keys.forEach(key => { if (o[key] !== undefined) out[key] = o[key]; }); return out; };
  const stars = [], artefacts = [];
  const constellations = u.constellations.map(c => { const take = wanted.has(c.id);
    if (take) { c.starIds.forEach(id => { const s = u.byId.get(id); if (s) stars.push({ ...pick(s, ['id', 'label', 'x', 'y', 'r', 'room', 'nearest', 'top', 'constellationId']), planetIds: (s.planetIds || []).length ? [0] : [] }); });
      (c.artefactIds || []).forEach(id => { const a = u.byId.get(id); if (a) artefacts.push(pick(a, ['id', 'label', 'x', 'y', 'constellationId'])); }); }
    return { ...pick(c, ['id', 'label', 'x', 'y', 'r', 'spacing', 'unmapped', 'galaxyId']), starIds: take ? c.starIds : [], artefactIds: take ? (c.artefactIds || []) : [] }; });
  return { layout: u.layout, core: u.core ? pick(u.core, ['id', 'x', 'y', 'r', 'label']) : null,
    fields: (u.fields || []).map(f => pick(f, ['id', 'label', 'short', 'caption', 'code', 'x', 'y', 'w', 'h', 'left', 'right', 'top', 'bottom', 'a0', 'a1', 'r0', 'r1', 'hubRadius', 'labelSpots', 'count', 'galaxyIds'])),
    galaxies: u.galaxies.map(x => pick(x, ['id', 'label', 'short', 'caption', 'code', 'x', 'y', 'rx', 'ry', 'w', 'top', 'bottom', 'left', 'right', 'a0', 'a1', 'r0', 'r1', 'hubRadius', 'labelSpots', 'fieldId', 'count', 'sector', 'constellationIds'])),
    emptySectors: (u.emptySectors || []).map(s => pick(s, ['id', 'label', 'short', 'code', 'a0', 'a1', 'spots'])), constellations, stars, artefacts }; }"""
def open_page(browser, w, h):
    page = browser.new_page(viewport={'width': w, 'height': h})
    if url.startswith('file:'):
        page.route('http://**/*', lambda route: route.abort()); page.route('https://**/*', lambda route: route.abort())
    page.goto(url + '#renderer=svg', wait_until='load')
    page.wait_for_function('!!window.TauExplorer', timeout=15000)
    page.evaluate('() => TauExplorer.lazy.all()')
    page.evaluate("TauExplorer.navigate({view:'all',id:null,layer:null,selected:null})")
    page.wait_for_timeout(1000)
    page.evaluate("() => TauExplorer.graph.fitAll(false)")
    page.wait_for_timeout(500)
    return page


def at(page, camera, selected=None):
    page.evaluate("([c, s]) => { const g = TauExplorer.graph; g.select(s); g.restoreCamera(c); g.render(); }", [camera, selected])
    page.wait_for_timeout(200)
    settled = page.evaluate(SETTLE)
    return {**page.evaluate(CAPTURE), 'settled': settled}


with sync_playwright() as p:
    browser = p.chromium.launch(args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'])
    cameras, resolved = [], set()
    page = open_page(browser, 1440, 900)
    cams = page.evaluate(CAMERAS)
    # papers: none when the data homes no paper on a roadmap (so far: neither renderer names one).
    for name in ('overview', 'edges', 'sector', 'area', 'roadmap', 'papers'):
        if cams[name]:
            cameras.append({'name': name, **at(page, cams[name])})
    cameras.append({'name': 'roadmap selected', **at(page, cams['area'], cams['roadmapId'])})
    cameras.append({'name': 'area selected', **at(page, cams['overview'], cams['memberId'])})
    page.evaluate("() => TauExplorer.graph.select(null)")
    page.close()
    for w, h, name in ((390, 844, 'phone overview'), (1024, 640, 'overview 1024'), (1440, 320, 'short chart')):
        page = open_page(browser, w, h)
        c = page.evaluate("() => { const g = TauExplorer.graph, o = g.overviewTransform(); return { x: o.x, y: o.y, k: o.k, width: g.width, height: g.height }; }")
        cameras.append({'name': name, **at(page, c)})
        page.close()
    # The camera with a fallback name (the first found), and six solves while holding there.
    fall = next((c for c in cameras if any(p['fallback'] for p in c['placed'])), None)
    drag = None
    if fall:
        size = (fall['width'], fall['height'])
        page = open_page(browser, *size)
        t = fall['transform']
        at(page, {**t, 'width': size[0], 'height': size[1]})
        drag = {'camera': fall['name'], 'frames': []}
        for i in range(1, 7):
            moved = {'x': t['x'] + i * 23, 'y': t['y'] + i * 9, 'k': t['k']}
            before = page.evaluate("() => { const m = TauExplorer.graph.fallbackSpots; return m ? { k: m.k, width: m.width, height: m.height, spots: [...m.spots] } : null; }")
            page.evaluate("t => { const g = TauExplorer.graph; g.holding = true; g.transform = d3.zoomIdentity.translate(t.x, t.y).scale(t.k); g.mirrorZoom(); }", moved)
            frame = page.evaluate(CAPTURE)
            drag['frames'].append({'before': before, **frame})
        page.evaluate("() => { TauExplorer.graph.holding = false; }")
        page.close()
    for c in cameras + (drag['frames'] if drag else []):
        resolved.update(cid for cid, r in c['visible']['constellations'] if r)
    page = open_page(browser, 1440, 900)
    universe = page.evaluate(UNIVERSE, sorted(resolved))
    page.close()
    browser.close()
# Kept small: the visible lists were for choosing the universe's parts; the flags as 0/1, the layers' as the ids of
# those named.
for c in cameras + (drag['frames'] if drag else []):
    c.pop('visible', None)
    c['starNamed'] = c['flags'].pop('starNamed')
    c['flags'] = {key: [int(v) for v in values] for key, values in c['flags'].items() if key != 'starNameVisible'}
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps({'source': 'record_gl_names_fixture.py: the SVG renderer\'s names at each camera, fully measured', 'version': FIXTURE_VERSION, 'universe': universe,
                           'cameras': cameras, 'drag': drag}, separators=(',', ':')) + '\n')
print('wrote', out, out.stat().st_size, 'bytes;', [(c['name'], len(c['labels']), sum(p['shown'] for p in c['placed']), sum(p['fallback'] for p in c['placed']), c['settled']) for c in cameras],
      'drag', drag and drag['camera'])
