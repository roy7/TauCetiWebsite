#!/usr/bin/env python3
"""The GL suite (validate_gl_browser.py) with its parts side by side, for a machine to oneself.

  run_gl_parts.py [--jobs N] [--logs DIR] [--parts a,b,...] [SUITE ARGS...]

Runs `validate_gl_browser.py --only PART SUITE ARGS` for each part, at most N at once (default 4), longest first; each
part has its own browser and temp folder (TMPDIR/gl-part-PART) and writes its log to DIR/gl-PART.log (default the
temp folder). The parts share nothing but the built page they read and the failure folder (one folder per failure).
SUITE ARGS go to every part: the page URL, --no-stop, --gpu, --chrome PATH, --shots DIR. Prints each part's checks,
failures and wall time, the whole wall time and the slowest parts' timing (numbers['timing']); exits 1 if any part
failed or did not finish.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# Longest first (software, 2026-12-10, 16 processes on 72 cores: marks 1428 s, screenshots 1089, clouds 1006, pixels
# 539, camera 285, export 284, fallback 134, session 104, shapes 12).
PARTS = ['names', 'namepix', 'picking', 'highlight', 'stops', 'marks', 'screenshots', 'clouds', 'pixels', 'camera', 'export', 'fallback', 'session', 'shapes']
HERE = Path(__file__).resolve().parent


def main():
    args = sys.argv[1:]
    take = lambda flag, default: (args.pop(args.index(flag) + 1), args.remove(flag))[0] if flag in args else default
    jobs = int(take('--jobs', 4))
    parts = take('--parts', ','.join(PARTS)).split(',')
    base = Path(tempfile.gettempdir())
    logs = Path(take('--logs', str(base)))
    logs.mkdir(parents=True, exist_ok=True)
    waiting, running, done = list(parts), {}, {}
    started = time.time()
    while waiting or running:
        while waiting and len(running) < jobs:
            part = waiting.pop(0)
            tmp = base / ('gl-part-' + part)
            tmp.mkdir(parents=True, exist_ok=True)
            log = open(logs / ('gl-%s.log' % part), 'w')
            proc = subprocess.Popen([sys.executable, str(HERE / 'validate_gl_browser.py'), '--only', part, *args],
                                    stdout=log, stderr=subprocess.STDOUT, env={**os.environ, 'TMPDIR': str(tmp)})
            running[part] = (proc, log, time.time())
        for part, (proc, log, t0) in list(running.items()):
            if proc.poll() is not None:
                log.close()
                text = (logs / ('gl-%s.log' % part)).read_text(errors='replace')
                done[part] = {'rc': proc.returncode, 'pass': len(re.findall(r'^PASS ', text, re.M)),
                              'fail': len(re.findall(r'^FAIL ', text, re.M)), 'wall': round(time.time() - t0)}
                found = re.search(r'^timing (.*)$', text, re.M)
                if found:
                    done[part]['timing'] = json.loads(found.group(1))['parts'].get(part)
                print(part, json.dumps(done[part]), flush=True)
                del running[part]
        time.sleep(1)
    total = {'parts': len(done), 'pass': sum(d['pass'] for d in done.values()), 'fail': sum(d['fail'] for d in done.values()),
             'wall': round(time.time() - started), 'jobs': jobs}
    print('all', json.dumps(total), flush=True)
    sys.exit(0 if all(d['rc'] == 0 for d in done.values()) and len(done) == len(parts) else 1)


if __name__ == '__main__':
    main()
