#!/usr/bin/env python3
"""The parts a change touches (run_gl_parts.py --changed), from the files changed against a base and
the declared map gl_parts_map.json.

  select_gl_parts.py [BASE]      prints the parts selected and why, then a line `parts: a,b,...`

BASE: a commit (default: the merge-base with origin/main, else main, else HEAD~1); the changes are those of
the working tree against it (committed or not, untracked files included); or A..B, the changes from commit A to B.
Each changed file selects:
  - a file in the map's 'everything' list, or a file the map does not know: every part (the gate set);
  - a file of 'files': its parts (a group's name stands for its parts; equivalence-links for every scope links sequence);
  - a test program of 'by_function' (validate_gl_browser.py, validate_equivalence_browser.py): the parts that reach a
    changed top-level function, class or table (a part's entry function and everything it names, transitively, in the
    old and the new file); a change no part reaches (the program's own driver: run_part, Run, imports) selects
    everything, as a shared helper does;
  - a file of 'none' (Node tests, fixtures, other browser suites, notes): nothing.
Timing parts (hovercost, namestiming, livetiming) are listed when selected; run_gl_parts.py runs them only with
--with-timing. This is a tool for the everyday cycle, not a gate: the full run stays the gate.
"""
import ast
import fnmatch
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ATLAS = HERE.parent
MAP = HERE / 'gl_parts_map.json'
EVERYTHING = '(everything)'


def git(*args, cwd=ATLAS):
    return subprocess.run(['git', *args], cwd=cwd, capture_output=True, text=True)


def default_base():
    """The merge-base with the branch changes go into (origin/main, else main): a branch's own upstream would be
    HEAD once it is pushed, and select nothing."""
    for target in ('origin/main', 'main'):
        mb = git('merge-base', 'HEAD', target)
        if mb.returncode == 0 and mb.stdout.strip():
            return mb.stdout.strip(), 'merge-base with %s' % target
    return 'HEAD~1', 'HEAD~1 (no origin/main or main)'


def changed_files(base):
    """Paths (relative to the repository's root) that differ between base and the working tree, untracked included."""
    root = git('rev-parse', '--show-toplevel').stdout.strip()
    out = git('diff', '--name-only', base, cwd=root)
    if out.returncode:
        raise SystemExit('select_gl_parts: git diff %s failed: %s' % (base, out.stderr.strip()))
    new = [] if '..' in base else git('ls-files', '--others', '--exclude-standard', cwd=root).stdout.split()
    return root, sorted(set(out.stdout.split()) | set(new))


def key_of(root, path):
    """A repository path as the map names it: relative to atlas/, else '/' + the path from the root."""
    full = (Path(root) / path).resolve()
    try:
        return str(full.relative_to(ATLAS))
    except ValueError:
        return '/' + path


# ----- test programs: which parts reach a top-level name -----
def units(tree):
    """[(names, first line, last line, node)] for each top-level statement, in order; a statement's lines start after
    the one before it (its comments go with it). names: those a function, class or assignment defines, else []."""
    out, prev = [], 0
    for node in tree.body:
        names = []
        if isinstance(node, (ast.FunctionDef, ast.ClassDef, ast.AsyncFunctionDef)):
            names = [node.name]
        elif isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            names = [t.id for t in targets if isinstance(t, ast.Name)]
        elif (isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Attribute)
              and isinstance(node.value.func.value, ast.Name) and node.value.func.value.id.isupper()):
            names = [node.value.func.value.id]  # a table extended (LIMITS.update(...)): part of that table
        out.append((names, prev + 1, node.end_lineno, node))
        prev = node.end_lineno
    return out


def defined(tree):
    return {n: node for names, _, _, node in units(tree) for n in names}


def entries(tree, name):
    """The parts of a test program and their entry functions: validate_gl_browser.py's PARTS_RUN, the equivalence
    checker's SEQUENCES (scope links sequences as equivalence-links:NAME)."""
    found = {}
    tables = defined(tree)
    if name == 'validate_gl_browser.py':
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'PARTS_RUN' for t in node.targets):
                for el in node.value.elts:
                    if isinstance(el, ast.Tuple) and isinstance(el.elts[0], ast.Constant) and isinstance(el.elts[1], ast.Name):
                        found[el.elts[0].value] = el.elts[1].id
                    elif isinstance(el, ast.Starred) and isinstance(el.value, ast.GeneratorExp):
                        gen = el.value
                        groups = gen.generators[0].iter.func.value.id  # MARK_GROUPS.items()
                        call = next(n for n in ast.walk(gen.elt) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name))
                        for k in tables[groups].value.keys:
                            found[k.value] = call.func.id
    else:
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'SEQUENCES' for t in node.targets):
                for el in node.value.elts:
                    found['equivalence-links:' + el.elts[0].value] = el.elts[-1].id
    return found


