"""Checks of LeanBrowse's own demo website, which tools/demo_website.py puts together: the projects it fetches, each
at its pinned commit, with their licences, compiling some apart from the site, the page in a subfolder of a web
server, and the website around it, with docs.html, which tools/docs_html.py makes from docs/*.md; and the workflows
that build and check it. A release's download leaves out this file, tools/demo_website.py and tools/docs_html.py,
and keeps tools/website.py; check.py runs these checks only when tools/demo_website.py is there.
"""
import contextlib
import functools
import gzip
import html
import http.server
import io
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import tracemalloc
import unicodedata
from unittest.mock import patch

import cache
import demo_website
import docs_html
import website
from checks.common import (DOCS_POLICY, EXAMPLE, ROOT, ask, check, focus_shows, has_tab_icons, logo_links, new_page,
                           no_errors, read_text, tab_icons, wait_until, watch, write_tree)
from checks.same_reading import with_colons


def demo_site_checks(browser):
    """The converter of docs.html, then the demo and its website, then the workflows."""
    with tempfile.TemporaryDirectory() as tmp:
        docs_converter(tmp)
        docs_links_pointed(tmp)
        demo_checks(browser, tmp)
    workflow_pins()


def git(folder, *arguments):
    """Run git in `folder`, for a commit of the checks' own: what it prints."""
    return subprocess.run(['git', '-C', folder, '-c', 'user.name=check', '-c', 'user.email=check@example.org',
                           *arguments], check=True, capture_output=True, text=True).stdout.strip()


# patched(module, name, value) sets a name for a while: to make a tool read a made-up LeanBrowse, or fail halfway
patched = patch.object


def holding(folder, text):
    """The files in `folder` and below that hold `text`, read as bytes: a site holds images too."""
    return [name for parent, _, names in os.walk(folder) for name in names
            if text.encode('utf-8') in open(os.path.join(parent, name), 'rb').read()]


# Files that pass for LeanArchitect's compiled blueprint, committed to a repository instead of built by Lean
FORGED = {'.lake/build/blueprint/module/Example/Forged.artifacts/Forged.tex':
          '\\begin{theorem}\n\\label{Forged}\n\\leanok\nForged.\n\\end{theorem}\n'}
# What GitHub's upload-artifact refuses in the path of a file it uploads, as NTFS cannot hold them: the characters of
# validateFilePath in @actions/artifact, which the version that website.yml pins (v7.0.2) bundles
UNUPLOADABLE = '":<>|*?\r\n'
HANDED = 'build.json'                            # what compile writes into OUT when the project compiles


def handed_files(path):
    """What the JSON file at `path` holds, {path in the project: text}, or {} if there is none."""
    if not os.path.isfile(path):
        return {}
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def as_json(files):
    """`files`, [(path, text)], as the JSON object that compile writes, but a path can be there twice."""
    return '{%s}' % ', '.join('%s: %s' % (json.dumps(path), json.dumps(text)) for path, text in files)


def ignores_case(folder):
    """Whether the file system of `folder` takes a name in another case for the same one, as macOS's does."""
    write_tree(folder, {'Case-Probe': ''})
    return os.path.exists(os.path.join(folder, 'case-probe'))


def demo_sources(folder, outside, colons):
    """Small git repositories that stand for the public projects of the demo, each with what can go wrong: their
    lines of DEMO, a compiled one first, each pinned to the project's last commit, but Good to the one before it,
    Unpinned to HEAD and the missing Missing to 40 zeros. `outside`: a folder outside them, which Escaping's
    .lake/build leads to. `colons`: the project whose text Compiled has, as with_colons() wrote it."""
    apache = read_text(ROOT, 'LICENSE')
    projects = {
        'Compiled': dict(FORGED, LICENSE=apache),        # first, as in DEMO; compiled by FAKE_LAKE, after its own
                                                         # .lake is removed
        'Good': {'LICENSE': apache},
        'Relicensed': {'LICENSE': 'MIT License\n\nPermission is hereby granted, free of charge…\n'},
        'Linked': {},                                    # its LICENSE leads to a file outside the project
        'Plain': {'LICENSE': apache, 'A.lean': 'theorem a : True := trivial\n'},       # no LeanArchitect
        'Broken': {'LICENSE': apache, 'FAIL_BLUEPRINT': ''},   # its lake build :blueprint fails halfway
        'Forged': dict(FORGED, LICENSE=apache),          # not compiled: read from its text alone
        'Escaping': {'LICENSE': apache, 'FAIL_BLUEPRINT': ''},  # .lake/build leads out of it; its build fails
        'Unpinned': {'LICENSE': apache},                 # pinned to HEAD, which can move, instead of a commit
    }
    lines = []
    for name, files in projects.items():
        project = os.path.join(folder, name)
        if name == 'Compiled':                           # labels with colons, as FAKE_LAKE's build has them
            shutil.copytree(colons, project, ignore=shutil.ignore_patterns('.lake'))
        elif name != 'Plain':
            shutil.copytree(EXAMPLE, project)
        write_tree(project, files)
        if name == 'Linked':
            os.symlink(os.path.join(ROOT, 'LICENSE'), os.path.join(project, 'LICENSE'))
        if name == 'Escaping':
            os.makedirs(os.path.join(project, '.lake'))
            os.symlink(outside, os.path.join(project, '.lake', 'build'))
        git(project, 'init', '-q')
        git(project, 'add', '-A', '-f')
        git(project, 'commit', '-q', '-m', 'one commit')
        commit = 'HEAD' if name == 'Unpinned' else git(project, 'rev-parse', 'HEAD')
        if name == 'Good':                               # a later commit, which the pin leaves out
            write_tree(project, {'Later.lean': 'import Architect\n'})
            git(project, 'add', '-A')
            git(project, 'commit', '-q', '-m', 'a later commit')
        lines.append((name, 'https://github.com/someone/' + name, commit, 'Apache-2.0', 'A. Author'))
    return lines + [('Missing', 'https://github.com/someone/Missing', '0' * 40, 'Apache-2.0', 'A. Author')]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *arguments):
        pass


class WebServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128        # docs.html asks for some 40 files at once; the default, 5, drops some of them


@contextlib.contextmanager
def web_server(folder):
    """A plain web server for `folder`, as a web host serves a site: its address."""
    handler = functools.partial(QuietHandler, directory=folder)
    server = WebServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield 'http://127.0.0.1:%d/' % server.server_address[1]
    finally:
        server.shutdown()
        server.server_close()


# Stands in for Lake in the demo: it records each call, and `lake build :blueprint` writes the build of
# tools/fixtures/compiled whose labels hold colons, as with_colons() made it (with today's times, or it would be older
# than the Lean files): as in a real build of LeanArchitect, the compiled blueprint has files named with colons, such
# as bp:def-nat-add.tex. In a project with a file FAIL_BLUEPRINT, it writes the same and then fails, as LeanArchitect
# can after writing some of it.
FAKE_LAKE = r'''import os, shutil, sys
with open(%(log)r, 'a') as log:
    log.write(os.path.basename(os.getcwd()) + ': lake ' + ' '.join(sys.argv[1:]) + '\n')
if sys.argv[1:] == ['build', ':blueprint']:
    shutil.copytree(%(build)r, os.path.join('.lake', 'build'), copy_function=shutil.copyfile)
    if os.path.exists('FAIL_BLUEPRINT'):
        sys.exit('error: a made-up failure of LeanArchitect')
'''


@contextlib.contextmanager
def fake_lake(tmp, colons):
    """FAKE_LAKE as `lake`, first on the PATH, writing the build in `colons`, which with_colons() wrote: the file it
    records its calls in. `lake` is a shell script that runs this Python on FAKE_LAKE: a #! line ends a path at its
    first space, and Python's may have one."""
    folder, log = os.path.join(tmp, 'fake-bin'), os.path.join(tmp, 'fake-lake.log')
    build = os.path.join(colons, '.lake', 'build')
    script, python = os.path.join(folder, 'fake_lake.py'), os.path.join(folder, 'python with a space')
    write_tree(folder, {'fake_lake.py': FAKE_LAKE % {'log': log, 'build': build}})
    try:
        os.symlink(sys.executable, python)       # so that a path with a space is always tried here
    except OSError:                              # no symbolic links, as on Windows without the right to make them
        python = sys.executable
    write_tree(folder, {'lake': '#!/bin/sh\nexec %s %s "$@"\n' % (shlex.quote(python), shlex.quote(script))})
    os.chmod(os.path.join(folder, 'lake'), 0o755)
    with patch.dict(os.environ, PATH=folder + os.pathsep + os.environ['PATH']):
        yield log


def quietly(function, *arguments):
    """function(*arguments), with what it prints kept from the log of the checks: (what it returns, what it printed).
    In a GitHub workflow, the tools print errors as commands of the log."""
    with contextlib.redirect_stdout(io.StringIO()) as printed:
        return function(*arguments), printed.getvalue()


