#!/usr/bin/env python3
"""The GL suite (validate_gl_browser.py) with its parts side by side, for a machine to oneself.

  run_gl_parts.py [--jobs N] [--logs DIR] [--parts a,b,... | --changed [BASE] | --smoke] [--list] [--with-timing]
                  [--times FILE] [--shards N] [--pin] [--stop] [--software | --gpu] [--svg-refs MODE]
                  [--svg-refs-check N] [SUITE ARGS...]

Flags it does not know, and values it does not take, are refused (exit status 2); -h or --help prints this. Each part
runs in a process group of its own, stopped with the runner (and after --timeout S seconds, default three hours: the
part fails). The run's own folder is made under --tmp DIR (default $TMPDIR, else atlas/tmp, on disk; the system's temp
folder where that path is too deep for Chrome): each part's temp folder there goes at the end, the logs stay (there,
or in --logs DIR).

Everyday runs. NEITHER IS A GATE: the full run (every part, the link and disk parts and equivalence-links included)
stays the gate before a commit goes out.
  --changed [BASE]  the parts the files changed against BASE touch (select_gl_parts.py, the map gl_parts_map.json;
                    default BASE: the merge-base with origin/main, else main, else HEAD~1; A..B for two commits):
                    prints what was selected and why. A file not in the map, or a shared file, selects everything (every
                    part and every equivalence-links sequence). Nothing changed, or changed files that select no part
                    while some are not ones no part reads, is an error, not a pass. Needs git (run it where the worktree
                    is; --list prints the selection as --parts and exits, for a run elsewhere).
  --smoke           a fixed short set touching every layer once (SMOKE_PARTS: each GL suite part stops after its
                    first camera, validate_gl_browser.py --smoke; one equivalence sequence). Plays recorded SVG
                    references and never records them (a part with none runs its SVG pages live). The
                    equivalence sequence needs the site: the page URL in SUITE ARGS, or --eq-site DIR (the folder
                    that holds atlas/index.html) to keep the GL parts on their default page and its references.

Runs `validate_gl_browser.py --only PART SUITE ARGS` for each part, at most N at once (default 4), longest first by
the measured times in FILE (--times, default gl_part_times.json beside this file; parts not in it first, then the
built-in order); each part has its own browser and temp folder (the run folder's pN, N its place in the run: short,
for Chrome's socket path) and writes its log to DIR/gl-PART.log (default the run folder's logs). The parts share nothing but the
built page they read and the failure folder (one folder per failure). SUITE ARGS go to every part: the page URL,
--gpu, --chrome PATH, --shots DIR. --no-stop is passed to every part unless --stop is given (a part then stops at its
first failure). Prints each part's checks, failures and wall time, the whole wall time and the slowest parts' timing
(numbers['timing']); exits 1 if any part failed or did not finish. With --times FILE the measured walls are written
back to FILE (the mode's own entry: software or gpu).

GPU or software: on the machine's GPU by default when it has one (an NVIDIA device, or a DRM render node
/dev/dri/renderD*), in the Chrome at --chrome or $GL_CHROME (else Playwright's own); --software draws in SwiftShader
(the thresholds were measured there), --gpu asks for the GPU. Each mode has its own recorded SVG
references and its own measured times.

Recorded SVG references (svg_tape.py): --svg-refs MODE (auto, record, use, off; default auto) goes to every part and
equivalence shard; --svg-refs-check N picks N of the parts at random (GL suite parts that do not always run live) and
has each check its played-back SVG references against a live run (validate_gl_browser.py --svg-refs-check 1), and
gives each equivalence shard --svg-refs-check 1 when N is 1 or more.

Timing parts (TIMING_PARTS: hovercost, namestiming, livetiming) measure milliseconds of the page's main thread and must
run on a quiet machine: they are not in the default list; --with-timing runs them one at a time after the others
have ended, and --parts timing runs them alone (one at a time).

sticky (OTHER_PARTS) runs validate_gl_sticky_browser.py on the site (as the equivalence shards find it: --eq-site DIR or
the page URL), on the GPU Chrome with --gpu; one check, passed when the script exits 0. In the full run.

--pin (software runs): each part pinned to its own share of the cores this runner may use (its affinity, e.g.
taskset -c 64-71): N slots of cores/N each; when no part is waiting, the cores of finished slots go to the parts still
running. Off by default: measured on an 8-core machine (jobs 4) every part about twice as slow with 2 cores each.
marks and names run as their pieces (marks-core/-deep/-variants, names-place/-more/-atlas) when --jobs is 6 or more: each
piece repeats its pages' setup (+81 s of work for marks), so on 8 cores at jobs 4, where the run is bound by total
work, whole parts are as fast (2350 s with pieces vs 2331 whole); with more cores the pieces shorten the
longest part (names 2060 s).
Starts are 2.5 s apart (the first N), so that N browsers do not all start at once.

Equivalence: --parts equivalence-links runs every scope links sequence of
validate_equivalence_browser.py --renderers svg,gl --site SITE --scope links [--gpu] in --shards N processes (default: the
jobs), each given a balanced --only list (by the sequences' measured seconds, else their step counts); SITE is the
folder that holds the page's atlas/ (from the page URL in SUITE ARGS). A shard that stops on an error leaves its later
sequences unrun: those run again, each in a process of its own. Each sequence is reported as a part of its own
(equivalence-links:SEQ) from the shard's --report; a sequence passed only with more than a tenth of its steps' names
re-placed (Run.measured) fails, as it did when each sequence ran in a process of its own. equivalence-links:SEQ runs one
sequence; equivalence-gl / equivalence-gl:SEQ the same for scope picking (no links, no disk items), and
equivalence-disk / equivalence-disk:SEQ for scope disk (the links' sequences and the disk's).
"""
import glob
import json
import math
import os
import random
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# The default parts, longest first when no measured times are known (software, 2026-12-10, 16 processes on 72
# cores: marks 1428 s, screenshots 1089, clouds 1006, pixels 539, camera 285, export 284, fallback 134, session 104,
# shapes 12; names 2446 at 6 processes, 2026-12-15). marks runs as its three pieces, names as two; names timing and hover
# cost are timing parts (TIMING_PARTS).
PARTS = ['names-more', 'names-place', 'names-atlas', 'clouds', 'screenshots', 'namepix', 'marks-variants', 'marks-core', 'marks-deep', 'pixels', 'picking', 'stops', 'export', 'camera',
         'highlight', 'fallback', 'session', 'livehandover', 'shapes']
