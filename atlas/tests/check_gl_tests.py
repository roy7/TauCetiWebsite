#!/usr/bin/env python3
"""Static checks of the GL browser test programs (no browser):

  check_gl_tests.py            every check; exits 1 on a problem

1. No page.evaluate script hands the graph back: an arrow whose body is a call of one of the map's chainable methods
   (setLanded, select, fitAll, restoreCamera, ...: they return the map) makes Playwright serialise the whole graph
   object (15-17 s in SwiftShader, ~50 MB of JSON; test speed batch 3). Such a call is written with a braced body
   ("() => { TauExplorer.graph.fitAll(false); }"). validate_equivalence_browser.py's do() already drops the answer.
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CHAINABLE = ('setUniverse', 'setLive', 'setLanded', 'setProgress', 'setReferences', 'setDisk', 'toggleDisk', 'select', 'travel',
             'zoomTo', 'fitAll', 'fit', 'zoomIn', 'zoomOut', 'restoreCamera', 'keepCentreFrom', 'zoomToDisk', 'restoreState')
# A string whose arrow's expression body starts with a chainable call: "x => TauExplorer.graph.select(x)", "() => g.fitAll(false)".
RETURNS_GRAPH = re.compile(r'''["'](?:\([^()"']*\)|\w+) => (?:TauExplorer\.graph|g|graph)\.(?:%s)\(''' % '|'.join(CHAINABLE))
EVALUATING = ('validate_gl_browser.py', 'svg_tape.py', 'run_gl_parts.py')


def graph_answers():
    out = []
    for name in EVALUATING:
        for i, line in enumerate((HERE / name).read_text().splitlines(), 1):
            if RETURNS_GRAPH.search(line):
                out.append('%s:%d: an evaluate hands the graph back: %s' % (name, i, line.strip()[:140]))
    return out


def main():
    problems = graph_answers()
    for p in problems:
        print(p)
    print('check_gl_tests: %s' % ('%d problem(s)' % len(problems) if problems else 'ok'))
    sys.exit(1 if problems else 0)


if __name__ == '__main__':
    main()
