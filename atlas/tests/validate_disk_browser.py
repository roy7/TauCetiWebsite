#!/usr/bin/env python3
"""Browser checks for the Mathlib disk (docs/2026-10-26-mathlib-disk-design.md): at rest the map is the live one, a
hover over the sun opens the disk a little, a click opens it round the sun and frames it, a second click closes it
and returns to the opening view; the keyboard and a phone's tap do the same, and reduced motion opens it at once.
An item opens its panel. Runs on the atlas (index.html) unless given another page.

  validate_disk_browser.py [PAGE] [--renderer svg|gl] [--gpu [--chrome PATH]]

Renderer-neutral (DESIGN-V2-G4.md 7, checkpoint 1.4; G0b 2.2, D1-D6): the disk is read through debugState({ disk: true })
(its state, scale, items drawn, rules, the rules' inner end), its names through labelBoxes, the sun's point through
screenOf and its stop through tabStops, so that the same checks run on either renderer. --renderer gl adds #renderer=gl
(and checks that the page draws with GL); its WebGL runs on SwiftShader, or the machine's GPU with --gpu. On GL the
landmark name's click (the SVG page dispatches a click on the name's rect, which takes no pointer on either renderer)
is a click on the landmark's star (DESIGN-V2-G4.md 10.3), and says so."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
argv = sys.argv[1:]
RENDERER = argv[argv.index('--renderer') + 1] if '--renderer' in argv else 'svg'
GPU = '--gpu' in argv
CHROME = argv[argv.index('--chrome') + 1] if '--chrome' in argv else None
url = next((arg for i, arg in enumerate(argv) if not arg.startswith('--') and (i == 0 or argv[i - 1] not in ('--renderer', '--chrome'))), (REPO / 'index.html').as_uri()).split('#')[0]
url_r = url + ('#renderer=gl' if RENDERER == 'gl' else '')
LAUNCH = (['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'] if GPU else ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']) if RENDERER == 'gl' else []
checks, errors = [], []


def record(name, ok):
    checks.append(name)
    if not ok:
        print(json.dumps({'failedCheck': name, 'checks': checks, 'pageErrors': errors}, indent=2))
        raise AssertionError(name)


# The sun's centre in client px (screenOf through the chart's box), the camera at the sun if it is not in view.
SUN = """() => { const g = TauExplorer.graph, b = g.chartBox(), c = g.universe.core, t = g.transform;
  const p = g.screenOf(c.id) || { x: t.x + c.x * t.k, y: t.y + c.y * t.k }; return [b.left + p.x, b.top + p.y]; }"""
# The disk as drawn (debugState({ disk: true })), its names (labelBoxes) and the sun's stop's name (tabStops).
STATE = """() => { const g = TauExplorer.graph, d = g.debugState({ disk: true }), q = d.disk, boxes = d.labelBoxes, sun = g.tabStops().find(s => s.kind === 'core');
  return { state: q.state, scale: q.scale, shown: q.shown, items: q.items.length, ruleInner: q.ruleInner,
           sectors: boxes.filter(b => b.kind === 'disksector').length, names: boxes.filter(b => b.kind === 'mathlib').length,
           label: sun ? sun.label : null, k: g.transform.k, atOverview: g.atOverview() }; }"""
# Closer in round the landmark with the most header items about it, the names of the landmarks there, as placed: how many,
# how many over another landmark's dot, how many over a header item's.
CROWD = """() => { const g = TauExplorer.graph, items = g.universe.disk.items, k = g.diskTransform().k * 4;
  const marks = items.filter(i => i.tier === 1), around = new Map(marks.map(l => [l.id, 0]));
  items.forEach(i => { if (i.tier !== 1) marks.forEach(l => { if (Math.abs(i.x - l.x) < 40 && Math.abs(i.y - l.y) < 40) around.set(l.id, around.get(l.id) + 1); }); });
  const { x, y } = marks.reduce((a, b) => around.get(b.id) > around.get(a.id) ? b : a);
  g.travel(d3.zoomIdentity.translate(g.width / 2 - x * k, g.height / 2 - y * k).scale(k), false); }"""
NAMES = """() => { const g = TauExplorer.graph, d = g.debugState({ disk: true }), tier = new Map(d.disk.items.map(i => [i.id, i.tier]));
  const dots = d.disk.items.map(i => ({ id: i.id, tier: i.tier, x: i.x, y: i.y, r: i.tier === 1 ? 4 : 3 })), chosen = new Set([g.selectedId, g.hoveredId]);
  const names = d.labelBoxes.filter(l => l.kind === 'mathlib' && tier.get(l.nodeId) === 1 && !chosen.has(l.nodeId)).map(l => ({ ...l, box: { x: l.x, y: l.y, w: l.w, h: l.h } }));
  const on = (b, s) => Math.hypot(Math.max(b.x, Math.min(s.x, b.x + b.w)) - s.x, Math.max(b.y, Math.min(s.y, b.y + b.h)) - s.y) < s.r - 1;
  return { named: names.length, overLandmark: names.filter(l => dots.some(s => s.tier === 1 && s.id !== l.nodeId && on(l.box, s))).length,
           overHeader: names.filter(l => dots.some(s => s.tier !== 1 && on(l.box, s))).length }; }"""
# Of the given empty sectors, the first named faintly, in capitals with its identifier, as drawn; or null.
EMPTY_NAMED = """(sectors => { const names = TauExplorer.graph.debugState().labelBoxes.filter(l => l.kind === 'emptysector').map(l => l.lines.join(''));
  const s = sectors.find(s => s.code && names.some(n => n.includes((s.short || s.label).toUpperCase()) && n.includes(s.code)));
  return s ? s.id : null; })"""
# The universe rebuilt without one sector's roadmaps (the widest sectors that hold only roadmaps first, up to three):
# the first that the page then reports empty and names; or null.
EMPTIED = """async () => { const ex = TauExplorer, data = ex.data, all = data.roadmaps, ids = new Set(all.map(r => r.id));
  const settle = ms => new Promise(done => setTimeout(done, ms)), width = g => ((g.sector[1] - g.sector[0]) % 360 + 360) % 360;
  const wide = ex.getUniverse().galaxies.filter(g => Array.isArray(g.sector) && g.code && g.constellationIds.length && g.constellationIds.every(id => ids.has(id)))
    .sort((a, b) => width(b) - width(a) || (a.id < b.id ? -1 : 1)).slice(0, 3);
  for (const sector of wide) {
    data.roadmaps = all.filter(r => r.group !== sector.id);
    ex.navigate({ unmapped: false }); await settle(300); ex.navigate({ unmapped: true }); await settle(1200);
    const empty = ex.getUniverse().emptySectors.filter(s => s.id === sector.id);
    if (empty.length && ex.graph.atOverview() && """ + EMPTY_NAMED + """(empty)) return sector.id;
  }
  return null; }"""
# The sun's keyboard stop focused (the SVG's hit circle, GL's stop element).
FOCUS_SUN = """() => { const g = TauExplorer.graph; g.tabStops(); const id = g.universe.core.id, el = g.container.querySelector('[data-node-id="' + CSS.escape(id) + '"]' + (g.stops ? '.tau-gl-stop' : '.tau-core-hit'))
  || g.container.querySelector('.tau-core-hit'); el.focus(); return document.activeElement === el; }"""
FRAMED = """() => { const g = TauExplorer.graph, d = g.universe.disk, reserve = g.width < 600 ? 56 : g.height < 400 ? 24 : 0;
  return 2 * d.outer * g.transform.k >= .7 * Math.min(g.width, g.height - reserve); }"""


def settle(page, ms=700):
    page.wait_for_timeout(ms)


with sync_playwright() as p:
    browser = p.chromium.launch(args=LAUNCH, **({'executable_path': CHROME} if GPU and CHROME else {}))
    for scope, options in (('Desktop', {'viewport': {'width': 1440, 'height': 900}}),
                           ('Phone', {'viewport': {'width': 390, 'height': 844}, 'has_touch': True, 'is_mobile': True})):
        context = browser.new_context(**options)
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url_r)
        page.wait_for_function('window.TauExplorer')
        settle(page, 1200)
        record(scope + ': the page draws with the renderer asked for (%s)' % RENDERER, page.evaluate("() => TauExplorer.renderer.drawing") == RENDERER)
        rest = page.evaluate(STATE)
        record(scope + ': at rest the disk is closed and the sun offers to open it', rest['state'] == 'closed' and not rest['shown']
               and rest['items'] == 0 and rest['label'] == 'Open the Mathlib disk' and rest['atOverview'])
        if scope == 'Desktop':
            # Which sectors have no roadmaps yet moves with the data (math.RA had none until 2026-12): the page says
            # which, and one of them is named. Only when none is empty does the check empty one on a second page, as
            # the data would: it drops the roadmaps of the widest sectors that hold only roadmaps, one at a time,
            # until one is named (a sector a degree or two wide has no room for a name, and need not have one).
            empty = page.evaluate("TauExplorer.getUniverse().emptySectors.map(s => s.id)")
            if empty:
                named = page.evaluate(EMPTY_NAMED + "(TauExplorer.getUniverse().emptySectors)")
                print('Empty sectors at rest:', ', '.join(empty) + '; named:', named or 'none', flush=True)
            else:
                emptied = context.new_page()
                emptied.on('pageerror', lambda error: errors.append('emptied: ' + str(error)))
                emptied.goto(url_r)
                emptied.wait_for_function('window.TauExplorer')
                settle(emptied, 1200)
                named = emptied.evaluate(EMPTIED)
                emptied.close()
                print('No sector is empty at rest; emptied on a second page:', named or 'none that was named', flush=True)
            record('At rest, a sector with no roadmaps yet is named faintly with its identifier', bool(named))
        record(scope + ': each sector\'s tint reaches the lines either side of it, with no empty strip along them', page.evaluate("""() => {
          const u = TauExplorer.getUniverse(), rules = u.guides.rules.map(r => r.angle), near = a => rules.some(r => Math.abs(Math.atan2(Math.sin(a - r), Math.cos(a - r))) < 1e-6);
          return u.galaxies.every(g => near(g.b0) && near(g.b1)); }"""))
        # The tint only: the camera frames a sector by its roadmaps. Moving the sector itself to the rim made a phone's
        # pinch into a roadmap fail on GitHub's runners (2026-10-26).
        record(scope + ': every sector\'s tint starts where the disk ends, and the camera still frames it by its roadmaps', page.evaluate("""() => {
          const u = TauExplorer.getUniverse(); return u.galaxies.every(g => g.t0 === u.disk.outer) && u.galaxies.some(g => g.r0 > g.t0 + 100); }"""))
        record(scope + ': the map\'s sector rules start where the live map\'s do', abs(rest['ruleInner'] - page.evaluate("() => TauExplorer.graph.universe.guides.inner")) < 1)
        record(scope + ': every item lies on the disk, in its sector', page.evaluate("""() => {
          const d = TauExplorer.getUniverse().disk, sectors = new Map(d.sectors.map(s => [s.sectorId, s]));
          return d.items.length === TauExplorer.data.mathlibDisk.items.length && d.items.every(i => {
            const r = Math.hypot(i.x, i.y), s = sectors.get(i.sector); let a = Math.atan2(i.y, i.x);
            while (a < s.a0 - 1e-6) a += 2 * Math.PI;
            return r >= d.inner - 36 && r <= d.outer + 36 && a <= s.a1 + 1e-6; }); }"""))
        sun = page.evaluate(SUN)
        if scope == 'Desktop':
            page.mouse.move(sun[0], sun[1])
            settle(page)
            peek = page.evaluate(STATE)
            record('Hovering over the sun opens the disk a little', peek['state'] == 'peek' and peek['scale'] == .42 and peek['shown'])
            page.mouse.move(sun[0] + 300, sun[1] + 200)
            settle(page)
            gone = page.evaluate(STATE)
            record('Leaving the sun closes it again', gone['state'] == 'closed' and not gone['shown'] and gone['scale'] == 0)
            page.mouse.move(sun[0], sun[1])
            page.wait_for_timeout(80)
            page.mouse.click(sun[0], sun[1])
        else:
            page.touchscreen.tap(sun[0], sun[1])
        settle(page, 1000)
        opened = page.evaluate(STATE)
        # A phone has room for fewer names at the disk's frame; more come as the reader zooms in.
        least = (3, 5) if scope == 'Desktop' else (3, 0)
        record(scope + ': a click on the sun opens the disk round it, with its landmarks and areas named', opened['state'] == 'open'
               and opened['scale'] == 1 and opened['items'] >= 100 and opened['sectors'] >= least[0] and opened['names'] >= least[1]
               and opened['label'] == 'Close the Mathlib disk')
        record(scope + ': the sun keeps its name over the open disk', page.evaluate("() => TauExplorer.graph.debugState().labelBoxes.some(l => l.kind === 'core')"))
        record(scope + ': the disk names its categories with their identifiers', page.evaluate("""() =>
          TauExplorer.graph.debugState().labelBoxes.some(l => l.kind === 'disksector' && l.lines.length > 1 && /^math\\.[A-Z]{2}$/.test(l.lines[l.lines.length - 1])) """))
        if scope == 'Phone':
            # Closer in round the most important landmark, wherever the page's turn of the disk has put it.
            page.evaluate("""() => { const g = TauExplorer.graph, k = g.transform.k * 3,
              { x, y } = g.universe.disk.items.filter(i => i.tier === 1).sort((a, b) => b.importance - a.importance)[0];
              g.travel(d3.zoomIdentity.translate(g.width / 2 - x * k, g.height / 2 - y * k).scale(k), false); }""")
            settle(page)
            record('Phone: closer in, the landmarks are named', page.evaluate("() => TauExplorer.graph.debugState().labelBoxes.filter(l => l.kind === 'mathlib').length") >= 3)
            page.evaluate("() => { TauExplorer.graph.zoomToDisk(false); }")
            settle(page)
        record(scope + ': the camera frames the disk, with the sun at its centre', page.evaluate(FRAMED) and not opened['atOverview'])
        # One division for the disk and the map (the user, 2026-10-26): the disk's slices are the map's sectors.
        record(scope + ': the disk\'s dividing lines run on from the map\'s, one for one', page.evaluate("""() => {
          const g = TauExplorer.graph, norm = a => Math.atan2(Math.sin(a), Math.cos(a));
          const disk = g.debugState({ disk: true }).disk.rules.map(r => norm(r.angle)).sort((a, b) => a - b);
          const map = g.universe.guides.rules.map(r => norm(r.angle)).sort((a, b) => a - b);
          return disk.length > 10 && disk.length === map.length && disk.every((a, i) => Math.abs(a - map[i]) < 1e-3); }"""))
        record(scope + ': the map\'s sector rules start at the disk\'s rim while it is open', page.evaluate("""() => {
          const g = TauExplorer.graph; return g.debugState({ disk: true }).disk.ruleInner >= g.universe.disk.outer - 1; }"""))
        if scope == 'Desktop':
            before = page.evaluate("() => { const g = TauExplorer.graph, t = g.transform; return [(g.width / 2 - t.x) / t.k, (g.height / 2 - t.y) / t.k]; }")
            if RENDERER == 'svg':
                page.evaluate("() => { const l = document.querySelector('.tau-label-mathlib.is-landmark rect'); l.dispatchEvent(new MouseEvent('click', {bubbles: true})); }")
            else:
                # GL (DESIGN-V2-G4.md 10.3): a landmark's name takes no pointer and GL has no element for it: the click
                # goes to the landmark's star, where the reader would click.
                star = page.evaluate("""() => { const g = TauExplorer.graph, d = g.debugState({ disk: true }), tier = new Map(d.disk.items.map(i => [i.id, i.tier])), b = g.chartBox();
                  const l = d.labelBoxes.find(x => x.kind === 'mathlib' && tier.get(x.nodeId) === 1), p = l && g.screenOf(l.nodeId); return p ? [b.left + p.x, b.top + p.y, l.nodeId] : null; }""")
                print('GL: the landmark\'s star clicked in place of its name (%s)' % (star and star[2]), flush=True)
                page.mouse.click(star[0], star[1])
            settle(page, 900)
            panel = page.evaluate("""() => { const s = TauExplorer.getState(), item = TauExplorer.data.mathlibDisk.items.find(i => i.id === s.selected),
              box = document.getElementById('inspector-content'), links = [...box.querySelectorAll('a.topic-link')].map(a => a.href);
              return { item: !!item, kind: document.getElementById('selection-kind').textContent, title: box.querySelector('.detail-title').textContent,
                       expected: item && item.t, signature: !!box.querySelector('pre.disk-signature'), stats: box.querySelectorAll('.detail-stats > div').length,
                       docs: links.some(h => h.startsWith('https://leanprover-community.github.io/mathlib4_docs/Mathlib/') && h.includes('.html#')),
                       source: links.some(h => h.startsWith('https://github.com/leanprover-community/mathlib4/blob/' + TauExplorer.data.mathlibDisk.commit + '/Mathlib/')),
                       state: TauExplorer.graph.diskState }; }""")
            record('A landmark\'s name opens its panel: statement, measures, docs and source', panel['item'] and panel['kind'].startswith('Mathlib ')
                   and panel['title'] and panel['signature'] and panel['stats'] == 3 and panel['docs'] and panel['source'] and panel['state'] == 'open')
            after = page.evaluate("() => { const g = TauExplorer.graph, t = g.transform; return [(g.width / 2 - t.x) / t.k, (g.height / 2 - t.y) / t.k]; }")
            # The selected item keeps its name, among area names and crowded neighbours: the level-one dimension formula
            # lost its name to the area names round it on 2026-10-26.
            named = page.evaluate("""() => { const g = TauExplorer.graph, item = g.universe.byId.get('mathlib:ModularForm.dimension_level_one');
              if (!item) return true;
              g.options.onSelect(item); const k = g.diskTransform().k * 4.5;
              g.travel(d3.zoomIdentity.translate(g.width * .45 - item.x * k, g.height / 2 - item.y * k).scale(k), false); return null; }""")
            settle(page, 900)
            record('A selected item is named, whatever is round it', named or page.evaluate(
                "() => TauExplorer.graph.debugState().labelBoxes.some(l => l.id === 'mathlib:mathlib:ModularForm.dimension_level_one' || l.nodeId === 'mathlib:ModularForm.dimension_level_one')"))
            page.evaluate("() => { TauExplorer.graph.zoomToDisk(false); }")
            settle(page)
            record('The panel opening beside the chart keeps the reader\'s place in the disk', abs(after[0] - before[0]) < 2 and abs(after[1] - before[1]) < 2)
            # The user, 2026-10-28: the Ring of Witt vectors needed no definitions, Mathlib's WittVector being a bare
            # sequence whose ring operations are instances beside it. A type is measured with them, and its panel says so.
            notes = []
            for pick in ("items.filter(i => i.l === 1 && i.w).sort((a, b) => b.w - a.w)[0]", "items.find(i => i.l === 1 && !i.w)"):
                chosen = page.evaluate("""() => { const g = TauExplorer.graph, items = TauExplorer.data.mathlibDisk.items, item = %s;
                  if (item) g.options.onSelect(g.universe.byId.get(item.id)); return item ? item.w || 0 : null; }""" % pick)
                settle(page, 500)
                notes.append((chosen, page.evaluate("() => [...document.querySelectorAll('#inspector-content p.detail-note')].map(p => p.textContent).join(' ')")))
            (count, typed), (_, other) = notes
            record('A type is measured with the structure its own file gives it, and its panel says so', bool(count)
                   and 'the structure its own file gives it' in typed and f'{count} instances' in typed and 'the structure its own file gives it' not in other)
            sun = page.evaluate(SUN)
            page.mouse.click(sun[0], sun[1])
        else:
            sun = page.evaluate(SUN)
            page.touchscreen.tap(sun[0], sun[1])
        settle(page, 1000)
        closed = page.evaluate(STATE)
        record(scope + ': a second click closes the disk and returns to the opening view', closed['state'] == 'closed' and not closed['shown']
               and closed['items'] == 0 and closed['atOverview'])
        record(scope + ': a Mathlib item\'s panel closes with the disk', page.evaluate("() => TauExplorer.getState().selected === null && document.getElementById('inspector').hidden"))
        if scope == 'Desktop':
            page.evaluate(FOCUS_SUN)
            page.keyboard.press('Enter')
            settle(page, 1000)
            keyed = page.evaluate(STATE)
            page.keyboard.press('Enter')
            settle(page, 1000)
            record('Enter on the sun opens the disk and Enter again closes it', keyed['state'] == 'open' and page.evaluate(STATE)['state'] == 'closed')
            sun = page.evaluate(SUN)
            page.mouse.move(sun[0], sun[1])
            page.wait_for_timeout(60)
            page.mouse.click(sun[0], sun[1])
            settle(page, 1000)
            quick = page.evaluate(STATE)
            record('A click while the disk is still opening a little ends with it open', quick['state'] == 'open' and quick['scale'] == 1)
            # The user, 2026-10-28: near the rim, where the files' headers' items crowd, landmarks such as the class number
            # formula went unnamed. A landmark's name lies over their faint dots, never over another landmark's.
            page.evaluate(CROWD)
            settle(page, 900)
            crowd = page.evaluate(NAMES)
            record('Where header items crowd, the landmarks are named over their dots, never over another landmark\'s',
                   crowd['named'] >= 3 and crowd['overLandmark'] == 0 and crowd['overHeader'] >= 1)
        context.close()
    context = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
    page = context.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(url_r)
    page.wait_for_function('window.TauExplorer')
    settle(page, 1200)
    page.evaluate("() => { TauExplorer.graph.toggleDisk(); }")
    still = page.evaluate(STATE)
    record('Under reduced motion the disk opens at once', still['state'] == 'open' and still['scale'] == 1 and still['shown'])
    context.close()
    browser.close()
record('No page errors', not errors)
print(json.dumps({'checks': len(checks), 'renderer': RENDERER, 'passed': True}, indent=2))
