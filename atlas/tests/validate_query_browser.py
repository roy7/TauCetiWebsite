#!/usr/bin/env python3
"""Browser checks for the map's query and state API (DESIGN-V2.md, step G0): pick, screenOf, chartBox, tabStops,
tooltipOf, captureState/restoreState and debugState().labelBoxes agree with what the DOM of the SVG renderer does, at
several cameras: the overview, a sector, a roadmap selected with its links, a layer hovered, the open disk, a phone held
sideways with a roadmap open, and a touch screen. Runs on the atlas (index.html) unless given another page."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
url = next((arg for arg in sys.argv[1:] if not arg.startswith('--')), (REPO / 'index.html').as_uri())
checks, errors, counts = [], [], {}


def record(name, ok, detail=None):
    checks.append(name)
    if not ok:
        print(json.dumps({'failedCheck': name, 'detail': detail, 'checks': checks, 'pageErrors': errors}, indent=2, default=str))
        raise AssertionError(name)


def settle(page, ms=500):
    page.wait_for_timeout(ms)
    page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")


# The object an element of the chart stands for, read from the attributes its mark carries (data-node-id, data-level,
# data-label-for), as the click handlers act on it: null for the background, {id: '?'} for an element nothing maps.
READ = """const LEVEL = { constellation: 'roadmap', star: 'star', planet: 'planet', artefact: 'artefact', mathlib: 'disk' };
  const read = e => { let n; const host = TauExplorer.graph.container;
    if (e === host || e.matches('svg.tau-graph')) return null;
    if ((n = e.closest('g.tau-label'))) return { id: n.getAttribute('data-label-for'), tier: 'name' };
    if ((n = e.closest('.tau-link-card [data-end]'))) return { id: n.getAttribute('data-node-id'), tier: 'card' };
    if (e.closest('.tau-link-card')) return { id: null, tier: 'card' };
    if ((n = e.closest('g.tau-live'))) return { id: n.__data__.key, tier: 'live' };
    if (e.matches('.tau-link-hit')) return { id: e.__data__.id, tier: 'link' };
    if (e.matches('.tau-core-hit')) return { id: e.closest('[data-node-id]').getAttribute('data-node-id'), tier: 'core' };
    if ((n = e.closest('.tau-node'))) return { id: n.getAttribute('data-node-id'), tier: LEVEL[n.getAttribute('data-level')] };
    return { id: '?', tier: e.localName + '.' + e.getAttribute('class') }; };
  const inert = e => e.matches('.tau-distance-ring, .tau-sector-rule, .tau-system-link');"""

# pick on a grid of points against the topmost element there (under the 1-pixel guides that act on nothing, the element
# below them); points under the page's own controls are left out.
GRID = """step => { """ + READ + """
  const g = TauExplorer.graph, box = g.chartBox(), host = g.container, out = { points: 0, covered: 0, inert: 0, background: 0, tiers: {}, mismatches: 0, disagree: [] };
  for (let y = step / 2; y < box.height; y += step) for (let x = step / 2; x < box.width; x += step) {
    const top = document.elementFromPoint(box.left + x, box.top + y);
    if (!top || !host.contains(top)) { out.covered++; continue; }
    let expected;
    if (inert(top)) { out.inert++; const under = document.elementsFromPoint(box.left + x, box.top + y).find(e => host.contains(e) && !inert(e)); expected = under ? read(under) : null; }
    else expected = read(top);
    const got = g.pick(x, y);
    out.points++;
    if (!expected) out.background++; else out.tiers[expected.tier] = (out.tiers[expected.tier] || 0) + 1;
    const same = expected === null ? got === null : !!got && got.id === expected.id && got.tier === expected.tier;
    if (!same) { out.mismatches++; if (out.disagree.length < 8) out.disagree.push({ x, y, expected, got, top: top.localName + '.' + top.getAttribute('class') }); }
  }
  return out; }"""

# screenOf against the centre of the mark's rect (and, where the mark has a disc of that radius, against its half-width),
# for a sample of each kind drawn; and null for a roadmap that is not drawn.
SCREEN = """n => { const g = TauExplorer.graph, box = g.chartBox(), v = g.visible, map = g.svg.node(), out = { checked: {}, bad: [] };
  const sample = list => (list || []).filter((_, i) => i % Math.max(1, Math.floor((list || []).length / n)) === 0).slice(0, n);
  const mark = (layer, id) => map.querySelector('.tau-layer-' + layer + ' [data-node-id="' + CSS.escape(id) + '"]');
  const groups = [
    ['roadmap', sample(v.constellations).map(d => { const m = mark('constellation', d.id); return [d.id, m, m && m.querySelector(d.resolved ? '.tau-constellation-disc' : '.tau-beacon')]; })],
    ['star', sample(v.stars).map(d => { const m = mark('star', d.id); return [d.id, m, m && m.querySelector('.tau-star-core')]; })],
    ['planet', sample(v.planets).map(d => { const m = mark('planet', d.id); return [d.id, m, m && m.querySelector('.tau-planet-body')]; })],
    ['artefact', sample(v.artefacts).map(d => [d.id, mark('artefact', d.id), null])],
    ['disk', sample(v.disk).map(d => { const m = mark('disk', d.id); return [d.id, m && m.querySelector('.tau-disk-hit'), null]; })],
    ['core', g.universe.core ? [[g.universe.core.id, map.querySelector('.tau-core-disc'), map.querySelector('.tau-core-disc')]] : []],
    ['live', sample([...g.layers.live.node().children]).map(e => [e.__data__.key, e.querySelector('.tau-live-core'), null])]];
  for (const [kind, rows] of groups) for (const [id, element, disc] of rows) {
    const s = g.screenOf(id), b = element && element.getBoundingClientRect(), x = b && b.left + b.width / 2 - box.left, y = b && b.top + b.height / 2 - box.top;
    out.checked[kind] = (out.checked[kind] || 0) + 1;
    const r = disc ? disc.getBoundingClientRect().width / 2 : null;
    if (!b || !s || Math.abs(s.x - x) > 1 || Math.abs(s.y - y) > 1 || !(s.r > 0) || (r !== null && Math.abs(s.r - r) > 1)) out.bad.push({ kind, id, s, dom: b && [x, y, r] });
  }
  const far = g.universe.constellations.find(c => !v.constellations.includes(c));
  if (far) { out.checked.undrawn = 1; if (g.screenOf(far.id) !== null) out.bad.push({ kind: 'undrawn', id: far.id, s: g.screenOf(far.id) }); }
  return out; }"""

# debugState().labelBoxes against each name's hit rectangle (its box as placed), and the names drawn.
LABELS = """() => { const g = TauExplorer.graph, box = g.chartBox(), boxes = g.debugState().labelBoxes, out = { checked: 0, bad: [], missing: [] };
  const rects = new Map([...g.container.querySelectorAll('.tau-layer-label g.tau-label')].map(e => [e.__data__.id, e.querySelector('rect.tau-label-hit')]));
  for (const l of boxes) {
    const rect = rects.get(l.id);
    if (!rect) { out.missing.push(l.id); continue; }
    const b = rect.getBoundingClientRect(), dom = [b.left - box.left, b.top - box.top, b.width, b.height];
    out.checked++;
    if ([l.x, l.y, l.w, l.h].some((value, i) => Math.abs(value - dom[i]) > 1)) out.bad.push({ id: l.id, box: [l.x, l.y, l.w, l.h], dom });
  }
  out.extra = rects.size - boxes.length + out.missing.length;
  return out; }"""

# tooltipOf against the <title> child of the element that takes the pointer for the object; null for a disk item (no
# title) and for a roadmap not drawn.
TIPS = """n => { const g = TauExplorer.graph, v = g.visible, host = g.container, out = { checked: 0, bad: [] };
  const sample = list => (list || []).filter((_, i) => i % Math.max(1, Math.floor((list || []).length / n)) === 0).slice(0, n);
  const ids = [...sample(v.constellations), ...sample(v.stars), ...sample(v.planets), ...sample(v.artefacts)].map(d => d.id);
  if (g.universe.core) ids.push(g.universe.core.id);
  [...g.layers.live.node().children].slice(0, n).forEach(e => ids.push(e.__data__.key));
  for (const id of ids) {
    const element = g.universe.core && id === g.universe.core.id ? host.querySelector('.tau-core-hit')
      : [...host.querySelectorAll('.tau-layer-constellation > g, .tau-layer-star > g, .tau-layer-planet > g, .tau-layer-artefact > g')].find(e => e.getAttribute('data-node-id') === id)
        || [...g.layers.live.node().children].find(e => e.__data__.key === id);
    const title = element && element.querySelector(':scope > title'), dom = title ? title.textContent : null, got = g.tooltipOf(id);
    out.checked++;
    if (dom !== got) out.bad.push({ id, dom, got });
  }
  const none = [...(v.disk || []).slice(0, 3).map(d => d.id)], far = g.universe.constellations.find(c => !v.constellations.includes(c));
  if (far) none.push(far.id);
  none.forEach(id => { out.checked++; if (g.tooltipOf(id) !== null) out.bad.push({ id, dom: null, got: g.tooltipOf(id) }); });
  return out; }"""

# Records each element that receives focus, as an object of the chart (id and aria-label) or null outside it.
TAB_SETUP = """() => { const host = TauExplorer.graph.container;
  window.__tabRead = e => { if (!e || !host.contains(e)) return null; let n;
    if (e.matches('.tau-link-hit')) return { id: e.__data__.id, label: e.getAttribute('aria-label') };
    if (e.matches('.tau-core-hit')) return { id: e.closest('[data-node-id]').getAttribute('data-node-id'), label: e.getAttribute('aria-label') };
    if ((n = e.closest('.tau-node'))) return { id: n.getAttribute('data-node-id'), label: n.getAttribute('aria-label') };
    return { id: '?', label: e.getAttribute('aria-label') }; };
  if (!window.__tabLog) { window.__tabLog = []; document.addEventListener('focusin', event => window.__tabLog.push(window.__tabRead(event.target)), true); }
  window.__tabLog.length = 0; }"""


def tab_walk(page, cap=40):
    """Presses Tab through the chart, from the element before it: before each press, tabStops() says where it goes (the
    stop after the one focused, or out of the chart after the last), and the element that then receives focus is compared
    with it. Focus moving sets the hover, which can bring a node's links (stops) or take them away, so the answer is taken
    afresh before each press."""
    page.evaluate(TAB_SETUP)
    first = page.evaluate("""() => { const e = [...TauExplorer.graph.container.querySelectorAll('[tabindex]')].find(e => e.tabIndex >= 0 && e.checkVisibility({ visibilityProperty: true }));
      if (!e) return false; e.focus(); return true; }""")
    out = {'presses': 0, 'agree': 0, 'bad': [], 'ended': None}
    if not first:
        out['ended'] = 'no stops'
        return out
    settle(page, 150)
    page.keyboard.press('Shift+Tab')
    settle(page, 150)
    if page.evaluate("() => TauExplorer.graph.container.contains(document.activeElement) || document.activeElement === document.body"):
        out['ended'] = 'no element before the chart'
        return out
    current = None
    for _ in range(cap):
        stops = page.evaluate("() => TauExplorer.graph.tabStops()")
        ids = [s['id'] for s in stops]
        index = -1 if current is None else (ids.index(current) if current in ids else None)
        if index is None:
            out['bad'].append({'press': out['presses'], 'focused': current, 'problem': 'focused element not among tabStops()'})
            break
        expected = stops[index + 1] if index + 1 < len(stops) else None
        page.evaluate("() => { window.__tabLog.length = 0; }")
        page.keyboard.press('Tab')
        out['presses'] += 1
        got = page.evaluate("() => window.__tabLog.length ? window.__tabLog[window.__tabLog.length - 1] : '-'")
        same = (expected is None and got is None) or (expected is not None and isinstance(got, dict) and got['id'] == expected['id'] and got['label'] == expected['label'])
        if same:
            out['agree'] += 1
        else:
            out['bad'].append({'press': out['presses'], 'expected': expected, 'got': got})
        if expected is None or not same:
            out['ended'] = 'left the chart' if expected is None else 'disagreement'
            break
        current = got['id']
        settle(page, 120)
        if not page.evaluate("() => TauExplorer.graph.container.contains(document.activeElement)"):
            # Today's behaviour (inventory 7.15): a focused link is removed when the hover it was drawn for ends.
            out['ended'] = 'focused mark removed by the next frame'
            break
    else:
        out['ended'] = 'cap'
    page.evaluate("() => document.activeElement && document.activeElement.blur && document.activeElement.blur()")
    return out


# A few open pull requests' stars of every state, beside the roadmaps given: the page's own look at GitHub is offline.
LIVE = """ids => { const states = [['open', false], ['open', true], ['merged', false], ['closed', false]];
  const items = ids.map((id, i) => ({ key: (90000 + i) + '@' + id, roadmapId: id, number: 90000 + i, title: 'Query check ' + i, url: 'https://example.invalid/' + i, user: 'checker',
    state: states[i % 4][0], fresh: states[i % 4][1] }));
  TauExplorer.graph.setLive(items); return items.length; }"""


def stars_beside(page, extra=()):
    ids = page.evaluate("() => TauExplorer.graph.visible.constellations.filter(c => !c.unmapped).map(c => c.id)")
    chosen = list(dict.fromkeys(list(extra) + ids[::max(1, len(ids) // 10)][:10]))
    page.evaluate(LIVE, chosen)
    settle(page, 200)


def tally(kind, n):
    counts[kind] = counts.get(kind, 0) + n


def check_camera(page, scope, sample=12):
    """The query API against the DOM at the camera the page is at."""
    settle(page, 300)
    grid = page.evaluate(GRID, 24)
    print(scope, 'pick', json.dumps({k: v for k, v in grid.items() if k != 'disagree'}), flush=True)
    tally('pick points', grid['points'])
    record(scope + ': pick agrees with the topmost element at every grid point', grid['mismatches'] == 0 and grid['points'] > 0, grid)
    screen = page.evaluate(SCREEN, sample)
    print(scope, 'screenOf', json.dumps(screen['checked']), flush=True)
    tally('screenOf marks', sum(screen['checked'].values()))
    record(scope + ': screenOf is the centre (and radius) of each mark within 1 px', not screen['bad'], screen)
    labels = page.evaluate(LABELS)
    print(scope, 'labelBoxes', labels['checked'], flush=True)
    tally('label boxes', labels['checked'])
    record(scope + ': debugState().labelBoxes are the names\' boxes within 1 px', not labels['bad'] and not labels['missing'] and labels['extra'] == 0, labels)
    tips = page.evaluate(TIPS, 6)
    tally('tooltips', tips['checked'])
    record(scope + ': tooltipOf is the <title> shown', not tips['bad'] and tips['checked'] > 0, tips)
    walk = tab_walk(page)
    print(scope, 'tab', json.dumps({k: v for k, v in walk.items() if k != 'bad'}), flush=True)
    tally('Tab presses', walk['presses'])
    record(scope + ': tabStops() says where each Tab goes', not walk['bad'] and walk['presses'] > 0, walk)
    settle(page, 200)


# Objects of a tier drawn where pick finds them at their centre (screenOf), inside the chart: candidates to point at.
CANDIDATES = """([tier, n]) => { const g = TauExplorer.graph, v = g.visible, box = g.chartBox();
  const list = tier === 'roadmap' ? v.constellations : tier === 'star' ? v.stars : v.disk || [];
  const out = [];
  for (const d of list) { const s = g.screenOf(d.id); if (!s || s.x < 8 || s.y < 8 || s.x > box.width - 8 || s.y > box.height - 8) continue;
    const top = document.elementFromPoint(box.left + s.x, box.top + s.y), hit = g.pick(s.x, s.y);
    if (top && g.container.contains(top) && hit && hit.id === d.id) out.push({ id: d.id, x: box.left + s.x, y: box.top + s.y });
    if (out.length >= n) break; }
  return out; }"""


def point_at(page, scope, tier, touch=False, hover=True):
    """A real pointer at screenOf(id): hovering sets hoveredId (fine pointers), and a click (or a tap) selects it."""
    found = page.evaluate(CANDIDATES, [tier, 2])
    record(scope + ': a ' + tier + ' to point at is drawn where pick finds it', len(found) >= 1, found)
    if hover and not touch:
        target = found[-1]
        page.mouse.move(target['x'] - 30, target['y'] - 30)
        page.mouse.move(target['x'], target['y'], steps=4)
        settle(page, 200)
        hovered = page.evaluate("() => TauExplorer.graph.hoveredId")
        record(scope + ': the pointer at screenOf(' + tier + ') hovers it', hovered == target['id'], {'target': target, 'hovered': hovered})
    target = found[0]
    if touch:
        page.touchscreen.tap(target['x'], target['y'])
    else:
        page.mouse.click(target['x'], target['y'])
    settle(page, 900)
    selected = page.evaluate("() => TauExplorer.graph.selectedId")
    record(scope + ': a ' + ('tap' if touch else 'click') + ' at screenOf(' + tier + ') selects it', selected == target['id'], {'target': target, 'selected': selected})
    tally('pointer checks', 2 if hover and not touch else 1)


# captureState as JSON, the camera moved, the selection and the disk changed, the references toggled, then
# restoreState: the picture's debugState is the captured one, and captureState again the first but for the stars' clocks.
# A merged star's flare (CSS) goes on from its age.
ROUND_TRIP = """async () => { const g = TauExplorer.graph, wait = ms => new Promise(done => setTimeout(done, ms));
  const json = JSON.stringify(g.captureState()), before = g.debugState(), drawn = { constellations: g.visible.constellations.map(c => c.id), galaxies: g.visible.galaxies.map(c => c.id) };
  g.fitAll(false); g.select(null); if (g.universe.disk) g.setDisk(g.diskState === 'open' ? 'closed' : 'open', false); g.setReferences(!g.showReferences);
  await wait(400);
  const moved = JSON.stringify(g.debugState()) !== JSON.stringify(before);
  const state = JSON.parse(json);
  g.restoreState(state);
  const flares = [...g.layers.live.node().children].filter(e => e.__state === 'merged' && state.stars[e.__data__.key]).map(e => {
    const a = e.getAnimations({ subtree: true }).find(a => a.animationName === 'tau-live-nova');
    return { key: e.__data__.key, age: state.stars[e.__data__.key].age, at: a ? a.currentTime : null }; });
  await wait(700);
  return { first: JSON.parse(json), again: g.captureState(), before, after: g.debugState(), moved, flares, drawn }; }"""


def round_trip(page, scope):
    result = page.evaluate(ROUND_TRIP)
    before, after, first, again = result['before'], result['after'], result['first'], result['again']
    # debugState lists every roadmap and area with the flags the scene last wrote onto it (resolved, nameVisible,
    # headingVisible); those of an object the scene does not reach now are left from whatever camera reached it last.
    for key, ids in result['drawn'].items():
        before[key] = [entry for entry in before[key] if entry['id'] in ids]
        after[key] = [entry for entry in after[key] if entry['id'] in ids]
    differs = sorted(key for key in set(before) | set(after) if before.get(key) != after.get(key))
    record(scope + ': restoreState after a move gives back the captured picture (debugState)', result['moved'] and not differs,
           {'moved': result['moved'], 'differs': differs, 'before': {k: before.get(k) for k in differs}, 'after': {k: after.get(k) for k in differs}})
    stars_first, stars_again = first.pop('stars'), again.pop('stars')
    same_stars = stars_first.keys() == stars_again.keys() and all(
        stars_first[k]['state'] == stars_again[k]['state'] and stars_again[k]['age'] >= stars_first[k]['age']
        and abs((stars_again[k]['age'] - stars_first[k]['age']) - (stars_again[k]['born'] - stars_first[k]['born'])) < 50 for k in stars_first)
    record(scope + ': captureState again is the first, the stars\' clocks having run on', first == again and same_stars,
           {'first': first, 'again': again, 'stars': [stars_first, stars_again]})
    flares = result['flares']
    record(scope + ': a merged star\'s flare goes on from its age', all(f['at'] is not None and (abs(f['at'] - f['age']) < 100 or (f['age'] > 8000 and f['at'] >= 7900)) for f in flares) and len(flares) > 0, flares)
    tally('state round trips', 1)


ROADMAP = """() => { const u = TauExplorer.getUniverse(), g = TauExplorer.graph, links = new Map();
  (u.constellationEdges || []).forEach(e => [e.source, e.target].forEach(id => links.set(id, (links.get(id) || 0) + 1)));
  return u.constellations.filter(c => !c.unmapped && c.starIds.length >= 5 && links.get(c.id)).sort((a, b) => links.get(b.id) - links.get(a.id) || (a.id < b.id ? -1 : 1))[0].id; }"""


def open_page(browser, **context):
    ctx = browser.new_context(**context)
    page = ctx.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    if url.startswith('file:'):
        page.route('http://**/*', lambda route: route.abort())
        page.route('https://**/*', lambda route: route.abort())
    page.goto(url, wait_until='load')
    page.wait_for_function('!!window.TauExplorer', timeout=15000)
    page.evaluate('() => TauExplorer.lazy.all()')
    settle(page, 800)
    return ctx, page


def home(page):
    page.evaluate("TauExplorer.navigate({view:'all',id:null,layer:null,selected:null})")
    settle(page, 500)
    page.evaluate("() => TauExplorer.graph.fitAll(false)")
    settle(page, 500)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    ctx, page = open_page(browser, viewport={'width': 1440, 'height': 900})
    roadmap = page.evaluate(ROADMAP)
    print('roadmap', roadmap, flush=True)
    box = page.evaluate("() => { const g = TauExplorer.graph, b = g.chartBox(), s = g.svg.node().getBoundingClientRect(); return [b.left, b.top, b.width, b.height, s.left, s.top, s.width, s.height]; }")
    record('chartBox is the map\'s rect at rest', all(abs(box[i] - box[i + 4]) < .5 for i in range(4)), box)
    page.mouse.move(2, 2)
    home(page)
    stars_beside(page, [roadmap])
    check_camera(page, 'Overview')
    point_at(page, 'Overview', 'roadmap')
    home(page)
    page.evaluate("id => { const g = TauExplorer.graph; g.zoomTo(g.universe.byId.get(id).galaxyId, false); }", roadmap)
    page.mouse.move(2, 2)
    check_camera(page, 'Sector')
    point_at(page, 'Sector', 'roadmap')
    page.evaluate("id => TauExplorer.openItem(id)", roadmap)
    page.mouse.move(2, 2)
    settle(page, 1200)
    record('Roadmap: it is selected with its links shown', page.evaluate("id => TauExplorer.graph.selectedId === id && !!document.querySelector('.tau-link-hit')", roadmap))
    check_camera(page, 'Roadmap selected, links shown')
    found = page.evaluate(CANDIDATES, ['star', 1])
    record('Layer: one is drawn where pick finds it', len(found) == 1, found)
    page.mouse.move(found[0]['x'] - 20, found[0]['y'] - 20)
    page.mouse.move(found[0]['x'], found[0]['y'], steps=4)
    settle(page, 400)
    record('Layer: the pointer at its screenOf hovers it', page.evaluate("() => TauExplorer.graph.hoveredId") == found[0]['id'])
    check_camera(page, 'Layer hovered')
    page.mouse.move(found[0]['x'] - 20, found[0]['y'] - 20)
    page.mouse.move(found[0]['x'], found[0]['y'], steps=4)
    # A new merged star beside the roadmap, a second into its flare, for the round trip.
    page.evaluate("""id => { const g = TauExplorer.graph; g.setLive(g.liveItems.concat([{ key: '99999@' + id, roadmapId: id, number: 99999, title: 'Query check flare',
      url: 'https://example.invalid/flare', user: 'checker', state: 'merged', fresh: false }])); }""", roadmap)
    settle(page, 1000)
    round_trip(page, 'Layer hovered')
    point_at(page, 'Layer', 'star', hover=False)
    home(page)
    page.evaluate("() => TauExplorer.graph.toggleDisk()")
    page.mouse.move(2, 2)
    settle(page, 1200)
    record('Disk: open', page.evaluate("() => TauExplorer.graph.debugState().diskState") == 'open')
    check_camera(page, 'Disk open')
    point_at(page, 'Disk open', 'disk')
    page.mouse.move(2, 2)
    settle(page, 300)
    round_trip(page, 'Disk open, item selected')
    ctx.close()

    # A phone held sideways, a roadmap open beside the chart.
    ctx, page = open_page(browser, viewport={'width': 568, 'height': 320})
    page.evaluate("id => TauExplorer.openItem(id)", roadmap)
    settle(page, 1200)
    size = page.evaluate("() => { const g = TauExplorer.graph; return { box: g.box, width: g.width, height: g.height, chart: g.chartBox() }; }")
    print('phone landscape chart', json.dumps(size), flush=True)
    stars_beside(page, [roadmap])
    check_camera(page, 'Phone landscape, roadmap open')
    point_at(page, 'Phone landscape', 'star' if page.evaluate("() => TauExplorer.graph.visible.stars.length") else 'roadmap', hover=False)
    ctx.close()

    # A touch screen: coarse pointer, no hover, the selection highlighted.
    ctx, page = open_page(browser, viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    record('Touch: the map takes the pointer as coarse', page.evaluate("() => TauExplorer.graph.isCoarse"))
    home(page)
    stars_beside(page, [roadmap])
    check_camera(page, 'Touch overview')
    point_at(page, 'Touch overview', 'roadmap', touch=True)
    settle(page, 600)
    check_camera(page, 'Touch, roadmap selected')
    ctx.close()
    browser.close()
record('Every kind of check ran', all(counts.get(kind, 0) > 0 for kind in ('pick points', 'screenOf marks', 'label boxes', 'tooltips', 'Tab presses', 'pointer checks', 'state round trips')), counts)
record('No page errors', not errors, errors)
print(json.dumps({'checks': len(checks), 'counts': counts, 'passed': True}, indent=2))
