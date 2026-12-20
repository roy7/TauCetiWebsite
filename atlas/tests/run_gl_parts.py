#!/usr/bin/env python3
"""The GL suite (validate_gl_browser.py) with its parts side by side, for a machine to oneself.

  run_gl_parts.py [--jobs N] [--logs DIR] [--parts a,b,... | --changed [BASE] | --smoke] [--list] [--with-timing]
                  [--times FILE] [--shards N] [--pin] [--stop] [--software | --gpu] [--svg-refs MODE]
                  [--svg-refs-check N] [SUITE ARGS...]

Everyday runs. NEITHER IS A GATE: the full run (every part, the link and disk parts and equivalence-links included)
stays the gate before a commit goes out.
  --changed [BASE]  the parts the files changed against BASE touch (select_gl_parts.py, the map gl_parts_map.json;
                    default BASE: the merge-base with the tracked branch, else HEAD~1; A..B for two commits): prints
                    what was selected and why. A file not in the map, or a shared file, selects everything (every
                    part and every equivalence-links sequence). Needs git (run it where the worktree
                    is; --list prints the selection as --parts and exits, for a run elsewhere).
  --smoke           a fixed short set touching every layer once (SMOKE_PARTS: each GL suite part stops after its
                    first camera, validate_gl_browser.py --smoke; one equivalence sequence). Plays recorded SVG
                    references and never records them (a part with none runs its SVG pages live). The
                    equivalence sequence needs the site: the page URL in SUITE ARGS, or --eq-site DIR (the folder
                    that holds atlas/index.html) to keep the GL parts on their default page and its references.

Runs `validate_gl_browser.py --only PART SUITE ARGS` for each part, at most N at once (default 4), longest first by
the measured times in FILE (--times, default gl_part_times.json beside this file; parts not in it first, then the
built-in order); each part has its own browser and temp folder (TMPDIR/pN, N its place in the run: short, for
Chrome's socket path) and writes its log to DIR/gl-PART.log (default the temp folder). The parts share nothing but the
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
         'highlight', 'fallback', 'session', 'shapes']
# The parts of links, the link card and open pull requests' stars: --parts link-parts.
PARTS_LINKS = ['links', 'live', 'card', 'picking-links', 'stops-links', 'fboidentity', 'picking-live', 'linkmeasure', 'liveclock']  # longest first (software, 2026-12-16)
# The Mathlib disk's parts: --parts disk-parts.
PARTS_DISK = ['disk', 'disk-pointer']
# Other browser checks run as parts of their own: sticky (validate_gl_sticky_browser.py SITE [--chrome GL_CHROME with
# --gpu]: GL's sticky focus option, on and off against SVG; passes when its exit status is 0). In the full run.
OTHER_PARTS = ['sticky']
# Timing checks: run alone, one at a time (--with-timing, --parts timing).
TIMING_PARTS = ['hovercost', 'namestiming', 'livetiming']
ALIASES = {'link-parts': PARTS_LINKS, 'disk-parts': PARTS_DISK, 'timing': TIMING_PARTS}
PIECES = {'marks': ['marks-core', 'marks-deep', 'marks-variants'], 'names': ['names-place', 'names-more', 'names-atlas']}
HERE = Path(__file__).resolve().parent
TIMES = HERE / 'gl_part_times.json'
# The sequences of the checker's scope picking (validate_equivalence_browser.py, PICKING_LEAST).
EQUIVALENCE = ['overview', 'names', 'stars', 'focus', 'selected', 'tauceti', 'camera', 'coarse-focus-selected', 'same-frame',
               'hover-travel', 'touch-hits', 'pinch', 'click-across', 'focus-press', 'keys', 'tooltips', 'tooltips-phone']
# The sequences of scope links and their steps (LINKS_LEAST): the shards' weights when no seconds are known.
EQUIVALENCE_LINKS = {'overview': 17, 'names': 22, 'stars': 11, 'focus': 14, 'selected': 18, 'tauceti': 10, 'camera': 10, 'phone': 4, 'coarse-focus-selected': 13,
                     'same-frame': 7, 'hover-travel': 32, 'touch-hits': 49, 'pinch': 4, 'click-across': 36, 'focus-press': 12, 'keys': 13, 'tooltips': 11,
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
            *(['--svg-refs', args[args.index('--svg-refs') + 1]] if '--svg-refs' in args else []),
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
    got, _ = select_gl_parts.select(base, all_seqs=list(EQUIVALENCE_LINKS), out=lambda t: print(t, flush=True))
    if got == select_gl_parts.EVERYTHING:
        got = PARTS + PARTS_LINKS + PARTS_DISK + OTHER_PARTS + ['equivalence-links']
        print('selected: everything (every part, sticky, equivalence-links)', flush=True)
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


def main():
    args = sys.argv[1:]
    take = lambda flag, default: (args.pop(args.index(flag) + 1), args.remove(flag))[0] if flag in args else default
    flag = lambda name: (args.remove(name), True)[1] if name in args else False
    jobs = int(take('--jobs', 4))
    times_file = Path(take('--times', str(TIMES)))
    write_times = '--times' in sys.argv
    shards = int(take('--shards', jobs))
    with_timing, pin_parts, stop = flag('--with-timing'), flag('--pin'), flag('--stop')
    if not stop and '--no-stop' not in args:
        args.append('--no-stop')
    software = flag('--software')
    refs_check = int(take('--svg-refs-check', 0))
    if '--gpu' not in args and not software and gpu_present():
        args.append('--gpu')
    mode = 'gpu' if '--gpu' in args else 'software'
    print('mode %s (%s)' % (mode, 'asked' if software or '--gpu' in sys.argv else 'a GPU found: --software for SwiftShader' if mode == 'gpu' else 'no GPU found'), flush=True)
    # The pieces of marks and names pay their own browser starts and page loads: used when there are slots for them.
    default = PARTS if jobs >= 6 else [p for p in PARTS if not p.startswith(('marks-', 'names-'))] + ['marks', 'names']
    listing, smoke = flag('--list'), flag('--smoke')
    EQ_SITE[0] = take('--eq-site', None)
    if '--changed' in args:
        i = args.index('--changed'); args.pop(i)
        base = args.pop(i) if i < len(args) and not args[i].startswith('--') and is_rev(args[i]) else None
        chosen = changed_parts(base, jobs, with_timing)
        if not chosen:
            print('nothing to run: no browser part reads the files changed', flush=True)
            sys.exit(0)
        args += ['--parts', ','.join(chosen)]
        with_timing = False  # the timing parts selected are in the list (alone at the end), not all of them
    elif smoke:
        print('smoke: %s (not a gate: the full run is)' % ', '.join(SMOKE_PARTS), flush=True)
        args += ['--parts', ','.join(SMOKE_PARTS)]
    parts = expand(take('--parts', ','.join(default)).split(','), jobs >= 6)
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
    base = Path(tempfile.gettempdir())
    logs = Path(take('--logs', str(base)))
    logs.mkdir(parents=True, exist_ok=True)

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
        cmd = command(part, args, report) + (['--svg-refs-check', '1'] if part in checked or (refs_check and part.startswith('equivalence-')) else [])
        proc = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, 'TMPDIR': str(tmp)},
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
            done[part] = {'rc': r['proc'].returncode, 'pass': len(re.findall(r'^PASS ', text, re.M)),
                          'fail': len(re.findall(r'^FAIL ', text, re.M)), 'wall': wall}
            found = re.search(r'^timing (.*)$', text, re.M)
            if found:
                done[part]['timing'] = json.loads(found.group(1))['parts'].get(part)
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
            if r['proc'].poll() is not None:
                finish(part, r)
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
    total = {'parts': len(done), 'pass': sum(d['pass'] for d in done.values()), 'fail': sum(d['fail'] for d in done.values()),
             'wall': round(time.time() - started), 'jobs': jobs, 'pinned': bool(pinning)}
    print('all', json.dumps(total), flush=True)
    if write_times:
        for p, d in done.items():
            if not isinstance(d.get('wall'), (int, float)) or ',' in p:
                continue
            if p.startswith('equivalence-'):
                known.setdefault('equivalence ' + mode, {})[p.split(':', 1)[1]] = d['wall']
            elif d['rc'] == 0 or d['pass']:
                known.setdefault(mode, {})[p] = d['wall']
        times_file.write_text(json.dumps(known, indent=1, sort_keys=True) + '\n')
    sys.exit(0 if all(d['rc'] == 0 for d in done.values()) and done else 1)


if __name__ == '__main__':
    main()