# The parts of links, the link card and open pull requests' stars: --parts link-parts.
PARTS_LINKS = ['links', 'live', 'card', 'picking-links', 'stops-links', 'fboidentity', 'picking-live', 'linkmeasure', 'liveclock']  # longest first (software, 2026-12-16)
# The Mathlib disk's parts: --parts disk-parts.
PARTS_DISK = ['disk', 'disk-pointer']
# Other browser checks run as parts of their own: sticky (validate_gl_sticky_browser.py SITE [--chrome GL_CHROME with
# --gpu]: GL's selection rules (two-step choice, kept links) against SVG; passes when its exit status is 0). In the full run.
OTHER_PARTS = ['sticky']
# Timing checks: run alone, one at a time (--with-timing, --parts timing).
TIMING_PARTS = ['hovercost', 'namestiming', 'livetiming']
ALIASES = {'link-parts': PARTS_LINKS, 'disk-parts': PARTS_DISK, 'timing': TIMING_PARTS}
PIECES = {'marks': ['marks-core', 'marks-deep', 'marks-variants'], 'names': ['names-place', 'names-more', 'names-atlas']}
HERE = Path(__file__).resolve().parent
TIMES = HERE / 'gl_part_times.json'
# The sequences of the checker's scope picking (validate_equivalence_browser.py, PICKING_LEAST).
EQUIVALENCE = ['overview', 'names', 'stars', 'focus', 'selected', 'tauceti', 'camera', 'coarse-focus-selected', 'same-frame',
               'hover-travel', 'phone-low', 'phone-under', 'touch-hits', 'pinch', 'click-across', 'focus-press', 'keys', 'tooltips', 'tooltips-phone']
