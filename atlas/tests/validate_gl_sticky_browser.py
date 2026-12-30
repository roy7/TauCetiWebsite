#!/usr/bin/env python3
"""The rules a selection follows (graph.js, linkOwnerId and choose; graph-gl.js the same) in the browser: a layer selected by a real click
(search, then its mark), then the mouse over its links inside and outside its circle (A), round it and over the roadmap
round it (B), a link clicked and the mouse over other roadmaps and away (C), Escape; then a link picked from a hovered
roadmap's list (nothing selected) kept while the mouse moves away, and let go by Escape; an open pull request's star
hovered rings its roadmap (4). Last, on a page as a visitor has it, the edge cases of the ride and the ring (E),
and what a saved state gives back (S), to the same renderer, to the other one and in the page's own fallback.

  python3 atlas/tests/validate_gl_sticky_browser.py SITE [--chrome GPU_CHROME] [--vp 1280x800,1680x1050] [--title T] [--report FILE] [--edges]

SITE is a built site (the folder holding atlas/index.html). Two pages run the same mouse path: SVG (the reference) and
GL, which must equal it at every step, keep the rules above, ride a link on a second click and ring the roadmap. The
points are made on the SVG page (its drawn link paths, the hit paths, screenOf). --edges: only the last two (E, S). Exit 0 when all hold, 1 otherwise. Without --chrome GL draws in SwiftShader.
"""
import functools, http.server, json, sys, threading
from playwright.sync_api import sync_playwright

SITE = sys.argv[1]
args = sys.argv[2:]
CHROME = args[args.index('--chrome') + 1] if '--chrome' in args else None
VPS = [tuple(map(int, v.split('x'))) for v in (args[args.index('--vp') + 1] if '--vp' in args else '1280x800,1680x1050').split(',')]
TITLE = args[args.index('--title') + 1] if '--title' in args else 'A concrete spectral model and represented theories'
REPORT = args[args.index('--report') + 1] if '--report' in args else None

BASE = ['--hide-scrollbars', '--disable-dev-shm-usage', '--disable-background-timer-throttling', '--disable-renderer-backgrounding']
GL_GPU = ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu']
GL_SW = ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']

INFLIGHT = """(() => { window.__inflight = 0; const f = window.fetch;
  window.fetch = function () { window.__inflight++; return f.apply(this, arguments).finally(() => window.__inflight--); }; })();"""
IDLE = """async () => { const frame = () => new Promise(r => requestAnimationFrame(r)), g = TauExplorer.graph;
  const running = () => document.getAnimations().some(a => a.playState === 'running' && a.effect && a.effect.getTiming().iterations !== Infinity);
  let last = null, stable = 0;
  for (let i = 0; i < 900; i++) { await frame();
    const now = JSON.stringify([g.width, g.height, g.transform.x, g.transform.y, g.transform.k, g.diskState]);
    if (now === last && !g.renderScheduled && !g.diskAnimating && !window.__inflight && !running()) { if (++stable >= 10) return i; } else stable = 0;
    last = now; }
  return -1; }"""
SETTLE = """async () => { const frame = () => new Promise(r => requestAnimationFrame(r)); for (let i = 0; i < 4; i++) await frame(); await new Promise(r => setTimeout(r, 60)); await frame(); }"""
STATE = """([x, y]) => { const g = TauExplorer.graph, b = g.chartBox(), d = g.debugState(), p = g.pick(x - b.left, y - b.top), e = document.elementFromPoint(x, y);
  return { hov: g.hoveredId, act: g.activeId(), sel: g.selectedId, selLink: g.selectedLinkId, hovLink: g.hoveredLinkId,
    links: (d.links || []).map(l => l.id), card: d.card ? d.card.linkId : null, pick: p ? p.id + '/' + p.tier : null,
    cursor: e ? getComputedStyle(e).cursor : null, t: [g.transform.x, g.transform.y, g.transform.k].map(v => +v.toFixed(3)) }; }"""
FIND = """(title) => { const u = TauExplorer.graph.universe, all = u.constellations.concat(u.stars), name = c => c.label || c.title || '';
  const c = all.find(c => name(c) === title) || all.find(c => name(c).includes(title));
  return c ? { id: c.id, label: name(c), level: c.level, r: c.r, x: c.x, y: c.y, constellationId: c.constellationId || null } : null; }"""
SCREEN = """(id) => { const g = TauExplorer.graph, b = g.chartBox(), s = g.screenOf(id); return s ? [b.left + s.x, b.top + s.y, s.r] : null; }"""
# The plan, on the SVG page: its links' drawn paths (inside the disc) and hit paths (outside), a ring, the parent's area,
# a sibling roadmap, an empty point.
PLAN = """(id) => { const g = TauExplorer.graph, b = g.chartBox(), u = g.universe, node = u.byId.get(id), t = g.transform, f = g.boxFit();
  const cx = b.left + f.x + (node.x * t.k + t.x) * f.fit, cy = b.top + f.y + (node.y * t.k + t.y) * f.fit, R = node.r * t.k * f.fit;
  const inBox = (x, y) => x > b.left + 4 && y > b.top + 4 && x < b.left + b.width - 4 && y < b.top + b.height - 4;
  const links = [];
  for (const el of g.layers.link.node().querySelectorAll('path.tau-link')) {
    const d = el.__data__; if (!d) continue; const m = el.getScreenCTM(), L = el.getTotalLength(), pts = [];
    for (let i = 0; i <= 400; i++) { const q = el.getPointAtLength(L * i / 400), c = new DOMPoint(q.x, q.y).matrixTransform(m); pts.push([c.x, c.y, Math.hypot(c.x - cx, c.y - cy)]); }
    const inside = [.25, .55, .85].map(fr => { let best = null; for (const p of pts) if (!best || Math.abs(p[2] - fr * R) < Math.abs(best[2] - fr * R)) best = p; return [best[0], best[1]]; });
    const hp = g.linkPoints(d.id, [.02, .1, .3]) || [];
    const outside = hp.map(([x, y]) => [b.left + x, b.top + y]).filter(([x, y]) => inBox(x, y) && Math.hypot(x - cx, y - cy) > R * 1.02);
    // the drawn line just outside the disc (between it and the hit path's start; a small layer's dot takes 10 px)
    const D = node.level === 'star' ? Math.max(R, 10) : R;
    const rim = [1.1, 1.2, 1.35].map(fr => { let best = null; for (const p of pts) if (!best || Math.abs(p[2] - fr * D) < Math.abs(best[2] - fr * D)) best = p; return [best[0], best[1]]; }).filter(([x, y]) => inBox(x, y));
    links.push({ id: d.id, source: d.source, target: d.target, inside, rim, outside }); }
  const ring = []; for (const fr of [1.5, 2, 2.6]) for (let a = 0; a < 12; a++) { const x = cx + Math.cos(a * Math.PI / 6) * R * fr, y = cy + Math.sin(a * Math.PI / 6) * R * fr; if (inBox(x, y)) ring.push([x, y]); }
  const scr = c => { const s = g.screenOf(c.id); return s ? [b.left + s.x, b.top + s.y, c.r * t.k * f.fit] : null; };
  const parents = u.constellations.filter(c => c.id !== id && c.r > node.r && scr(c) && Math.hypot(scr(c)[0] - cx, scr(c)[1] - cy) < scr(c)[2]).map(c => ({ id: c.id, label: c.label, at: scr(c) }));
  const parentPts = [];
  for (const p of parents) { const [px, py, pr] = p.at; for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, fr = i % 2 ? .5 : .8, x = px + Math.cos(a) * pr * fr, y = py + Math.sin(a) * pr * fr; if (inBox(x, y) && Math.hypot(x - cx, y - cy) > R * 1.15) parentPts.push([x, y, p.id]); } }
  const pid = new Set(parents.map(p => p.id));
  const others = u.constellations.concat(u.stars).filter(c => c.id !== id && !pid.has(c.id)).map(c => ({ id: c.id, label: c.label, at: scr(c) })).filter(c => c.at && inBox(c.at[0], c.at[1]) && Math.hypot(c.at[0] - cx, c.at[1] - cy) > R * 1.3)
    .filter(c => { const p = g.pick(c.at[0] - b.left, c.at[1] - b.top); return p && p.id === c.id; })
    .sort((p, q) => Math.hypot(p.at[0] - cx, p.at[1] - cy) - Math.hypot(q.at[0] - cx, q.at[1] - cy));
  let empty = null; for (let y = b.top + 20; y < b.top + b.height - 20 && !empty; y += 23) for (let x = b.left + 20; x < b.left + b.width - 20; x += 23) { if (!g.pick(x - b.left, y - b.top) && Math.hypot(x - cx, y - cy) > R * 2) { empty = [x, y]; break; } }
  return { id, level: node.level, center: [cx, cy], R, links, ring, parents, parentPts, sibling: others[0] || null, empty, box: [b.left, b.top, b.width, b.height] }; }"""


# The GL feel options off (graph-gl.js; validate_gl_browser.py, FEEL_OFF): the same switches.
FEEL_OFF = 'window.TauGLEasedWheel = false; window.TauGLTimedTravel = false; window.TauGLQuickFocus = false; window.TauGLSpeckSpread = false; window.TauGLIdleNames = false; window.TauGLDiskNameFade = false; window.TauGLTapReveal = false; window.TauGLDragNoHover = false;'


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    h = functools.partial(Q, directory=root)
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f'http://127.0.0.1:{s.server_address[1]}'


