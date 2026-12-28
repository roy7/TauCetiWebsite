#!/usr/bin/env python3
"""Records the fixture of the GL renderer's links from the SVG renderer's page: at 8 cameras and
6 active objects (the roadmap with the most links, the same with the references on, a layer with links, a paper at two
zooms, an object with no links, and a coarse page's selected roadmap), the links graph.js draws (ids, path, hit path,
mid, width, opacity, dash, arrow, aria-label) with the resolved flags of their ends, the card's caption, prefixes, ends
and boxes for the first link selected, the SVG pick at points along each link's hit curve, across it at 7 -+ .3 px and
.3 px either side of each cut end; and the largest link count per object level in the data (risk 4: the cap and the
table's width). The published map has no papers: four test papers and paper links from three roadmaps are put in.
gl-links.test.mjs (list, cut, labels) and gl-pick.test.mjs (the link tier) replay it in plain Node.

  python3 atlas/tests/record_gl_links_fixture.py [PAGE_URL] [OUT]   (default: index.html beside atlas/, and
  atlas/tests/fixtures/gl/links.json). Needs Playwright's Chromium; run it on a machine for browser runs."""
import json
import sys
from pathlib import Path


REPO = Path(__file__).resolve().parents[1]
args = [a for a in sys.argv[1:]]
url = (args[0] if args else (REPO / 'index.html').as_uri()).split('#')[0]
# The fixture's shape: raised when it changes, and checked first by the Node test that reads it.
FIXTURE_VERSION = 2
out = Path(args[1]) if len(args) > 1 else REPO / 'tests' / 'fixtures' / 'gl' / 'links.json'


def trim(fixture):
    """The edges that touch no object made active in a case never reach a list: each is kept as an empty pair, so that
    the others keep their places (a link's id is its edge's index); the related edges' citations (unread by the links'
    code) dropped; the nodes the kept edges and the active objects name. 13.8 MB down to about 3."""
    active = {c['active'] for c in fixture['cases'] if c['active']}
    u, keep = fixture['universe'], set(active)
    for key in ('starEdges', 'constellationEdges', 'relatedEdges', 'artefactEdges'):
        u[key] = [{k: v for k, v in e.items() if k != 'citations'} if e['source'] in active or e['target'] in active else {'source': '', 'target': ''} for e in u[key]]
        keep |= {e[end] for e in u[key] for end in ('source', 'target')}
    u['nodes'] = [n for n in u['nodes'] if n['id'] in keep]
    return fixture

if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == '--trim':
    path = Path(sys.argv[2]); path.write_text(json.dumps(trim(json.loads(path.read_text())), separators=(',', ':'))); sys.exit(0)


from playwright.sync_api import sync_playwright  # noqa: E402 (after --trim, which needs no browser)

