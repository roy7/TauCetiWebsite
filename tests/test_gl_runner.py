"""The GL test runner's argument handling and part selection (atlas/tests/run_gl_parts.py, select_gl_parts.py),
without a browser."""
import contextlib
import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'atlas' / 'tests'))
import run_gl_parts  # noqa: E402
import select_gl_parts  # noqa: E402


def refused(argv):
    """The exit status parse() gives argv, its stderr muted (None if it returns)."""
    try:
        with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
            run_gl_parts.parse(argv)
    except SystemExit as stop:
        return stop.code
    return None


class Arguments(unittest.TestCase):
    def test_unknown_flags_and_values_are_refused(self):
        for argv in (['--bogus'], ['--jobs', '0'], ['--jobs', '-2'], ['--jobs'], ['--jobs', 'x'], ['--timeout', '0'],
                     ['--parts', 'nope'], ['--parts', 'clouds,nope'], ['--smoke', '--parts', 'clouds'],
                     ['--times', 'f.json', '--smoke'], ['--changed', 'no-such-commit-here']):
            self.assertEqual(refused(argv), 2, argv)

    def test_help_prints_the_docstring(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            with self.assertRaises(SystemExit) as stop:
                run_gl_parts.parse(['--help'])
        self.assertEqual(stop.exception.code, 0)
        self.assertIn('run_gl_parts.py', out.getvalue())

    def test_known_flags_both_forms_and_suite_arguments_pass(self):
        opts, suite = run_gl_parts.parse(['--jobs=3', '--shards', '2', '--parts', 'clouds,pixels', '--gpu', '--chrome', '/x/chrome', 'file:///p/index.html'])
        self.assertEqual((opts['--jobs'], opts['--shards'], opts['--parts']), (3, 2, 'clouds,pixels'))
        self.assertEqual(suite, ['--gpu', '--chrome', '/x/chrome', 'file:///p/index.html'])

    def test_every_listed_part_is_known(self):
        known = run_gl_parts.known_parts()
        for p in run_gl_parts.PARTS + run_gl_parts.SMOKE_PARTS + list(run_gl_parts.PIECES):
            self.assertIn(p, known)


class Selection(unittest.TestCase):
    def test_groups_expand_to_their_parts(self):
        the_map = {'groups': {'g': ['a', 'h'], 'h': ['b']}}
        self.assertEqual(select_gl_parts.expand(['g', 'c'], the_map, []), ['a', 'b', 'c'])

    def test_the_default_base_is_not_the_branch_itself(self):
        base, why = select_gl_parts.default_base()
        self.assertTrue(base)
        self.assertNotIn('@{u}', why)


if __name__ == '__main__':
    unittest.main()
