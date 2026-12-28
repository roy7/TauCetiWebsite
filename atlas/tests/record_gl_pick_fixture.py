#!/usr/bin/env python3
"""Records the fixture of the GL renderer's picking and hover from the SVG renderer's page:
  - cameras: at the picking cameras (the overview, an area, a roadmap framed with four test papers, scale 900 on a layer,
    the resolve threshold where papers overlap; a phone's overview with a coarse pointer; a chart under 160 px with a
    roadmap open; a chart 320 px tall), the frame's inputs as pick.js reads them (camera, box, fit, coarse, the visible
    lists by id and which roadmaps are resolved, each drawn mark's fields, the sun, the names' hit rects as the DOM has
    them, in drawing order) and the SVG pick at a 24 px grid and at points .3 px either side of the disc tiers' edges
    (points the page's controls cover are left out: there the SVG pick is null for a reason the geometry does not hold);
  - path: a scripted mouse path (reduced motion) over roadmaps, names, the sun, the bare map and .graph-tools; a click
    on a roadmap (a travel under the resting mouse) and small moves after it; a travel by script; a wheel under a still
    mouse; a wheel out over a hovered small roadmap until it is dropped; setProgress under the mouse; presses and
    releases across two roadmaps, a roadmap and the bare map, a name and a mark, the bare map and a name; a held-button
    drag; a script's click on the background. After each event: the SVG pick at the mouse, hoveredId, diskState,
    selectedId, pointerAtTravel, the focused object, whether a click reached the page and whether the camera moved.
gl-pick.test.mjs and gl-hover.test.mjs replay them in plain Node.

  python3 atlas/tests/record_gl_pick_fixture.py [PAGE_URL] [OUT]   (default: index.html beside atlas/, and
  atlas/tests/fixtures/gl/pick.json). Needs Playwright's Chromium; run it on a machine for browser runs."""
import json
import math
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
args = [a for a in sys.argv[1:]]
url = (args[0] if args else (REPO / 'index.html').as_uri()).split('#')[0]
# The fixture's shape: raised when it changes, and checked first by the Node test that reads it.
FIXTURE_VERSION = 1
out = Path(args[1]) if len(args) > 1 else REPO / 'tests' / 'fixtures' / 'gl' / 'pick.json'

# The SVG page without links (as the checker's scope picking has it): graph.js's indexEdges gives none.
NO_LINKS = """(() => { let kept;
  const empty = () => ({ star: new Map(), constellation: new Map(), related: new Map(), artefact: new Map() });
  Object.defineProperty(window, 'TauGraph', { configurable: true, get: () => kept, set: cls => { kept = cls; if (cls && cls.prototype && cls.prototype.indexEdges) cls.prototype.indexEdges = empty; } }); })();"""
SVG_SETTLE = """() => { const g = TauExplorer.graph; g.settlePan(true); for (let i = 0; i < 16; i++) { g.settleNames = true; g.render(); if (!g.labelsDue) break; } return !g.labelsDue; }"""
# The roadmap with the most layers (and a figure), and four test papers on it (validate_gl_browser.py's PAPERS).
SETUP = """() => { const g = TauExplorer.graph, u = TauExplorer.getUniverse();
  const c = u.constellations.filter(c => !c.unmapped && c.starIds.length >= 4 && (c.figure || []).length).sort((a, b) => (b.starIds.length - a.starIds.length) || (a.id < b.id ? -1 : 1))[0];
  const ring = c.r * 1.16, step = Math.min(Math.PI / 9, Math.PI * .8 / 4);
  if (!u.byId.has('test:paper-0')) { u.artefacts = u.artefacts || [];
    c.artefactIds = [0, 1, 2, 3].map(index => { const angle = Math.PI / 2 + (index - 1.5) * step, a = { id: 'test:paper-' + index, label: 'Test paper ' + index, level: 'artefact', constellationId: c.id, x: c.x + Math.cos(angle) * ring, y: c.y + Math.sin(angle) * ring };
      u.artefacts.push(a); u.byId.set(a.id, a); return a.id; }); }
  g.setUniverse(u, { camera: g.captureCamera() });
  const progress = {}; c.starIds.forEach((id, i) => { progress[id] = i % 2 ? null : 60; }); g.setProgress(progress);
  const W = g.width, H = g.height, at = (x, y, k) => ({ x: W / 2 - x * k, y: H / 2 - y * k, k, width: W, height: H });
  const frame = (id, top) => { const t = g.transformWithHeadroom(g.footprint(id), top, 8); return { x: t.x, y: t.y, k: t.k, width: W, height: H }; };
  const o = g.overviewTransform(), s = u.byId.get(c.starIds[0]);
  return { id: c.id, cameras: { overview: { x: o.x, y: o.y, k: o.k, width: W, height: H }, area: frame(c.galaxyId, 44), roadmap: frame(c.id, 36),
    'scale 900 on a layer': at(s.x + s.r * Math.cos(.3), s.y + s.r * Math.sin(.3), 900), 'resolve threshold': at(c.x, c.y, 18.1 / c.r) } }; }"""