SETUP = """() => { const g = TauExplorer.graph, u = TauExplorer.getUniverse(), n = new Map();
  (u.constellationEdges || []).forEach(e => [e.source, e.target].forEach(id => n.set(id, (n.get(id) || 0) + 1)));
  const c = u.constellations.filter(c => !c.unmapped && n.get(c.id) && c.starIds.length >= 2).sort((a, b) => n.get(b.id) - n.get(a.id) || (a.id < b.id ? -1 : 1))[0];
  const ring = c.r * 1.16, step = Math.min(Math.PI / 9, Math.PI * .8 / 4);
  if (!u.byId.has('test:paper-0')) { u.artefacts = u.artefacts || [];
    c.artefactIds = [0, 1, 2, 3].map(index => { const angle = Math.PI / 2 + (index - 1.5) * step, a = { id: 'test:paper-' + index, label: 'Test paper ' + index, level: 'artefact', constellationId: c.id, x: c.x + Math.cos(angle) * ring, y: c.y + Math.sin(angle) * ring };
      u.artefacts.push(a); u.byId.set(a.id, a); return a.id; });
    const others = u.constellations.filter(o => o !== c && !o.unmapped).slice(0, 3);
    u.artefactEdges = (u.artefactEdges || []).concat(others.map((o, i) => ({ source: o.id, target: 'test:paper-0', count: i === 0 ? 2 : i === 1 ? 0 : 1, whole: i === 1 })), [{ source: c.id, target: 'test:paper-0', count: 0 }]); }
  g.setUniverse(u, { camera: g.captureCamera() });
  const starEdgeEnds = new Map(); (u.starEdges || []).forEach(e => [e.source, e.target].forEach(id => starEdgeEnds.set(id, (starEdgeEnds.get(id) || 0) + 1)));
  const layer = [...starEdgeEnds].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  const lonely = u.constellations.find(o => !n.get(o.id) && !o.unmapped);
  const W = g.width, H = g.height, frame = (id, top) => { const t = g.transformWithHeadroom(g.footprint(id), top, 8); return { x: t.x, y: t.y, k: t.k, width: W, height: H }; };
  const o = g.overviewTransform(), at = (x, y, k) => ({ x: W / 2 - x * k, y: H / 2 - y * k, k, width: W, height: H }), p = u.byId.get('test:paper-0'), s = layer && u.byId.get(layer[0]);
  const count = (edges, ends) => { const m = new Map(); (edges || []).forEach(e => ends(e).forEach(id => m.set(id, (m.get(id) || 0) + 1))); return Math.max(0, ...m.values()); };
  return { roadmap: c.id, layer: layer && layer[0], paper: 'test:paper-0', lonely: lonely && lonely.id,
    largest: { star: count(u.starEdges, e => e.source === e.target ? [e.source] : [e.source, e.target]), constellation: count(u.constellationEdges, e => e.source === e.target ? [e.source] : [e.source, e.target]),
      related: count(u.relatedEdges, e => e.source === e.target ? [e.source] : [e.source, e.target]), artefact: count(u.artefactEdges, e => [e.target]) },
    cameras: { overview: { x: o.x, y: o.y, k: o.k, width: W, height: H }, area: frame(c.galaxyId, 44), roadmap: frame(c.id, 36), layer: s ? frame(s.constellationId, 36) : frame(c.id, 36),
      'paper near': at(p.x, p.y, 40), 'paper far': at(p.x, p.y, 4), 'scale 900 mid-link': at(c.x + 30, c.y, 900), 'off-centre': at(c.x - 200, c.y - 120, 2) } }; }"""
UNIVERSE = """() => { const u = TauExplorer.getUniverse(), node = n => ({ id: n.id, level: n.level, x: n.x, y: n.y, r: n.r, spacing: n.spacing, nearest: n.nearest, unmapped: n.unmapped ? true : undefined, label: n.label, title: n.title });
  return { nodes: [...u.constellations, ...u.stars, ...(u.artefacts || [])].map(node), starEdges: u.starEdges || [], constellationEdges: u.constellationEdges || [], relatedEdges: u.relatedEdges || [], artefactEdges: u.artefactEdges || [] }; }"""
# The links drawn now, the resolved flags of the roadmaps, the card of the first link selected, and the SVG pick at
# points along, across and beyond the cut of each link (box px).
RECORD = """([name, active, refs]) => { const g = TauExplorer.graph, u = g.universe, b = g.chartBox();
  const paths = [...document.querySelectorAll('#graph path.tau-link')], hits = [...document.querySelectorAll('#graph path.tau-link-hit')];
  const links = paths.map((p, i) => { const d = p.__data__, h = hits[i];
    return { id: d.id, path: p.getAttribute('d'), hit: h.getAttribute('d'), mid: [d.mid.x, d.mid.y], width: +p.getAttribute('stroke-width'), opacity: +p.getAttribute('opacity'),
      dash: p.getAttribute('stroke-dasharray'), arrow: !!p.getAttribute('marker-end'), label: h.getAttribute('aria-label') }; });
  const picks = [];
  hits.forEach(h => { const m = h.getScreenCTM(), L = h.getTotalLength(), pt = f => { const p = h.getPointAtLength(L * f), q = new DOMPoint(p.x, p.y).matrixTransform(m); return [q.x - b.left, q.y - b.top]; };
    // The normal from a chord .002 of the length wide centred on the point (a chord .01 long from it tilted the normal
    // on curved links enough to put an 'across 7.3 px' point at 7.0 px: knife-edge).
    [.05, .25, .5, .75, .95].forEach(f => { const a = pt(f), c0 = pt(f - .001), c = pt(f + .001), dx = c[0] - c0[0], dy = c[1] - c0[1], len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
      [0, 6.7, 7.3, -6.7, -7.3].forEach(o => picks.push([a[0] + nx * o, a[1] + ny * o])); });
    // .3 px beyond and before each butt end of the hit curve (the cut), along the curve.
    [0, 1].forEach(f => { const a = pt(f), c = pt(f ? .99 : .01), dx = a[0] - c[0], dy = a[1] - c[1], len = Math.hypot(dx, dy) || 1;
      [.3, -.3].forEach(o => picks.push([a[0] + dx / len * o, a[1] + dy / len * o])); }); });
  // A fourth element, true, where the point is covered (the topmost element there is outside the chart: the page's
  // controls, a phone's sheet), where pick() finds nothing for that reason alone. Points within 1 px of the box's edge left out.
  const graph = document.getElementById('graph');
  const inside = picks.filter(([x, y]) => x >= 1 && y >= 1 && x < b.width - 1 && y < b.height - 1).map(([x, y]) => { const p = g.pick(x, y), top = document.elementFromPoint(b.left + x, b.top + y);
    return [x, y, p ? [p.id, p.tier] : null, !(top && graph.contains(top))]; });
  const resolved = u.constellations.filter(c => c.resolved).map(c => c.id);
  let card = null;
  if (links.length) { g.selectedLinkId = links[0].id; g.render(); const d = g.debugState(); card = d.card; g.selectedLinkId = null; g.render(); }
  return { name, active, showReferences: refs, k: g.transform.k, camera: g.captureCamera(), coarse: g.isCoarse, links, resolved, card, picks: inside }; }"""