# The sequences of scope links and their steps (LINKS_LEAST): the shards' weights when no seconds are known.
EQUIVALENCE_LINKS = {'overview': 17, 'names': 22, 'stars': 11, 'focus': 14, 'selected': 18, 'tauceti': 10, 'camera': 10, 'phone': 5, 'coarse-focus-selected': 13,
                     'same-frame': 7, 'hover-travel': 33, 'phone-low': 2, 'phone-under': 3, 'touch-hits': 49, 'pinch': 4, 'click-across': 36, 'focus-press': 12, 'keys': 13, 'tooltips': 11,
                     'tooltips-phone': 2, 'references': 9, 'paper-links': 16, 'link-card': 23, 'link-keys': 17, 'live': 13}
# Scope disk: the links scope's and the disk's two sequences (their least step counts: the checker's own).
EQUIVALENCE_DISK = {**EQUIVALENCE_LINKS, 'disk': 16, 'disk-active-items': 26}
STAGGER = 2.5  # seconds between the first starts
# --smoke: one camera's picture per layer (base map, clouds, marks, rings, names, links, open pull requests, the card),
# one pick per tier (marks and names, links, live stars), the keyboard stops, one equivalence sequence. Each GL suite part
# runs with --smoke (validate_gl_browser.py SMOKE_UNTIL: it ends after its first camera's checks).
SMOKE_PARTS = ['screenshots', 'clouds', 'marks-core', 'highlight', 'namepix', 'names-place', 'picking', 'stops', 'links',
               'picking-links', 'card', 'live', 'picking-live', 'disk', 'equivalence-links:overview']


def expand(parts, pieces=True):
    out = []
    for p in parts:
        if p in ALIASES:
            out += ALIASES[p]
        elif p in PIECES and pieces:
            out += PIECES[p]
        elif p == 'equivalence-gl':
            out += ['equivalence-gl:' + e for e in EQUIVALENCE]
        elif p == 'equivalence-links':
            out += ['equivalence-links:' + e for e in EQUIVALENCE_LINKS]
        elif p == 'equivalence-disk':
            out += ['equivalence-disk:' + e for e in EQUIVALENCE_DISK]
        else:
            out.append(p)
    return list(dict.fromkeys(out))


EQ_SITE = [None]  # --eq-site DIR: the equivalence shards' site (else from the page URL in SUITE ARGS)


def site_of(args):
    if EQ_SITE[0]:
        return Path(EQ_SITE[0]).resolve()
    page = next((a for a in args if not a.startswith('--') and ('index.html' in a or a.startswith('file:'))), None)
    return Path(page.replace('file://', '')).resolve().parents[1] if page else HERE.parents[1]


def gpu_present():
    """A GPU Chrome can draw on: an NVIDIA device or a DRM render node."""
    return os.path.exists('/dev/nvidia0') or bool(glob.glob('/dev/dri/renderD*'))


def command(part, args, report=None):
    """part: a GL suite part, sticky, or equivalence-links:A,B,C (one process for those sequences; scope picking for equivalence-gl:)."""
    if part == 'sticky':
        chrome = (args[args.index('--chrome') + 1] if '--chrome' in args else os.environ.get('GL_CHROME')) if '--gpu' in args else None
        return [sys.executable, str(HERE / 'validate_gl_sticky_browser.py'), str(site_of(args)), *(['--chrome', chrome] if chrome else [])]
    if not part.startswith(('equivalence-gl:', 'equivalence-links:', 'equivalence-disk:')):
        return [sys.executable, str(HERE / 'validate_gl_browser.py'), '--only', part, *args]
    return [sys.executable, str(HERE / 'validate_equivalence_browser.py'), '--renderers', 'svg,gl', '--site', str(site_of(args)), '--scope', 'links' if part.startswith('equivalence-links:') else 'disk' if part.startswith('equivalence-disk:') else 'picking',
            '--only', part.split(':', 1)[1], *(['--report', str(report)] if report else []), *(['--gpu'] if '--gpu' in args else []),
            '--svg-refs', args[args.index('--svg-refs') + 1] if '--svg-refs' in args else 'auto',
            *(['--chrome', args[args.index('--chrome') + 1] if '--chrome' in args else os.environ['GL_CHROME']]
              if '--gpu' in args and ('--chrome' in args or os.environ.get('GL_CHROME')) else [])]