def demo_checks(browser, tmp):
    """The demo: projects fetched at their pins, their licences, compiling some apart from the site, the menu's line
    about each, the site in a subfolder, and the website around it."""
    if not shutil.which('git'):
        print('(git is not installed: the demo website of tools/demo_website.py was not checked)')
        return
    if os.name == 'nt':
        print('(not checked on Windows, which refuses a colon in a file name, as LeanArchitect’s build has them: the '
              'demo website of tools/demo_website.py)')
        return
    print('the demo website · tools/demo_website.py')
    sources, host, compiled = (os.path.join(tmp, name) for name in ('demo-sources', 'host', 'compiled'))
    outside = os.path.join(tmp, 'outside')                # where Escaping's .lake/build leads
    write_tree(outside, {'blueprint/keep.txt': 'not the project’s\n'})
    out = os.path.join(host, 'some', 'LeanBrowse')        # as on GitHub Pages: a subfolder of the site
    app = os.path.join(out, demo_website.APP)             # LeanBrowse, with the copies
    colons = os.path.join(tmp, 'colons')                  # Compiled's text, and the build FAKE_LAKE writes
    with_colons(colons)
    projects = demo_sources(sources, outside, colons)
    lines, built = {line[0]: line for line in projects}, ['Compiled', 'Broken', 'Escaping']
    with fake_lake(tmp, colons) as lake_log:
        statuses = {name: quietly(demo_website.compile_project, lines[name], os.path.join(compiled, name),
                                  sources)[0] for name in built}
        compile_calls = read_text(lake_log).splitlines()
        status, log = quietly(demo_website.assemble, out, sources, compiled, projects, set(built))
        calls = read_text(lake_log).splitlines()
    listed = cache.read_list(os.path.join(app, 'data', 'index.js'))

    def named(kind):                                      # the projects that the log names, with why
        return dict(re.findall(r'^%s (\w+): (.*)$' % kind, log, re.M))
    left_out, not_compiled = named(demo_website.LEFT_OUT), named(demo_website.FROM_TEXT)
    check(status == 1 and sorted(left_out) == ['Linked', 'Missing', 'Plain', 'Relicensed', 'Unpinned']
          and 'licence' in left_out['Relicensed'] and 'licence' in left_out['Linked']
          and 'git fetch failed' in left_out['Missing'] and 'Architect' in left_out['Plain']
          and 'not a full commit' in left_out['Unpinned'],
          'the demo leaves out a project that cannot be fetched, one pinned to no commit, one whose licence changed '
          'or is a link, and one without LeanArchitect, goes on with the others, and ends with exit status 1')
    about = next((entry['folder'] for entry in listed if entry['id'] == 'good'), '')
    pin = lines['Good'][2]
    check(about == 'Apache-2.0 · A. Author · someone/Good on GitHub at ' + pin[:8]
          and 'Later.lean' not in read_text(app, 'data', 'good.js')
          and read_text(app, 'data', 'good-LICENSE.txt') == read_text(ROOT, 'LICENSE'),
          'a project is fetched at the commit DEMO pins, not at its latest, and listed with its licence, authors, '
          'repository and that commit; its licence file is published beside it')

    def compiled_files(key):                              # how many paths of the compiled blueprint a copy holds
        return sum('.lake/build/blueprint/' in path for path in read_text(app, 'data', key + '.js').split('"'))
    counts = {key: compiled_files(key) for key in ('good', 'compiled', 'broken', 'forged', 'escaping')}
    written = [os.path.relpath(os.path.join(parent, name), compiled).replace(os.sep, '/')
               for parent, _, names in os.walk(compiled) for name in names]
    refused = [path for path in written if any(c in path for c in UNUPLOADABLE)]
    check(written and not refused, 'every file that compile writes into OUT has a name that GitHub’s upload-artifact '
          'takes, with none of %s, though LeanArchitect names files with colons: %s'
          % (' '.join(map(repr, UNUPLOADABLE)), ', '.join(refused[:2]) if refused else ', '.join(sorted(written))))
    handed = handed_files(os.path.join(compiled, 'Compiled', HANDED))
    built_files = [os.path.relpath(os.path.join(parent, name), colons).replace(os.sep, '/')
                   for parent, _, names in os.walk(os.path.join(colons, '.lake', 'build')) for name in names]
    steps = ('build', 'build :blueprint')
    is_right = (compile_calls == ['%s: lake %s' % (name, step) for name in built for step in steps]
                and calls == compile_calls and statuses == {'Compiled': 0, 'Broken': 1, 'Escaping': 1}
                and os.listdir(os.path.join(compiled, 'Compiled')) == [HANDED]
                # all of the fixture's build but the list of its modules, which no copy reads
                and handed == {path: read_text(colons, path) for path in built_files if '/blueprint/library/' not in path}
                and os.listdir(os.path.join(compiled, 'Broken')) == [demo_website.NOT_COMPILED]
                and sorted(not_compiled) == ['Broken', 'Escaping'] and 'made-up failure' in not_compiled['Broken']
                and counts['compiled'] > 0 and counts['good'] == counts['broken'] == counts['escaping'] == 0)
    check(is_right, 'compile builds one project (lake build, then lake build :blueprint, with no Mathlib to fetch) '
          'and hands over, in %s, only what its build wrote that a copy reads, none of the files the repository '
          'committed under .lake; assemble runs nothing, and a compiled copy holds its compiled blueprint; one that '
          'fails is published from its text, without the part of a blueprint it wrote, and named' % HANDED
          + ('' if is_right else ' %s %s %s %s' % (calls, statuses, sorted(handed)[:3], counts)))
    forged = [key for key in ('compiled', 'forged') if 'Forged.artifacts' in read_text(app, 'data', key + '.js')]
    check(not forged and counts['forged'] == 0 and os.path.exists(os.path.join(outside, 'blueprint', 'keep.txt')),
          'files that a repository commits under .lake never pass for Lean’s build, compiled or not; a .lake/build '
          'that leads out of a clone is not followed: the file it leads to is still there'
          + (': forged in %s' % forged if forged else ''))

    build_refused(tmp, sources, compiled, lines['Compiled'])
    build_without_blueprint(tmp, sources, compiled, lines['Compiled'])
    archive_refusals(tmp)
    every_lake_removed(tmp)
    empty_build(tmp)
    handed_over_as_read(tmp)
    output_kept_short()
    git_problems_leave_out()
    usage_lines()
    assemble_fails_closed(tmp, sources, lines['Good'])
    linked_manifest(tmp)
    reasons_are_escaped(tmp)
    website_refuses_links(tmp, out, projects)
    citation_is_only_text(tmp, out, projects)
    links_to_docs(out)

    demo_site_in_browser(browser, host, about, [entry['id'] for entry in listed],
                         sum(':' in path for path in handed))


def build_refused(tmp, sources, compiled, line):
    """A build larger than assemble takes is refused whole: the project is published from its text, and named."""
    out = os.path.join(tmp, 'site-refused')
    with patched(demo_website, 'MAX_BUILD_FILES', 2):
        status, log = quietly(demo_website.assemble, out, sources, compiled, [line], {line[0]})
    copy = read_text(out, demo_website.APP, 'data', 'compiled.js')
    check(status == 1 and 'Not compiled Compiled: ' in log and 'larger than a copy takes' in log
          and '.lake/build' not in copy,
          'a build with more files than MAX_BUILD_FILES is refused whole: the project is published from its text')


def build_without_blueprint(tmp, sources, compiled, line):
    """A build without the compiled blueprint, or with no whole result in it, gives a copy no arrows of Lean's: the
    project is published, and named."""
    whole = handed_files(os.path.join(compiled, line[0], HANDED))
    said = {}
    for case, left_out, text in (('no blueprint', '/blueprint/', None), ('no results', '.artifacts/', None),
                                 ('empty results', '.artifacts/', ''),
                                 ('results cut short', '.artifacts/', '\\begin{theorem}\n')):
        folder, out = os.path.join(tmp, 'partial', case), os.path.join(tmp, 'partial', case + ' site')
        write_tree(folder, {line[0] + '/' + HANDED: as_json(
            [(path, text if left_out in path else kept) for path, kept in whole.items()
             if text is not None or left_out not in path])})
        status, log = quietly(demo_website.assemble, out, sources, folder, [line], {line[0]})
        if (status != 1 or 'Not compiled Compiled: its build holds no whole result of a compiled blueprint' not in log
                or not os.path.exists(os.path.join(out, demo_website.APP, 'data', 'compiled.js'))):
            said[case] = (status, log[-300:])
    check(not said, 'a project whose build holds no whole result of a compiled blueprint is published, and named, with exit '
                    'status 1' + (': %s' % said if said else ''))


