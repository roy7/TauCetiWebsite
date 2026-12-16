#!/usr/bin/env python3
"""GL's sticky focus (graph-gl.js, stickyFocus) in the browser, on the owner's case: a layer selected by a real click
(search, then its mark), then the mouse over its links inside and outside its circle (A), round it and over the roadmap
round it (B), a link clicked and the mouse over other roadmaps and away (C), Escape; then a link picked from a hovered
roadmap's list (nothing selected) kept while the mouse moves away, and let go by Escape; an open pull request's star
hovered rings its roadmap (4).

  python3 atlas/tests/validate_gl_sticky_browser.py SITE [--chrome GPU_CHROME] [--vp 1280x800,1680x1050] [--title T] [--report FILE]

SITE is a built site (the folder holding atlas/index.html). Three pages run the same mouse path: SVG (the reference),
GL with the option off (window.TauGLStickyFocus = false: the control, which must equal SVG at every step) and GL with
it on (its default), which must keep the rules above. The points are made on the SVG page (its drawn link paths, the
hit paths, screenOf). Exit 0 when all hold, 1 otherwise. Without --chrome GL draws in SwiftShader.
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
    // the drawn line just outside the disc (between R and the hit path's start)
    const rim = [1.03, 1.1, 1.2].map(fr => { let best = null; for (const p of pts) if (!best || Math.abs(p[2] - fr * R) < Math.abs(best[2] - fr * R)) best = p; return [best[0], best[1]]; }).filter(([x, y]) => inBox(x, y));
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


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    h = functools.partial(Q, directory=root)
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f'http://127.0.0.1:{s.server_address[1]}'


def open_page(browser, origin, vp, renderer, sticky=True):
    ctx = browser.new_context(viewport={'width': vp[0], 'height': vp[1]}, device_scale_factor=1, reduced_motion='reduce')
    if not sticky: ctx.add_init_script('window.TauGLStickyFocus = false;')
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
    # A link clicked inside the circle.
    # A link clicked inside the circle (round the mark: its drawn disc keeps the pointer).
    link = next((l for l in plan['links'] if l['rim']), None)
    if link:
        p = link['rim'][-1]
        out += [('A', 'centre', cx, cy, 'park'), ('A', f"click-in {link['id']}", p[0], p[1], 'click'), ('A', f"unclick-in {link['id']}", p[0], p[1], 'click')]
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
  const fr = Array.from({ length: 30 }, (_, i) => .02 + i * .016);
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
# hovered: GL with the option on rings that roadmap (liveRing), off not.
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
    """The rules with the option on; returns a list of problems."""
    bad, own = [], sorted(l['id'] for l in plan['links'])
    holders = {plan['id']} | {q['id'] for q in plan['parents']}
    sel_link, plist = None, None
    if not any(r['group'] == 'P' and r['label'] == 'click-link' for r in on): bad.append('P: no link of the hovered roadmap was clicked')
    for a, r in zip(svg, on):
        g, lab = r['group'], r['label']
        if r.get('missing'): bad.append(f'{g} {lab}: no link found'); continue
        # On a link's line (inside its circle, at its rim, outside), the selected object or the roadmap round it must
        # not take the pointer from the link (another mark drawn above links may).
        if g == 'A' and lab.split(' ')[-1][:3] == 'ins' and plan['level'] == 'star' and r['pick'] != plan['id'] + '/star':
            bad.append(f'A {lab}: on the layer\'s own disc, {r["pick"]} takes the pointer, not the layer')
        if g == 'A' and lab.split(' ')[-1][:3] in ('rim', 'out') + (() if plan['level'] == 'star' else ('ins',)) and not (r['pick'] or '').endswith('/link') and (r['pick'] or '').rsplit('/', 1)[0] in holders:
            bad.append(f'A {lab}: on the line, {r["pick"]} takes the pointer, not the link')
        if g == 'A' and (r['pick'] or '').endswith('/link') and r['hovLink'] != r['pick'].rsplit('/', 1)[0]:
            bad.append(f'A {lab}: the link under the pointer is not picked out (hovered link {r["hovLink"]})')
        if g == 'A' and lab.startswith('click-in') and not r['selLink']: bad.append(f'A {lab}: the click inside the circle selected no link')
        if g == 'A' and lab.startswith('unclick-in') and r['selLink']: bad.append(f'A {lab}: a second click did not let the link go')
        if g in ('A', 'B', 'C') and lab != 'Escape' and sorted(r['links']) != own: bad.append(f'{g} {lab}: the links drawn are not the selected layer\'s ({len(r["links"])})')
        if g == 'C' and lab.startswith('click '): sel_link = r['selLink']
        if g == 'C' and lab != 'Escape' and not lab.startswith('centre') and (r['selLink'] != sel_link or r['card'] != sel_link): bad.append(f'C {lab}: the selected link or its card was lost ({r["selLink"]}, {r["card"]})')
        if g == 'C' and lab == 'Escape' and (r['selLink'] or r['sel']): bad.append('C Escape: the selection or link is still there')
        if g == 'P' and lab == 'click-link': sel_link = r['selLink']; plist = r['links']
        if g == 'P' and lab == 'click-link' and not sel_link: bad.append('P click-link: no link selected')
        if g == 'P' and lab == 'empty' and (r['selLink'] != sel_link or r['card'] != sel_link or r['links'] != plist): bad.append(f'P empty: the pinned link or its list was lost ({r["selLink"]})')
        if g == 'P' and lab == 'Escape' and r['selLink']: bad.append('P Escape: the link is still selected')
    return bad


def main():
    srv, origin = serve(SITE)
    report, problems = {}, []
    fields = ['pick', 'hov', 'act', 'sel', 'selLink', 'hovLink', 'links', 'card', 'cursor']
    with sync_playwright() as p:
        for vp in VPS:
            key = f'{vp[0]}x{vp[1]}'; res = report[key] = {}
            b = p.chromium.launch(args=BASE)
            ctx, page, errs = open_page(b, origin, vp, 'svg')
            rid = page.evaluate(FIND, TITLE); res['object'] = rid
            select_by_click(page, rid['id'])
            plan = res['plan'] = page.evaluate(PLAN, rid['id'])
            steps = steps_of(plan)
            res['svg'] = run(page, steps); res['svgErrors'] = list(errs)
            ctx.close(); b.close()
            for mode in ('off', 'on'):
                b = p.chromium.launch(args=BASE + (GL_GPU if CHROME else GL_SW), **({'executable_path': CHROME} if CHROME else {}))
                ctx, page, errs = open_page(b, origin, vp, 'gl', sticky=mode == 'on')
                assert page.evaluate('TauExplorer.renderer.drawing') == 'gl'
                assert page.evaluate('TauExplorer.graph.stickyFocus') == (mode == 'on')
                select_by_click(page, rid['id'])
                res[mode] = run(page, steps)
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
            if REPORT: json.dump(report, open(REPORT, 'w'), indent=1)
            diff = [(a['group'], a['label'], {f: (a.get(f), c.get(f)) for f in fields if a.get(f) != c.get(f)}) for a, c in zip(res['svg'], res['off']) if any(a.get(f) != c.get(f) for f in fields)]
            bad = check_on(plan, res['svg'], res['on'])
            if diff: bad.append(f'option off differs from SVG at {len(diff)} steps, first {diff[0]}')
            if res['onLive']['under'] != 'live' or not res['onLive']['ring']: bad.append(f'(4) on: the hovered star does not ring its roadmap {res["onLive"]}')
            if res['offLive']['ring']: bad.append(f'(4) off: a ring was drawn {res["offLive"]}')
            for e in ('svgErrors', 'offErrors', 'onErrors'):
                if res[e]: bad.append(f'{e}: {res[e][:3]}')
            res['problems'] = bad; problems += [key + ': ' + x for x in bad]
            sel = rid['id']
            s = lambda v: '-' if v is None else ('SEL' + v[len(sel):] if isinstance(v, str) and v.startswith(sel) else str(v)[-24:])
            print(f"\n== {key}  {rid['level']} {rid['label']}  R={plan['R']:.1f}px  parent: {[q['label'] for q in plan['parents']]}")
            print(f"{'step':<24} {'svg = gl off':<58} gl on")
            for a, c, o in zip(res['svg'], res['off'], res['on']):
                row = lambda r: f"pick={s(r.get('pick'))} hov={s(r.get('hov'))} link={s(r.get('selLink'))}/{s(r.get('hovLink'))} n={len(r.get('links') or [])}"
                print(f"{a['group']} {a['label']:<22} {row(a):<56}{'' if all(a.get(f) == c.get(f) for f in fields) else ' OFF DIFFERS'}  {row(o)}")
            print(f"live star: off {res['offLive']}  on {res['onLive']}")
            print('problems:', bad or 'none', flush=True)
    srv.shutdown()
    if REPORT: json.dump(report, open(REPORT, 'w'), indent=1)
    print('\nall ' + ('ok' if not problems else f'{len(problems)} problems'))
    sys.exit(1 if problems else 0)


main()