def open_page(browser, origin, vp, renderer, touch=False, visitor=None):
    """visitor: a script run first in a page as a visitor has it (GL's own options on, motion not reduced)."""
    ctx = browser.new_context(viewport={'width': vp[0], 'height': vp[1]}, device_scale_factor=1, reduced_motion='reduce' if visitor is None else 'no-preference', has_touch=touch, is_mobile=touch)
    # Live names off on every page (graph-gl.js, liveNames): the names are compared with SVG's, held during a drag.
    ctx.add_init_script('window.TauGLLiveNames = false; ' + FEEL_OFF if visitor is None else visitor)
    ctx.route(lambda url: not url.startswith(origin), lambda route: route.abort())
    ctx.add_init_script(INFLIGHT)
    page = ctx.new_page(); errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(origin + '/atlas/index.html#renderer=' + renderer)
    page.wait_for_function('window.TauExplorer && TauExplorer.graph && TauExplorer.graph.universe && TauExplorer.lazy && (!TauExplorer.lazy.enabled || TauExplorer.lazy.complete())', timeout=240000)
    page.evaluate(IDLE)
    return ctx, page, errs


def select_by_click(page, rid):
    """Search the title, click the hit (the camera travels), then click the roadmap itself on the map."""
    page.fill('#search', TITLE)
    hit = page.locator('.search-hit', has_text=TITLE).first
    hit.wait_for(timeout=60000); hit.click(); page.evaluate(IDLE)
    at = page.evaluate(SCREEN, rid)
    page.mouse.move(at[0] + 3, at[1] + 2, steps=4); page.evaluate(SETTLE)
    page.mouse.click(at[0], at[1]); page.evaluate(IDLE); page.evaluate(SETTLE)
    return at


def steps_of(plan):
    """The mouse path: (group, label, x, y, kind); kind: park (to the centre, not recorded), jump (one move), move (in
    steps), click, key (x holds the key), pinlink (a link of the hovered roadmap's list, found on each page), live."""
    cx, cy = plan['center']; out = []
    for l in plan['links']:
        for tag in ('inside', 'rim', 'outside'):
            for i, p in enumerate(l[tag]): out += [('A', f"{l['id']} {tag[:3]}{i}", cx, cy, 'park'), ('A', f"{l['id']} {tag[:3]}{i}", p[0], p[1], 'jump')]
    # A link clicked inside the circle (round the mark: its drawn disc keeps the pointer).
    which = 'outside' if plan['level'] == 'star' else 'rim'
    link = next((l for l in plan['links'] if l[which]), None)
    if link:
        p = link[which][0 if which == 'outside' else -1]
        # Then the layer's own dot clicked: it is opened again (as before), which lets the link go. (A second click on
        # the link would ride it: R.)
        out += [('A', 'centre', cx, cy, 'park'), ('A', f"click-in {link['id']}", p[0], p[1], 'click'), ('A', 'click the dot', cx, cy, 'click')]
    out.append(('B', 'centre', cx, cy, 'move'))
    for i, p in enumerate(plan['ring']): out.append(('B', f'ring{i}', p[0], p[1], 'move'))
    for i, p in enumerate(plan['parentPts']): out.append(('B', f'parent{i}', p[0], p[1], 'move'))
    link = next((l for l in plan['links'] if l['outside']), None)
    if link:
        lp = link['outside'][-1]
        out += [('C', 'centre', cx, cy, 'move'), ('C', f"click {link['id']}", lp[0], lp[1], 'click')]
        for i, p in enumerate(plan['parentPts'][:4]): out.append(('C', f'parent{i}', p[0], p[1], 'move'))
        if plan['sibling']: out.append(('C', 'other', plan['sibling']['at'][0], plan['sibling']['at'][1], 'move'))
        if plan['empty']: out.append(('C', 'empty', plan['empty'][0], plan['empty'][1], 'move'))
        out.append(('C', 'Escape', 'Escape', 0, 'key'))
    # Nothing selected now (on and SVG): a hovered roadmap's link clicked, the mouse away, Escape.
    if plan['parentPts']:
        p = plan['parentPts'][0]
        out += [('P', 'parent', p[0], p[1], 'move'), ('P', 'hover-link', 0, 0, 'pinlink'), ('P', 'click-link', 0, 0, 'click-here')]
        if plan['empty']: out.append(('P', 'empty', plan['empty'][0], plan['empty'][1], 'move'))
        out.append(('P', 'Escape', 'Escape', 0, 'key'))
    return out


# A link of the drawn list whose middle is in the box and picks that link: its client point (each page its own).
LINK_HERE = """() => { const g = TauExplorer.graph, b = g.chartBox(), ids = (g.debugState().links || []).map(l => l.id);
  const fr = Array.from({ length: 200 }, (_, i) => .001 + i * .005);
  for (const id of ids) { const qs = g.linkPoints(id, fr); if (!qs) continue;
    for (const [x, y] of qs) { if (x < 30 || y < 30 || x > b.width - 30 || y > b.height - 30) continue; const p = g.pick(x, y); if (p && p.id === id) return [b.left + x, b.top + y]; } }
  return null; }"""


def run(page, steps):
    rec, here = [], None
    for group, label, x, y, kind in steps:
        if kind == 'park': page.mouse.move(x, y, steps=1); page.evaluate(SETTLE); continue
        if kind == 'key': page.keyboard.press(x); page.evaluate(SETTLE); x, y = here or (0, 0)
        elif kind == 'pinlink':
            here = page.evaluate(LINK_HERE)
            if not here: rec.append({'group': group, 'label': label, 'missing': True}); continue
            x, y = here; page.mouse.move(x, y, steps=1)
        elif kind == 'click-here':
            if not here: continue
            x, y = here; page.mouse.click(x, y)
        elif kind == 'click': page.mouse.move(x, y, steps=3); page.evaluate(SETTLE); page.mouse.click(x, y)
        else: page.mouse.move(x, y, steps=1 if kind == 'jump' else 4)
        if kind not in ('key',): here = [x, y]
        page.evaluate(SETTLE)
        rec.append({'group': group, 'label': label, 'xy': [round(x, 1), round(y, 1)], **page.evaluate(STATE, [x, y])})
    return rec


def open_by_search(page, title):
    page.fill('#search', title)
    hit = page.locator('.search-hit', has_text=title).first
    hit.wait_for(timeout=60000); hit.click(); page.evaluate(IDLE)


# An open pull request's star on the selected layer's roadmap (setLive: the live stars' data, as live.js gives it),
# hovered: GL rings that roadmap (liveRing) unless switched off.
LIVE = """async (rid) => { const g = TauExplorer.graph, frame = () => new Promise(r => requestAnimationFrame(r)), b = g.chartBox();
  // A star the pointer reaches (its place follows its key: one well inside the chart, not under the page's controls).
  for (let n = 9000; n < 9040; n++) {
    g.setLive([{ key: n + '@' + rid, roadmapId: rid, number: n, title: 'A test pull request', url: 'https://example.invalid/pr/' + n, user: 'someone', state: 'open' }]);
    for (let i = 0; i < 20; i++) await frame();
    const s = (g.debugState().live || [])[0];
    if (!s || s.x < 60 || s.y < 60 || s.x > b.width - 60 || s.y > b.height - 60) continue;
    const p = g.pick(s.x, s.y); if (p && p.tier === 'live') return [b.left + s.x, b.top + s.y]; }
  return null; }"""
LIVE_RING = """() => { const g = TauExplorer.graph; return typeof g.liveRing === 'function' && g.lastFrame ? !!g.liveRing(g.lastFrame) : null; }"""


def check_on(plan, svg, on):
    """The rules on the default GL page; returns a list of problems."""
    bad, own = [], sorted(l['id'] for l in plan['links'])
    holders = {plan['id']} | {q['id'] for q in plan['parents']}
    sel_link, plist = None, None
    if not any(r['group'] == 'P' and r['label'] == 'click-link' for r in on): bad.append('P: no link of the hovered roadmap was clicked')
    for a, r in zip(svg, on):
        g, lab = r['group'], r['label']
        if r.get('missing'): bad.append(f'{g} {lab}: no link found'); continue
        # On a link's line (inside its circle, at its rim, outside; for a layer only outside, along the link's own hit
        # line: graph.js starts it at the layer's dot, by the chord's length, so that a curved one starts a little farther
        # out, and just outside the disc the layer takes the pointer), the selected object or the roadmap round it must
        # not take the pointer from the link (another mark drawn above links may).
        if g == 'A' and lab.split(' ')[-1][:3] == 'ins' and plan['level'] == 'star' and r['pick'] != plan['id'] + '/star':
            bad.append(f'A {lab}: on the layer\'s own disc, {r["pick"]} takes the pointer, not the layer')
        if g == 'A' and lab.split(' ')[-1][:3] in ('out',) + (() if plan['level'] == 'star' else ('rim', 'ins')) and not (r['pick'] or '').endswith('/link') and (r['pick'] or '').rsplit('/', 1)[0] in holders:
            bad.append(f'A {lab}: on the line, {r["pick"]} takes the pointer, not the link')
        if g == 'A' and (r['pick'] or '').endswith('/link') and r['hovLink'] != r['pick'].rsplit('/', 1)[0]:
            bad.append(f'A {lab}: the link under the pointer is not picked out (hovered link {r["hovLink"]})')
        if g == 'A' and lab.startswith('click-in') and not r['selLink']: bad.append(f'A {lab}: the click inside the circle selected no link')
        if g == 'A' and lab == 'click the dot' and (r['selLink'] or r['sel'] != plan['id']): bad.append(f'A {lab}: the layer\'s dot clicked: selected {r["sel"]}, link {r["selLink"]}')
        if g in ('A', 'B', 'C') and lab != 'Escape' and sorted(r['links']) != own: bad.append(f'{g} {lab}: the links drawn are not the selected layer\'s ({len(r["links"])})')
        if g == 'C' and lab.startswith('click '): sel_link = r['selLink']
        if g == 'C' and lab != 'Escape' and not lab.startswith('centre') and (r['selLink'] != sel_link or r['card'] != sel_link): bad.append(f'C {lab}: the selected link or its card was lost ({r["selLink"]}, {r["card"]})')
        if g == 'C' and lab == 'Escape' and (r['selLink'] or r['sel']): bad.append('C Escape: the selection or link is still there')
        if g == 'P' and lab == 'click-link': sel_link = r['selLink']; plist = r['links']
        if g == 'P' and lab == 'click-link' and not sel_link: bad.append('P click-link: no link selected')
        if g == 'P' and lab == 'empty' and (r['selLink'] != sel_link or r['card'] != sel_link or r['links'] != plist): bad.append(f'P empty: the pinned link or its list was lost ({r["selLink"]})')
        if g == 'P' and lab == 'Escape' and r['selLink']: bad.append('P Escape: the link is still selected')
    return bad