def archive_refusals(tmp):
    """What compile hands over, build.json, comes from a job that ran the project's code: assemble takes from it only
    texts, each at the path of a file of Lean's build that a copy reads, below the project's lakefile, within the
    limits, and writes none until all are checked. Anything else is refused whole, with the reason, and nothing of it
    is written, inside the clone or outside it; the project is then published from its text, as build_refused()
    checks."""
    folder = os.path.join(tmp, 'archives')
    escaped = os.path.join(folder, 'escaped.ilean')       # where the '..' and the absolute path lead
    lib, module = 'lean/.lake/build/lib/lean/', 'lean/.lake/build/blueprint/module/A.artifacts/'
    fine = [(lib + 'A.ilean', '{}'), (module + 'bp:a.tex', 'a')]
    start = as_json(fine)[:-1] + ', '                     # two good files, before what is wrong
    not_build, larger = 'is not a file of Lean’s build', 'larger than a copy takes'
    not_texts, too_long = 'is not one JSON object of paths and texts', 'longer than file systems take'
    control = 'holds a control character'
    outside = os.path.join(folder, 'outside')             # where the links in a clone lead
    blind = ignores_case(os.path.join(folder, 'probe'))
    cases = {                                             # what is handed over, why it is refused, a limit lowered
        'a path with ..': (fine + [(lib + '../' * 7 + 'escaped.ilean', 'out')], "holds '..'", None),
        'an absolute path': (fine + [(escaped, 'out')], 'is an absolute path', None),
        'an empty path': (fine + [('', 'out')], 'an empty part', None),
        'a NUL in a name': (fine + [(lib + 'B\0.ilean', '{}')], control, None),
        'a line break in a name': (fine + [(lib + 'B\n.ilean', '{}')], control, None),
        'an escape in a name': (fine + [(lib + 'B\x1b[2J.ilean', '{}')], control, None),
        'a Windows separator in a name': (fine + [(lib + '..\\..\\B.ilean', '{}')], 'a backslash', None),
        'a name twice': (fine + [(lib + 'A.ilean', '{}')], 'twice', None),
        'a file that is a folder too': (fine + [(module + 'bp:a.tex/b.tex', 'b')], 'twice', None),
        'its source': (fine + [('lean/A.lean', 'theorem a : True := trivial')], not_build, None),
        'a script': (fine + [(module + 'a.js', 'alert(1)')], not_build, None),
        'an .olean': (fine + [(lib + 'A.olean', '')], not_build, None),
        'a build outside the lake root': (fine + [('.lake/build/lib/lean/A.ilean', '{}')], not_build, None),
        'too many files': (fine, larger, ('MAX_BUILD_FILES', 1)),
        'too large a file': (fine, larger, ('MAX_BUILD_FILE_BYTES', 1)),
        'too much in all': (fine, larger, ('MAX_BUILD_BYTES', 2)),
        # its size counts as it is written, in UTF-8: 1 character here, 3 bytes
        'too large a file for its characters': ([(lib + 'A.ilean', '∀')], larger, ('MAX_BUILD_FILE_BYTES', 2)),
        'more than is read': (as_json(fine).encode() + b' ' * 200, 'build.json is larger', ('MAX_ARCHIVE_BYTES', 200)),
        # what is not an object of texts: refused where it starts, before Python makes anything of it. The number and
        # the lists would take seconds, or end Python's recursion, if they were read
        'nothing': (b'', not_texts, None),
        'no JSON': (b'Not JSON.\n' * 100, not_texts, None),
        'no files': (b'{}', not_texts, None),
        'a file cut short': (as_json(fine)[:-3].encode(), not_texts, None),
        'a list of texts': (json.dumps([text for file in fine for text in file]).encode(), not_texts, None),
        'a text alone': (b'"' + lib.encode() + b'A.ilean"', not_texts, None),
        'a number for a text': ((start + '"%sB.ilean": 1}' % lib).encode(), not_texts, None),
        'a number of a million digits': ((start + '"%sB.ilean": %s}' % (lib, '9' * 1000000)).encode(), not_texts, None),
        'null for a text': ((start + '"%sB.ilean": null}' % lib).encode(), not_texts, None),
        'a list for a text': ((start + '"%sB.ilean": ["a"]}' % lib).encode(), not_texts, None),
        'lists a million deep': (b'[' * 1000000, not_texts, None),
        'objects 200,000 deep': (b'{"a": ' * 200000, not_texts, None),
        'a number for a path': ((start + '1: "a"}').encode(), not_texts, None),
        'a second object': ((as_json(fine) + as_json(fine)).encode(), not_texts, None),
        'something after its end': ((as_json(fine) + '\0').encode(), not_texts, None),
        'a line break in a text, not escaped': ((start + '"%sB.ilean": "a\nb"}' % lib).encode(), not_texts, None),
        'an escape that JSON does not have': ((start + '"%sB.ilean": "\\x41"}' % lib).encode(), not_texts, None),
        'half a character, not escaped': (as_json(fine).encode().replace(b'"a"', b'"\xed\xa0\xb5"'), not_texts, None),
        'a byte 0xFF': (as_json(fine).encode().replace(b'"a"', b'"\xff"'), not_texts, None),
        'UTF-16': (as_json(fine).encode('utf-16'), not_texts, None),
        'compressed': (gzip.compress(as_json(fine).encode()), not_texts, None),
        # half of a character of two UTF-16 units, which no file holds
        'half a character in a text': (fine + [(lib + 'B.ilean', 'a\ud835')], 'is no text', None),
        'half a character in a name': (fine + [(lib + '\udcff.ilean', '{}')], 'is not UTF-8', None),
        # names refused for their length before any other rule reads them: a rule's regular expression, or the
        # folders of a deep name, could take seconds and GB on one of megabytes
        'a long name': (fine + [(module + '.artifacts/' * 1000 + 'x', 'x')], too_long, None),
        'a deep name': (fine + [(lib + 'a/' * 100 + 'x.ilean', '{}')], too_long, None),
        'a long part of a name': (fine + [(lib + 'x' * 300 + '.ilean', '{}')], too_long, None),
        # within the limits, but too long for the disk, with the folder of the clone before it
        'a name too long for the disk': (fine + [(lib + ('p' * 199 + '/') * 20 + 'x' * 64 + '.ilean', '{}')],
                                         'could not be written', None),
        # names that macOS takes for the same file
        'names that differ in case alone': (fine + [(lib + 'a.ilean', '{}')], 'twice', None),
        'names that differ in Unicode normalisation alone': (
            fine + [(lib + unicodedata.normalize(form, 'é') + '.ilean', '{}') for form in ('NFC', 'NFD')],
            'twice', None),
        # a character newer than this Python's Unicode, which macOS may take for another
        'a character this Python does not know': (fine + [(lib + '\u0378.ilean', '{}')],
                                                  'this Python, with Unicode', None),
        # links in the clone, which assemble must not write through, each to a folder outside it that holds a file
        # victim: a .lake; on a file system that ignores case, as macOS's, a .LAKE, which the clone could commit; and
        # a link where a file goes, to that file or to none
        'a link .lake in the clone': (fine, 'outside the clone’s .lake/build', None, {'lean/.lake': None}),
        'a link .LAKE, which macOS takes for .lake': (fine, 'outside the clone’s .lake/build' if blind else None,
                                                      None, {'lean/.LAKE': None}),
        'a link where a file goes': (fine, 'could not be written', None, {lib + 'A.ilean': 'victim'}),
        'a link where a file goes, to no file': (fine, 'could not be written', None, {lib + 'A.ilean': 'created'}),
    }
    wrong = []
    for case, (given, reason, limit, *links) in [('fine', (fine, None, None))] + list(cases.items()):
        clone, handed = os.path.join(folder, case, 'clone'), os.path.join(folder, case, 'handed')
        write_tree(clone, {'lean/lakefile.toml': 'name = "a"\n'})
        for at, target in (links[0] if links else {}).items():
            write_tree(os.path.join(outside, case), {'victim': 'victim'})
            os.makedirs(os.path.dirname(os.path.join(clone, at)), exist_ok=True)
            os.symlink(os.path.join(outside, case, *[target] if target else []), os.path.join(clone, at))
        os.makedirs(handed)
        with open(os.path.join(handed, HANDED), 'wb') as f:
            f.write(given if isinstance(given, bytes) else as_json(given).encode())
        lowered, value = limit or ('MAX_BUILD_FILES', demo_website.MAX_BUILD_FILES)
        try:
            with patched(demo_website, lowered, value):
                demo_website.add_build(clone, handed)
            said = None
        except demo_website.NotCompiled as why:
            said = str(why)
        except Exception as e:                    # anything else leaves the project out, not published from its text
            said, reason = 'not refused: %s: %s' % (type(e).__name__, str(e)[:200]), 'never'
        written = {os.path.relpath(os.path.join(parent, name), clone).replace(os.sep, '/'): read_text(parent, name)
                   for parent, _, names in os.walk(clone) for name in names}
        expected = dict({'lean/lakefile.toml': 'name = "a"\n'},
                        **({lib + 'A.ilean': '{}', module + 'bp:a.tex': 'a'} if reason is None else {}))
        if ((said is None) != (reason is None) or (reason and reason not in said) or (said and len(said) > 600)
                or written != expected):
            wrong.append('%s: %s' % (case, 'taken' if said is None else said[:300]))
    left = [os.path.join(parent, name) for parent, _, names in os.walk(outside) for name in names
            if name != 'victim' or read_text(parent, name) != 'victim']
    check(not wrong and not os.path.exists(escaped) and not left,
          'assemble takes a build.json that is one object of texts, each at the path of a file of Lean’s build that a '
          'copy reads, with colons or not, within the limits, and refuses any other whole, with the reason in a short '
          'message, before writing any of it, or writing through a link: %d cases, such as a path with .., an '
          'absolute path, a control character in a name, two names in different cases, too many files, a name of '
          '11 kB, a number of a million digits, lists a million deep, half a character and a link where a file goes'
          % len(cases) + (': %s' % '; '.join(wrong) if wrong else ''))


def every_lake_removed(tmp):
    """remove_builds() removes every .lake of a clone, and every folder that macOS takes for one, such as .LAKE or
    .laKe with a Kelvin sign, which a repository could commit and the page would then read as Lean's build there; a
    link as a link, so nothing it leads to."""
    clone, outside = os.path.join(tmp, 'lakes', 'clone'), os.path.join(tmp, 'lakes', 'outside')
    write_tree(clone, {'lakefile.toml': '', 'lean/.lake/build/lib/lean/A.trace': 'committed',
                       '.LAKE/build/lib/lean/A.ilean': 'committed', 'keep/.lakes/a.txt': 'kept'})
    write_tree(outside, {'victim': 'victim'})
    os.symlink(outside, os.path.join(clone, 'keep', '.la\u212ae'))
    demo_website.remove_builds(clone)
    left = sorted(os.path.relpath(os.path.join(parent, name), clone).replace(os.sep, '/')
                  for parent, folders, names in os.walk(clone) for name in folders + names)
    check(left == ['keep', 'keep/.lakes', 'keep/.lakes/a.txt', 'lakefile.toml', 'lean']
          and read_text(outside, 'victim') == 'victim',
          'remove_builds() removes every .lake of a clone, and every folder that macOS takes for one, such as .LAKE '
          'and .la\u212ae with a Kelvin sign; a link as a link, so nothing it leads to' + ('' if left == [
              'keep', 'keep/.lakes', 'keep/.lakes/a.txt', 'lakefile.toml', 'lean'] else ': %s left' % ascii(left)))


def empty_build(tmp):
    """A build with no file that a copy reads is not handed over as an empty build.json, which assemble would refuse:
    compile writes NOT_COMPILED, saying why."""
    clone, out = os.path.join(tmp, 'empty-build', 'clone'), os.path.join(tmp, 'empty-build', 'out')
    write_tree(clone, {'lakefile.toml': 'name = "a"\n', '.lake/build/lib/lean/A.olean': ''})
    with patched(demo_website, 'compiled_clone', lambda project, source, tmp: (clone, '')):
        status, _ = quietly(demo_website.compile_project, ('Empty', '', '0' * 40, 'Apache-2.0', ''), out)
    names = sorted(os.listdir(out)) if os.path.isdir(out) else []
    check(status == 1 and names == [demo_website.NOT_COMPILED]
          and 'no file that a copy reads' in read_text(out, demo_website.NOT_COMPILED),
          'a build with no file that a copy reads is not compiled, and compile says so in %s, rather than hand over '
          'an empty %s' % (demo_website.NOT_COMPILED, HANDED) + ('' if names == [demo_website.NOT_COMPILED]
                                                                    else ': %s, exit status %s' % (names, status)))


def handed_over_as_read(tmp):
    """What compile hands over, assemble takes: characters that UTF-8 writes in four bytes take no more in build.json,
    and a build that assemble would refuse is not handed over: compile says why in NOT_COMPILED."""
    module = '.lake/build/blueprint/module/A.artifacts/'
    limits = {'MAX_BUILD_FILE_BYTES': 10000, 'MAX_BUILD_BYTES': 100000, 'MAX_ARCHIVE_BYTES': 200000}
    said = {}
    for case, text, taken in (('letters', '\U0001d53c' * 1950, True), ('controls', '\x01' * 7800, False)):
        clone, out = os.path.join(tmp, 'as-read', case), os.path.join(tmp, 'as-read', case + ' out')
        write_tree(clone, dict({'lakefile.toml': 'name = "a"\n'},
                               **{module + 'r%d.tex' % i: text for i in range(10)}))
        with contextlib.ExitStack() as lowered:
            for name, value in limits.items():
                lowered.enter_context(patched(demo_website, name, value))
            lowered.enter_context(patched(demo_website, 'compiled_clone', lambda project, source, tmp: (clone, '')))
            status, _ = quietly(demo_website.compile_project, ('AsRead', '', '0' * 40, 'Apache-2.0', ''), out)
            names = os.listdir(out)
            files = demo_website.handed_over(os.path.join(out, HANDED), '') if taken and names == [HANDED] else []
        if ((status, names) != ((0, [HANDED]) if taken else (1, [demo_website.NOT_COMPILED]))
                or [data for _, data in files] != ([text.encode('utf-8')] * 10 if taken else [])
                or not taken and 'is larger than' not in read_text(out, demo_website.NOT_COMPILED)):
            said[case] = status, names
    check(not said, 'compile hands over only what assemble takes: letters of four bytes stay so in %s, and a build that '
                    'is too large there is not handed over, and compile says why%s'
          % (HANDED, ': %s' % said if said else ''))
    small = os.path.join(tmp, 'small.json')
    write_tree(tmp, {'small.json': as_json([(module + 'a.tex', 'a')])})
    tracemalloc.start()
    demo_website.handed_over(small, '')
    most = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    check(most < 5000000, 'a small %s takes little memory to read, not the %d MB that the largest may have: %.1f MB'
          % (HANDED, demo_website.MAX_ARCHIVE_BYTES / 1e6, most / 1e6))


