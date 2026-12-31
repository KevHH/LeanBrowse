#!/usr/bin/env python3
"""Check that LeanBrowse itself is intact. For people changing LeanBrowse; not needed to use it.

    python tools/check.py [--browser chromium|webkit|firefox] [--url http://localhost:8000/] [--shots FOLDER]
                          [--samples FOLDER …] [--list]

It opens the real pages in a hidden browser. The projects it makes lie in a temporary folder whose name holds a
space, a quote, # and %, so that a tool that mishandles such a path fails here. The checks are in tools/checks/, a
file for each subject, and run in about this order: same_reading.py's checks of the limits on reading and of labels
with a colon come after editing.py. The parts marked * run in Chromium only: Firefox and WebKit pass over them
without a line. The tools do not depend on the browser, and most page subjects are checked once.

    licences.py        the licence files
    documents.py       README.md, CONTRIBUTING.md and docs/*.md: no paragraph longer than 450 characters, but those
                       it names; they send users to the release download; the first mention of LeanArchitect in
                       each document, guide section and page links to it;
                       For your agent repeats only what Getting started says of the setup
    unit_tests.py      the unit tests in tools/tests.html: the reader, the graph rules, the layout, the settings,
                       the text, the editor and security; and that tools/cache.py reads the settings as the page does
    hostile.py         a project with markup in every field the page shows, opened as a folder and as a cached
                       copy, with the lines about Safari and Lake's traces and the list of library names; * the
                       tour through tools/serve.py, and how the tools read links, pipes, junctions, settings and
                       limits; and copies of folders that another page wrote into the browser's storage
    kept.py            the copies of opened folders that the browser keeps: they stay after a reload, and a button
                       removes them; with several tabs, and with no storage
    same_reading.py    * a cached copy and an opened folder give the same project, which projects tools/cache.py
                       refuses, and the site of one project that tools/website.py makes; in every browser,
                       the limits on what the page reads from a folder, and a compiled blueprint whose files are
                       named after labels with a colon (* also as a cached copy)
  * demo_site.py       LeanBrowse's own demo website (tools/demo_website.py): the demo's projects, and the
                       website around them with docs.html; and the pins of the workflows in .github/ and of
                       tools/requirements-dev.txt. The downloads of a release leave out tools/demo_website.py, and
                       then these checks are skipped, with a line that says so
  * editing.py         tools/serve.py: what it serves, what it refuses and what it writes, several folders at once,
                       a page that follows changed files, and editing a project through the page
    download.py        the download that tools/release.py packages, opened from disk: the files it holds, its
                       links to the documents, which lead to docs.html, the search and the logo of docs.html, and
                       the icon of the tab, also through its tools/serve.py;
                       * tools/release.py itself. A download has neither tools/release.py nor tools/docs_html.py,
                       and then these checks are skipped, with a line
    page.py            a chosen result on the map, links drawn straight, a title on two lines, long notes in the
                       details panel, the Lean source in a large window, a phone-sized window, the project menu,
                       the logo, a link to the LeanBrowse website, the icon of the tab (also through tools/serve.py),
                       the note under “Open a folder…”, the message
                       while the browser lists a folder's files and those while a project opens, the scripts
                       fetched together, the warning about arrows from the text, which
                       opens without moving the buttons beside it, the online index; * most other
                       subjects, such as folders opened one after another, with progress.py (progress, the start
                       panel and the details panel, the rings of neighbours on the map, long lists and the search,
                       axioms and names with maths, in small projects)
    large_project.py   a walk through a large project: the map, the search, Focus, “Path to…” and Read; from page.py
                       for those of your own cached projects that have a main result to walk to, and from
                       samples.py for --samples
    samples.py         --samples: the checks for large projects on those project folders, and what the reader
                       finds in each, with the git commit it was measured on. They are read straight from disk
                       (for example the public LeanArchitect projects beside LeanBrowse), not copied into it.

To add a check, call check(ok, 'what must hold') in the file of its subject; common.py has what they share.

Needs Python 3.10 or newer, as Playwright for Python does (see tools/requirements-dev.txt). The tools it checks
run on Python 3.9 too.
"""
import argparse
import os
import pathlib
import sys
import tempfile

TOOLS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, TOOLS)

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sys.exit('Playwright for Python is not installed in this Python (%s).\n'
             'Install it with:\n'
             '    python -m pip install -r tools/requirements-dev.txt\n'
             '    python -m playwright install chromium\n'
             'CONTRIBUTING.md, “Set up”, shows how to do this in an environment of its own.'
             % sys.executable)