# The two-step click and the still camera on a deselection (two-step). From the roadmap round the layer opened by the
# search: a click on empty space, the layer clicked once and again, empty space, the layer once and Escape, Enter on the
# layer's stop twice, Escape, and a double click on the roadmap. After each: the selection, the view (the app's), the
# camera, rounded.
CAM = """() => { const g = TauExplorer.graph, s = TauExplorer.getState(); return { sel: g.selectedId, view: [s.view, s.id || null, s.layer || null], cam: [g.transform.x, g.transform.y, g.transform.k].map(v => +v.toFixed(2)), w: g.width }; }"""
AT = """(id) => { const g = TauExplorer.graph, b = g.chartBox(), s = g.screenOf(id); return s ? [b.left + s.x, b.top + s.y] : null; }"""
EMPTY = """() => { const g = TauExplorer.graph, b = g.chartBox(); for (let y = 40; y < b.height - 40; y += 17) for (let x = 40; x < b.width - 40; x += 17) if (!g.pick(x, y)) return [b.left + x, b.top + y]; return null; }"""
# Points of the chart that pick the object itself (its area, away from its layers and the links drawn), the nearest to the
# middle first.
ON = """(id) => { const g = TauExplorer.graph, b = g.chartBox(), cx = b.width / 2, cy = b.height / 2, pts = [], out = [];
  for (let y = 40; y < b.height - 40; y += 17) for (let x = 40; x < b.width - 40; x += 17) pts.push([x, y, Math.hypot(x - cx, y - cy)]);
  for (const [x, y] of pts.sort((p, q) => p[2] - q[2])) { const p = g.pick(x, y), e = document.elementFromPoint(b.left + x, b.top + y); if (p && p.id === id && e && g.container.contains(e)) out.push([b.left + x, b.top + y]); }
  return out; }"""
FOCUS = """(id) => { const g = TauExplorer.graph; const el = g.stops && g.stops.elements ? g.stops.elements.get(id) : g.container.querySelector('[tabindex][data-node-id="' + CSS.escape(id) + '"]'); if (!el) return false; el.focus(); return document.activeElement === el; }"""


def on_area(page, id):
    """A point where the object itself is still picked once the mouse is there (hovering it draws its links)."""
    for pt in page.evaluate(ON, id)[:40]:
        page.mouse.move(pt[0], pt[1], steps=2); page.evaluate(SETTLE)
        if page.evaluate("([x, y, id]) => { const g = TauExplorer.graph, b = g.chartBox(), p = g.pick(x - b.left, y - b.top); return !!p && p.id === id; }", [*pt, id]): return pt
    return None


def two_step(page, layer, parent, parent_label):
    rec = []
    def note(label):
        page.evaluate(IDLE); page.evaluate(SETTLE); rec.append({'label': label, **page.evaluate(CAM)})
    def click(pt, label, double=False):
        if not pt: rec.append({'label': label, 'missing': True}); return
        page.mouse.move(pt[0], pt[1], steps=3); page.evaluate(SETTLE)
        page.mouse.click(pt[0], pt[1])
        # A person's double click: the second press a tenth of a second after the first (the panel is laid out by then;
        # at once, what lies under it depends on whether the chart's new size was seen yet, on either page).
        if double: page.wait_for_timeout(120); page.mouse.down(click_count=2); page.mouse.up(click_count=2)
        note(label)
    page.keyboard.press('Escape'); open_by_search(page, parent_label); note('search: roadmap')
    click(page.evaluate(EMPTY), 'empty (deselect)')
    if page.evaluate(FOCUS, layer):
        page.keyboard.press('Enter'); note('Enter 1')
        page.keyboard.press('Enter'); note('Enter 2')
    else: rec.append({'label': 'Enter', 'missing': True})
    page.keyboard.press('Escape'); note('Escape')
    # The roadmap round the layer, at the layer's view: its area, where each click finds it (the panel opened by the first
    # one moves the chart).
    click(on_area(page, parent), 'parent, 1st click')
    click(on_area(page, parent), 'parent, 2nd click')
    click(page.evaluate(AT, layer), 'layer, 1st click')
    click(page.evaluate(AT, layer), 'layer, 2nd click')
    click(page.evaluate(EMPTY), 'empty (deselect) 2')
    click(page.evaluate(AT, layer), 'layer, 1st click 2')
    page.keyboard.press('Escape'); note('Escape 2')
    # Last: a double click on the roadmap round the layer (as SVG, its second click picking after the first
    # one's travel began).
    click(on_area(page, parent), 'parent double click', double=True)
    return rec


# A ride along a link (GL only): from the layer's view, one of its links clicked once (selected, the
# camera still), then again: the camera rides to the far end, which is selected, at the starting scale, the link still
# selected. Back again, stopped by a key mid-way: the camera stays where it was, the selection unchanged. Reduced
# motion: at once.
LINK_AT = """(id) => { const g = TauExplorer.graph, b = g.chartBox(), fr = Array.from({ length: 200 }, (_, i) => .001 + i * .005), qs = g.linkPoints(id, fr) || [];
  for (const [x, y] of qs) { if (x < 30 || y < 30 || x > b.width - 30 || y > b.height - 30) continue; const p = g.pick(x, y); if (p && p.id === id) return [b.left + x, b.top + y]; }
  return null; }"""
RIDE_STATE = """() => { const g = TauExplorer.graph, t = g.transform, b = g.chartBox(); const at = id => { const s = g.screenOf(id); return s ? [+s.x.toFixed(1), +s.y.toFixed(1)] : null; };
  return { sel: g.selectedId, selLink: g.selectedLinkId, busy: !!g.busy, riding: g.riding || null, k: t.k, cam: [t.x, t.y, t.k], centre: [g.width / 2, g.height / 2], ends: (g.linkState && g.linkState.links || []).filter(l => l.id === g.selectedLinkId).map(l => [l.source, at(l.source), l.target, at(l.target)]) }; }"""


def ride(page, layer, link_id):
    out = {}
    page.keyboard.press('Escape'); page.evaluate(IDLE)
    select_by_click(page, layer)
    page.emulate_media(reduced_motion='no-preference')
    pt = page.evaluate(LINK_AT, link_id)
    if not pt: return {'missing': 'no point on ' + link_id}
    page.mouse.move(pt[0], pt[1], steps=3); page.evaluate(SETTLE); page.mouse.click(pt[0], pt[1]); page.evaluate(SETTLE)
    out['first'] = page.evaluate(RIDE_STATE)
    page.mouse.click(pt[0], pt[1]); page.wait_for_timeout(50)
    out['started'] = page.evaluate(RIDE_STATE)
    page.wait_for_function('!TauExplorer.graph.busy', timeout=10000); page.evaluate(SETTLE)
    out['arrived'] = page.evaluate(RIDE_STATE)
    # Back: the same link, now in the far end's list, clicked twice more? It is selected already: one click rides.
    pt2 = page.evaluate(LINK_AT, link_id)
    if pt2:
        page.mouse.move(pt2[0], pt2[1], steps=3); page.evaluate(SETTLE)
        before = page.evaluate(RIDE_STATE); page.mouse.click(pt2[0], pt2[1])
        page.wait_for_timeout(250)  # the ride a quarter second in: Shift stops it there
        page.keyboard.press('Shift'); page.evaluate(SETTLE)
        out['beforeBack'] = before; out['interrupted'] = page.evaluate(RIDE_STATE)
    # Reduced motion: at once.
    page.emulate_media(reduced_motion='reduce')
    pt3 = page.evaluate(LINK_AT, link_id)
    if pt3:
        page.mouse.move(pt3[0], pt3[1], steps=3); page.evaluate(SETTLE)
        out['beforeJump'] = page.evaluate(RIDE_STATE); page.mouse.click(pt3[0], pt3[1]); page.evaluate(SETTLE)
        out['jumped'] = page.evaluate(RIDE_STATE)
    return out