def shard(seqs, weight, n):
    """seqs into at most n lists of about equal weight (longest first into the lightest)."""
    bins = [[0., []] for _ in range(max(1, min(n, len(seqs))))]
    for s in sorted(seqs, key=lambda s: -weight(s)):
        b = min(bins, key=lambda b: b[0])
        b[0] += weight(s); b[1].append(s)
    return [b[1] for b in bins if b[1]]


def descendants(pid):
    """pid and every process under it (from /proc), for re-pinning a part's browser."""
    kids = {}
    for d in os.listdir('/proc'):
        if d.isdigit():
            try:
                ppid = int(open('/proc/%s/stat' % d).read().rsplit(')', 1)[1].split()[1])
            except (OSError, IndexError, ValueError):
                continue
            kids.setdefault(ppid, []).append(int(d))
    out, todo = [], [pid]
    while todo:
        p = todo.pop()
        out.append(p)
        todo += kids.get(p, [])
    return out


def pin(pid, cores):
    for p in descendants(pid):
        try:
            for t in os.listdir('/proc/%d/task' % p):
                try:
                    os.sched_setaffinity(int(t), cores)
                except OSError:
                    pass
        except OSError:
            pass


def is_rev(text):
    """Whether text names a commit (or A..B) in this repository."""
    revs = [r for r in text.split('..') if r] if '..' in text else [text]
    return bool(revs) and all(subprocess.run(['git', 'rev-parse', '--verify', '--quiet', r + '^{commit}'], cwd=HERE,
                                             capture_output=True).returncode == 0 for r in revs)


def changed_parts(base, jobs, with_timing):
    """--changed: the parts selected (select_gl_parts.py), as names for this runner."""
    import select_gl_parts
    got, _, info = select_gl_parts.select(base, all_seqs=list(EQUIVALENCE_LINKS), out=lambda t: print(t, flush=True))
    if got == select_gl_parts.EVERYTHING:
        got = PARTS + PARTS_LINKS + PARTS_DISK + OTHER_PARTS + (['equivalence-links'] if EQUIVALENCE_LINKS else [])
        print('selected: everything (%s)' % ', '.join(['every part'] + (['sticky'] if OTHER_PARTS else []) + (['equivalence-links'] if EQUIVALENCE_LINKS else [])), flush=True)
    elif not got:
        # Nothing selected is a pass only where every file changed is one no browser part reads.
        if not info['files']:
            sys.exit('nothing changed against %s: nothing to run (give the base: --changed BASE)' % info['base'])
        if info['none'] < info['files']:
            sys.exit('the files changed select no part, yet not all of them are ones no part reads: run the parts by --parts')
    timing = [p for p in got if p in TIMING_PARTS]
    if timing and not with_timing:
        print('timing parts selected but not run (add --with-timing on a quiet machine): ' + ', '.join(timing), flush=True)
        got = [p for p in got if p not in TIMING_PARTS]
    # marks and names: their pieces at jobs >= 6, else the whole parts.
    out = []
    for p in got:
        whole = next((w for w, pieces in PIECES.items() if p == w or p in pieces), None)
        out += ([p] if p != whole else PIECES[whole]) if whole and jobs >= 6 else [whole or p]
    return list(dict.fromkeys(out))


# The runner's own flags (those with a value marked) and the suite's, passed on to every part.
OWN = {'--jobs': int, '--times': str, '--shards': int, '--svg-refs-check': int, '--eq-site': str, '--logs': str, '--parts': str,
       '--timeout': int, '--tmp': str, '--with-timing': None, '--pin': None, '--stop': None, '--software': None, '--list': None,
       '--smoke': None, '--changed': None}
SUITE = {'--gpu': None, '--chrome': str, '--shots': str, '--svg-refs': str, '--no-stop': None, '--fixed-settle': None, '--no-readback': None,
         '--readback-proof': None}


def known_parts():
    """Every name --parts takes: the suite's parts and pieces, the aliases, the equivalence scopes and their sequences."""
    out = set(PARTS + PARTS_LINKS + PARTS_DISK + OTHER_PARTS + TIMING_PARTS) | set(PIECES) | set(ALIASES)
    for scope, seqs in (('equivalence-gl', EQUIVALENCE), ('equivalence-links', EQUIVALENCE_LINKS), ('equivalence-disk', EQUIVALENCE_DISK)):
        if seqs:
            out |= {scope} | {scope + ':' + s for s in seqs}
    return out