# The frame's inputs as pick.js reads them, and the SVG pick at the grid and edge points (box px).
RECORD = """step => { const g = TauExplorer.graph, u = g.universe, b = g.chartBox(), v = g.visible, t = g.transform, f = g.boxFit(), P = TauGLPick;
  const num = x => Number.isFinite(x) ? x : 0, prog = n => typeof n.progress === 'number' && Number.isFinite(n.progress);
  const marks = { roadmaps: v.constellations.map(c => ({ id: c.id, x: c.x, y: c.y, r: c.r, unmapped: !!c.unmapped, spacing: num(c.spacing) })),
    stars: v.stars.map(s => ({ id: s.id, x: s.x, y: s.y, r: s.r, nearest: num(s.nearest), progress: prog(s) })), artefacts: (v.artefacts || []).map(a => ({ id: a.id, x: a.x, y: a.y })) };
  const names = [...g.container.querySelectorAll('g.tau-label')].map(el => [el, el.querySelector('rect.tau-label-hit')]).filter(([el, r]) => r && r.getBoundingClientRect().width > 0)
    .map(([el, r]) => { const q = r.getBoundingClientRect(), d = el.__data__; return { x: q.left - b.left, y: q.top - b.top, w: q.width, h: q.height, fit: f.fit, id: d.nodeId, kind: d.kind, takesPointer: getComputedStyle(r).pointerEvents === 'all' }; });
  const covered = (x, y) => { const e = document.elementFromPoint(b.left + x, b.top + y); return !e || !g.container.contains(e); };
  const points = [], pickAt = (x, y) => { const p = g.pick(x, y); return p ? [p.id, p.tier] : null; };
  for (let y = step / 2; y < b.height; y += step) for (let x = step / 2; x < b.width; x += step) if (!covered(x, y)) points.push([x, y, pickAt(x, y)]);
  // Edge points: each disc tier's 40 marks nearest the middle, 8 directions, the SVG's own radius -+ .3 px.
  const kf = t.k * f.fit, at = (x, y) => [f.x + (x * t.k + t.x) * f.fit, f.y + (y * t.k + t.y) * f.fit], discs = [];
  marks.roadmaps.forEach(c => { const node = u.byId.get(c.id), res = !!node.resolved; discs.push([...at(c.x, c.y), ((res ? P.roadmapHitR(c.r, c.spacing, true, t.k, g.isCoarse) : P.roadmapPointR(c.r, c.spacing, c.unmapped, false, t.k, g.isCoarse)) + .5) * kf]); });
  marks.stars.forEach(s => [P.starHitR, P.starDotR].forEach(R => discs.push([...at(s.x, s.y), Math.max(R(s.r, s.nearest, t.k, g.isCoarse) + .5, s.r + (s.progress ? 1 : 1.3) / (2 * kf)) * kf])));
  marks.artefacts.forEach(a => discs.push([...at(a.x, a.y), ((g.isCoarse ? 14 : 10) + .5) * f.fit]));
  if (u.core && u.disk) discs.push([...at(u.core.x, u.core.y), (u.core.r * 2.1 + .5) * kf]);
  discs.filter(d => d[0] >= 0 && d[1] >= 0 && d[0] < b.width && d[1] < b.height).sort((p, q) => Math.hypot(p[0] - b.width / 2, p[1] - b.height / 2) - Math.hypot(q[0] - b.width / 2, q[1] - b.height / 2)).slice(0, 160)
    .forEach(([cx, cy, R]) => { for (let d = 0; d < 8; d++) for (const e of [-.3, .3]) { const a = d * Math.PI / 4 + .1, x = cx + Math.cos(a) * (R + e), y = cy + Math.sin(a) * (R + e);
      if (x >= 0 && y >= 0 && x < b.width && y < b.height && !covered(x, y)) points.push([x, y, pickAt(x, y)]); } });
  return { camera: { x: t.x, y: t.y, k: t.k }, box: [b.width, b.height], fit: f, coarse: g.isCoarse, lists: { roadmaps: v.constellations.map(c => c.id), stars: v.stars.map(s => s.id), artefacts: (v.artefacts || []).map(a => a.id) },
    resolved: v.constellations.filter(c => c.resolved).map(c => c.id), marks, sun: u.core ? { id: u.core.id, x: u.core.x, y: u.core.y, r: u.core.r } : null, disk: !!u.disk, names, points }; }"""