def check_ride(r, layer):
    bad = []
    if r.get('missing'): return ['R: ' + r['missing']]
    f, s, a = r['first'], r['started'], r['arrived']
    if f['sel'] != layer or not f['selLink']: bad.append(f'R first click: {f["sel"]}, link {f["selLink"]}')
    if not s['busy'] or not s['riding']: bad.append(f'R second click: no ride under way {s}')
    to = (s.get('riding') or {}).get('to')
    if a['sel'] != to or a['selLink'] != f['selLink']: bad.append(f'R arrival: selected {a["sel"]} (wanted {to}), link {a["selLink"]}')
    if abs(a['k'] - f['k']) > 1e-9 * f['k']: bad.append(f'R arrival: scale {a["k"]} not the starting {f["k"]}')
    end = next((e for e in a['ends'] for i in (0, 2) if e[i] == to), None)
    place = end and (end[1] if end[0] == to else end[3])
    if not place or abs(place[0] - a['centre'][0]) > 1 or abs(place[1] - a['centre'][1]) > 1: bad.append(f'R arrival: the far end at {place}, not the centre {a["centre"]}')
    if (s.get('riding') or {}).get('kMid', 0) > f['k'] + 1e-9: bad.append('R: the dip zooms in')
    i, b = r.get('interrupted'), r.get('beforeBack')
    if not i: bad.append('R back: no point on the link')
    else:
        if i['busy'] or i['sel'] != b['sel'] or i['cam'] == b['cam']: bad.append(f'R interrupt: busy {i["busy"]}, selected {i["sel"]} (was {b["sel"]}), camera {"moved" if i["cam"] != b["cam"] else "still"}')
    j, bj = r.get('jumped'), r.get('beforeJump')
    if not j: bad.append('R reduced motion: no point on the link')
    elif j['busy'] or j['sel'] == bj['sel'] or abs(j['k'] - bj['k']) > 1e-9 * bj['k']: bad.append(f'R reduced motion: {bj["sel"]} -> {j["sel"]}, k {bj["k"]} -> {j["k"]}, busy {j["busy"]}')
    return bad


# Busy roadmaps at the default zoom (the owner's P1-P3; sticky focus: dots before links, areas after them). On a fresh
# page: the roadmap X clicked; a roadmap Z whose dot lies under one of X's links clicked (P2); X clicked twice (P1: the
# second click travels); then, X selected, the camera on a roadmap Y at the other end of one of X's links (Y drawn as an
# area): the mouse on that link inside Y's disc (P3). Fine pointer, or touch (taps; no hover, so no P3).
BUSY = """(title) => { const g = TauExplorer.graph, u = g.universe, idx = g.edgeIndex || null;
  const count = c => (u.constellationEdges || []).filter(e => e.source === c.id || e.target === c.id).length;
  const a = u.byId.get(title) || u.constellations.find(c => (c.label || '').startsWith(title));
  const b = u.byId.get('tauceti:TauCetiRoadmap/SchemeAndStackFoundations') || u.constellations.filter(c => c !== a && g.screenOf(c.id)).sort((p, q) => count(q) - count(p))[0];
  return [a, b].filter(Boolean).map(c => ({ id: c.id, label: c.label, links: count(c) })); }"""
UNDER = """(x) => { const g = TauExplorer.graph, b = g.chartBox(), ids = (g.debugState().links || []).map(l => l.id), fr = Array.from({ length: 400 }, (_, i) => i / 399);
  const pts = []; for (const id of ids) for (const p of g.linkPoints(id, fr) || []) pts.push(p);
  for (const c of g.universe.constellations) { if (c.id === x) continue; const s = g.screenOf(c.id); if (!s || s.x < 40 || s.y < 40 || s.x > b.width - 40 || s.y > b.height - 40) continue;
    if (pts.some(([px, py]) => Math.hypot(px - s.x, py - s.y) < 4)) return { id: c.id, at: [b.left + s.x, b.top + s.y] }; }
  return null; }"""
INSIDE = """(x) => { const g = TauExplorer.graph, b = g.chartBox(), u = g.universe, links = (g.debugState().links || []);
  for (const l of links) { const y = l.source === x ? l.target : l.source, n = u.byId.get(y); if (!n || !(n.starIds || []).length) continue;
    g.zoomToView({ id: y }, false); g.render && g.render();
    const s = g.screenOf(y); if (!s) continue; const R = n.r * g.transform.k * g.boxFit().fit;
    const pts = (g.linkPoints(l.id, Array.from({ length: 400 }, (_, i) => i / 399)) || []).filter(([px, py]) => { const d = Math.hypot(px - s.x, py - s.y); return d > R * .25 && d < R * .9; });
    // Points where the link is not under another one (or a dot): there it, or (if it were still cut) the area, is picked.
    const pick = pts.filter(([px, py]) => { const p = g.pick(px, py); return p && (p.id === l.id || (p.tier === 'roadmap' && p.id === y)); });
    if (pick.length < 3 && links.indexOf(l) < links.length - 1) continue;
    return { y, link: l.id, ends: links.filter(m => m.source === y || m.target === y).map(m => m.id), R, points: [pick[0], pick[Math.floor(pick.length / 2)], pick[pick.length - 1]].filter(Boolean).map(([px, py]) => [b.left + px, b.top + py]), all: pts.length }; }
  return null; }"""
# A point of a roadmap's disc that picks the roadmap itself (its area away from links and layers), else its centre.
AREA = """(x) => { const g = TauExplorer.graph, b = g.chartBox(), s = g.screenOf(x); if (!s) return null;
  for (const f of [.5, .7, .35, .85]) for (let a = 0; a < 24; a++) { const px = s.x + Math.cos(a * Math.PI / 12) * s.r * f, py = s.y + Math.sin(a * Math.PI / 12) * s.r * f;
    if (px < 10 || py < 10 || px > b.width - 10 || py > b.height - 10) continue; const p = g.pick(px, py); if (p && p.id === x) return [b.left + px, b.top + py]; }
  return [b.left + s.x, b.top + s.y]; }"""
STATE_Q = """([x, y]) => { const g = TauExplorer.graph, b = g.chartBox(), s = TauExplorer.getState(), p = g.pick(x - b.left, y - b.top);
  return { sel: g.selectedId, view: [s.view, s.id || null], cam: [g.transform.x, g.transform.y, g.transform.k].map(v => +v.toFixed(2)), pick: p ? p.id + '/' + p.tier : null, hovLink: g.hoveredLinkId || null, links: (g.debugState().links || []).length }; }"""


def busy(page, x, touch):
    rec = []
    def act(label, pt):
        if not pt: rec.append({'label': label, 'missing': True}); return
        if touch: page.touchscreen.tap(pt[0], pt[1])
        else: page.mouse.move(pt[0], pt[1], steps=3); page.evaluate(SETTLE); page.mouse.click(pt[0], pt[1])
        page.evaluate(IDLE); page.evaluate(SETTLE); rec.append({'label': label, 'xy': pt, **page.evaluate(STATE_Q, pt)})
    at = lambda: page.evaluate(AT, x)
    act('X 1st', at())
    z = page.evaluate(UNDER, x); act('Z under X\'s links' + ('' if z else ' (none)'), z and z['at'])
    if z: rec[-1]['z'] = z['id']
    act('X again 1st', at())
    act('X 2nd', at())
    if not touch:
        # X selected again where the camera is (a first click), then the camera on Y.
        page.keyboard.press('Escape'); page.evaluate(IDLE)
        act('X reselect', page.evaluate(AREA, x))
        if page.evaluate('() => TauExplorer.graph.selectedId') == x:
            ins = page.evaluate(INSIDE, x); page.evaluate(IDLE)
            if not ins or not ins['points']: rec.append({'label': 'P3 (no point)', 'missing': True, 'ins': ins})
            for i, pt in enumerate((ins or {}).get('points') or []):
                page.mouse.move(pt[0], pt[1], steps=4); page.evaluate(SETTLE)
                rec.append({'label': f'P3 inside {i}', 'xy': pt, 'y': ins['y'], 'link': ins['link'], 'ends': ins['ends'], **page.evaluate(STATE_Q, pt)})
    return rec


# Open pull requests' stars round a busy roadmap at the default zoom (sticky focus: dots before stars). 40 open pull
# requests given to the page (setLive, as live.js gives them); then: what is picked at the roadmap's dot, at a star
# clearly beside it (12 px or more from the dot's centre); the mouse on that star (fine: its tooltip, the roadmap's
# ring); a click (tap) on the dot.
LIVE_MANY = """async (rid) => { const g = TauExplorer.graph, frame = () => new Promise(r => requestAnimationFrame(r)), b = g.chartBox();
  g.setLive(Array.from({ length: 40 }, (_, i) => ({ key: (9100 + i) + '@' + rid, roadmapId: rid, number: 9100 + i, title: 'Test pull request ' + i, url: 'https://example.invalid/pr/' + (9100 + i), user: 'someone', state: 'open' })));
  for (let i = 0; i < 40; i++) await frame();
  const d = g.screenOf(rid), stars = (g.debugState().live || []);
  if (!d) return null;
  const pickAt = (x, y) => { const p = g.pick(x, y); return p ? p.id + '/' + p.tier : null; };
  const near = stars.filter(s => Math.hypot(s.x - d.x, s.y - d.y) < 12).length;
  const beside = stars.map(s => [s, Math.hypot(s.x - d.x, s.y - d.y)]).filter(([s, r]) => r >= 12 && r < 40 && s.x > 30 && s.y > 30 && s.x < b.width - 30 && s.y < b.height - 30).sort((p, q) => p[1] - q[1]).map(([s]) => s)
    .find(s => { const p = g.pick(s.x, s.y); return p && p.tier === 'live'; }) || null;
  return { dot: [b.left + d.x, b.top + d.y], stars: stars.length, near, pickDot: pickAt(d.x, d.y), star: beside && { key: beside.key, at: [b.left + beside.x, b.top + beside.y], pick: pickAt(beside.x, beside.y) } }; }"""
