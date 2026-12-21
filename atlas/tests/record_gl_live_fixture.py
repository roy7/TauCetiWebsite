#!/usr/bin/env python3
"""Records the fixture of the GL renderer's open pull requests' stars from the SVG renderer's
page: open, new, merged, closed stars and an umbrella's, put beside the roadmap with the most links; on the real clock,
graph.js's starLook (CSS read back for the nova, appearance and fade) sampled every 50 ms for 10 s after their entry,
with performance.now(), the document timeline's time and each star's clock (state, since, born), its CSS animations' start and its period and phase; once with motion, once with
reduced motion. gl-live.test.mjs fits one start offset per run (the CSS start lag) and compares live-stars.js's look.

  python3 atlas/tests/record_gl_live_fixture.py [PAGE_URL] [OUT]   (default: index.html beside atlas/, and
  atlas/tests/fixtures/gl/live.json). Needs Playwright's Chromium; run it on a machine for browser runs."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
args = [a for a in sys.argv[1:]]
url = (args[0] if args else (REPO / 'index.html').as_uri()).split('#')[0]
# The fixture's shape: raised when it changes, and checked first by the Node test that reads it.
FIXTURE_VERSION = 1
out = Path(args[1]) if len(args) > 1 else REPO / 'tests' / 'fixtures' / 'gl' / 'live.json'

# The fixture's items: beside a roadmap with layers, and one labelled for an umbrella (a roadmap with no layers and
# sub-roadmaps), if the data has one.
ITEMS = """() => { const u = TauExplorer.getUniverse(), c = u.constellations.filter(c => !c.unmapped && c.starIds.length).sort((a, b) => b.starIds.length - a.starIds.length || (a.id < b.id ? -1 : 1))[0];
  const umbrella = u.constellations.find(o => !(o.starIds || []).length && u.constellations.some(k => k.parentRoadmapId === o.id && (k.starIds || []).length));
  const item = (n, id, state, fresh) => ({ key: n + '@' + id, roadmapId: id, number: n, title: 'Fixture ' + n, url: 'https://example.invalid/' + n, user: 'fixture', state, fresh });
  return [item(91001, c.id, 'open', false), item(91002, c.id, 'open', true), item(91003, c.id, 'merged', false), item(91004, c.id, 'closed', false), item(91005, c.id, 'open', false)]
    .concat(umbrella ? [item(91006, umbrella.id, 'open', false)] : []); }"""
SAMPLE = """async items => { const g = TauExplorer.graph, still = !!(g.reducedMotion && g.reducedMotion.matches), look = {}, samples = [];
  g.setLive(items);
  // When setLive returned, and the time of the next animation frame (its timestamp: the document timeline's time of
  // that frame), where the CSS animations it made start: the CSS start lag is setLive's own time plus the wait for it.
  const setLiveEnd = performance.now(), frames = [];
  for (let i = 0; i < 3; i++) frames.push(await new Promise(r => requestAnimationFrame(t => r(t))));
  const firstFrame = frames[0];
  const stars = [...g.layers.live.node().children].filter(s => s.__data__).map(s => ({ key: s.__data__.key, period: s.__data__.period, phase: s.__data__.phase, itemState: s.__data__.state,
    state: s.__state, since: s.__since, born: s.__born }));
  const end = performance.now() + 10000;
  while (performance.now() < end) {
    await new Promise(r => setTimeout(r, 50));
    const now = performance.now(), looks = [];
    for (const s of g.layers.live.node().children) { if (!s.__data__) continue; g.starLook(s, now, still, look); looks.push({ key: s.__data__.key, opacity: look.opacity, scale: look.scale, group: look.group });
      // When its CSS animations (nova, appear, fade; not the twinkle) began, on the document timeline (performance.now()'s origin).
      const st = stars.find(x => x.key === s.__data__.key);
      if (st && st.cssStart == null && s.getAnimations) { const a = s.getAnimations({ subtree: true }).filter(a => a.animationName !== 'tau-live-twinkle' && a.startTime != null); if (a.length) st.cssStart = Math.min(...a.map(a => a.startTime)); } }
    // tl: the document timeline's time, which CSS's computed values are at (the frame's), beside performance.now().
    samples.push({ now, tl: document.timeline.currentTime, looks });
  }
  return { still, stars, samples, setLiveEnd, firstFrame, frames }; }"""


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    fixture = {'runs': []}
    for name, motion in (('motion', 'no-preference'), ('reduced motion', 'reduce')):
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion=motion)
        page = ctx.new_page()
        if url.startswith('file:'):
            page.route('http://**/*', lambda route: route.abort())
            page.route('https://**/*', lambda route: route.abort())
        page.goto(url, wait_until='load')
        page.wait_for_function('!!window.TauExplorer', timeout=15000)
        page.evaluate('() => TauExplorer.lazy.all()')
        page.wait_for_timeout(800)
        items = page.evaluate(ITEMS)
        run = page.evaluate(SAMPLE, items)
        run['name'] = name
        fixture['runs'].append(run)
        print(name, len(run['stars']), 'stars', len(run['samples']), 'samples', flush=True)
        ctx.close()
    browser.close()
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps({'version': FIXTURE_VERSION, **fixture}, separators=(',', ':')))
print('wrote', out)