def bad(message):
    """A flag or value the runner does not take: said, exit status 2."""
    print(message, file=sys.stderr)
    sys.exit(2)


def parse(argv):
    """(the runner's options, the suite's arguments) from argv; exits with status 2 on a flag or value it does not take,
    and prints this help (exit 0) for -h or --help."""
    if '-h' in argv or '--help' in argv:
        print(__doc__)
        sys.exit(0)
    opts, suite, i = {}, [], 0
    while i < len(argv):
        a = argv[i]
        name, eq, inline = a.partition('=') if a.startswith('--') else (a, '', '')
        kind = OWN.get(name, SUITE.get(name, 0)) if name.startswith('--') else 0
        if name.startswith('-') and kind == 0 and name not in OWN and name not in SUITE:
            bad('run_gl_parts.py: unknown flag %s (--help lists them)' % a)
        if not name.startswith('-'):
            suite.append(a)  # the page's URL
        elif name == '--changed':
            # An optional base: the next argument if it does not start with '-'; it must name a commit (or A..B).
            nxt = inline or (argv[i + 1] if i + 1 < len(argv) and not argv[i + 1].startswith('-') else None)
            if nxt is not None and not inline:
                i += 1
            if nxt is not None and not is_rev(nxt):
                bad('run_gl_parts.py: --changed %s: not a commit here' % nxt)
            opts['--changed'] = nxt or ''
        elif kind is None:
            (opts.__setitem__(name, True) if name in OWN else suite.append(name))
        else:
            value = inline if eq else (argv[i + 1] if i + 1 < len(argv) else None)
            if not eq:
                i += 1
            if value is None or (not eq and value.startswith('--')):
                bad('run_gl_parts.py: %s needs a value' % name)
            if kind is int:
                try:
                    value = int(value)
                except ValueError:
                    bad('run_gl_parts.py: %s takes a whole number, not %s' % (name, value))
                if value < (0 if name == '--svg-refs-check' else 1):
                    bad('run_gl_parts.py: %s must be at least %d' % (name, 0 if name == '--svg-refs-check' else 1))
            (opts.__setitem__(name, value) if name in OWN else suite.extend([name, value]))
        i += 1
    picks = [k for k in ('--parts', '--changed', '--smoke') if k in opts]
    if len(picks) > 1:
        bad('run_gl_parts.py: %s: one of them at a time' % ' and '.join(picks))
    if '--times' in opts and ('--changed' in opts or '--smoke' in opts):
        bad('run_gl_parts.py: --times writes measured times back: only from a full run, not with --changed or --smoke')
    if '--parts' in opts:
        unknown = [p for p in opts['--parts'].split(',') if p not in known_parts()]
        if unknown:
            bad('run_gl_parts.py: unknown part(s) %s (--list prints the default parts)' % ', '.join(unknown))
    return opts, suite