LIVE_UNDER = """() => { const g = TauExplorer.graph, under = g.hover && g.hover.under; return { under: under ? under.id + '/' + under.tier : null, ring: typeof g.liveRing === 'function' && g.lastFrame ? !!g.liveRing(g.lastFrame) : null, tooltip: under && g.tooltipOf ? (g.tooltipOf(under.id) || '').split('\\n')[0] : null }; }"""


def live_case(page, x, touch):
    out = {'setup': page.evaluate(LIVE_MANY, x)}
    st = out['setup']
    if not st: return out
    if st['star'] and not touch:
        page.mouse.move(st['star']['at'][0], st['star']['at'][1], steps=4); page.evaluate(SETTLE)
        out['hoverStar'] = page.evaluate(LIVE_UNDER)
    pt = st['dot']
    if touch: page.touchscreen.tap(pt[0], pt[1])
    else: page.mouse.move(pt[0], pt[1], steps=4); page.evaluate(SETTLE); page.mouse.click(pt[0], pt[1])
    page.evaluate(IDLE); page.evaluate(SETTLE)
    out['afterDot'] = page.evaluate('() => TauExplorer.graph.selectedId')
    return out


def check_live(o, x, touch):
    st = o.get('setup')
    if not st: return ['L: the roadmap is not drawn']
    bad = []
    if st['near'] == 0: bad.append(f'L: no star within 12 px of the dot ({st["stars"]} stars): the case is not met')
    if st['pickDot'] != x + '/roadmap': bad.append(f'L: at the dot, {st["pickDot"]} is picked, not the roadmap')
    if o.get('afterDot') != x: bad.append(f'L: a {"tap" if touch else "click"} on the dot selected {o.get("afterDot")}')
    if not st['star']: bad.append('L: no star beside the dot that picks')
    # (Stars overlap in the cloud: the one placed last under the pointer is picked.)
    elif not (st['star']['pick'] or '').endswith('/live'): bad.append(f'L: beside the dot, {st["star"]["pick"]}')
    if not touch and st['star']:
        h = o.get('hoverStar') or {}
        if not (h.get('under') or '').endswith('/live') or not h.get('ring') or not h.get('tooltip'): bad.append(f'L: hovering the star: {h}')
    return bad


def check_busy(rec, x, touch):
    bad, by = [], {r['label']: r for r in rec}
    first = by.get('X 1st')
    if not first or first.get('missing') or first['sel'] != x: return [f'Q: X not selected by its first click {first}']
    z = next((r for r in rec if r['label'].startswith('Z')), None)
    if not z or z.get('missing'): bad.append(f'Q P2: no roadmap dot under X\'s links to click {z}')
    else:
        if z['sel'] != z['z'] or z['cam'] != first['cam']: bad.append(f"Q P2: a click on {z['z']} under X's links: selected {z['sel']}, camera {z['cam']} (was {first['cam']})")
    a1, a2 = by.get('X again 1st'), by.get('X 2nd')
    if a1 and (a1['sel'] != x or a1['cam'] != first['cam']): bad.append(f'Q: X clicked again after Z: {a1["sel"]}, camera moved')
    if a2 and (a2['sel'] != x or a2['cam'] == a1['cam'] or a2['view'][1] != x): bad.append(f'Q P1: the second click on the selected X did not travel to it: {a2}')
    if not touch:
        ins = [r for r in rec if r['label'].startswith('P3')]
        if not ins or any(r.get('missing') for r in ins): bad.append(f'Q P3: no point on the link inside the area {ins[:1]}')
        # Any of X's links ending at Y (two may run together, one each way: the one drawn last is picked).
        elif sum(1 for r in ins if r['hovLink'] in r['ends']) < 2: bad.append(f'Q P3: the link ending at {ins[0]["y"]} not picked out inside its area: {[(r["pick"], r["hovLink"]) for r in ins]}')
    return bad


def check_two(rec):
    """The rules on the default GL page: a deselection and a first choice keep the camera; the second choice travels."""
    bad, by = [], {}
    for i, r in enumerate(rec):
        if r.get('missing'): bad.append(f"T {r['label']}: nothing to act on"); continue
        prev = rec[i - 1] if i else None
        by[r['label']] = r
        same = prev and r['cam'] == prev['cam']
        if r['label'].startswith(('empty', 'Escape')) and (r['sel'] or not same): bad.append(f"T {r['label']}: selection {r['sel']}, camera moved {prev and prev['cam']} -> {r['cam']}")
        if '1st' in r['label'] or r['label'] == 'Enter 1':
            if not same or r['sel'] is None: bad.append(f"T {r['label']}: selected {r['sel']}, camera moved {prev and prev['cam']} -> {r['cam']}")
        if '2nd' in r['label'] or r['label'] in ('Enter 2', 'parent double click'):
            layer = not r['label'].startswith('parent')
            if same or (r['view'][2] is None) == layer: bad.append(f"T {r['label']}: no travel to it (view {r['view']}, camera {r['cam']})")
        # The double click ends where the search's travel to the same roadmap did (the panel open: the chart's new shape).
        if r['label'] == 'parent double click' and r['cam'] != rec[0]['cam']: bad.append(f"T {r['label']}: camera {r['cam']}, not the roadmap's view {rec[0]['cam']}")
    return bad


# The edge cases of a ride and of the ring (E), as validate_selection_browser.py has them for graph.js: a paper of the
# test's own beside the data's first roadmap with layers, building on a second one (the published data has none).
PAPER = """(() => { const parse = JSON.parse; JSON.parse = function (...a) { const o = parse.apply(this, a); if (o && o.variant && o.roadmaps) { const [x, y] = o.roadmaps.filter(r => (r.stages || []).length);
  o.papers = [...(o.papers || []), { id: 'paper:ride-check', label: 'Ride check', home: x.id, roadmaps: [x.id, y.id], needs: [], pending: [], citation: 'A paper of the checks' }]; } return o; }; })()"""
PAPER_RIDE = """async id => { const g = TauExplorer.graph, u = g.universe, wait = ms => new Promise(r => setTimeout(r, ms)), paper = u.byId.get(id); if (!paper) return null;
  const rest = async () => { await wait(80); for (let i = 0; i < 200 && (g.busy || g.renderScheduled); i++) await wait(20); await wait(80); }, state = () => [g.selectedId, g.selectedLinkId, g.linkOwnerId(), g.linkState.links.some(l => l.id === g.selectedLinkId)];
  g.zoomTo(id, false); await rest(); g.choose(paper); await rest(); const link = g.linkState.links.find(l => l.level === 'artefact'); if (!link) return null;
  g.clicked({ toggleLink: link.id }); await rest(); const first = state(); g.clicked({ toggleLink: link.id }); const rode = !!g.riding; await rest(); const there = state(); g.clicked({ toggleLink: link.id }); await rest();
  return { link: link.id, ends: [link.source, link.target], first, rode, there, back: state() }; }"""
# A roadmap with links selected, one of its links with it.
RIDE_FROM = """async () => { const g = TauExplorer.graph, u = g.universe, wait = ms => new Promise(r => setTimeout(r, ms)), n = new Map();
  u.constellationEdges.forEach(e => [e.source, e.target].forEach(id => n.set(id, (n.get(id) || 0) + 1))); const id = [...n].sort((a, b) => b[1] - a[1])[0][0];
  g.zoomTo(id, false); g.choose(u.byId.get(id)); await wait(400); g.clicked({ toggleLink: g.linkState.links[0].id }); await wait(200); return [g.selectedId === id, !!g.selectedLinkId]; }"""
RIDE_NOW = "() => { const g = TauExplorer.graph; g.rideLink(g.selectedLinkId); return !!g.riding; }"
NOW = "() => { const g = TauExplorer.graph, t = g.transform; return { sel: g.selectedId, link: g.selectedLinkId, busy: !!g.busy, riding: !!g.riding, cam: [t.x, t.y, t.k] }; }"
CANCELLED = """async () => { const g = TauExplorer.graph, kept = g.zoom.interpolate(), at = g.captureCamera(), sel = g.selectedId;
  g.rideLink(g.selectedLinkId); const during = [!!g.riding, g.zoom.interpolate() !== kept]; g.restoreCamera(at); const after = [!!g.riding, g.busy, g.zoom.interpolate() !== kept];
  await new Promise(r => setTimeout(r, 900)); return { during, after, later: [!!g.riding, g.busy, g.zoom.interpolate() !== kept, g.selectedId !== sel, Math.hypot(g.transform.x - at.x, g.transform.y - at.y) > 1e-6] }; }"""
