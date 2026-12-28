#!/usr/bin/env python3
"""Records the fixture of the GL renderer's touch adjustment (pick.js adjust)
from the SVG renderer's phone page (390 x 844, coarse, touch): at the overview and at the test roadmap's camera (as the
equivalence checker frames it), the frame's inputs as pick.js reads them (record_gl_pick_fixture.py's RECORD), then a
grid of taps (8 px at the overview round the middle, 12 px round the roadmap) and the object each tap's click landed on
on the SVG page (Blink's touch adjustment included), and where the page's controls lie over the box (cover). The page's handlers are kept from acting (the camera stays).
gl-pick.test.mjs replays the taps through TauGLPick.at and adjust in plain Node.

  python3 atlas/tests/record_gl_touch_fixture.py SITE_DIR [OUT]   (SITE_DIR: a built site, served here; default OUT
  atlas/tests/fixtures/gl/touch.json). Needs Playwright's Chromium; run it on a machine for browser runs."""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import validate_equivalence_browser as V  # noqa: E402
from record_gl_pick_fixture import RECORD  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

site = Path(sys.argv[1])
# The fixture's shape: raised when it changes, and checked first by the Node test that reads it.
FIXTURE_VERSION = 1
out = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / 'fixtures' / 'gl' / 'touch.json'
# Every pointer and mouse event stopped in the capture phase (nothing hovers, presses or travels); each click's target
# kept: the innermost mark, a name, the sun's hit, else null.
HOOK = """(() => { window.__clicks = []; const keep = e => { e.stopPropagation(); if (e.type === 'mousedown') e.preventDefault(); };
  for (const t of ['touchstart','touchend','touchmove','pointerdown','pointerup','pointermove','mousedown','mouseup','mousemove','mouseover','mouseout','mouseenter','mouseleave','dblclick'])
    window.addEventListener(t, keep, true);
  const idOf = r => { if (!r) return null; if (r.matches && r.matches('g.tau-label')) return 'name:' + r.getAttribute('data-label-for'); const d = r.__data__;
    if (d && d.id) return d.id; const c = r.getAttribute('class') || ''; return /tau-core/.test(c) ? 'core' : null; };
  window.addEventListener('click', e => { const r = e.target.closest && e.target.closest('[tabindex], .tau-proxy, g.tau-label');
    window.__clicks.push({ x: e.clientX, y: e.clientY, id: idOf(r) }); keep(e); e.preventDefault(); }, true); })();"""

# Where the page's controls lie over the box: per row of box px (y), the runs [x0, x1) whose middle point's topmost
# element is outside the chart. A tap there is not the map's; a tap moved there (adjust) picks nothing (graph-gl.js).
COVER = """() => { const g = TauExplorer.graph, b = g.chartBox(), rows = [];
  for (let y = 0; y < b.height; y++) { const runs = []; let start = -1;
    for (let x = 0; x <= b.width; x++) { const e = x < b.width ? document.elementFromPoint(b.left + x + .5, b.top + y + .5) : null, c = x < b.width && (!e || !g.container.contains(e));
      if (c && start < 0) start = x; else if (!c && start >= 0) { runs.push([start, x]); start = -1; } }
    if (runs.length) rows.push([y, runs]); }
  return rows; }"""


def grid(cx, cy, half, step, box):
    return [[x, y] for y in range(int(cy - half), int(cy + half) + 1, step) for x in range(int(cx - half), int(cx + half) + 1, step)
            if box['left'] + 2 < x < box['left'] + box['width'] - 2 and box['top'] + 2 < y < box['top'] + box['height'] - 2]


def main():
    server, origin = V.serve(site)
    data = {'viewport': list(V.PHONE), 'cameras': []}
    with sync_playwright() as p:
        browser = p.chromium.launch(args=V.LAUNCH_ARGS)
        ctx = browser.new_context(viewport={'width': V.PHONE[0], 'height': V.PHONE[1]}, device_scale_factor=1, has_touch=True, is_mobile=True, reduced_motion='reduce')
        ctx.route(re.compile(r'^(?!' + re.escape(origin) + r'/)'), lambda route: route.abort())
        ctx.add_init_script(V.INFLIGHT); ctx.add_init_script(V.NO_LINKS)
        ready = 'window.TauExplorer && TauExplorer.graph && TauExplorer.lazy && (!TauExplorer.lazy.enabled || TauExplorer.lazy.complete())'
        for cam in ('overview', 'roadmap'):
            page = ctx.new_page(); page.goto(origin + '/atlas/#renderer=svg')
            page.wait_for_function(ready, timeout=180000); page.evaluate(V.IDLE)
            if cam == 'roadmap':
                rid = page.evaluate(V.TEST_PAPERS); page.evaluate("id => TauExplorer.graph.zoomTo(id, false)", rid)
            page.wait_for_timeout(500); page.evaluate(V.REST); page.evaluate(V.SETTLE)
            page.evaluate(HOOK)
            box = page.evaluate("() => TauExplorer.graph.chartBox()")
            rec = page.evaluate(RECORD, 100000)
            rec.pop('points', None)
            rec['cover'] = page.evaluate(COVER)
            if cam == 'roadmap':
                s = page.evaluate("id => { const g = TauExplorer.graph, b = g.chartBox(), s = g.screenOf(id); return [b.left + s.x, b.top + s.y, s.r]; }", rid)
                pts = grid(s[0], s[1], min(s[2] * 1.4 + 20, 170), 12, box)
            else:
                pts = grid(box['left'] + box['width'] / 2, box['top'] + box['height'] / 2, 90, 8, box)
            taps = []
            for x, y in pts:
                n = page.evaluate("() => window.__clicks.length")
                page.touchscreen.tap(x, y)
                try: page.wait_for_function(f"window.__clicks.length > {n}", timeout=600)
                except Exception: pass
                c = page.evaluate(f"() => window.__clicks[{n}] || null")
                page.wait_for_timeout(30)
                taps.append([x, y, c['id'] if c else 'NOCLICK', [c['x'], c['y']] if c else None])
            rec.update(name=cam, left=box['left'], top=box['top'], taps=taps)
            data['cameras'].append(rec)
            print(cam, len(taps), 'taps;', sum(1 for t in taps if t[2] == 'NOCLICK'), 'without a click', flush=True)
            page.close()
        browser.close()
    server.shutdown()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({'version': FIXTURE_VERSION, **data}, separators=(',', ':')))
    print('wrote', out, out.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