def page_for(browser, **context):
    ctx = browser.new_context(**context)
    page = ctx.new_page()
    if url.startswith('file:'):
        page.route('http://**/*', lambda route: route.abort())
        page.route('https://**/*', lambda route: route.abort())
    page.goto(url, wait_until='load')
    page.wait_for_function('!!window.TauExplorer', timeout=15000)
    page.evaluate('() => TauExplorer.lazy.all()')
    page.mouse.move(2, 2)
    page.wait_for_timeout(800)
    return ctx, page


def active_at(page, camera, active, refs):
    page.evaluate("""([c, id, refs]) => { const g = TauExplorer.graph; g.restoreCamera(c); g.setReferences(refs); if (g.isCoarse) { g.selectedId = id; g.hoveredId = null; } else g.hoveredId = id; g.settlePan(true); g.render(); }""", [camera, active, refs])
    page.wait_for_timeout(150)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    ctx, page = page_for(browser, viewport={'width': 1440, 'height': 900})
    setup = page.evaluate(SETUP)
    fixture = {'setup': setup, 'universe': page.evaluate(UNIVERSE), 'cases': []}
    print('setup', json.dumps({k: v for k, v in setup.items() if k != 'cameras'}), flush=True)
    actives = [('roadmap', setup['roadmap'], False), ('roadmap with references', setup['roadmap'], True), ('layer', setup['layer'], False),
               ('paper', setup['paper'], False), ('no links', setup['lonely'], False)]
    for cname, camera in setup['cameras'].items():
        for aname, active, refs in actives:
            if not active or (aname == 'paper' and not cname.startswith('paper')) or (cname.startswith('paper') and aname != 'paper'):
                continue
            active_at(page, camera, active, refs)
            fixture['cases'].append(page.evaluate(RECORD, ['%s, %s' % (cname, aname), active, refs]))
            print(cname, aname, len(fixture['cases'][-1]['links']), 'links', len(fixture['cases'][-1]['picks']), 'picks', flush=True)
    ctx.close()
    ctx, page = page_for(browser, viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
    page.evaluate(SETUP)
    for cname in ('overview', 'roadmap'):
        active_at(page, page.evaluate("() => TauExplorer.graph.captureCamera()") if cname == 'overview' else page.evaluate("id => { const g = TauExplorer.graph, t = g.transformWithHeadroom(g.footprint(id), 36, 8); return { x: t.x, y: t.y, k: t.k, width: g.width, height: g.height }; }", setup['roadmap']), setup['roadmap'], False)
        fixture['cases'].append(page.evaluate(RECORD, ['coarse %s, roadmap selected' % cname, setup['roadmap'], False]))
    ctx.close()
    browser.close()
out.parent.mkdir(parents=True, exist_ok=True)

out.write_text(json.dumps({'version': FIXTURE_VERSION, **trim(fixture)}, separators=(',', ':')))
print('wrote', out, len(fixture['cases']), 'cases; largest link counts', json.dumps(setup['largest']))
