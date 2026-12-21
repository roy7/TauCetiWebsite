#!/usr/bin/env python3
"""Static checks of the GL browser test programs (no browser):

  check_gl_tests.py            every check; exits 1 on a problem

1. No page.evaluate script hands the graph back: an arrow whose body is a call of one of the map's chainable methods
   (setLanded, select, fitAll, restoreCamera, ...: they return the map) makes Playwright serialise the whole graph
   object (15-17 s in SwiftShader, ~50 MB of JSON). Such a call is written with a braced body
   ("() => { TauExplorer.graph.fitAll(false); }"). validate_equivalence_browser.py's do() already drops the answer.
2. The change map (gl_parts_map.json, run_gl_parts.py --changed) lists every file of src/gl/ (a new file cannot be
   left unmapped: it would select everything, silently slow), and names only parts the runner knows.
3. Every --smoke part has its marker (validate_gl_browser.py SMOKE_UNTIL), and every part the runner names is one the
   suite runs (PARTS_RUN).
"""
import ast
import json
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


def change_map():
    sys.path.insert(0, str(HERE))
    import run_gl_parts
    the_map = json.loads((HERE / 'gl_parts_map.json').read_text())
    out = []
    listed = set(the_map['everything']) | set(the_map['files'])
    for f in sorted((HERE.parent / 'src' / 'gl').glob('*.js')):
        rel = 'src/gl/' + f.name
        if rel not in listed:
            out.append('gl_parts_map.json: %s is not in the map (add it to files or everything)' % rel)
    for rel in sorted(listed):
        if not (HERE.parent / rel).exists():
            out.append('gl_parts_map.json: %s is listed but does not exist' % rel)
    known = set(run_gl_parts.PARTS + run_gl_parts.PARTS_LINKS + run_gl_parts.PARTS_DISK + run_gl_parts.OTHER_PARTS + run_gl_parts.TIMING_PARTS) | set(run_gl_parts.PIECES) | {'equivalence-links'} \
        | {'equivalence-links:' + q for q in run_gl_parts.EQUIVALENCE_LINKS} | {'equivalence-disk'} | {'equivalence-disk:' + q for q in run_gl_parts.EQUIVALENCE_DISK} | set(the_map.get('groups', {}))
    for where, names in list(the_map.get('groups', {}).items()) + list(the_map['files'].items()):
        for n in ([] if names == 'by_function' else names):
            if n not in known:
                out.append('gl_parts_map.json: %s names an unknown part %s' % (where, n))
    gl_suite = (HERE / 'validate_gl_browser.py').read_text()
    # Every part the runner lists is one the suite runs (PARTS_RUN, its marks and names pieces).
    run = re.search(r"^    PARTS_RUN = \((.*?)\)$\n    (?:if only|for part, run in PARTS_RUN)", gl_suite, re.M | re.S)
    suite = set(re.findall(r"\('([a-z-]+)', ", run.group(1))) if run else set()
    for groups in ('MARK_GROUPS', 'NAME_GROUPS'):
        found = re.search(r"^%s = (\{.*?\})$" % groups, gl_suite, re.M | re.S)
        if found:
            suite |= set(ast.literal_eval(found.group(1)))
    runner = set(run_gl_parts.PARTS + run_gl_parts.PARTS_LINKS + run_gl_parts.PARTS_DISK + run_gl_parts.TIMING_PARTS)
    for p in sorted(runner - suite):
        out.append('run_gl_parts.py names a part %s that validate_gl_browser.py does not run' % p)
    until = re.search(r"^SMOKE_UNTIL = (\{.*?\})$", gl_suite, re.M | re.S)
    markers = ast.literal_eval(until.group(1)) if until else {}
    for p in run_gl_parts.SMOKE_PARTS:
        if not p.startswith('equivalence-') and p not in markers:
            out.append('run_gl_parts.py SMOKE_PARTS: %s has no SMOKE_UNTIL marker' % p)
    return out


def main():
    problems = graph_answers() + change_map()
    for p in problems:
        print(p)
    print('check_gl_tests: %s' % ('%d problem(s)' % len(problems) if problems else 'ok'))
    sys.exit(1 if problems else 0)


if __name__ == '__main__':
    main()