# A press on a roadmap that is not an end of the link ridden, by the events a browser sends for one, in the frame it is found.
PRESS_OTHER = """async () => { const g = TauExplorer.graph; if (!g.riding) return null; const b = g.chartBox(), link = g.linkState.links.find(l => l.id === g.selectedLinkId); if (!link) return null;
  for (const c of g.universe.constellations) { if (c.unmapped || c.id === link.source || c.id === link.target) continue; const p = g.screenOf(c.id); if (!p || p.x < 20 || p.y < 20 || p.x > b.width - 20 || p.y > b.height - 20) continue;
        const x = b.left + p.x, y = b.top + p.y, hit = g.pick(p.x, p.y), e = g.canvas; if (!hit || hit.id !== c.id || document.elementFromPoint(x, y) !== e) continue;
        const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, detail: 1 };
        e.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1, pointerType: 'mouse' })); e.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
        e.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerType: 'mouse' })); e.dispatchEvent(new MouseEvent('mouseup', at)); e.dispatchEvent(new MouseEvent('click', at)); return c.id; }
  await new Promise(r => requestAnimationFrame(r)); return null; }"""
RINGED = "() => { const g = TauExplorer.graph; return [!!(g.lastFrame && g.liveRing(g.lastFrame)), g.liveHoverKey, g.hover.under && g.hover.under.tier]; }"
# Three stars beside a roadmap; one that picks as itself: its key and its place on the page.
STARS = """async rid => { const g = TauExplorer.graph; g.select(null); g.zoomTo(rid, false); g.setLive = (own => function (list) { return window.__own ? own.call(this, list) : this; })(g.setLive);
  window.__give = list => { window.__own = true; g.setLive(list); window.__own = false; }; window.__stars = [0, 1, 2].map(i => ({ key: (9100 + i) + '@' + rid, roadmapId: rid, number: 9100 + i, title: 'Test ' + i, url: 'https://example.invalid/' + i, user: 'someone', state: 'open' })); window.__give(window.__stars);
  await new Promise(r => setTimeout(r, 400)); const b = g.chartBox(); for (const s of window.__stars) { const p = g.screenOf(s.key), hit = p && g.pick(p.x, p.y); if (hit && hit.id === s.key) return { key: s.key, at: [b.left + p.x, b.top + p.y] }; } return null; }"""


# What a saved state gives back (S), as validate_query_browser.py has it for graph.js. How a graph shows whose links are
# drawn, the selected link, its card, and the ring of the roadmap whose star is under the mouse, alike for both renderers.
SHOWN = """() => { window.__shown = q => { const d = q.debugState(), gl = q instanceof TauGraphGL, star = gl && q.lastFrame && q.liveRing(q.lastFrame) ? q.liveStars.find(s => s.key === q.liveHoverKey) : null;
  const rung = gl ? null : [...q.container.querySelectorAll('.tau-layer-constellation [data-node-id]')].find(e => e.getAttribute('data-node-id') === q.liveRingId && +e.querySelector('.tau-select-ring').getAttribute('opacity') === .9);
  return JSON.stringify({ selected: q.selectedId, hovered: q.hoveredId, owner: q.linkOwnerId(), link: q.selectedLinkId, links: (d.links || []).map(l => l.id).sort(), card: d.card ? d.card.linkId : null, ring: gl ? (star ? star.roadmapId : null) : rung ? q.liveRingId : null }); }; }"""
# The two roadmaps with the most links that have a keyboard stop with the first in view.
LINKED = """async () => { const g = TauExplorer.graph, u = g.universe, n = new Map(), wait = ms => new Promise(r => setTimeout(r, ms)); u.constellationEdges.forEach(e => [e.source, e.target].forEach(id => n.set(id, (n.get(id) || 0) + 1)));
  const ids = [...n].sort((a, b) => b[1] - a[1]).map(x => x[0]); g.select(null); g.zoomTo(ids[0], false); await wait(400); g.tabStops(); return [ids[0], ids.slice(1).find(id => g.stops.elements.has(id)) || null, ...ids.slice(1, 30)]; }"""
PINNED = """async a => { const g = TauExplorer.graph, wait = ms => new Promise(r => setTimeout(r, ms)); g.select(null); g.hoveredId = a; g.scheduleRender(); await wait(200); const l = g.linkState.links[0]; if (!l) return false; g.clicked({ toggleLink: l.id }); g.hoveredId = null; g.scheduleRender(); await wait(200); return !g.selectedId && g.selectedLinkId === l.id; }"""
FOCUSED = """async ([a, b]) => { const g = TauExplorer.graph, wait = ms => new Promise(r => setTimeout(r, ms)); g.select(a); await wait(200); g.tabStops(); const e = g.stops.elements.get(b); if (!e) return false; e.focus({ preventScroll: true }); await wait(300); return document.activeElement === e && g.selectedId === a; }"""
# The state saved and given back: to this graph after everything was let go, to a fresh SVG graph (the page's fallback), from
# that one to a fresh GL graph; and with the pin, the focus and the star left out of it, which must show something else.
GIVEN = """async () => { const g = TauExplorer.graph, u = g.universe, wait = ms => new Promise(r => setTimeout(r, ms)), seen = window.__shown, json = JSON.stringify(g.captureState()), first = seen(g), out = { first: JSON.parse(first) };
  const fresh = async (Kind, state) => { const r = g.container.getBoundingClientRect(), box = document.createElement('div'); box.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;width:' + r.width + 'px;height:' + r.height + 'px'; g.container.parentNode.appendChild(box);
    const q = new Kind(box, {}); q.setUniverse(u, { camera: g.captureCamera() }); q.restoreState(JSON.parse(state)); await wait(300); const all = [seen(q), JSON.stringify(q.captureState())]; q.destroy(); box.remove(); return all; };
  const svg = await fresh(TauGraph, json), gl = await fresh(TauGraphGL, svg[1]); out.svg = JSON.parse(svg[0]); out.gl = JSON.parse(gl[0]);
  const less = JSON.parse(json); less.linkPin = null; less.focusHover = false; less.liveRingKey = null; out.without = (await fresh(TauGraph, JSON.stringify(less)))[0] !== first;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); g.select(null); g.hoveredId = null; g.focusHover = false; g.liveHoverKey = null; g.scheduleRender(); await wait(200); out.gone = seen(g) !== first;
  g.restoreState(JSON.parse(json)); await wait(300); out.back = JSON.parse(seen(g)); out.same = [svg[0], gl[0], seen(g)].map(s => s === first); return out; }"""
# The page's own fallback (app.js, fallBack), as when forced colours turn on.
FALLEN = """async () => { const seen = window.__shown, first = seen(TauExplorer.graph); TauExplorer.graph.options.onFail('a check'); for (let i = 0; i < 3; i++) await new Promise(r => requestAnimationFrame(r));
  const now = seen(TauExplorer.graph); return { drawing: TauExplorer.renderer.drawing, same: now === first, first: JSON.parse(first), now: JSON.parse(now) }; }"""


def states(page):
    bad = []
    def need(name, ok, detail):
        print(('ok   ' if ok else 'BAD  ') + 'S ' + name, flush=True)
        if not ok: bad.append(f'S {name}: {json.dumps(detail)[:900]}'); print('     ' + json.dumps(detail)[:3000], flush=True)
    whole = lambda r: r['same'] == [True] * 3 and r['without'] and r['gone']
    page.evaluate(SHOWN); page.keyboard.press('Escape'); page.mouse.move(2, 2); page.evaluate("() => window.__give([])"); page.evaluate(IDLE)
    a, b, *more = page.evaluate(LINKED)
    met = page.evaluate(PINNED, a); r = page.evaluate(GIVEN); f = r['first']
    need('a link pinned with nothing selected: its list and card are given back, and to the other renderer', met and f['owner'] == a and not f['selected'] and f['link'] and f['card'] == f['link'] and whole(r), [met, r])
    met = bool(b) and page.evaluate(FOCUSED, [a, b]); r = page.evaluate(GIVEN); f = r['first']
    need('a roadmap focused while another is selected: its links are given back, and to the other renderer', met and f['selected'] == a and f['owner'] == b and f['links'] and whole(r), [met, r])
    page.evaluate("() => { const g = TauExplorer.graph; g.select(null); g.hoveredId = null; g.focusHover = false; g.scheduleRender(); }")
    # A roadmap with links and a star that picks (its place follows its key).
    a, s = next(((r, s) for r, s in ((r, page.evaluate(STARS, r)) for r in [a] + more) if s), (a, None))
    page.evaluate(IDLE); met = bool(s) and page.evaluate(PINNED, a)
    if s: page.mouse.move(s['at'][0] + 30, s['at'][1] + 30); page.mouse.move(s['at'][0], s['at'][1], steps=3); page.evaluate(SETTLE)
    r = page.evaluate(GIVEN); f = r['first']
    need('the roadmap of the star under the mouse, a link pinned: ringed again, and by the other renderer', met and f['ring'] == a and f['link'] and whole(r), [met, s, r])
    r = page.evaluate(FALLEN)
    need("the page's fallback to SVG keeps the pinned link, its card and the ring", r['drawing'] == 'svg' and r['same'] and r['first']['ring'] == a and r['first']['card'], r)
    return bad