from checks.common import DISK_URL, failures  # noqa: E402
from checks.documents import document_checks  # noqa: E402
from checks.editing import editing_checks  # noqa: E402
from checks.hostile import hostile_checks  # noqa: E402
from checks.kept import kept_checks  # noqa: E402
from checks.licences import licence_files  # noqa: E402
from checks.page import page_checks  # noqa: E402
from checks.same_reading import colon_labels_read, copies_equal_folders, limits_stop_reading  # noqa: E402
from checks.samples import sample_checks  # noqa: E402
from checks.unit_tests import unit_tests  # noqa: E402


def read_options():
    options = argparse.ArgumentParser(
        description='Check that LeanBrowse itself is intact: the licence files, the unit tests, the tools in '
                    'tools/, and a scripted walk through the page.')
    options.add_argument(
        '--browser', choices=['chromium', 'webkit', 'firefox'], default='chromium',
        help="webkit is Safari's engine; use it with --url, because it blocks the maths fonts of a page opened "
             'from disk')
    options.add_argument(
        '--url', help='test a served copy, e.g. http://localhost:8000/ ; left out, the pages are opened from disk')
    options.add_argument('--shots', metavar='FOLDER', help='folder to save screenshots in')
    options.add_argument(
        '--samples', nargs='+', metavar='FOLDER', default=[],
        help='also check these project folders, read straight from disk, e.g. ../PrimeNumberTheoremAnd; '
             'nothing is copied into LeanBrowse')
    options.add_argument(
        '--list', action='store_true',
        help='with --samples: list each link the reader misses or adds, and each label it does not match, where '
             'a project has its own exported graph')
    return options.parse_args()


def run_checks(browser, options):
    url, tests_url = DISK_URL, pathlib.Path(TOOLS, 'tests.html').as_uri()
    if options.url:
        url, tests_url = options.url, options.url.rstrip('/') + '/tools/tests.html'
    licence_files()
    document_checks()
    unit_tests(browser, tests_url)
    hostile_checks(browser, url)             # first among the page checks: a project's files can come from anyone
    kept_checks(browser, url)
    if options.browser == 'chromium':
        copies_equal_folders(browser, url)
        if os.path.exists(os.path.join(TOOLS, 'demo_website.py')):
            from checks.demo_site import demo_site_checks       # here: it needs the demo's files
            demo_site_checks(browser)
        else:
            print('(this copy of LeanBrowse has no tools/demo_website.py: the checks of the demo website were '
                  'skipped)')
        editing_checks(browser)
    limits_stop_reading(browser, url)        # every browser: each opens folders through the file input
    colon_labels_read(browser, url)
    if all(os.path.exists(os.path.join(TOOLS, name)) for name in ('release.py', 'docs_html.py')):
        from checks.download import download_checks         # here: it needs tools/release.py
        download_checks(browser)                            # every browser, from disk, also with --url; its
                                                            # checks of tools/release.py itself: Chromium
    else:
        print('(this copy of LeanBrowse has no tools/release.py or tools/docs_html.py: the checks of the download '
              'were skipped)')
    page_checks(browser, url, options.shots)
    sample_checks(browser, url, options.samples, options.shots, options.list)


HARD_NAME = "it's #1 100% (é) & $x [y] "          # valid in a folder's name on Linux, macOS and Windows


def main():
    options = read_options()
    if options.shots:
        os.makedirs(options.shots, exist_ok=True)
    with sync_playwright() as playwright:
        try:
            browser = getattr(playwright, options.browser).launch()
        except Exception as e:
            sys.exit('Could not start %s: %s\n'
                     'If the browser is missing, install it with:\n'
                     '    python -m playwright install %s'
                     % (options.browser, str(e).splitlines()[0], options.browser))
        # The checks make their projects in temporary folders, here inside one whose name holds what a path may hold:
        # a tool that mishandles a space, a quote, # or % in a path fails here, not on someone's computer
        with tempfile.TemporaryDirectory(prefix=HARD_NAME) as hard:
            tempfile.tempdir = hard
            try:
                run_checks(browser, options)
            finally:
                tempfile.tempdir = None
        browser.close()
    print('\n%d check(s) failed' % len(failures) if failures else '\nall checks passed')
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