def main():
    opts, args = parse(sys.argv[1:])
    jobs = opts.get('--jobs', 4)
    times_file = Path(opts.get('--times', str(TIMES)))
    write_times = '--times' in opts
    shards = opts.get('--shards', jobs)
    with_timing, pin_parts, stop = opts.get('--with-timing', False), opts.get('--pin', False), opts.get('--stop', False)
    if not stop and '--no-stop' not in args:
        args.append('--no-stop')
    software = opts.get('--software', False)
    if software and '--gpu' in args:
        bad('run_gl_parts.py: --software or --gpu, not both')
    refs_check = opts.get('--svg-refs-check', 0)
    part_timeout = opts.get('--timeout', 3 * 3600)
    if '--gpu' not in args and not software and gpu_present():
        args.append('--gpu')
    mode = 'gpu' if '--gpu' in args else 'software'
    print('mode %s (%s)' % (mode, 'asked' if software or '--gpu' in sys.argv else 'a GPU found: --software for SwiftShader' if mode == 'gpu' else 'no GPU found'), flush=True)
    # The pieces of marks and names pay their own browser starts and page loads: used when there are slots for them.
    default = PARTS if jobs >= 6 else [p for p in PARTS if not p.startswith(('marks-', 'names-'))] + [p for p in ('marks', 'names') if p in PIECES and set(PIECES[p]) & set(PARTS)]
    listing, smoke = opts.get('--list', False), opts.get('--smoke', False)
    EQ_SITE[0] = opts.get('--eq-site')
    requested = opts.get('--parts')
    if '--changed' in opts:
        chosen = changed_parts(opts['--changed'] or None, jobs, with_timing)
        if not chosen:
            print('nothing to run: no browser part reads the files changed', flush=True)
            sys.exit(0)
        requested = ','.join(chosen)
        with_timing = False  # the timing parts selected are in the list (alone at the end), not all of them
    elif smoke:
        print('smoke: %s (not a gate: the full run is)' % ', '.join(SMOKE_PARTS), flush=True)
        requested = ','.join(SMOKE_PARTS)
    parts = expand((requested or ','.join(default)).split(','), jobs >= 6)
    if listing:
        print('--parts ' + ','.join(parts), flush=True)
        sys.exit(0)
    if smoke:
        args.append('--smoke')
    timing = [p for p in parts if p in TIMING_PARTS] + ([p for p in TIMING_PARTS if p not in parts] if with_timing else [])
    parts = [p for p in parts if p not in TIMING_PARTS]
    try:
        known = json.loads(times_file.read_text())
    except (OSError, ValueError):
        known = {}
    measured = known.get(mode, {})
    # A folder of this run's own (two runs never share a part's folder or Chrome profile): under --tmp DIR, else $TMPDIR
    # where it is set, else atlas/tmp (on disk: the system's temp folder may be memory). Chrome refuses a socket path
    # over 107 characters, which it makes under a part's folder: a root too deep for that gives way to the system's
    # temp folder, said. Each part's temp folder goes at the end; the logs stay (in the run's folder, or in --logs DIR).
    tmp_root = Path(opts.get('--tmp') or os.environ.get('TMPDIR') or str(HERE.parent / 'tmp'))
    if len(str(tmp_root.resolve())) > 50:
        print('run folder: %s is too deep for Chrome\'s socket path; the system\'s temp folder instead' % tmp_root, flush=True)
        tmp_root = Path(tempfile.gettempdir())
    tmp_root.mkdir(parents=True, exist_ok=True)
    base = Path(tempfile.mkdtemp(prefix='gl', dir=tmp_root))
    logs = Path(opts.get('--logs', str(base / 'logs')))
    logs.mkdir(parents=True, exist_ok=True)
    print('logs in %s' % logs, flush=True)

    # Equivalence sequences: shards (one process each) of balanced --only lists.
    jobs_list = []
    for scope in ('equivalence-links', 'equivalence-disk', 'equivalence-gl'):
        seqs = [p.split(':', 1)[1] for p in parts if p.startswith(scope + ':')]
        if not seqs:
            continue
        parts = [p for p in parts if not p.startswith(scope + ':')]
        eq_times = known.get('equivalence ' + mode, {})
        weight = lambda s: eq_times.get(s, EQUIVALENCE_DISK.get(s, 10) * 3.)
        for group in (shard(seqs, weight, shards) if len(seqs) > 1 else [seqs]):
            jobs_list.append(('%s:%s' % (scope, ','.join(group)), sum(weight(s) for s in group)))
    order = {p: i for i, p in enumerate(PARTS + PARTS_LINKS + PARTS_DISK + OTHER_PARTS)}
    jobs_list += [(p, measured.get(p, math.inf)) for p in parts]
    # Longest first; unknown parts (inf) first, in the built-in order.
    jobs_list.sort(key=lambda j: (-j[1], order.get(j[0], -1)))

    # An equivalence shard has references to check only when it may play some back (its own rule: auto or use).
    played = refs_check and ('--svg-refs' not in args or args[args.index('--svg-refs') + 1] in ('auto', 'use'))
    # --svg-refs-check N: N GL suite parts (not the timing parts, always live) check their played-back references.
    suite = [j[0] for j in jobs_list if not j[0].startswith('equivalence-') and j[0] not in OTHER_PARTS]
    checked = set(random.sample(suite, min(refs_check, len(suite)))) if refs_check and ('--svg-refs' not in args or args[args.index('--svg-refs') + 1] != 'off') else set()
    if checked:
        print('svg-refs check in: ' + ', '.join(sorted(checked)), flush=True)
    cores = sorted(os.sched_getaffinity(0))
    pinning = mode == 'software' and pin_parts and jobs > 1 and len(cores) >= jobs
    slots = [cores[i * len(cores) // jobs:(i + 1) * len(cores) // jobs] for i in range(jobs)] if pinning else None
    free = list(range(jobs))
    waiting, running, done, started, count = [j[0] for j in jobs_list], {}, {}, time.time(), [0]
    serial = list(timing)
    eq_rerun = []

    def start(part, slot):
        count[0] += 1
        # A short folder (p1, p2, ...): Chrome refuses a singleton socket path over 107 characters, and a GPU
        # Chrome's lies under TMPDIR, so a folder named after a long part (equivalence-links:coarse-focus-selected)
        # under a run's own temp folder made it too long.
        tmp = base / ('p%d' % count[0])
        tmp.mkdir(parents=True, exist_ok=True)
        name = part.replace(':', '-').replace(',', '+') if ',' not in part else 'equivalence-shard%d' % count[0]
        log = open(logs / ('gl-%s.log' % name), 'w')
        report = tmp / 'report.json' if part.startswith('equivalence-') else None
        mask = slots[slot] if slots and slot is not None else None
        own = list(args)
        if '--shots' in own:  # each part's pictures in a folder of their own
            own[own.index('--shots') + 1] = str(Path(own[own.index('--shots') + 1]) / name)
        cmd = command(part, own, report) + (['--svg-refs-check', '1'] if part in checked or (played and part.startswith('equivalence-')) else [])
        proc = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, 'TMPDIR': str(tmp)}, start_new_session=True,
                                preexec_fn=(lambda: os.sched_setaffinity(0, mask)) if mask else None)
        running[part] = {'proc': proc, 'log': log, 'path': logs / ('gl-%s.log' % name), 't0': time.time(), 'slot': slot, 'report': report}

    def finish(part, r):
        r['log'].close()
        text = r['path'].read_text(errors='replace')
        wall = round(time.time() - r['t0'])
        if part in OTHER_PARTS:
            rc = r['proc'].returncode
            done[part] = {'rc': rc, 'pass': int(rc == 0), 'fail': int(rc != 0), 'wall': wall}
            print(part, json.dumps(done[part]), flush=True)
            return
        if not part.startswith('equivalence-'):
            rc, passes, fails = r['proc'].returncode, len(re.findall(r'^PASS ', text, re.M)), len(re.findall(r'^FAIL ', text, re.M))
            # A part that ended badly or checked nothing (a crash before its first check) is failed whatever it printed.
            if rc != 0 or not passes:
                rc, fails = rc or 3, max(fails, 1)
            done[part] = {'rc': rc, 'pass': passes, 'fail': fails, 'wall': wall, **({'timeout': True} if r.get('timedout') else {})}
            found = re.search(r'^timing (.*)$', text, re.M)
            if found:
                try:
                    done[part]['timing'] = json.loads(found.group(1))['parts'].get(part)
                except (ValueError, KeyError, AttributeError):
                    pass
            print(part, json.dumps(done[part]), flush=True)
            return
        scope, seqs = part.split(':', 1)
        try:
            rep = json.loads(r['report'].read_text()) if r['report'] else {}
        except (OSError, ValueError):
            rep = {}
        entries = {e['sequence']: e for e in rep.get('sequences', [])}
        for s in seqs.split(','):
            e = entries.get(s)
            if e is None:
                if ',' in seqs:
                    eq_rerun.append(scope + ':' + s)  # not run (the shard stopped at an error): again, alone
                    continue
                done[part] = {'rc': r['proc'].returncode or 3, 'pass': 0, 'fail': 1, 'wall': wall, 'error': rep.get('error') or 'no report'}
                print(part, json.dumps(done[part]), flush=True)
                continue
            steps, reseeded = e.get('steps', 0), e.get('reseeded', 0)
            ok = bool(e.get('ok')) and not (steps and reseeded > .1 * steps)
            done[scope + ':' + s] = {'rc': 0 if ok else 1, 'pass': int(ok), 'fail': int(not ok), 'wall': e.get('seconds'), 'steps': steps, 'reseeded': reseeded,
                                     **({'error': e.get('error') or (e.get('problems') or [])[:3] or 're-placed names over 10%'} if not ok else {})}
            print(scope + ':' + s, json.dumps(done[scope + ':' + s]), flush=True)
        if ',' in seqs:
            print('shard %s %s' % (seqs, json.dumps({'rc': r['proc'].returncode, 'wall': wall})), flush=True)

    def stop_part(r):
        """A part's process group (its browser with it): terminated, then killed."""
        for sig, wait in ((signal.SIGTERM, 10), (signal.SIGKILL, 5)):
            try:
                os.killpg(r['proc'].pid, sig)
            except (ProcessLookupError, PermissionError):
                return
            try:
                r['proc'].wait(wait)
                return
            except subprocess.TimeoutExpired:
                continue

    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    try:
        run_loop(locals())
    finally:
        for r in running.values():
            stop_part(r)
            try:
                r['log'].close()
            except OSError:
                pass
        for folder in base.glob('p*'):
            shutil.rmtree(folder, ignore_errors=True)
        if not any(base.iterdir()):
            base.rmdir()
    total = {'parts': len(done), 'pass': sum(d['pass'] for d in done.values()), 'fail': sum(d['fail'] for d in done.values()),
             'wall': round(time.time() - started), 'jobs': jobs, 'pinned': bool(pinning)}
    print('all', json.dumps(total), flush=True)
    ok = all(d['rc'] == 0 for d in done.values()) and bool(done)
    if write_times and ok:
        for p, d in done.items():
            if not isinstance(d.get('wall'), (int, float)) or ',' in p:
                continue
            if p.startswith('equivalence-'):
                known.setdefault('equivalence ' + mode, {})[p.split(':', 1)[1]] = d['wall']
            else:
                known.setdefault(mode, {})[p] = d['wall']
        times_file.write_text(json.dumps(known, indent=1, sort_keys=True) + '\n')
    elif write_times:
        print('times not written: not every part passed', flush=True)
    sys.exit(0 if ok else 1)