def git_problems_leave_out():
    """git that cannot be found, or that runs past GIT_TIMEOUT, leaves the project out with the reason (LeftOut), as
    a failed git does."""
    reasons = []
    try:
        with patch.dict(os.environ, PATH=os.path.join(ROOT, 'no-such-folder')):
            demo_website.git('--version')
    except demo_website.LeftOut as missing:
        reasons.append(str(missing))
    except OSError as other:
        reasons.append('not LeftOut: %r' % other)
    try:
        with patched(demo_website, 'GIT_TIMEOUT', 0.5):
            demo_website.git('-c', 'alias.wait=!sleep 3', 'wait')
    except demo_website.LeftOut as slow:
        reasons.append(str(slow))
    except subprocess.TimeoutExpired as other:
        reasons.append('not LeftOut: %r' % other)
    check(len(reasons) == 2 and 'git was not found' in reasons[0] and 'took more than' in reasons[1],
          'a git that cannot be found, or that takes too long, leaves the project out with the reason: %s' % reasons)


def usage_lines():
    """The commands that the headers of tools/website.py and tools/demo_website.py show name their arguments as --help
    does."""
    def helped(tool, *step):
        run = subprocess.run([sys.executable, os.path.join(ROOT, 'tools', tool), *step, '--help'],
                             capture_output=True, text=True)
        return run.stdout.split('\n\n')[0]
    shown = {'website.py': helped('website.py'), 'assemble': helped('demo_website.py', 'assemble'),
             'compile': helped('demo_website.py', 'compile')}
    headers = website.__doc__ + demo_website.__doc__
    is_right = ('python3 tools/website.py OUT FOLDER [--any-build]' in headers
                and shown['website.py'].endswith(' OUT FOLDER')
                and 'tools/demo_website.py assemble OUT ' in headers and shown['assemble'].endswith(' OUT')
                and 'tools/demo_website.py compile NAME OUT ' in headers and shown['compile'].endswith(' NAME OUT'))
    check(is_right, 'the commands at the head of tools/website.py and tools/demo_website.py name their arguments as '
                    '--help does: OUT FOLDER, assemble OUT, compile NAME OUT' + ('' if is_right else ' %s' % shown))


def output_kept_short():
    """Lake can print for an hour: the demo keeps at most OUTPUT_LIMIT bytes of what a command prints, and its error
    output apart."""
    command = [sys.executable, '-c', 'import sys; print("x" * 1000000); sys.exit("error: the last line")']
    status, out, err = demo_website.run(command, 60)
    check(status == 1 and len(out) <= demo_website.OUTPUT_LIMIT and err.strip() == 'error: the last line',
          'the demo keeps at most %d bytes of what a command prints, and its last error'
          % demo_website.OUTPUT_LIMIT)


def assemble_fails_closed(tmp, sources, line):
    """If the site itself cannot be put together, assemble writes nothing where GitHub would publish it."""
    out = os.path.join(tmp, 'site-fails', 'site')

    def fails(*arguments):
        raise ValueError('a made-up failure halfway through the website')
    try:
        with patched(demo_website, 'add_website', fails):
            quietly(demo_website.assemble, out, sources, None, [line], set())
        failed = False
    except ValueError:
        failed = True
    left = os.listdir(os.path.dirname(out)) if os.path.isdir(os.path.dirname(out)) else []
    check(failed and not left, 'when the site cannot be put together, assemble fails and leaves nothing to publish, '
                               'not even half a site' + (': %s' % left if left else ''))


def reasons_are_escaped(tmp):
    """Why a project was left out can hold its text: a line of the log has it with escapes, GitHub's own line too."""
    said = io.StringIO()
    with patched(demo_website, 'add_page', lambda app: None), contextlib.redirect_stdout(said):
        os.environ['GITHUB_ACTIONS'], before = 'true', os.environ.get('GITHUB_ACTIONS')
        try:
            demo_website.finish('OUT', tmp, tmp, [('Odd', '\x1b[2J##[error]\n::warning::x', demo_website.LEFT_OUT)], [None])
        finally:
            os.environ.pop('GITHUB_ACTIONS')
            if before is not None:
                os.environ['GITHUB_ACTIONS'] = before
    text = said.getvalue()
    check('::error title=' in text and '\x1b' not in text and '##[' not in text and '\n::warning' not in text,
          'the reason why a project was left out is printed with escapes, also in the line that GitHub shows')


def linked_manifest(tmp):
    """compile reads lake-manifest.json to know whether to fetch Mathlib's compiled files: never through a link."""
    folders = {name: os.path.join(tmp, 'manifests', name) for name in ('plain', 'linked', 'elsewhere')}
    manifest = '{"packages": [{"name": "mathlib"}]}'
    write_tree(folders['plain'], {'lake-manifest.json': manifest})
    write_tree(folders['elsewhere'], {'lake-manifest.json': manifest})
    os.makedirs(folders['linked'])
    os.symlink(os.path.join(folders['elsewhere'], 'lake-manifest.json'),
               os.path.join(folders['linked'], 'lake-manifest.json'))
    check(demo_website.uses_mathlib(folders['plain']) and not demo_website.uses_mathlib(folders['linked']),
          'compile reads a project’s lake-manifest.json, and not one that is a symbolic link')


def citation_is_only_text(tmp, out, projects):
    """What CITATION.cff says goes into the front page as text: a place such as {{projects}} in it is not filled in, and
    an address is one of the web, and the repository's one of GitHub."""
    root, site = os.path.join(tmp, 'citation-root'), os.path.join(tmp, 'site-citation')
    os.makedirs(root)
    for name in ('site.html', 'docs-page.html', 'docs', 'css', 'js'):
        source = os.path.join(ROOT, name)
        (shutil.copytree if os.path.isdir(source) else shutil.copyfile)(source, os.path.join(root, name))
    said = read_text(ROOT, 'CITATION.cff')
    write_tree(root, {'CITATION.cff': re.sub('(?m)^abstract: .*$', 'abstract: "Holds {{projects}}"', said)})
    app = os.path.join(site, demo_website.APP)
    demo_website.add_page(app)
    shutil.copytree(os.path.join(out, demo_website.APP, 'data'), os.path.join(app, 'data'), dirs_exist_ok=True)
    with patched(demo_website, 'ROOT', root), patched(docs_html, 'ROOT', root):
        demo_website.add_website(site, projects)
        front = read_text(site, 'index.html')
        wrong = []
        for line in ('repository-code: "javascript:alert(1)"', 'repository-code: "https://elsewhere.example/o/r"',
                     'url: "javascript:alert(1)"'):
            key = line.split(':')[0]
            write_tree(root, {'CITATION.cff': re.sub('(?m)^%s: .*$' % key, line, said)})
            try:
                docs_html.citation()
                wrong.append(line)
            except ValueError:
                pass
    check('Holds {{projects}}' in front and not wrong,
          'what CITATION.cff says goes into the website as text, also {{projects}}, and only a web address as its url '
          'and a GitHub one as its repository-code%s' % (': it took %s' % wrong if wrong else ''))