# ----- the path -----
STATE = """([x, y]) => { const g = TauExplorer.graph, b = g.chartBox(), p = x == null ? null : g.pick(x - b.left, y - b.top), a = document.activeElement, t = g.transform;
  const hit = a && a !== g.container && g.container.contains(a) ? g.pickOf(a) : null;
  return { pick: p ? [p.id, p.tier, p.kind] : null, hoveredId: g.hoveredId, diskState: g.diskState || null, selectedId: g.selectedId, pointerAtTravel: g.pointerAtTravel ? [...g.pointerAtTravel] : null,
    focus: hit ? hit.id : null, focusTag: a ? a.localName : null, clicks: window.__clicks || 0, camera: [t.x, t.y, t.k], visible: g.visible.constellations.map(c => c.id) }; }"""
CLICKS = "() => { window.__clicks = 0; window.addEventListener('click', () => { window.__clicks++; }, true); }"
# Points: roadmaps whose middle picks them (nearest the middle first), names that take the pointer at their middle, the
# sun's middle, a bare point, the middle of .graph-tools.
POINTS = """() => { const g = TauExplorer.graph, b = g.chartBox(), t = g.transform, out = { roadmaps: [], names: [], sun: null, bare: null, clear: null, tools: null };
  g.visible.constellations.forEach(c => { const x = c.x * t.k + t.x, y = c.y * t.k + t.y; if (x < 40 || y < 40 || x > b.width - 40 || y > b.height - 40) return; const p = g.pick(x, y);
    if (p && p.id === c.id) out.roadmaps.push([b.left + x, b.top + y, c.id, Math.hypot(x - b.width / 2, y - b.height / 2), c.r * t.k]); });
  out.roadmaps.sort((p, q) => p[3] - q[3]);
  g.container.querySelectorAll('g.tau-label').forEach(el => { const r = el.querySelector('rect.tau-label-hit'); if (!r || getComputedStyle(r).pointerEvents !== 'all') return; const q = r.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2, p = g.pick(x - b.left, y - b.top);
    if (p && p.tier === 'name') out.names.push([x, y, p.id, p.kind, q.left, q.top, q.width, q.height]); });
  const core = g.universe.core; if (core && g.universe.disk) { const x = core.x * t.k + t.x, y = core.y * t.k + t.y, p = g.pick(x, y); if (p && p.tier === 'core') out.sun = [b.left + x, b.top + y]; }
  for (let j = 1; j < 12 && !out.bare; j++) for (let i = 1; i < 16; i++) { const x = b.width * i / 16, y = b.height * j / 12, e = document.elementFromPoint(b.left + x, b.top + y); if (e && g.container.contains(e) && g.pick(x, y) === null) { out.bare = [b.left + x, b.top + y]; break; } }
  // clear: the bare point farthest from every name, for the drag (names are placed again as the map moves, and one that
  // settled under the press would be hovered at moments the record does not hold).
  const boxes = [...g.container.querySelectorAll('g.tau-label')].map(el => el.getBoundingClientRect()); let far = -1;
  for (let j = 1; j < 24; j++) for (let i = 1; i < 32; i++) { const x = b.left + b.width * i / 32, y = b.top + b.height * j / 24, d = Math.min(...boxes.map(q => Math.hypot(Math.max(q.left - x, 0, x - q.right), Math.max(q.top - y, 0, y - q.bottom))));
    if (d <= far) continue; const e = document.elementFromPoint(x, y); if (e && g.container.contains(e) && g.pick(x - b.left, y - b.top) === null) { far = d; out.clear = [x, y]; } }
  const tools = document.querySelector('.graph-tools'); if (tools) { const q = tools.getBoundingClientRect(); if (q.width > 0) out.tools = [q.left + q.width / 2, q.top + q.height / 2]; }
  return out; }"""