def edges_of(p, origin, vp):
    b = p.chromium.launch(args=BASE + (GL_GPU if CHROME else GL_SW), **({'executable_path': CHROME} if CHROME else {}))
    ctx, page, errs = open_page(b, origin, vp, 'gl', visitor=PAPER)
    bad = edges(page) + [f'E: {e}' for e in errs[:3]]
    ctx.close(); b.close()
    return bad


def edges(page):
    bad = []
    def need(name, ok, detail):
        print(('ok   ' if ok else 'BAD  ') + 'E ' + name, flush=True)
        if not ok: bad.append(f'E {name}: {json.dumps(detail)[:700]}'); print('     ' + json.dumps(detail)[:1200], flush=True)
    p = page.evaluate(PAPER_RIDE, 'paper:ride-check')
    need("a paper's link ridden stays selected at the roadmap with the paper's list, and rides back", p and p['rode'] and p['ends'][1] == 'paper:ride-check'
         and p['there'] == [p['ends'][0], p['link'], p['ends'][1], True] and p['back'] == [p['ends'][1], p['link'], p['ends'][1], True], p)
    from_ = page.evaluate(RIDE_FROM); need('a roadmap and a link of it selected (the case is met)', from_ == [True, True], from_)
    c = page.evaluate(CANCELLED)
    need('a ride cancelled in the turn it was started leaves nothing behind, the zoom\'s interpolator put back', c['during'] == [True, True] and not any(c['after'] + c['later']), c)
    start = page.evaluate(NOW)
    rode = page.evaluate(RIDE_NOW); page.wait_for_timeout(200); page.keyboard.press('Escape'); one = page.evaluate(NOW); page.wait_for_timeout(1900); later = page.evaluate(NOW)
    need('Escape stops a ride and does no more', rode and not one['riding'] and one['cam'] != start['cam'] and all([s['sel'], s['link'], s['busy']] == [start['sel'], start['link'], False] for s in (one, later)), [start, one, later])
    # Started by Enter on the focused link: Enter, Space, Tab or a press on the chart or on another roadmap stops
    # it, and none starts another, or chooses, or lets the link go.
    page.evaluate("() => { window.__at = TauExplorer.graph.captureCamera(); }")
    for how in ('Enter', 'Space', 'Tab', 'press', 'press on another roadmap'):
        if how == 'press on another roadmap': page.evaluate("() => { TauExplorer.graph.fitAll(false); window.__at = TauExplorer.graph.captureCamera(); }")  # the whole map: dots
        page.evaluate("() => TauExplorer.graph.restoreCamera(window.__at)"); page.evaluate(SETTLE); page.mouse.move(2, 2)
        focused = page.evaluate("() => { const g = TauExplorer.graph, e = g.stops.elements.get(g.selectedLinkId); if (e) e.focus(); return !!e && document.activeElement === e; }")
        was = page.evaluate(NOW); page.keyboard.down('Enter'); page.keyboard.down('Enter'); page.wait_for_timeout(200); mid = page.evaluate(NOW); page.keyboard.up('Enter')
        met = True
        if how == 'press on another roadmap':
            for _ in range(90):
                met = page.evaluate(PRESS_OTHER)
                if met: break
                if not page.evaluate("() => !!TauExplorer.graph.riding"):
                    page.evaluate("([sel, id]) => { const g = TauExplorer.graph; g.restoreCamera(window.__at); if (g.selectedId !== sel) g.select(sel); g.selectedLinkId = id; g.scheduleRender(); }", [was['sel'], was['link']]); page.evaluate(SETTLE); page.evaluate(RIDE_NOW)
        elif how == 'press':
            at = page.evaluate("() => { const g = TauExplorer.graph, b = g.chartBox(); for (let y = b.height - 60; y > 60; y -= 23) for (let x = 60; x < b.width - 60; x += 31) if (document.elementFromPoint(b.left + x, b.top + y) === g.canvas && !g.pick(x, y)) return [b.left + x, b.top + y]; return null; }")
            met = at
            if at: page.mouse.click(*at)
        else: page.keyboard.press(how)
        one = page.evaluate(NOW); page.wait_for_timeout(1500); later = page.evaluate(NOW)
        need(f'{how} stops a ride started by Enter and does no more', met and focused and mid['riding'] and not one['riding'] and later['cam'] == one['cam'] and all([s['sel'], s['link'], s['busy']] == [was['sel'], was['link'], False] for s in (one, later)), [met, focused, was, mid, one, later])
    page.evaluate(RIDE_NOW); page.wait_for_timeout(200)
    page.evaluate("() => { const g = TauExplorer.graph; g.setUniverse(g.universe, { selectedId: g.selectedId, keepCamera: true }); }")
    one = page.evaluate(NOW); page.wait_for_timeout(1900); later = page.evaluate(NOW)
    need('a universe given during a ride ends it, nothing chosen', not one['riding'] and not one['busy'] and later['sel'] == start['sel'] and later['cam'] == one['cam'], [start, one, later])
    page.keyboard.press('Escape'); page.evaluate(SETTLE); two = page.evaluate(NOW)
    need('the next Escape deselects', two['sel'] is None and two['link'] is None, two)
    # A link of a list with nothing selected (the page's Escape has nothing to clear; the graph's own lets the link go).
    page.evaluate(RIDE_FROM); page.evaluate("() => { const g = TauExplorer.graph, id = g.selectedLinkId, owner = g.selectedId; g.select(null); g.selectedLinkId = id; g.linkPin = owner; g.scheduleRender(); }"); page.evaluate(SETTLE)
    link = page.evaluate(NOW); rode = page.evaluate(RIDE_NOW); page.wait_for_timeout(200); page.keyboard.press('Escape'); one = page.evaluate(NOW)
    page.keyboard.press('Escape'); two = page.evaluate(NOW)
    need('with only a link selected, Escape stops its ride, the next lets it go', rode and link['link'] and one['link'] == link['link'] and not one['riding'] and two['link'] is None, [link, one, two])
    # The ring.
    page.keyboard.press('Escape'); page.mouse.move(2, 2); page.evaluate(IDLE)
    rid = page.evaluate("() => TauExplorer.graph.universe.constellations.find(c => !c.unmapped && c.r > 0).id")
    s = page.evaluate(STARS, rid); need('a star that picks (the case is met)', bool(s), s)
    if not s: return bad
    page.evaluate("() => document.getElementById('close-inspector') && document.getElementById('close-inspector').click()"); page.evaluate(IDLE)
    page.mouse.move(s['at'][0], s['at'][1], steps=3); page.evaluate(SETTLE); on = page.evaluate(RINGED)
    page.evaluate("key => window.__give(window.__stars.filter(s => s.key !== key))", s['key']); page.evaluate(SETTLE); off = page.evaluate(RINGED)
    need('a star removed under the mouse leaves no ring', on[0] and on[1] == s['key'] and not off[0] and off[1] != s['key'], [on, off])
    # A star brought under the resting mouse by a travel: no ring until the mouse moves on it.
    page.mouse.move(s['at'][0] + 60, s['at'][1] + 45, steps=3); page.evaluate("() => window.__give(window.__stars)"); page.evaluate(SETTLE)
    page.evaluate("""key => { const g = TauExplorer.graph, b = g.chartBox(), s = g.screenOf(key), t = g.transform, m = g.hover.lastMouse; g.travel(d3.zoomIdentity.translate(t.x + m[0] - b.left - s.x, t.y + m[1] - b.top - s.y).scale(t.k), true); }""", s['key'])
    page.evaluate(IDLE); page.evaluate(SETTLE); rest = page.evaluate(RINGED)
    page.mouse.move(s['at'][0] + 62, s['at'][1] + 46); page.evaluate(SETTLE); moved = page.evaluate(RINGED)
    need('a star brought under the resting mouse rings nothing until the mouse moves on it', rest == [False, None, 'live'] and moved[0] and moved[1] == s['key'], [rest, moved])
    # Read at once: the next frame rings the star under the resting mouse again.
    given = page.evaluate("() => { const g = TauExplorer.graph; g.setUniverse(g.universe, { keepCamera: true }); return g.liveHoverKey; }")
    need('a universe given resets the ring', given is None, given)
    return bad + states(page)