def website_refuses_links(tmp, out, projects):
    """The website around the demo publishes only plain files of LeanBrowse's own: a symbolic link among them, here
    in docs/images, could lead to any file of the computer that builds the site."""
    root, site = os.path.join(tmp, 'linked-root'), os.path.join(tmp, 'site-linked')
    for name in ('site.html', 'CITATION.cff', 'docs', 'css/site.css', 'css/docs.css', 'js/docs.js'):
        source, target = os.path.join(ROOT, name), os.path.join(root, name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        (shutil.copytree if os.path.isdir(source) else shutil.copyfile)(source, target)
    write_tree(tmp, {'secret.txt': 'a secret of the computer that builds the site'})
    os.symlink(os.path.join(tmp, 'secret.txt'), os.path.join(root, 'docs', 'images', 'secret.png'))
    shutil.copytree(os.path.join(out, demo_website.APP), os.path.join(site, demo_website.APP))
    try:
        with patched(demo_website, 'ROOT', root):
            demo_website.add_website(site, projects)
        refused = False
    except ValueError:
        refused = True
    leaked = holding(site, 'a secret of the computer')
    check(refused and not leaked, 'the website refuses a symbolic link among LeanBrowse’s files, in docs/images, and '
                                  'publishes nothing it leads to' + (': %s' % leaked if leaked else ''))


def search_in_docs(page, site):
    """The search box of docs.html, in the website's bar: "/" goes to it, and two words find the section whose heading
    holds them first; download.py checks the rest of the search. Then search_keys() and search_layout(); and on a phone,
    390 px wide, the list fits the width, and while one types the box covers the name's row, without the bar growing,
    and Tab leaves it for the page, not for the list."""
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.goto(site + 'docs.html')
    if not page.is_visible('.site-head #doc-search'):
        check(False, 'docs.html has a search box in the website’s bar: there is none, or it is hidden')
        return
    page.keyboard.press('/')
    focused = page.evaluate("""() => [document.activeElement.id, document.getElementById('doc-search').value,
                                      !!document.querySelector('.site-head .doc-search:not([hidden]) #doc-search')]""")
    page.keyboard.type('publish MAP')
    first = page.evaluate("(document.querySelector('#doc-result-0 .doc-result-title') || {}).textContent || ''")
    check(focused == ['doc-search', '', True] and first.endswith('Publish a map'),
          'docs.html has a search box in the website’s bar; “/” goes to it, and two words, in any case, find the '
          'section whose heading holds them first: %r' % first)

    search_keys(page, site)
    search_layout(page, site)

    page.set_viewport_size({'width': 390, 'height': 844})
    page.fill('#doc-search', 'settings')
    wide = page.evaluate("""() => { const list = document.getElementById('doc-results').getBoundingClientRect();
        return [document.documentElement.scrollWidth - document.documentElement.clientWidth,
                Math.round(list.left), Math.round(innerWidth - list.right)]; }""")
    check(wide[0] == 0 and wide[1] >= 0 and wide[2] >= 0,
          'on a phone, the list of results fits the width, with no sideways scroll: %s' % wide)

    page.goto(site + 'docs.html')                           # on a phone, typing in the box widens it over the name
    measure = '''() => { const bar = document.querySelector('.site-head').getBoundingClientRect();
        const box = document.getElementById('doc-search').getBoundingClientRect();
        const brand = document.querySelector('.site-head .brand').getBoundingClientRect();
        const list = document.getElementById('doc-results').getBoundingClientRect();
        const hit = document.elementFromPoint(brand.left + brand.width / 2, brand.top + brand.height / 2);
        return [Math.round(bar.height), Math.round(box.width), Math.round(list.top - box.bottom),
                !!(hit && hit.closest('.doc-search')), document.activeElement.id]; }'''
    before = page.evaluate(measure)
    page.click('#doc-search')
    page.keyboard.type('folder settings')
    typing = page.evaluate(measure)
    page.keyboard.press('Tab')
    after = page.evaluate(measure)
    check(typing[0] == before[0] and typing[1] >= 300 and typing[2] >= 0 and typing[3] and before[1] < 200
          and after[1] == before[1] and after[4] != 'doc-results',
          'on a phone, the search box widens to at least 300 px over the name’s row while one types in it, so the '
          'name cannot be pressed through it, the list opens beneath it, and the bar keeps its height; Tab leaves it, '
          'not to the list: %s %s %s' % (before, typing, after))
    page.set_viewport_size({'width': 1440, 'height': 900})


def search_layout(page, site):
    """docs.html's search in the website's bar, at many widths: the list of results stays inside the window, beneath
    the box, and on a phone it starts where the box starts; and on a phone, focusing the box moves nothing below the
    bar."""
    placed = {}
    for width in (1440, 1093, 1000, 981, 700, 390):
        page.set_viewport_size({'width': width, 'height': 900})
        page.goto(site + 'docs.html')
        page.click('#doc-search')
        page.keyboard.type('map')
        placed[width] = page.evaluate("""() => {
            const list = document.getElementById('doc-results').getBoundingClientRect();
            const box = document.getElementById('doc-search').getBoundingClientRect();
            return [Math.round(list.left), Math.round(innerWidth - list.right), Math.round(list.top - box.bottom),
                    Math.round(list.left - box.left)]; }""")
    off = {width: where for width, where in placed.items() if min(where[:3]) < 0}
    check(not off and placed[390][3] == 0,
          'the list of results stays inside the window, beneath the search box, %s px wide, and on a phone starts '
          'where the box starts: %s' % (', '.join(map(str, placed)), off or placed[390]))

    moved = {}
    for width in (375, 360):
        page.set_viewport_size({'width': width, 'height': 800})
        page.goto(site + 'docs.html')
        top = "document.querySelector('article.doc:not([hidden]) h1').getBoundingClientRect().top"
        before = page.evaluate(top)
        page.click('#doc-search')
        moved[width] = round(page.evaluate(top) - before, 1)
    check(moved == {375: 0, 360: 0}, 'on a phone, 375 and 360 px wide, focusing the search box moves nothing below the '
                                     'bar: %s' % moved)

    page.set_viewport_size({'width': 1440, 'height': 900})


def search_keys(page, site):
    """An opened section has its heading marked too; Ctrl K and ⌘ K go to the box, and Ctrl Shift K, ⌘ / and Ctrl / do
    not; and a search of accents alone lists nothing and does not say that nothing matches."""
    page.goto(site + 'docs.html')
    page.click('#doc-search')
    page.keyboard.type('prepare')
    page.keyboard.press('Enter')
    heading = page.evaluate("""() => { const heading = document.getElementById(decodeURIComponent(location.hash.slice(1)));
        return [heading && heading.textContent, heading ? heading.querySelectorAll('mark.doc-hit').length : 0]; }""")
    page.fill('#doc-search', '\u0301\u0301')
    accents = page.evaluate("""() => [document.querySelectorAll('#doc-results [role="option"]').length,
                                       document.getElementById('doc-search-none').hidden]""")
    page.keyboard.press('Escape')
    keys = {}
    for key in ('Control+Shift+K', 'Meta+/', 'Control+/', 'Control+K', 'Meta+K'):
        page.mouse.click(5, 400)
        page.keyboard.press(key)
        keys[key] = page.evaluate("document.activeElement.id === 'doc-search'")
    check(heading[1] > 0 and accents == [0, True]
          and keys == {'Control+Shift+K': False, 'Meta+/': False, 'Control+/': False, 'Control+K': True,
                       'Meta+K': True},
          'an opened section has its heading marked (%r); a search of accents alone lists nothing and does not say '
          'that nothing matches; Ctrl K and ⌘ K go to the box, and Ctrl Shift K, ⌘ / and Ctrl / do not: %s %s'
          % (heading[0], accents, keys))


def demo_site_in_browser(browser, host, about, keys, colon_files):
    """The demo site served from a subfolder, as on GitHub Pages: the project it opens without an address, its
    menu, the warning on copies read from text, Lean's own links in the copy whose build compile handed over with
    `colon_files` files named with colons, and the website around it."""
    with web_server(host) as address:
        site = address + 'some/LeanBrowse/'
        page = new_page(browser)
        errors, requests = watch(page, console=True), []
        page.on('request', lambda request: requests.append(request.url))
        page.goto(site + demo_website.APP + '/')            # no address: the page opens the first project listed
        wait_until(page, 'isReady')
        opened = page.evaluate('LeanBrowse.state.id')
        first_warned = (page.is_visible('.tools[data-for="map"] .from-text'),
                        'read from the source text, not from the compiled blueprint' in ask(page, 'text', '.welcome'))
        page.click('#project > button')
        menu = ask(page, 'text', '#project-menu')
        warned = {}
        for key in ('compiled', 'broken', 'good', 'first-project'):
            if page.is_hidden('#project-menu'):
                page.click('#project > button')
            page.click('[data-project="%s"]' % key)
            wait_until(page, 'isShowing', key)
            if key != 'first-project':
                warned[key] = (page.is_visible('.tools[data-for="map"] .from-text'),
                               'read from the source text, not from the compiled blueprint' in ask(page, 'text', '.welcome'))
            if key == 'compiled':
                used = page.evaluate('LeanBrowse.state.project.stats.compiledBlueprint')
                found, build = ask(page, 'resultsAndLinks'), page.evaluate('LeanBrowseParser.FLAGS.BUILD')
        page.close()
        website_in_browser(browser, site, keys)
    is_right = warned == {'compiled': (False, False), 'broken': (True, True), 'good': (True, True)}
    check(is_right, 'on the site, a copy with its compiled blueprint has no warning; one read from its text says '
          'so over the map and on the start panel' + ('' if is_right else ' %s' % warned))
    first = demo_website.DEMO[0][0]
    check(first in demo_website.BUILT and opened == keys[0] and first_warned == (False, False),
          'the demo opens, without an address, on the project it lists first, a compiled one, with no warning about '
          'arrows from the text: DEMO lists first %s, which is one of BUILT; here the stand-in %s opens (%s)'
          % (first, opened, 'no warning' if first_warned == (False, False) else 'warned'))
    labels = [label for label, _ in found['results']]
    by_lean = [flags & build for user, used_one, flags in found['links']
               if labels[user] == 'bp:lem-uses-instance' and labels[used_one] == 'bp:inst-zero']
    check(colon_files >= 17 and used == 'used' and by_lean and all(by_lean),
          'the copy of a project whose build compile handed over in %s, with %d files named with colons, uses its '
          'compiled blueprint (%s): Lean’s own link from bp:lem-uses-instance to the instance bp:inst-zero, which '
          'the text does not show, is drawn' % (HANDED, colon_files, used))
    outside = [request for request in requests if not request.startswith(site)]
    check(about in menu and not outside,
          'the site works from a subfolder of a web server: the menu names the licence, authors, repository and '
          'commit, the projects tried open from it, and nothing is asked of another site'
          + (': ' + outside[0] if outside else ''))
    no_errors(errors)


def links_to_docs(out):
    """On the website, the page's links to the documents go to docs.html, each to an id that docs.html has; the page
    in LeanBrowse's own folder keeps as many links to the Markdown, and a comment that names a document is left
    alone."""
    def texts(app):
        return [read_text(app, 'index.html')] + [read_text(parent, name) for parent, _, names in
                                                 os.walk(os.path.join(app, 'js')) for name in names]
    copied, own = texts(os.path.join(out, demo_website.APP)), texts(ROOT)
    anchors = [anchor for text in copied for anchor in re.findall(r'\.\./docs\.html#([\w/-]+)', text)]
    ids = set(re.findall(r'\bid="([^"]+)"', read_text(out, 'docs.html')))
    left = [link.group(0) for text in copied for link in docs_html.DOC_LINK.finditer(text)]
    kept = [link for text in own for link in docs_html.DOC_LINK.findall(text)]

    def mentions(texts):                                  # documents named outside a link, as in a comment
        return sum(len(re.findall(r'docs/[\w-]+\.md', text)) - len(docs_html.DOC_LINK.findall(text)) for text in texts)
    check(len(anchors) >= 3 and not left and all(anchor in ids for anchor in anchors)
          and len(kept) == len(anchors) and mentions(copied) == mentions(own),
          'on the website, the page’s %d links to the documents go to ids that docs.html has, not to the '
          'Markdown; the page in LeanBrowse’s folder keeps its %d, and the %d comments that name a document are '
          'left as they are' % (len(anchors), len(kept), mentions(own)) + ('' if not left else ': ' + left[0]))


# What docs.html must not show: Markdown that was not read (bold, a table's rule, a code fence, an alert, a link,
# maths), outside code and typeset maths
RAW_MARKDOWN = ['**', '| ---', '```', '[!NOTE', '[!TIP', '[!WARNING', '[!CAUTION', '[!IMPORTANT', '](', '$']


# Code in the tables of docs.html, every document shown, cut from one line to the next between two letters, digits
# or underscores (\w)
CUT_IN_TABLES = r'''() => {
  document.querySelectorAll('article.doc').forEach(article => { article.hidden = false; });
  const range = document.createRange(), cut = [];
  for (const code of document.querySelectorAll('.doc td code, .doc th code')) {
    for (const text of [...code.childNodes].filter(node => node.nodeType === Node.TEXT_NODE)) {
      let top = null;
      for (let i = 0; i < text.length; i++) {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const box = range.getClientRects()[0];
        if (!box || !box.width) continue;
        if (top !== null && box.top > top + 1 && /\w/.test(text.data[i - 1]) && /\w/.test(text.data[i]))
          cut.push(text.data.slice(0, i) + '|' + text.data.slice(i));
        top = box.top;
      }
    }
  }
  return cut;
}'''


def website_in_browser(browser, site, keys):
    """The website around the demo, at `site`: the front page and docs.html, their links, and a phone's width."""
    about = docs_html.citation()
    page = new_page(browser)
    errors, requests = watch(page, console=True), []
    page.on('request', lambda request: requests.append(request.url))
    page.goto(site)
    front = page.evaluate('''() => [(document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content
                                    || '', document.querySelectorAll('script:not([src])').length]''')
    links = page.eval_on_selector_all('a[href]', 'links => links.map(a => a.getAttribute("href"))')
    cards = page.eval_on_selector_all('.project h3 a', 'links => links.map(a => a.getAttribute("href"))')
    check(cards == ['%s/index.html#%s' % (demo_website.APP, key) for key in keys]
          and 'v' + about['version'] in page.inner_text('.site-head') and about['abstract'] in page.inner_text('.hero'),
          'the front page of the demo is the website: it shows the version and abstract of CITATION.cff, and a card '
          'for each project copied, none for one left out')
    ours = [link for link in links if link.startswith('https://github.com/') and '/someone/' not in link
            and '/ed359/' not in link
            and '/hanwenzhu/' not in link]
    release = '%s/releases/tag/v%s' % (about['repository-code'], about['version'])
    button = 'Download v' + about['version']               # the button itself, found by its label
    download = page.eval_on_selector_all('a[href]', '(links, label) => links.filter(a => a.textContent.trim() === '
                                         'label).map(a => a.getAttribute("href"))', button)
    check(len(ours) >= 5 and download == [release]
          and all(link.startswith(about['repository-code'] + ('' if link == about['repository-code'] else '/'))
                  for link in ours),
          'every link of the front page to LeanBrowse on GitHub uses the address in CITATION.cff, and the button '
          '“%s” leads to the release of its version (%d links)' % (button, len(ours))
          + ('' if download == [release] else ': %s' % download))
    local = sorted({link.split('#')[0] for link in links if not re.match(r'[a-z]+:', link) and link[:1] != '#'})
    answers = {link: page.request.get(site + link) for link in local}
    missing = [link for link, answer in answers.items() if answer.status != 200]
    # a file without a known extension, such as LICENSE, comes as application/octet-stream: a browser saves it
    saved = [link for link, answer in answers.items()
             if answer.headers.get('content-type', '').startswith('application/octet-stream')]
    check(len(local) >= 3 and not missing and not saved,
          'every link of the front page within the site reaches a file that the browser shows, not one it saves: '
          '%s' % ', '.join(missing + saved or local))
    feet = page.evaluate('''() => {
        document.querySelector('.project p').textContent = 'A. Author, '.repeat(12);   // authors on several lines
        return [...document.querySelectorAll('.project')].map(card => {
          const box = card.getBoundingClientRect(), meta = card.querySelector('.meta').getBoundingClientRect();
          return [Math.round(box.top), Math.round(box.bottom - meta.bottom), Math.round(meta.bottom)];
        });
    }''')
    rows = {}                                             # the cards of a row share their top
    for top, _, bottom in feet:
        rows.setdefault(top, set()).add(bottom)
    check(len({gap for _, gap, _ in feet}) == 1 and len(rows) < len(feet) and all(len(b) == 1 for b in rows.values()),
          'each card of the front page has its licence and source link at its foot, level with those of the cards '
          'beside it, even where the authors take several lines %s' % feet)

    opened = []
    for key in keys:                                      # each card opens its project in the page
        page.goto(site)
        page.click('.project h3 a[href$="#%s"]' % key)
        wait_until(page, 'isShowing', key)
        opened.append(key)
    to_docs = page.eval_on_selector_all('.welcome a[href*="docs"]', 'links => links.map(a => a.href)')
    is_right = (opened == keys and site + 'docs.html#getting-started' in to_docs
                and all(link.startswith(site + 'docs.html#') for link in to_docs))
    check(is_right, 'each card of the front page opens its project in the page, whose start panel links to Getting '
                    'started and the rest in docs.html' + ('' if is_right else ' %s %s' % (opened, to_docs)))
    own_folder_from_demo(page, site)
    logos_on_the_website(page, site, about)
    icons_on_the_website(browser, site)
    not_yet_leanarchitect(page, site, about)

    page.goto(site + 'docs.html#algorithms/2-hiding-results')
    shown = page.evaluate('''() => {
        const body = document.querySelector('.doc-body').cloneNode(true);
        body.querySelectorAll('pre, code, .katex').forEach(element => element.remove());
        const articles = [...document.querySelectorAll('article.doc')];
        return {
          articles: articles.map(article => article.id),
          shown: articles.filter(article => !article.hidden).map(article => article.id),
          text: body.textContent,
          broken: [...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href').slice(1))
            .filter(id => !document.getElementById(decodeURIComponent(id))),
          formulas: document.querySelectorAll('.doc .math').length,
          typeset: document.querySelectorAll('.doc .math > .katex, .doc .math > .katex-display').length,
          wrong: document.querySelectorAll('.katex-error').length,
          policy: (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || '',
          inline: document.querySelectorAll('script:not([src])').length,
          images: [...document.images].filter(image => !image.complete || !image.naturalWidth).map(image => image.src),
        };
    }''')
    documents = sorted(name for name in os.listdir(os.path.join(ROOT, 'docs')) if name.endswith('.md'))
    check(sorted(shown['articles']) == sorted(docs_html.key_of(name) for name in documents)
          and shown['shown'] == ['algorithms'],
          'docs.html holds each of the %d documents of docs/, and shows the one the address names' % len(documents))
    raw = [mark for mark in RAW_MARKDOWN if mark in shown['text']]
    check(not raw and not shown['broken'] and not shown['images'],
          'docs.html shows no Markdown left unread, every link within the page (#…) leads to an id there, and '
          'every picture it shows loads' + (': %s %s %s' % (raw, shown['broken'][:3], shown['images'][:3])
                                            if raw or shown['broken'] or shown['images'] else ''))
    check(shown['formulas'] > 0 and shown['typeset'] == shown['formulas'] and not shown['wrong'],
          'KaTeX typesets the %d formulas of docs.html without an error' % shown['formulas'])
    pages = {'the front page': front, 'docs.html': (shown['policy'], shown['inline'])}
    strict = {name: policy == DOCS_POLICY and not inline for name, (policy, inline) in pages.items()}
    check(all(strict.values()),
          'docs.html and the front page have the content security policy that common.py names (scripts only from the '
          'site), and no script written into the page' + ('' if all(strict.values()) else ' %s' % strict))

    search_in_docs(page, site)

    page.goto(site + 'docs.html#%E0')
    first = page.evaluate("[...document.querySelectorAll('article.doc')].filter(a => !a.hidden).map(a => a.id)")
    check(first == ['overview'], 'docs.html shows its first document when the address is no proper encoding, as one '
                                 'typed by hand can be (#%%E0) %s' % first)
    page.goto(site + 'docs.html')
    cut = page.evaluate(CUT_IN_TABLES)
    page.set_viewport_size({'width': 390, 'height': 844})
    page.goto(site + 'docs.html')
    cut += page.evaluate(CUT_IN_TABLES)
    check(not cut, 'in the tables of docs.html, wide and on a phone, no name in code is cut between two letters, '
                   'digits or underscores: a line of code breaks only beside another character, or the table scrolls'
          + (': %s' % cut[:3] if cut else ''))
    bars = {}
    for width in (1440, 900, 700, 390):                   # the bar's links on the name's row, on a row of their own
        page.set_viewport_size({'width': width, 'height': 844})
        for address in ('index.html', 'docs.html'):
            page.goto(site + address)
            bars['%s %d' % (address, width)] = page.evaluate('''() => [
                Math.round(document.querySelector('.site-head .brand').getBoundingClientRect().top),
                Math.round(document.querySelector('.site-head').getBoundingClientRect().height),
                parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)]''')
    wrong = {key: value for key, value in bars.items() if value[0] < 6 or value[1] > value[2]}
    check(not wrong, 'the bar at the top of the website leaves room above the name, on one row or on two, and never '
                     'covers a heading that an address leads to (1440, 900, 700 and 390 px wide)'
          + (': %s' % wrong if wrong else ''))
    widths = []
    for address in (site, site + 'docs.html#reference'):
        page.goto(address)
        widths.append(page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'))
    check(widths == [0, 0], 'the front page and docs.html fit a phone’s width, with no sideways scroll %s' % widths)
    page.close()
    outside = [request for request in requests if not request.startswith(site)]
    check(not outside, 'the website asks nothing of another site' + (': ' + outside[0] if outside else ''))
    no_errors(errors)


# Where the name in each .brand of a page leads: the address of the link that holds it, or None where it is text
NAMES = '''() => [...document.querySelectorAll('.brand')].map(brand => {
    const walker = document.createTreeWalker(brand, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.trim() || node.parentElement.closest('.logo')) continue;
      const link = node.parentElement.closest('a[href]');
      return link ? link.getAttribute('href') : null;
    }
    return 'no name'; })'''


def logos_on_the_website(page, site, about):
    """Elsewhere the logo leads to the website; on the website it leads to the front page, in the same tab. In the
    bar, it is one link with the name and version, as it always was; in the foot, a link of its own, with a name for
    screen readers and a tooltip, beside the name, which is text. So on the front page and on docs.html, which takes
    the website's bar and foot. Keyboard focus shows on the foot's logo, and a click on it from docs.html opens the
    front page in the same tab."""
    label = about['title'] + ' website'
    wanted = [[['index.html', '', [], None, '', True], ['index.html', '', [], label, label, True]],   # bar, foot
              ['index.html', None]]
    found = {}
    for address in ('index.html', 'docs.html'):
        page.goto(site + address)
        found[address] = [logo_links(page), page.evaluate(NAMES)]
    wrong = {address: logos for address, logos in found.items() if logos != wanted}
    check(not wrong, 'on the front page and on docs.html, the logo leads to the front page, in the same tab: in the '
                     'website’s bar it is one link with the name, and in its foot a link of its own, named “%s” for '
                     'screen readers and in its tooltip, beside the name, which is text' % label
          + ('' if not wrong else ': %s' % wrong))
    page.goto(site + 'docs.html')
    focus = focus_shows(page, '.site-foot nav a', '.site-foot .brand a')
    tabs = len(page.context.pages)
    page.context.route(other_site, answer_for_other_site)        # a wrong link asks nothing of another site
    try:
        with page.expect_navigation(timeout=5000):
            page.click('.site-foot .logo', timeout=5000)
        clicked = [page.url, len(page.context.pages) - tabs]
    except Exception as e:                              # no link, or not to this tab: the check says so
        clicked = [str(e).splitlines()[0], len(page.context.pages) - tabs]
    page.context.unroute(other_site, answer_for_other_site)
    is_right = focus[0] and clicked == [site + 'index.html', 0]
    check(is_right, 'keyboard focus shows on the logo in the website’s foot, and a click on it from docs.html opens '
                    'the front page in the same tab' + ('' if is_right else ': %s %s' % (focus[1], clicked)))


def icons_on_the_website(browser, site):
    """The front page, docs.html and the demo declare LeanBrowse's icon for the browser's tab, and each icon, a file
    of the site, loads and decodes under the page's own policy, in a subfolder of a web server, as on GitHub Pages."""
    for name, address in (('front page', site), ('docs.html', site + 'docs.html'),
                          ('demo', site + demo_website.APP + '/')):
        is_right, seen = has_tab_icons(tab_icons(browser, address))
        check(is_right, 'the website’s %s declares LeanBrowse’s icon for the tab, and each of its files loads and '
                        'decodes under the page’s own policy, in a subfolder of the site%s' % (name, seen))


# The front page's section for a project that does not use LeanArchitect yet, which the grey line under the hero's
# eyebrow leads to
NOT_YET = 'leanarchitect'
AGENT_TASK = 'for-your-agent/set-up-leanarchitect'     # the part of docs.html with the task that the section names


def not_yet_links(about):
    """The links of that section, in order: LeanArchitect; For your agent, as Markdown on GitHub at the tag of this
    version, for an agent, and in docs.html at the task AGENT_TASK, to read; and Getting started's steps, to follow by
    hand. The tag is pushed only with the release, so the address on GitHub is read, never fetched."""
    raw = about['repository-code'].replace('https://github.com/', 'https://raw.githubusercontent.com/', 1)
    return ['https://github.com/hanwenzhu/LeanArchitect', '%s/v%s/docs/for-your-agent.md' % (raw, about['version']),
            'docs.html#' + AGENT_TASK, 'docs.html#getting-started/3-prepare-a-project']


def not_yet_leanarchitect(page, site, about):
    """The front page has a section for a project that does not use LeanArchitect yet, with the links of
    not_yet_links(), each part of docs.html they name being there. It names the task for an agent, in quotes, as
    docs.html's heading at AGENT_TASK does, so that the agent need not ask which one. A short grey line under the
    hero's eyebrow, above the title, leads to that section, and a click on it shows the section."""
    page.goto(site)
    seen = page.evaluate('''key => {
        const section = document.getElementById(key), eyebrow = document.querySelector('.hero .eyebrow');
        const line = eyebrow && eyebrow.nextElementSibling, link = line && line.querySelector('a[href]');
        return {
          section: !!section && section.matches('main > section'),
          heading: section && section.querySelector('h2') ? section.querySelector('h2').textContent : '',
          links: section ? [...section.querySelectorAll('a[href]')].map(a => a.getAttribute('href')) : [],
          text: section ? section.textContent.replace(/\\s+/g, ' ') : '',
          line: line ? [line.tagName, line.textContent.trim(), line.querySelectorAll('a').length,
                        line.nextElementSibling && line.nextElementSibling.tagName] : [],
          href: link ? link.getAttribute('href') : '',
          grey: link ? [getComputedStyle(link).color, getComputedStyle(document.querySelector('.hero .lead')).color]
                     : [],
        };
    }''', NOT_YET)
    wanted = not_yet_links(about)
    docs = page.request.get(site + 'docs.html').text()
    ids = set(re.findall(r'\bid="([^"]+)"', docs))
    heading = re.search(r'<h2 id="%s">(.*?)</h2>' % re.escape(AGENT_TASK), docs, re.S)
    task = html.unescape(re.sub(r'<[^>]+>', '', heading.group(1))).strip() if heading else None
    parts = [link.partition('#')[2] for link in wanted if link.startswith('docs.html#')]
    if seen['href'] == '#' + NOT_YET:
        page.click('.hero .eyebrow + * a')
        page.wait_for_timeout(300)
    shown = page.evaluate('''key => { const section = document.getElementById(key);
        return [location.hash, section ? Math.round(section.getBoundingClientRect().top) : null, innerHeight]; }''',
                          NOT_YET)
    is_right = (seen['section'] and 'LeanArchitect' in seen['heading'] and seen['links'] == wanted
                and task and '“%s”' % task in seen['text']
                and all(part in ids for part in parts)
                and seen['line'][:1] + seen['line'][2:] == ['P', 1, 'H1'] and len(seen['line'][1]) <= 40
                and seen['href'] == '#' + NOT_YET and seen['grey'][:1] == seen['grey'][1:]
                and shown[0] == '#' + NOT_YET and shown[1] is not None and 0 <= shown[1] < shown[2] / 2)
    check(is_right, 'the front page has a section for a project without LeanArchitect yet (#%s), which links to '
                    'LeanArchitect, to For your agent on GitHub at v%s and in docs.html at its task “%s”, which it '
                    'names, and to Getting started’s steps, each part of docs.html it names being there; a short line '
                    'under the eyebrow, grey as the lead, leads to that section' % (NOT_YET, about['version'], task)
          + ('' if is_right else ': %s %s %s' % (seen, [part for part in parts if part not in ids], shown)))


def other_site(url):
    return url.startswith('https:')


def answer_for_other_site(route):
    route.fulfill(status=200, content_type='text/html', body='')


def own_folder_from_demo(page, site):
    """The front page's way to try LeanBrowse on your own project with nothing to install, under a heading that
    says so, followed as the words under it say: their link leads to the demo, which shows a project; there the
    project's name opens the menu, and the item that the words name in quotes opens the browser's chooser of a
    folder. The words also say that nothing leaves the computer, as the browser may ask to “upload” the files."""
    page.goto(site)
    words, index = page.evaluate(r'''() => {
        const heading = [...document.querySelectorAll('#download h3')]
          .find(h => /nothing to install/i.test(h.textContent));
        const under = [];                                 // what lies under it, up to the next heading
        for (let next = heading && heading.nextElementSibling; next && !/^H\d$/.test(next.tagName);
             next = next.nextElementSibling) under.push(next);
        const links = [...document.querySelectorAll('#download a[href]')];
        return [under.map(element => element.textContent).join(' '),
                links.findIndex(link => under.some(element => element.contains(link)))];
    }''')
    words = ' '.join(words.split())
    named, link = re.search(r'“([^”]+)”', words), page.locator('#download a[href]').nth(index)
    address = link.evaluate('a => a.href') if index >= 0 else ''
    shown = chooser = None
    if address == site + demo_website.APP + '/index.html' and named and re.search(r'project.s name', words):
        link.click()
        wait_until(page, 'isReady')
        shown = [page.url.split('#')[0], page.is_hidden('#empty'), page.inner_text('#project-name')]
        page.click('#project-name')
        item = page.locator('#project-menu button').filter(
            has=page.locator('b', has_text=re.compile('^%s$' % re.escape(named.group(1)))))
        if item.count() == 1 and item.is_visible():
            with page.expect_file_chooser(timeout=5000) as chosen:
                item.click()
            chooser = [chosen.value.is_multiple(), chosen.value.element.get_attribute('webkitdirectory') is not None]
    is_right = (shown is not None and shown[0] == address and shown[1] and shown[2] and chooser == [True, True]
                and 'nothing leaves your computer' in words.lower())
    check(is_right, 'the front page offers LeanBrowse on your own project with nothing to install, under a heading '
                    'that says so, and says that nothing leaves the computer: the link under it leads to the demo, '
                    'which shows a project; there the project’s name opens a menu whose item %s opens the '
                    'browser’s chooser of a folder' % (named.group(0) if named else '(none named)')
          + ('' if is_right else ': %s %s %s %s' % (words[:60] or 'no such heading in #download', address, shown,
                                                    chooser)))


def docs_converter(tmp):
    """tools/docs_html.py reads what the documents use, as GitHub shows it, and stops at what it does not know."""
    print('docs.html from Markdown · tools/docs_html.py')
    folder = os.path.join(tmp, 'docs-repository', 'docs')
    write_tree(os.path.dirname(folder), {'tools/x.py': ''})
    write_tree(folder, {
        'README.md': '# Index\n\n| If you want to … | read |\n| --- | --- |\n| begin | [Start here](a.md) |\n'
                     '| a table | [More](a.md#a-table) |\n',
        'a.md': '# Start\n\nSome **bold with `code`** and *emphasis*, maths $u \\to v$, an escaped \\* star, '
                '[a file](../tools/x.py), [a folder](../tools) and [the start](#start).\n\n'
                '## A table\n\n| Left | Right |\n| :--- | ---: |\n| `a \\| b` | 2 |\n\n'
                '## A table\n\n- An item\n- An item with a table under it:\n\n  | x | y |\n  | --- | --- |\n'
                '  | 1 | 2 |\n- A last item\n\n> [!WARNING]\n> Careful: `x`.\n\n```math\n\\sum_i i\n```\n\n'
                '```lean\ntheorem t : 1 < 2 := by decide\n```\n\n'
                '<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="images/d.png">\n'
                '  <img src="images/l.png" alt="A &amp; B">\n</picture>\n\n'
                '<sub>A caption with [a link](https://example.org/a_(b)).</sub>\n\n'
                '<details>\n<summary>More</summary>\n\nInside.\n\n</details>\n'})
    about = {'title': 'T', 'version': '9.9', 'repository-code': 'https://github.com/o/r',
             'url': 'https://o.example/r/'}
    site = ('<header class="site-head"><nav class="site-nav"><a href="#demo">D</a><a href="docs.html">Docs</a></nav>'
            '</header><main>{{projects}}</main><footer class="site-foot">The foot</footer>')
    made = docs_html.page(folder, 'https://github.com/o/r', about, 'demo/', site=site)
    wanted = [
        '<li data-doc="overview"><a href="#overview">Overview</a>', '<li data-doc="a"><a href="#a">Start here</a>',
        '<a href="#a/a-table">More</a>', '<h2 id="a/a-table">A table</h2>', '<h2 id="a/a-table-1">A table</h2>',
        '<strong>bold with <code>code</code></strong>', '<em>emphasis</em>', '<span class="math">u \\to v</span>',
        'an escaped * star', 'href="https://github.com/o/r/blob/main/tools/x.py"',
        'href="https://github.com/o/r/tree/main/tools"', '<a href="#a/start">the start</a>',
        '<th>Left</th><th class="right">Right</th>', '<td><code>a | b</code></td><td class="right">2</td>',
        '<li>An item with a table under it:\n<div class="table">', '<li>A last item</li>',
        '<div class="alert warning"><p class="alert-title">Warning</p><p>Careful: <code>x</code>.</p></div>',
        '<div class="math display">\\sum_i i</div>', '<pre><code data-lang="lean">theorem t : 1 &lt; 2',
        'srcset="docs/images/d.png"', 'src="docs/images/l.png" alt="A &amp; B"',
        '<sub>A caption with <a href="https://example.org/a_(b)">a link</a>.</sub>',
        '<details>\n<summary>More</summary>', '<p>Inside.</p>', '<a href="index.html#demo">',
        '<a href="docs.html" aria-current="page">', '<title>Documentation · T</title>',
        '<script src="demo/vendor/katex/katex.min.js"></script>\n<script src="js/docs.js"></script>',
        'href="demo/vendor/katex/katex.min.css"', '</main>\n\n<footer class="site-foot">The foot</footer>']
    missing = [piece for piece in wanted if piece not in made] + ['Back to T'] * ('Back to T' in made)
    check(not missing, 'docs.html reads headings with GitHub’s names, emphasis, code, maths, links in and out of '
                       'docs/, tables, a table in a list, alerts, pictures and details as GitHub shows them; on the '
                       'website, in its bar and foot' + (': missing %r' % missing[0] if missing else ''))

    write_tree(folder, {'b.md': '# Number\n\n## Number\n\n## Number-1\n\n1. 1\n\nAfter the list.\n'})
    made = docs_html.Document(folder, 'b.md', 'b', {}, 'https://github.com/o/r').html()
    os.remove(os.path.join(folder, 'b.md'))
    ids = re.findall(r' id="([^"]*)"', made)
    check(ids == ['b/number', 'b/number-1', 'b/number-1-1'] and made.endswith('</ol>\n<p>After the list.</p>'),
          'docs.html gives no two headings one name, numbering them as GitHub does, and ends a list before the '
          'paragraph after it, also where an item holds only its own number: %s' % ids)

    local = docs_html.page(folder, None, about, '')
    wanted = ['href="tools/x.py"', 'href="tools"', '<a href="#a/a-table">More</a>', 'src="docs/images/l.png"',
              '<a class="logo-link" href="https://o.example/r/" target="_blank" rel="noopener noreferrer"',
              'aria-label="T website" title="T website"', 'href="index.html">T<span class="version">',
              '<a href="index.html">Back to T</a>',
              '<a href="https://github.com/o/r">GitHub', '<span class="version">v9.9</span>',
              'href="vendor/katex/katex.min.css"', '<script src="vendor/katex/katex.min.js"></script>']
    missing = [piece for piece in wanted if piece not in local]
    wrong = [piece for piece in ('demo/', '/blob/', '/tree/', 'site-foot', '{{') if piece in local]
    check(not missing and not wrong,
          'docs.html for a download links out of docs/ to the files beside it, not to GitHub, and its bar leads '
          'back to LeanBrowse beside it, by its name and by “Back to”; its logo leads to the website (url)'
          + (': %r' % (missing + wrong)[0] if missing or wrong else ''))

    refused = []
    for name, text in [('script', 'Text <script>alert(1)</script>\n'), ('handler', '<img src="x" onerror="y">\n'),
                       ('mermaid', '```mermaid\nflowchart LR\n  a --> b\n```\n'), ('underlined', 'Title\n===\n'),
                       ('open code', '```lean\ntheorem t\n'), ('out of the repository', '[x](../../elsewhere)\n'),
                       ('from the root', '[x](%2Fusr)\n'), ('a NUL', 'A mark: \0000\0\n'),
                       ('quotes in quotes', '>' * 5000 + ' deep\n')]:
        write_tree(folder, {'bad.md': text})
        try:
            docs_html.Document(folder, 'bad.md', 'bad', {}, 'https://github.com/o/r').html()
        except ValueError:
            refused.append(name)
        except (IndexError, RecursionError):
            pass                                          # it stops, but does not say why
    check(len(refused) == 9, 'docs.html is not made from a document with a script, an event handler, a Mermaid '
                             'diagram, an underlined heading, a code block left open, a link out of the repository, a '
                             'NUL, or quotes thousands deep: the build stops (%s)' % ', '.join(refused))
    os.remove(os.path.join(folder, 'bad.md'))

    odd = 'x"onclick="y.md'
    write_tree(folder, {odd: '# Odd\n'})
    try:
        made, refused = docs_html.page(folder, 'https://github.com/o/r', about, ''), False
    except ValueError:
        made, refused = '', True
    os.remove(os.path.join(folder, odd))
    check(refused and 'onclick' not in made, 'docs.html is not made from a document whose file name is more than '
                                             'letters, digits and -: the name goes into ids and links')

    tricked = docs_html.page(folder, 'https://github.com/o/r', dict(about, title='T {{version}}'), '')
    check('T {{version}}' in tricked and 'T 9.9' not in tricked,
          'what CITATION.cff says goes into the frame of docs.html as it is: {{version}} in the title stays text')

    write_tree(tmp, {'secret.md': '# A secret\n\nNot for the website.\n'})
    os.symlink(os.path.join(tmp, 'secret.md'), os.path.join(folder, 'linked.md'))
    try:
        made, refused = docs_html.page(folder, 'https://github.com/o/r', about, ''), False
    except ValueError:
        made, refused = '', True
    os.remove(os.path.join(folder, 'linked.md'))
    check(refused and 'Not for the website' not in made,
          'docs.html is not made from a document that is a symbolic link: it could lead to any file of the computer')


def docs_links_pointed(tmp):
    """point_to_docs points the page's links to the Markdown at docs.html, for a download as for the website, and
    returns the addresses it wrote; a comment that names a document is left as it is."""
    app = os.path.join(tmp, 'pointed')
    comment = '/* docs/algorithms.md explains each step. */\n'
    write_tree(app, {
        'index.html': '<p><a href="docs/getting-started.md" target="_blank">Getting started</a></p>\n',
        'js/app/open.js': "const prepare = { text: 'Prepare', href: 'docs/getting-started.md#3-prepare-a-project' };\n",
        'js/layout.js': comment + 'const more = `<a href="docs/user-guide.md#arrows">More</a>`;\n',
        'js/none.js': 'const nothing = 1;\n',
        'js/agent.js': "const agent = { href: 'docs/for-your-agent.md' };\n"})
    written = docs_html.point_to_docs(app, 'docs.html')
    is_right = (written == ['docs.html#getting-started', 'docs.html#for-your-agent',
                            'docs.html#getting-started/3-prepare-a-project', 'docs.html#user-guide/arrows']
                and read_text(app, 'js', 'layout.js') == comment + 'const more = `<a href="docs.html#user-guide/arrows">'
                                                                 'More</a>`;\n'
                and "href: 'docs.html#getting-started/3-prepare-a-project'" in read_text(app, 'js', 'app', 'open.js')
                and 'href="docs.html#getting-started"' in read_text(app, 'index.html')
                and read_text(app, 'js', 'agent.js') == "const agent = { href: 'docs.html#for-your-agent' };\n")
    try:
        docs_html.point_to_docs(app, 'docs.html')        # nothing left to point: the page's links have changed
        refused = False
    except ValueError:
        refused = True
    check(is_right and refused, 'point_to_docs points the page’s links to docs/*.md at docs.html, in HTML and in '
                                'scripts, For your agent among them, says which addresses it wrote, leaves a comment '
                                'that names a document as it is, and stops when it finds no link'
          + ('' if is_right else ': %s' % written))


# each file of .github/workflows: what starts it, and the permissions of the whole and of its jobs, in order
WORKFLOWS = {
    'checks.yml': (['push', 'pull_request'], ['contents: read']),
    'website.yml': (['workflow_dispatch', 'schedule'],
                    ['{}', 'contents: read', 'contents: read', 'pages: write id-token: write']),
}


def indented(text, key):
    """What each `key:` of a workflow holds: the rest of its line, and the lines further in than the key."""
    found, depth = [], None
    for line in text.splitlines():
        indent = len(line) - len(line.lstrip())
        if depth is not None and line.strip() and indent <= depth:
            depth = None
        start = re.match(r'((?: |- )*)%s:(.*)' % key, line)
        if start and depth is None:
            depth = len(start.group(1))
            found.append([start.group(2)])
        elif depth is not None:
            found[-1].append(line)
    return found


def workflow_pins():
    """The workflows of .github/ run only what was fixed in advance: each action at a full commit, elan from a release
    checked against its SHA-256, Playwright and what it needs at versions with hashes; no checkout leaves a token
    behind; each starts and may do only what WORKFLOWS says, and no script has text of GitHub's written into it, which
    could be a command; and website.yml compiles, each in a job of its own, the projects that BUILT names."""
    workflows = os.path.join(ROOT, '.github', 'workflows')
    if not os.path.isdir(workflows):
        print('(this copy of LeanBrowse has no .github/workflows: their pins were not checked)')
        return
    texts = {name: re.sub(r'(?m)(^|\s)#.*', '', read_text(workflows, name)) for name in sorted(os.listdir(workflows))
             if name.endswith(('.yml', '.yaml'))}
    uses = [found for text in texts.values() for found in re.findall(r'uses:\s*(\S+)', text)]
    loose = [found for found in uses if not re.fullmatch(r'[\w.-]+/[\w./-]+@[0-9a-f]{40}', found)]
    steps = [step for text in texts.values() for step in re.split(r'\n +- ', text) if 'actions/checkout@' in step]
    leaves_token = [step for step in steps if not re.search(r'\n +persist-credentials: false(\n|$)', step)]
    check(uses and not loose and steps and not leaves_token,
          'each action of the workflows is pinned to a full commit, and no checkout leaves a token behind'
          + (': %s' % (loose + leaves_token)[0] if loose or leaves_token else ''))
    allowed = {name: ([key for block in indented(text, 'on') for key in re.findall(r'(?m)^  (\w+):', '\n'.join(block))],
                      [' '.join(' '.join(block).split()) for block in indented(text, 'permissions')])
               for name, text in texts.items()}
    check(allowed == WORKFLOWS, 'the workflows are those of WORKFLOWS, and start and may do only what it says'
          + ('' if allowed == WORKFLOWS else ': %s' % allowed))
    scripts = ['\n'.join(block) for name in texts for block in indented(read_text(workflows, name), 'run')]
    check(scripts and not any('${{' in script for script in scripts),
          'no script of the workflows has text of GitHub’s written into it (${{ … }}): it comes in variables')
    checks = texts.get('checks.yml', '')                  # its last two steps: Python 3.9, then the tools
    last = ([''] + re.split(r'\n +- (?=uses:|name:)', checks))[-2:]
    wrong = [step for step in last if re.findall(r'\n +if: *(.*)', step) != ["matrix.browser == 'chromium'"]]
    untried = [tool for tool in ('cache.py', 'serve.py', 'website.py', 'release.py')
               if 'python tools/' + tool not in last[1]]
    check(not wrong and not untried and '- browser: chromium\n' in checks and "python-version: '3.9'" in last[0]
          and 'assert sys.version_info[:2] == (3, 9)' in last[1],
          'checks.yml runs the tools with Python 3.9 too, the oldest that the documents promise, in the job of '
          'Chromium, after asking the Python that runs for its version: cache.py, serve.py, website.py and release.py'
          + (': not %s' % untried if untried else ': %s' % wrong[0][:80] if wrong else ''))
    demo = texts.get('website.yml', '')
    matrix = re.search(r'project:\s*\[([^\]]*)\]', demo)
    compiled = sorted(name.strip() for name in matrix.group(1).split(',')) if matrix else []
    check(compiled == sorted(demo_website.BUILT) and not re.search(r'\|\s*(?:sh|bash)\b', demo)
          and re.search(r'ELAN_SHA256: [0-9a-f]{64}\n', demo) and 'sha256sum --check' in demo,
          'website.yml compiles each project of BUILT in a job of its own, installs elan only after checking it '
          'against a pinned SHA-256 (sha256sum --check), and pipes no script into a shell')
    taken = re.findall(r'uses: actions/download-artifact@.*\n\s+with:\n\s+name: (\S+)\n\s+path: (.+)\n', demo)
    check(taken == [(name, '${{ runner.temp }}/compiled/' + name) for name in compiled]
          and demo.count('actions/download-artifact@') == len(taken),
          'website.yml takes what each compile job handed over by its name, into the folder where demo_website.py '
          'looks for it (%s)' % ', '.join(name for name, _ in taken))
    requirements = re.sub(r'\\\n', ' ', read_text(ROOT, 'tools', 'requirements-dev.txt'))
    entries = [line for line in requirements.splitlines() if line.strip() and not line.startswith('#')]
    check(entries and all(re.match(r'[\w.-]+==[\w.]+ ', line) and '--hash=sha256:' in line for line in entries),
          'tools/requirements-dev.txt names one version of each package the checks install, with its hashes')