# Along the segment from a to b (client px), the first point whose pick is not `id`, and the point .5 px before it.
EDGE = """([a, b, id]) => { const g = TauExplorer.graph, c = g.chartBox(), n = 400; let last = null;
  for (let i = 0; i <= n; i++) { const x = a[0] + (b[0] - a[0]) * i / n, y = a[1] + (b[1] - a[1]) * i / n, p = g.pick(x - c.left, y - c.top); if (!p || p.id !== id) return last ? [last, [x, y], p ? [p.id, p.tier] : null] : null; last = [x, y]; }
  return null; }"""


def main():
    data = {'cameras': [], 'path': [], 'notes': []}
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        def page_for(viewport, coarse=False, still=False):
            ctx = browser.new_context(viewport=viewport, device_scale_factor=1, reduced_motion='reduce' if still else 'no-preference', **({'is_mobile': True, 'has_touch': True} if coarse else {}))
            ctx.add_init_script(NO_LINKS)
            page = ctx.new_page()
            if url.startswith('file:'):
                page.route('http://**/*', lambda route: route.abort()); page.route('https://**/*', lambda route: route.abort())
            page.goto(url + '#renderer=svg', wait_until='load')
            page.wait_for_function('!!window.TauExplorer', timeout=15000)
            page.evaluate('() => TauExplorer.lazy.all()')
            page.evaluate("() => TauExplorer.graph.setLanded({})")
            page.wait_for_timeout(800)
            page.evaluate("() => { const g = TauExplorer.graph; g.select(null); g.fitAll(false); }")
            page.wait_for_timeout(400)
            page.mouse.move(1, 1)
            return ctx, page

        def at_camera(page, name, camera, selected=None):
            page.evaluate("([c, s]) => { const g = TauExplorer.graph; g.hoveredId = null; g.select(s); g.restoreCamera(c); }", [camera, selected])
            page.wait_for_timeout(300); page.evaluate(SVG_SETTLE); page.wait_for_timeout(100)
            rec = page.evaluate(RECORD, 24)
            rec['name'] = name
            data['cameras'].append(rec)
            print(name, len(rec['points']), 'points', flush=True)

        ctx, page = page_for({'width': 1440, 'height': 900})
        setup = page.evaluate(SETUP)
        for name, camera in setup['cameras'].items():
            at_camera(page, name, camera)
        ctx.close()
        ctx, page = page_for({'width': 390, 'height': 844}, coarse=True)
        at_camera(page, 'phone 390x844 coarse', page.evaluate("() => TauExplorer.graph.captureCamera()"))
        ctx.close()
        ctx, page = page_for({'width': 568, 'height': 320})
        page.evaluate("id => TauExplorer.openItem(id)", setup['id']); page.wait_for_timeout(1200)
        at_camera(page, '568x320 roadmap open', page.evaluate("() => TauExplorer.graph.captureCamera()"), page.evaluate("() => TauExplorer.graph.selectedId"))
        ctx.close()
        ctx, page = page_for({'width': 1440, 'height': 320})
        at_camera(page, '1440x320', page.evaluate("() => TauExplorer.graph.captureCamera()"))
        ctx.close()

        # ----- the path (reduced motion: a travel happens at once) -----
        ctx, page = page_for({'width': 1440, 'height': 900}, still=True)
        page.evaluate(CLICKS)
        mouse = [1, 1]

        def log(action, **extra):
            page.wait_for_timeout(120)
            page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
            st = page.evaluate(STATE, mouse)
            entry = {'action': action, 'x': mouse[0], 'y': mouse[1], **extra, **st}
            data['path'].append(entry)
            print(len(data['path']), action, mouse, st['pick'], 'hovered', st['hoveredId'], 'disk', st['diskState'], 'selected', st['selectedId'], 'focus', st['focus'], flush=True)

        def move(x, y, action='move'):
            mouse[:] = [x, y]; page.mouse.move(x, y); log(action)

        # Back to the overview with nothing selected, after a click that selected (and travelled).
        def reset():
            page.keyboard.press('Escape'); log('key Escape')
            page.evaluate("() => TauExplorer.graph.fitAll(false)"); log('travel by script')

        def pick_at(x, y):
            return page.evaluate("([x, y]) => { const g = TauExplorer.graph, b = g.chartBox(), p = g.pick(x - b.left, y - b.top); return p ? [p.id, p.tier] : null; }", [x, y])

        pts = page.evaluate(POINTS)
        if len(pts['roadmaps']) < 4 or not pts['names'] or not pts['bare']:
            raise SystemExit('the overview lacks roadmaps, names or a bare point: %s' % json.dumps({k: (len(v) if isinstance(v, list) else v) for k, v in pts.items()}))
        r = pts['roadmaps']
        move(*pts['bare'])
        for o in r[:3]: move(o[0], o[1])
        move(*pts['bare'])
        for n in pts['names'][:2]: move(n[0], n[1])
        if pts['sun']: move(*pts['sun']); move(*pts['bare'])
        else: data['notes'].append('no sun with a disk')
        move(r[0][0], r[0][1]); move(r[1][0], r[1][1])  # roadmap to roadmap directly
        if pts['tools']: move(*pts['tools']); move(*pts['bare'])
        else: data['notes'].append('no .graph-tools')
        # A click on a roadmap: its selection travels the camera (at once) under the resting mouse.
        move(r[0][0], r[0][1])
        page.mouse.down(); log('down'); page.mouse.up(); log('up')
        page.wait_for_timeout(600); log('rest after the click')
        move(mouse[0] + 1, mouse[1], 'move 1 px')
        move(mouse[0] + 2, mouse[1], 'move 2 px')
        move(*pts['bare'])
        move(r[0][0] + 1, r[0][1])
        # Back to the overview by script (a travel), the mouse resting; Escape clears the selection.
        page.keyboard.press('Escape'); log('key Escape')
        page.evaluate("() => TauExplorer.graph.fitAll(false)"); log('travel by script')
        pts = page.evaluate(POINTS); r = pts['roadmaps']
        # A wheel under a still mouse over a roadmap: what passes under it is entered.
        move(r[0][0], r[0][1])
        for i in range(3):
            page.mouse.wheel(0, -120); log('wheel in %d' % (i + 1))
        page.evaluate("() => TauExplorer.graph.fitAll(false)"); log('travel by script')
        # A small roadmap hovered at a closer camera, the wheel out until it is dropped from the drawn ones.
        pts = page.evaluate(POINTS); r = pts['roadmaps']
        small = sorted(r, key=lambda o: o[4])[0]
        move(small[0], small[1])
        for i in range(12):
            page.mouse.wheel(0, 240); log('wheel out %d' % (i + 1))
            if small[2] not in data['path'][-1]['visible']:
                data['notes'].append('roadmap %s dropped after %d notches' % (small[2], i + 1)); break
        else:
            data['notes'].append('roadmap %s never dropped' % small[2])
        page.evaluate("() => TauExplorer.graph.fitAll(false)"); log('travel by script')
        # setProgress under a resting mouse after a 2 px move: the marks are made afresh and entered again.
        pts = page.evaluate(POINTS); r = pts['roadmaps']
        move(r[0][0], r[0][1]); move(r[0][0] + 2, r[0][1], 'move 2 px')
        page.evaluate("id => { const g = TauExplorer.graph, u = g.universe, c = u.byId.get(id); const p = {}; p[c.starIds[0] || id] = 35; g.setProgress(p); }", r[0][2]); log('setProgress')
        # Presses and releases across objects (within d3's click distance of 6 px).
        pairs = []
        for i, a in enumerate(r):
            for b in r[i + 1:]:
                if math.hypot(a[0] - b[0], a[1] - b[1]) < 30: pairs.append((a, b))
        across = None
        for a, b in pairs:
            e = page.evaluate(EDGE, [[a[0], a[1]], [b[0], b[1]], a[2]])
            if e and e[2] and e[2][0] == b[2]:
                (px, py), (qx, qy) = e[0], e[1]
                dx, dy = qx - px, qy - py; L = math.hypot(dx, dy) or 1
                p0, q0 = pick_at(px - dx / L * 2, py - dy / L * 2), pick_at(qx + dx / L * 2, qy + dy / L * 2)
                if p0 and q0 and p0[0] == a[2] and q0[0] == b[2]:
                    across = e; break
        if across:
            (px, py), (qx, qy) = across[0], across[1]
            dx, dy = qx - px, qy - py; L = math.hypot(dx, dy) or 1
            move(px - dx / L * 2, py - dy / L * 2); page.mouse.down(); log('down')
            move(qx + dx / L * 2, qy + dy / L * 2, 'move pressed'); page.mouse.up(); log('up (across two roadmaps)')
            reset()
        else:
            data['notes'].append('no two roadmaps within the click distance')
        e = page.evaluate(EDGE, [[r[1][0], r[1][1]], [r[1][0] + 60, r[1][1]], r[1][2]])
        if e and e[2] is None:
            (px, py), (qx, qy) = e[0], e[1]
            move(px - 2, py); page.mouse.down(); log('down'); move(qx + 2, qy, 'move pressed'); page.mouse.up(); log('up (roadmap to bare)')
            reset()
        else:
            data['notes'].append('no bare point beside a roadmap')
        # A name and a mark, the bare map and a name: from a name's rect edge outwards.
        pts = page.evaluate(POINTS)
        done_name_mark = done_bare_name = False
        for n in pts['names']:
            x0, y0, w, h = n[4], n[5], n[6], n[7]
            for (ax, ay, bx, by) in ((x0 + w / 2, y0 + h / 2, x0 + w + 8, y0 + h / 2), (x0 + w / 2, y0 + h / 2, x0 - 8, y0 + h / 2), (x0 + w / 2, y0 + h / 2, x0 + w / 2, y0 + h + 8), (x0 + w / 2, y0 + h / 2, x0 + w / 2, y0 - 8)):
                e = page.evaluate(EDGE, [[ax, ay], [bx, by], n[2]])
                if not e: continue
                (px, py), (qx, qy), beyond = e
                if beyond and beyond[1] in ('roadmap', 'star', 'artefact', 'core') and not done_name_mark:
                    move(px, py); page.mouse.down(); log('down'); move(qx + (qx - px) * 2, qy + (qy - py) * 2, 'move pressed'); page.mouse.up(); log('up (name to mark)'); done_name_mark = True
                    reset()
                elif beyond is None and not done_bare_name:
                    move(qx + (qx - px) * 2, qy + (qy - py) * 2); page.mouse.down(); log('down'); move(px, py, 'move pressed'); page.mouse.up(); log('up (bare to name)'); done_bare_name = True
                    reset()
            if done_name_mark and done_bare_name: break
        if not done_name_mark: data['notes'].append('no mark beside a name')
        if not done_bare_name: data['notes'].append('no bare point beside a name')
        # A held-button drag (past the click distance) across where two roadmaps, a name and the sun lie at the press.
        reset()
        pts = page.evaluate(POINTS); r = pts['roadmaps']
        if len(r) < 2 or not pts['names']:
            raise SystemExit('the overview lacks roadmaps or names for the drag')
        route = [pts['clear'], r[0][:2], r[1][:2], pts['names'][0][:2]] + ([pts['sun']] if pts['sun'] else []) + [pts['clear']]
        move(*route[0]); page.mouse.down(); log('down (drag)')
        for (x0, y0), (x1, y1) in zip(route, route[1:]):
            for i in range(1, 5):
                move(x0 + (x1 - x0) * i / 4, y0 + (y1 - y0) * i / 4, 'drag')
        page.mouse.up(); log('up (drag end)')
        # A script's click on the background (no press): it clears the selection.
        pts = page.evaluate(POINTS)
        page.evaluate("p => { const g = TauExplorer.graph; g.select(g.universe.constellations[0].id); }", None); log('select by script')
        mouse[:] = pts['bare']
        page.evaluate("([x, y]) => TauExplorer.graph.svg.node().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }))", pts['bare']); log('script click')
        ctx.close()
        browser.close()
    # Each event's drawn roadmaps only as far as the path refers to them (its picks and hovers): the replay asks whether
    # what was under the mouse is still drawn.
    used = {e['pick'][0] for e in data['path'] if e['pick']} | {e['hoveredId'] for e in data['path'] if e['hoveredId']}
    for e in data['path']:
        e['visible'] = [i for i in e['visible'] if i in used]
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({'version': FIXTURE_VERSION, **data}, separators=(',', ':')))
    print('wrote', out, len(data['cameras']), 'cameras,', sum(len(c['points']) for c in data['cameras']), 'points,', len(data['path']), 'path events; notes:', data['notes'])


if __name__ == '__main__':
    main()