def main():
    srv, origin = serve(SITE)
    report, problems = {}, []
    fields = ['pick', 'hov', 'act', 'sel', 'selLink', 'hovLink', 'links', 'card', 'cursor']
    with sync_playwright() as p:
        for vp in VPS:
            key = f'{vp[0]}x{vp[1]}'; res = report[key] = {}
            if '--edges' in args:
                if vp == VPS[0]: problems += edges_of(p, origin, vp)
                continue
            b = p.chromium.launch(args=BASE)
            ctx, page, errs = open_page(b, origin, vp, 'svg')
            rid = page.evaluate(FIND, TITLE); res['object'] = rid
            select_by_click(page, rid['id'])
            plan = res['plan'] = page.evaluate(PLAN, rid['id'])
            steps = steps_of(plan)
            res['svg'] = run(page, steps)
            parent = plan['parents'][0] if plan['parents'] else None
            if parent: res['svgTwo'] = two_step(page, rid['id'], parent['id'], parent['label'])
            res['svgErrors'] = list(errs)
            ctx.close(); b.close()
            for mode in ('on',):
                b = p.chromium.launch(args=BASE + (GL_GPU if CHROME else GL_SW), **({'executable_path': CHROME} if CHROME else {}))
                ctx, page, errs = open_page(b, origin, vp, 'gl')
                assert page.evaluate('TauExplorer.renderer.drawing') == 'gl'
                assert page.evaluate('[TauExplorer.graph.linkRide, TauExplorer.graph.liveRinged]') == [True, True]
                select_by_click(page, rid['id'])
                res[mode] = run(page, steps)
                if parent: res[mode + 'Two'] = two_step(page, rid['id'], parent['id'], parent['label'])
                if mode == 'on' and plan['links']: res['ride'] = ride(page, rid['id'], next((l['id'] for l in plan['links'] if l['outside']), plan['links'][0]['id']))
                # (4) the open pull request's star on the layer's roadmap.
                # The roadmap opened by the search (the camera shows it whole), then let go (Escape: nothing active, so
                # that the ring is the star's).
                owner = rid.get('constellationId') or rid['id']
                page.keyboard.press('Escape'); open_by_search(page, plan['parents'][0]['label'] if plan['parents'] else rid['label'])
                page.mouse.move(2, 2); page.keyboard.press('Escape'); page.evaluate(IDLE)
                at = page.evaluate(LIVE, owner)
                if at: page.mouse.move(at[0], at[1], steps=3); page.evaluate(SETTLE)
                res[mode + 'Live'] = {'at': at, 'under': page.evaluate("([x, y]) => { const g = TauExplorer.graph, b = g.chartBox(), p = g.pick(x - b.left, y - b.top); return p ? p.tier : null; }", at) if at else None, 'ring': page.evaluate(LIVE_RING)}
                res[mode + 'Errors'] = list(errs)
                ctx.close(); b.close()
            # P1-P3 on busy roadmaps at the default zoom: fresh pages, fine pointer and touch.
            for touch in (False, True):
                for xi in (0, 1):
                    for mode in ('svg', 'on'):
                        # A fresh page for each roadmap: the default zoom.
                        b = p.chromium.launch(args=BASE + ((GL_GPU if CHROME else GL_SW) if mode != 'svg' else []), **({'executable_path': CHROME} if CHROME and mode != 'svg' else {}))
                        ctx, page, errs = open_page(b, origin, vp, 'svg' if mode == 'svg' else 'gl', touch=touch)
                        xo = page.evaluate(BUSY, 'tauceti:TauCetiRoadmap/DifferentialGeometry')[xi]
                        name = f"{'touch' if touch else 'fine'} {xo['label'][:40]}"
                        res.setdefault('busy', {}).setdefault(name, {})[mode] = busy(page, xo['id'], touch)
                        res['busy'][name]['x'] = xo
                        if errs: res.setdefault('busyErrors', []).append([mode, touch, errs[:3]])
                        ctx.close(); b.close()
                # Open pull requests' stars round the first busy roadmap.
                for mode in ('svg', 'on'):
                    b = p.chromium.launch(args=BASE + ((GL_GPU if CHROME else GL_SW) if mode != 'svg' else []), **({'executable_path': CHROME} if CHROME and mode != 'svg' else {}))
                    ctx, page, errs = open_page(b, origin, vp, 'svg' if mode == 'svg' else 'gl', touch=touch)
                    res.setdefault('live40', {}).setdefault('touch' if touch else 'fine', {})[mode] = live_case(page, 'tauceti:TauCetiRoadmap/DifferentialGeometry', touch)
                    if errs: res.setdefault('busyErrors', []).append([mode, touch, 'live', errs[:3]])
                    ctx.close(); b.close()
            if vp == VPS[0]:
                res['edges'] = edges_of(p, origin, vp)
            if REPORT: json.dump(report, open(REPORT, 'w'), indent=1)
            diff = [(a['group'], a['label'], {f: (a.get(f), c.get(f)) for f in fields if a.get(f) != c.get(f)}) for a, c in zip(res['svg'], res['on']) if any(a.get(f) != c.get(f) for f in fields)]
            bad = check_on(plan, res['svg'], res['on'])
            bad += res.get('edges', [])
            if 'ride' in res:
                bad += check_ride(res['ride'], rid['id'])
                print('ride:', json.dumps({k: (v if not isinstance(v, dict) else {x: v.get(x) for x in ('sel', 'selLink', 'busy', 'k', 'riding')}) for k, v in res['ride'].items()})[:1500])
            if parent:
                bad += check_two(res['onTwo'])
                # The double click (last) included: a press, release or click on the GL page picks against the camera as
                # it is (graph-gl.js, freshFrame), so its second click, after the first one's travel began, finds what the
                # SVG page's does.
                if res['svgTwo'] != res['onTwo']: bad.append('T: GL differs from SVG: ' + str(next(((a, c) for a, c in zip(res['svgTwo'], res['onTwo']) if a != c), None)))
                res['dblclick'] = {'svg': res['svgTwo'][-1], 'on': res['onTwo'][-1]}
                print('double click (svg / gl):', res['dblclick'])
                print(f"{'two-step':<24} {'svg':<58} gl")
                for a, o in zip(res['svgTwo'], res['onTwo']):
                    t = lambda r: f"sel={(r.get('sel') or '-')[-22:]} view={r.get('view', ['?'])[0]}/{(r.get('view') or [0, 0, 0])[2] and 'layer' or '-'} cam={r.get('cam')}"
                    print(f"T {a['label']:<22} {t(a):<56}{'' if a == o else ' DIFFERS'}  {t(o)}")
            if diff: bad.append(f'GL differs from SVG at {len(diff)} steps, first {diff[0]}')
            if res['onLive']['under'] != 'live' or not res['onLive']['ring']: bad.append(f'(4) on: the hovered star does not ring its roadmap {res["onLive"]}')
            for e in ('svgErrors', 'onErrors'):
                if res[e]: bad.append(f'{e}: {res[e][:3]}')
            for name, q in res.get('busy', {}).items():
                x = q['x']['id']
                bad += [f'{name}: {e}' for e in check_busy(q.get('on', []), x, name.startswith('touch'))]
                # The points themselves come from each page's own link curve (the SVG's is a drawn path's, rounded): .1 px.
                strip = lambda rs: [{k: v for k, v in r.items() if k not in ('z', 'xy')} for r in rs]
                apart = max([abs(u - v) for a, c in zip(q.get('svg', []), q.get('on', [])) for u, v in zip(a.get('xy') or [], c.get('xy') or [])] or [0])
                if strip(q.get('svg', [])) != strip(q.get('on', [])) or apart > .1:
                    d = next(((a, c) for a, c in zip(strip(q['svg']), strip(q['on'])) if a != c), apart)
                    bad.append(f'{name}: GL differs from SVG at {d}')
                print(f"\n-- {name} ({q['x']['links']} links)")
                for a, o in zip(q.get('svg', []), q.get('on', [])):
                    t = lambda r: f"sel={(r.get('sel') or '-')[-24:]} pick={(r.get('pick') or '-')[-30:]} link={r.get('hovLink') or '-'} cam={r.get('cam')}"
                    print(f"Q {a['label']:<22} {t(a):<90}{'' if strip([a]) == strip([o]) else ' DIFFERS'}  ||  {o['label']:<14} {t(o)}")
                for o in q.get('on', [])[len(q.get('svg', [])):]:
                    print(f"Q {'':<22} {'':<90}  ||  {o['label']:<14} sel={(o.get('sel') or '-')[-24:]} pick={(o.get('pick') or '-')[-30:]} link={o.get('hovLink') or '-'} cam={o.get('cam')}")
            for kind, q in res.get('live40', {}).items():
                bad += [f'{kind} live: {e}' for e in check_live(q.get('on', {}), 'tauceti:TauCetiRoadmap/DifferentialGeometry', kind == 'touch')]
                sv, of = q.get('svg', {}), q.get('on', {})
                same = (sv.get('setup') or {}).get('pickDot') == (of.get('setup') or {}).get('pickDot') and sv.get('afterDot') == of.get('afterDot')
                if not same: bad.append(f'{kind} live: GL differs from SVG: {sv} / {of}')
                print(f"live40 {kind}: svg dot pick {(sv.get('setup') or {}).get('pickDot')}, after {sv.get('afterDot')} | gl {json.dumps(q.get('on'))[:600]}")
            if res.get('busyErrors'): bad.append(f"busy pages' errors: {res['busyErrors']}")
            res['problems'] = bad; problems += [key + ': ' + x for x in bad]
            sel = rid['id']
            s = lambda v: '-' if v is None else ('SEL' + v[len(sel):] if isinstance(v, str) and v.startswith(sel) else str(v)[-24:])
            print(f"\n== {key}  {rid['level']} {rid['label']}  R={plan['R']:.1f}px  parent: {[q['label'] for q in plan['parents']]}")
            print(f"{'step':<24} {'svg':<58} gl")
            for a, o in zip(res['svg'], res['on']):
                row = lambda r: f"pick={s(r.get('pick'))} hov={s(r.get('hov'))} link={s(r.get('selLink'))}/{s(r.get('hovLink'))} n={len(r.get('links') or [])}"
                print(f"{a['group']} {a['label']:<22} {row(a):<56}{'' if all(a.get(f) == o.get(f) for f in fields) else ' DIFFERS'}  {row(o)}")
            print(f"live star: {res['onLive']}")
            print('problems:', bad or 'none', flush=True)
    srv.shutdown()
    if REPORT: json.dump(report, open(REPORT, 'w'), indent=1)
    print('\nall ' + ('ok' if not problems else f'{len(problems)} problems'))
    sys.exit(1 if problems else 0)


main()