def run_loop(v):
    """main()'s loop over the parts (its names in v): start, time limit, finish."""
    waiting, running, serial, eq_rerun, free, slots = v['waiting'], v['running'], v['serial'], v['eq_rerun'], v['free'], v['slots']
    count, jobs, started, start, finish, stop_part, part_timeout = v['count'], v['jobs'], v['started'], v['start'], v['finish'], v['stop_part'], v['part_timeout']
    while waiting or running or serial or eq_rerun:
        if not waiting and eq_rerun:
            waiting += eq_rerun; eq_rerun.clear()
        while waiting and free:
            if count[0] < jobs:  # the first starts STAGGER s apart
                time.sleep(max(0., started + STAGGER * count[0] - time.time()))
            start(waiting.pop(0), free.pop(0))
        if not waiting and not running and not eq_rerun and serial:
            # The timing parts: alone, one at a time, on every core this runner has (no slot, no pinning).
            start(serial.pop(0), None)
        for part, r in list(running.items()):
            if r['proc'].poll() is None and time.time() - r['t0'] > part_timeout:
                print('%s: over its time limit (%d s): stopped' % (part, part_timeout), flush=True)
                r['timedout'] = True
                stop_part(r)
            if r['proc'].poll() is not None:
                try:
                    finish(part, r)
                except Exception as error:  # noqa: BLE001 - a part's log that cannot be read is that part's failure
                    v['done'][part] = {'rc': 3, 'pass': 0, 'fail': 1, 'wall': round(time.time() - r['t0']), 'error': '%s: %s' % (type(error).__name__, error)}
                    print(part, json.dumps(v['done'][part]), flush=True)
                del running[part]
                if r['slot'] is not None:
                    free.append(r['slot'])
                if slots and not waiting and not eq_rerun and running:
                    # Nothing waiting: the free slots' cores go to the parts still running.
                    spare = [c for i in free for c in slots[i]]
                    for i, (p, q) in enumerate(sorted(running.items())):
                        if q['slot'] is not None:
                            pin(q['proc'].pid, slots[q['slot']] + spare[i::len(running)])
        time.sleep(1)


if __name__ == '__main__':
    main()