def reach(tree, name):
    """{part: the top-level names its entry function reaches}."""
    us = defined(tree)
    refs = {n: {x.id for x in ast.walk(node) if isinstance(x, ast.Name)} & set(us) for n, node in us.items()}
    out = {}
    for part, fn in entries(tree, name).items():
        seen, todo = set(), [fn]
        while todo:
            x = todo.pop()
            if x not in seen:
                seen.add(x)
                todo += refs.get(x, ())
        out[part] = seen
    return out


def changed_lines(diff_text):
    """From `git diff -U0`: the changed lines of the old file and of the new (a pure insertion or deletion: the line
    on either side of it)."""
    old, new = set(), set()
    for m in re.finditer(r'^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@', diff_text, re.M):
        a, na, b, nb = int(m.group(1)), int(m.group(2) or 1), int(m.group(3)), int(m.group(4) or 1)
        old |= set(range(a, a + na)) if na else {a, a + 1}
        new |= set(range(b, b + nb)) if nb else {b, b + 1}
    return old, new


def by_function(root, base, path, name):
    """(parts, why) for a changed test program: the parts reaching its changed units; (None, why): everything."""
    full = Path(root) / path
    old_rev, _, tip = base.partition('..')
    old_src = git('show', '%s:%s' % (old_rev, path), cwd=root)
    if tip:
        got = git('show', '%s:%s' % (tip, path), cwd=root)
        new_src = got.stdout if got.returncode == 0 else ''
    else:
        new_src = full.read_text() if full.exists() else ''
    trees = [ast.parse(t) for t in (old_src.stdout if old_src.returncode == 0 else '', new_src)]
    diff = git('diff', '-U0', base, '--', path, cwd=root).stdout
    if not diff and old_src.returncode != 0:  # untracked: new as a whole
        return None, 'a new test program'
    lines = changed_lines(diff)
    every = set()
    for t in trees:
        every |= set(entries(t, name))
    hit, parts, outside = set(), set(), []
    for t, changed in zip(trees, lines):
        r = reach(t, name)
        for names, a, b, _ in units(t):
            if not changed & set(range(a, b + 1)):
                continue
            if not names:
                outside.append('module code at line %d' % a)
            for n in names:
                hit.add(n)
                users = [p for p, reached in r.items() if n in reached]
                if not users:
                    outside.append(n)
                parts |= set(users)
    if not every:
        return None, 'its parts could not be read'
    if outside:
        return None, 'a change no single part owns (%s)' % ', '.join(sorted(set(outside))[:6])
    return sorted(parts), 'changed: %s' % ', '.join(sorted(hit)[:12])


def expand(names, the_map, all_seqs):
    out = []
    for n in names:
        if n in the_map.get('groups', {}):
            out += expand(the_map['groups'][n], the_map, all_seqs)
        elif n == 'equivalence-links':
            out += ['equivalence-links:' + s for s in all_seqs]
        else:
            out.append(n)
    return out


def select(base=None, everything=(), all_seqs=(), out=print):
    """(parts or EVERYTHING, base used, {'base', 'files': how many changed, 'none': how many no part reads}).
    everything: the gate set's parts (to name what 'all' means)."""
    the_map = json.loads(MAP.read_text())
    why_base = 'given'
    if base is None:
        base, why_base = default_base()
    root, files = changed_files(base)
    out('changed against %s (%s): %d file(s)' % (base, why_base, len(files)))
    picked, all_, none = [], False, 0
    for f in files:
        k = key_of(root, f)
        entry = the_map['files'].get(k)
        if k in the_map['everything']:
            out('  %s: shared (everything)' % k); all_ = True
        elif entry == 'by_function':
            parts, why = by_function(root, base, f, Path(f).name)
            if parts is None:
                out('  %s: %s (everything)' % (k, why)); all_ = True
                continue
            kept = [p for p in parts if not p.startswith('equivalence-links:') or p.split(':', 1)[1] in all_seqs]
            if parts and not kept:
                # Parts that this runner has none of (sequences not listed yet): everything, not nothing.
                out('  %s: %s -> %s, none of them known here (everything)' % (k, why, ', '.join(parts))); all_ = True
                continue
            parts = kept
            out('  %s: %s -> %s' % (k, why, ', '.join(parts) or 'nothing'))
            picked += parts
        elif entry is not None:
            parts = expand(entry, the_map, all_seqs)
            out('  %s: %s' % (k, ', '.join(entry)))
            picked += parts
        elif any(fnmatch.fnmatch(k, pat) for pat in the_map['none']):
            out('  %s: no browser part reads it' % k); none += 1
        else:
            out('  %s: not in the map (everything)' % k); all_ = True
    info = {'base': base, 'files': len(files), 'none': none}
    if all_:
        return EVERYTHING, base, info
    return list(dict.fromkeys(picked)), base, info


if __name__ == '__main__':
    if '-h' in sys.argv or '--help' in sys.argv:
        print(__doc__)
        sys.exit(0)
    sys.path.insert(0, str(HERE))
    import run_gl_parts
    got, _, _ = select(sys.argv[1] if len(sys.argv) > 1 else None, all_seqs=list(run_gl_parts.EQUIVALENCE_LINKS))
    print('parts:', 'everything' if got == EVERYTHING else ','.join(got))
