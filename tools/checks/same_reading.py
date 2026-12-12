"""Checks that a project reads the same however it is opened: as a cached copy that tools/cache.py made, or through
the file input, which every browser opens a folder with; that the file input stops at the limits of tools/cache.py;
and that it reads a compiled blueprint whose files are named with colons. It also checks that tools/cache.py reads
the settings, the title and the files of the build as the page does, which projects it refuses, and the site of
your own projects that tools/website.py puts together from such copies. LeanBrowse's own demo website has its
checks in demo_site.py.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

import cache
import website
from checks.common import (EXAMPLE, FIXTURES, ROOT, VERSO_SAMPLE, ask, check, choose_folder, copy_scripts, no_errors,
                           open_folder, open_page, read_text, run_tool, write_tree)
from checks.hostile import lake_hash

# Some ways to import Architect that the page accepts, and some projects that it refuses; tools/tests/declarations.js
# tests the page on samples of its own
WITH_ARCHITECT = [
    'import Mathlib\nimport Architect\n',
    '  import Architect\n',
    'module\npublic import Architect\n',
    'import all Architect\n',
    'import Architect.Attribute\n',
    'import Architect\n-- import VersoBlueprint\nimport VersoBlueprintExtras\n',
    'import\N{ZERO WIDTH NO-BREAK SPACE}Architect\n',            # a space to JavaScript, not to Python's \s
]
WITHOUT_ARCHITECT = [
    '',
    'import Architecture\n',
    '-- import Architect\n',
    '/-\nimport Architect\n-/\n',
    '/- a /- nested -/ import Architect -/\n',       # block comments nest
    'def s := "import Architect"\n',                 # an import in a string is none
    'import Architect\nimport VersoBlueprint\n',
    'import Architect\nimport\N{ZERO WIDTH NO-BREAK SPACE}VersoBlueprint\n',
    'import\x85Architect\n',                         # a space to Python's \s, not to JavaScript
]


def read_copy(browser, url, out, key):
    """What the page reads from a cached copy in the folder `out`: (snapshot, summary, script errors)."""
    page, errors = open_page(browser, url + '#' + key + '/map', scripts=copy_scripts(out, key))
    snapshot, summary = ask(page, 'snapshot'), ask(page, 'openProject')
    page.close()
    return snapshot, summary, errors


def read_folder(browser, url, folder):
    """What the page reads when it opens a folder: (snapshot, script errors)."""
    page, errors = open_page(browser, url)
    open_folder(page, folder)
    snapshot = ask(page, 'snapshot')
    page.close()
    return snapshot, errors


def copies_equal_folders(browser, url):
    print('a cached copy equals the opened folder')
    with tempfile.TemporaryDirectory() as tmp:
        for folder in (EXAMPLE, os.path.join(FIXTURES, 'core-build'), os.path.join(FIXTURES, 'configured')):
            copy_equals_folder(browser, url, folder, tmp)
        shipped_copy_is_fresh(tmp)
        page, errors = open_page(browser, url)          # for the page's own reader, to compare cache.py's with
        refused_by_cache(tmp, page)
        name_of_the_list(tmp)
        ids_fit_an_address(tmp)
        title_as_the_page_reads_it(page)
        title_past_the_input_limit()
        settings_as_the_page_reads_them(browser, page, tmp)
        build_as_the_page_reads_it(page)
        no_errors(errors)
        page.close()
        list_without_disk(tmp)
        places_without_disk(browser, url, tmp)
        code_in_subfolder(browser, url, tmp)
        own_website(tmp)
        website_without_links(tmp)
        website_log(tmp)


def copy_equals_folder(browser, url, folder, out):
    name = os.path.relpath(folder, ROOT).replace(os.sep, '/')
    key = 'check-' + os.path.basename(folder)
    run = run_tool('cache.py', folder, '--id', key, '--out', out)
    if run.returncode:
        check(False, 'cache.py runs on %s: %s' % (name, (run.stderr or run.stdout).strip()[-300:]))
        return
    cached, _, cached_errors = read_copy(browser, url, out, key)
    opened, opened_errors = read_folder(browser, url, folder)
    results = len(json.loads(cached)['nodes'])
    check(cached == opened and results > 0,
          '%s: cache.py and “Open a folder…” give the same %d results, links, outline and library names'
          % (name, results))
    no_errors(cached_errors + opened_errors)


def shipped_copy_is_fresh(out):
    def texts(*path):
        script = read_text(*path)
        copy = json.loads(script[script.index('] = ') + len('] = '):script.rindex(';')])
        return [(f['path'], f['text']) for f in copy['files']]
    shipped = texts(ROOT, 'examples', 'cached', 'first-project.js')
    check(shipped == texts(out, 'check-first-project.js'),
          'the cached copy of the example kept in examples/cached/ matches examples/first-project')


def refused_by_cache(tmp, page):
    project, out = os.path.join(tmp, 'verso'), os.path.join(tmp, 'out-verso')
    write_tree(project, VERSO_SAMPLE)
    run = run_tool('cache.py', project, '--out', out)
    check(run.returncode == 1 and 'uses Verso Blueprint' in run.stderr and not os.path.exists(out),
          'cache.py saves nothing from a Verso Blueprint project, and says why')

    heads, tail = WITH_ARCHITECT + WITHOUT_ARCHITECT, 'theorem a : True := trivial\n'
    accepted = [cache.why_refused([{'path': 'A.lean', 'text': head + tail}]) is None for head in heads]
    by_page = page.evaluate('''([heads, tail]) => heads.map(head => {
      const { stats } = LeanBrowseParser.parseProject([{ path: 'A.lean', text: head + tail }]);
      return stats.importsArchitect && !stats.versoFile;
    })''', [heads, tail])
    check(accepted == by_page == [True] * len(WITH_ARCHITECT) + [False] * len(WITHOUT_ARCHITECT),
          'cache.py accepts %d ways to import Architect that the page accepts, and refuses %d projects that the page '
          'refuses' % (len(WITH_ARCHITECT), len(WITHOUT_ARCHITECT)))


def name_of_the_list(tmp):
    """data/index.js lists the copies, so a copy of a project in a folder called index cannot have that name."""
    project, out = os.path.join(tmp, 'index'), os.path.join(tmp, 'out-index')
    write_tree(project, {'A.lean': 'import Architect\n'})
    run_tool('cache.py', EXAMPLE, '--out', out)
    before = read_text(out, 'index.js')
    run = run_tool('cache.py', project, '--out', out)
    check(run.returncode == 1 and '--id' in run.stderr and read_text(out, 'index.js') == before,
          'cache.py asks for another name when a project is called index, and leaves the list of copies alone')


def ids_fit_an_address(tmp):
    """A copy's id goes as it is into the page's addresses (#id/map) and into the address of its file
    (data/<id>.js), where a space, #, %, / or a letter beyond a to z would break them: cache.py refuses such an --id."""
    out = os.path.join(tmp, 'out-ids')
    refused = {key: run_tool('cache.py', EXAMPLE, '--id', key, '--out', out)
               for key in ('notes #1', 'notes 1', '100%', 'a/b', 'é')}
    wrote = sorted(os.listdir(out)) if os.path.isdir(out) else []
    taken = run_tool('cache.py', EXAMPLE, '--id', 'Notes_1-b', '--out', out)
    check(all(run.returncode == 1 and '--id' in run.stderr for run in refused.values()) and not wrote
          and taken.returncode == 0 and os.path.isfile(os.path.join(out, 'Notes_1-b.js')),
          'cache.py takes an --id of letters a to z, digits, - and _ (Notes_1-b), and refuses another, which would '
          'break the page’s addresses, writing nothing (%s)' % ', '.join(repr(key) for key in refused))


# Texts of web.tex, which may input front.tex
TITLES = [
    '% \\title{Old}\n\\title{Weighted {\\em independent} sets: \\{a\\}}\n\\author{A}\n',
    '% \\title{Old}\n\\input{front}\n',
    '% old\r\\title{After a line end}\r',            # a comment ends at any of JavaScript's four line ends
    '% old\N{LINE SEPARATOR}\\title{After a line end}',
    '% old\N{PARAGRAPH SEPARATOR}\\title{After a line end}',
    '\\title\N{ZERO WIDTH NO-BREAK SPACE}{After a space}',     # spaces are JavaScript's, not those of Python's \s
    '\\title\x85{Not after a space}',
    '\\title{\x1c Not a space }',
    '\\input{\N{ZERO WIDTH NO-BREAK SPACE}front }\n',
]
FRONT = '\\title {In {another} file}\n'


def title_as_the_page_reads_it(page):
    """The project menu names a copy by the title that cache.py read in web.tex: it must be the one the page reads
    (followInputs and readTitlePage in js/parser/latex.js), with braces inside it, and not one in a comment."""
    web = 'blueprint/src/web.tex'
    found = [cache.blueprint_title([{'path': web, 'text': text}, {'path': 'blueprint/src/front.tex', 'text': FRONT}],
                                   web) for text in TITLES]
    by_page = page.evaluate('''([texts, front]) => texts.map(text => {
      const files = [{ path: 'blueprint/src/web.tex', text }, { path: 'blueprint/src/front.tex', text: front }];
      const { meta } = LeanBrowseParser.parseProject(files, { name: '(none)' });
      return meta.title === '(none)' ? null : meta.title;
    })''', [TITLES, FRONT])
    check(found == by_page and found[:2] == ['Weighted {\\em independent} sets: \\{a\\}', 'In {another} file'],
          'cache.py reads the title in web.tex as the page does: braces inside it are kept, a title in a comment '
          'does not count, one in a file that web.tex inputs does, a comment ends at any line end, and the spaces '
          'are those of JavaScript (%d texts%s)'
          % (len(TITLES), ''.join('; %r, the page %r' % pair for pair in zip(found, by_page) if pair[0] != pair[1])))


def title_past_the_input_limit():
    """An \\input that would pass 5 million characters is not read, by cache.py as by the page (followInputs in
    js/parser/latex.js), which counts in UTF-16 units: 𝔼 counts as two. One that fits exactly is read. The page's
    side is tested in tools/tests/outline.js."""
    web = 'blueprint/src/web.tex'
    last = '\\title{T}'

    def title(big):
        return cache.blueprint_title([{'path': web, 'text': '\\input{big}\n\\input{last}\n'},
                                      {'path': 'blueprint/src/big.tex', 'text': big},
                                      {'path': 'blueprint/src/last.tex', 'text': last}], web)
    room = 5000000 - len(last)
    found = [title('x' * room), title('x' * (room + 1)), title('𝔼' * 10 + 'x' * (room - 19))]
    check(found == ['T', None, None],
          'cache.py reads an \\input that fits within 5 million characters, counted in UTF-16 units, and not one '
          'that would pass that mark, as tools/tests/outline.js expects of the page (%r)' % found)


# Texts of leanbrowse.config.js, which the browser runs as a script and cache.py reads
CONFIG_SCRIPTS = [
    "// window.LEANBROWSE_CONFIG = { skipFolders: ['a'] };\nwindow.LEANBROWSE_CONFIG = { skipFolders: ['b'] };\n",
    "/* window.LEANBROWSE_CONFIG = { skipFolders: ['a'] }; */ window.LEANBROWSE_CONFIG = { skipFolders: ['b'] };\n",
    "window.LEANBROWSE_CONFIG = { // a note\r skipFolders: ['b'] };\r",
    "window.LEANBROWSE_CONFIG = { // a note\N{LINE SEPARATOR} skipFolders: ['b'] };",
    "window.LEANBROWSE_CONFIG = { // a note\N{PARAGRAPH SEPARATOR} skipFolders: ['b'] };",
    "window.LEANBROWSE_CONFIG =\N{ZERO WIDTH NO-BREAK SPACE}{ skipFolders:\xa0['b'] };",
    "window.LEANBROWSE_CONFIG = { skipFolders:\x1c['b'] };",          # JavaScript cannot run these two
    "window.LEANBROWSE_CONFIG = { a\xb2: 1, skipFolders: ['b'] };",
]
# Texts of a project's leanbrowse.json, which the page reads with JSON.parse and lays over the defaults
PROJECT_SETTINGS = [
    '{"paths": {"web": "doc/web.tex"}, "skipFolders": ["x"]}',
    '{"paths": {"web": "doc//web.tex"}}',
    '{"paths": {"web": "doc\\\\web.tex"}}',
    '{"paths": {"web": "/doc/web.tex"}}',
    '{"paths": {"web": "doc/web.tex"}, "skipFolders": ["x"], "view": {"start": NaN}}',
]


def settings_as_the_page_reads_them(browser, page, tmp):
    """Which files cache.py reads depends on the settings: it must find the same in them as the browser and the page
    (resolve in js/config.js), or refuse a leanbrowse.config.js that the browser cannot run."""
    def read_script(text):
        try:
            return cache.read_js_settings(text)
        except ValueError:
            return None
    blank = browser.new_page()                        # an empty page, which may run a script from a text
    by_browser = [blank.evaluate('''text => {
      delete window.LEANBROWSE_CONFIG;
      try { (0, eval)(text); } catch (e) { /* as a script that stops, or one that cannot run at all */ }
      return window.LEANBROWSE_CONFIG || null;
    }''', text) for text in CONFIG_SCRIPTS]
    blank.close()
    found = list(map(read_script, CONFIG_SCRIPTS))
    check(found == by_browser and found[0] == {'skipFolders': ['b']} and found[-1] is None,
          'cache.py reads leanbrowse.config.js as the browser runs it: an assignment in a comment does not count, a '
          'comment ends at any line end, the spaces are those of JavaScript, and a file that JavaScript cannot run '
          'is refused (%d texts%s)'
          % (len(CONFIG_SCRIPTS), ''.join('; %r, the browser %r' % pair for pair in zip(found, by_browser)
                                          if pair[0] != pair[1])))

    found = []
    for i, text in enumerate(PROJECT_SETTINGS):
        project = os.path.join(tmp, 'settings-%d' % i)
        write_tree(project, {cache.PROJECT_FILE: text})
        paths, skip, _, _ = cache.read_settings(project, repo=project)        # no leanbrowse.config.js there
        found.append([paths, skip])
    by_page = page.evaluate('''texts => texts.map(text => {
      const { config } = LeanBrowseConfig.resolve([[LeanBrowseConfig.PROJECT_FILE, text]]);
      return [config.paths, config.skipFolders];
    })''', PROJECT_SETTINGS)
    check(found == by_page and found[0][1] == ['x'] and found[-1][1] == cache.DEFAULT_SKIP,
          'cache.py takes the same paths and skipped folders from a leanbrowse.json as the page: a path with a '
          'backslash or an empty part is refused, and a file with NaN is not JSON (%d texts%s)'
          % (len(PROJECT_SETTINGS), ''.join('; %r, the page %r' % pair for pair in zip(found, by_page)
                                            if pair[0] != pair[1])))


def build_as_the_page_reads_it(page):
    """Which files of .lake's build are read, and the places in the compiled blueprint made relative, by cache.py as
    by the page (isBuildFile and withRelativePlaces in js/config.js): also for a name with a line break in it or at
    its end, and for a place written with digits other than 0-9, which is no place."""
    compiled = cache.COMPILED + '/A/B.artifacts/'
    paths = [compiled + 'a.tex', compiled + 'a.tex\n', compiled + 'a\rb.tex', cache.COMPILED + '/A/B.tex.trace',
             cache.BUILD + '/A/B.ilean', cache.BUILD + '/A/B.olean']
    found = [any(path.startswith(part + '/') and is_part(path) for part, is_part in cache.BUILD_PARTS)
             for path in paths]
    by_page = page.evaluate('paths => paths.map(path => LeanBrowseConfig.isBuildFile(path, ""))', paths)
    check(found == by_page == [True, False, False, True, True, False],
          'cache.py chooses the same files of .lake’s build to read as the page, also with a line break in a name '
          '(%r, the page %r)' % (found, by_page))

    places = ('% at /home/me/p/A/B.lean:1.0-2.0\n'
              '% at /home/me/p/A/B.lean:\N{ARABIC-INDIC DIGIT ONE}.0-2.0\n')
    files = [{'path': 'A/B.lean', 'text': ''}, {'path': compiled + 'a.tex', 'text': places}]
    found = cache.with_relative_places(files, '')[1]['text']
    by_page = page.evaluate('files => LeanBrowseConfig.withRelativePlaces(files, "")[1].text', files)
    check(found == by_page and found.startswith('% at A/B.lean:1.0-2.0\n'),
          'cache.py makes the places in the compiled blueprint relative as the page does, and leaves a line with '
          'other digits than 0-9 as the page leaves it (%r, the page %r)' % (found, by_page))


def list_without_disk(tmp):
    """The list of copies goes wherever the copies go, even onto a website: it must not say where projects lie."""
    out = os.path.join(tmp, 'out-list')
    older = [{'id': 'older', 'title': 'Older', 'folder': 'Older', 'source': '../Older', 'file': 'older.js'}]
    write_tree(out, {'index.js': 'window.LEANBROWSE_INDEX = (window.LEANBROWSE_INDEX || []).concat(%s);\n'
                                 % json.dumps(older)})
    run = run_tool('cache.py', EXAMPLE, '--out', out)
    text = read_text(out, 'index.js')
    listed = cache.read_list(os.path.join(out, 'index.js'))
    check(run.returncode == 0 and [entry['id'] for entry in listed] == ['older', 'first-project']
          and '"source"' not in text and 'examples/first-project' not in text and ROOT not in text,
          'the list of copies does not say where a project lies on this computer, and cache.py drops “source” '
          'from a list written before')


def places_without_disk(browser, url, tmp):
    """The compiled blueprint notes each result's place with a path on the disk where it was built, and Lake's traces
    hold such paths and the environment of the build: none of it may go into a copy. Collected, a place becomes
    relative to the project, and of a trace only its fingerprints are kept, by cache.py as by the page."""
    folder, out = os.path.join(FIXTURES, 'compiled'), os.path.join(tmp, 'out-places')
    run_tool('cache.py', folder, '--id', 'places', '--out', out)
    saved = read_text(out, 'places.js')
    copied = sorted(set(re.findall(r'% at [^\\]*', saved)))
    copy = json.loads(saved[saved.index('] = ') + len('] = '):saved.rindex(';')])
    traces = sorted([f['path'], f['text']] for f in copy['files'] if f['path'].endswith('.trace'))
    page, errors = open_page(browser, url)
    open_folder(page, folder)
    read = sorted(set(ask(page, 'placesRead')))
    traces_read = ask(page, 'tracesRead')
    no_errors(errors)
    page.close()
    check('/path/to/' not in saved and len(copied) == 17 and copied == read
          and all(re.fullmatch(r'% at Example/(MyNat|Extra)\.lean:[\d.-]+', place) for place in copied),
          'a cached copy keeps no path of the disk where the compiled blueprint was built: its places are '
          'relative to the project, as in the folder the page reads (%s)' % (copied[:1] or ['none']))
    check(len(traces) == 6 and traces == traces_read and not re.search(r'ELAN|LEAN_PATH|/path/to/', json.dumps(traces))
          and all(re.fullmatch(r'(source [0-9a-f]{16}\n)?depHash [0-9a-f]{16}\n', text) for _, text in traces),
          'of Lake’s traces, a cached copy keeps only the fingerprints, the same that the page keeps when it opens '
          'the folder: no path of the disk, no environment of the build (%d traces)' % len(traces))


def code_in_subfolder(browser, url, tmp):
    """Lean code in lean/, and built there: lean/.lake/build is read by cache.py and by "Open a folder…" alike."""
    project, out = os.path.join(tmp, 'Sub'), os.path.join(tmp, 'out-sub')
    shutil.copytree(os.path.join(FIXTURES, 'core-build'), os.path.join(project, 'lean'))
    run = run_tool('cache.py', project, '--id', 'check-sub', '--out', out)
    cached, summary, _ = read_copy(browser, url, out, 'check-sub')
    opened, _ = read_folder(browser, url, project)
    has_names = summary['librarySource'] == 'build' and summary['libraryNames'] > 0
    check(run.returncode == 0 and cached == opened and has_names,
          'Lean code in a subfolder with its build there (lean/.lake/build): cache.py and “Open a folder…” '
          'both read the build (%s marks of library names)' % summary['libraryNames'])


# ---------------------------------------------------------------- labels with a colon

# The results of Example/MyNat.lean in tools/fixtures/compiled that have no label of their own, in order: their label
# is their Lean name.
NAMED_BY_LEAN = ['MyNat', 'MyNat.zero_add', 'MyNat.succ_add', 'MyNat.add_comm']


def with_colons(project):
    """Write into `project` a copy of tools/fixtures/compiled whose labels all hold a colon, as in bp:main: bp: goes
    before each. LeanArchitect names the file of each result in the compiled blueprint after its label, so these
    files are named so too, such as Example/MyNat.artifacts/bp:def-nat-add.tex. Windows refuses a colon in a file
    name, so the repository holds none. The labels change in the Lean files, in what LeanArchitect wrote and in the
    names of its files; Lake's traces get the new hashes of the Lean files, so that the compiled blueprint stays up
    to date. Returns the paths of the files whose names hold a colon."""
    shutil.copytree(os.path.join(FIXTURES, 'compiled'), project)
    named_by_lean = iter(NAMED_BY_LEAN)
    for module in ('Example/MyNat', 'Example/Extra'):
        old = read_text(project, module + '.lean')
        new = old.replace('blueprint "', 'blueprint "bp:').replace('\\cref{', '\\cref{bp:')
        new = re.sub(r'^(@\[[^\]\n]*\bblueprint)$', lambda tag: '%s "bp:%s"' % (tag.group(1), next(named_by_lean)),
                     new, flags=re.M)
        trace = read_text(project, '.lake', 'build', 'lib', 'lean', module + '.trace')
        assert lake_hash(old) in trace, 'tools/fixtures/compiled: the trace of %s.lean has its hash' % module
        write_tree(project, {module + '.lean': new,
                             '.lake/build/lib/lean/%s.trace' % module: trace.replace(lake_hash(old), lake_hash(new))})
    assert next(named_by_lean, None) is None, 'tools/fixtures/compiled: a result labelled by its Lean name is missing'

    def labelled(line):
        """A line of what LeanArchitect wrote, with bp: before each label it names."""
        line = re.sub(r'^\\(newleannode|inputleannode|label)\{', r'\\\1{bp:', line)
        line = re.sub(r'^\\uses\{(.+)\}$', lambda found: '\\uses{%s}' % ','.join(
            'bp:' + label for label in found.group(1).split(',')), line)
        return line.replace('.artifacts/', '.artifacts/bp:').replace('\\cref{', '\\cref{bp:')
    compiled, renamed = os.path.join(project, '.lake', 'build', 'blueprint', 'module'), []
    for parent, _, names in os.walk(compiled):
        for name in names:
            if name.endswith('.tex'):
                text = read_text(parent, name)
                write_tree(parent, {name: '\n'.join(labelled(line) for line in text.split('\n'))})
            if parent.endswith('.artifacts'):
                os.rename(os.path.join(parent, name), os.path.join(parent, 'bp:' + name))
                renamed.append(os.path.relpath(os.path.join(parent, 'bp:' + name), project).replace(os.sep, '/'))
    return sorted(renamed)


def colon_labels_read(browser, url):
    """LeanArchitect names the file of each result in the compiled blueprint after its label, which mostly holds a
    colon, as bp:main.tex. Chrome's and Edge's folder picker hands over no such file. Through the file input, which
    every browser opens a folder with, such files are read and the compiled blueprint is used; in Chromium, a cached
    copy of the project reads the same. In WebKit the file input leaves .lake out, as Safari's does: there the
    compiled blueprint is not read, and lakeLeftOut has the page say why (hostile.py checks those words)."""
    name = browser.browser_type.name
    print('a compiled blueprint whose files are named after labels with a colon · %s' % name)
    if os.name == 'nt':
        print('  (not checked on Windows, which refuses a colon in a file name)')
        return
    with tempfile.TemporaryDirectory() as tmp:
        project = os.path.join(tmp, 'colons')
        named = with_colons(project)
        page, errors = open_page(browser, url)
        try:
            open_folder(page, project)
        except Exception as e:                    # the file input did not open
            check(False, '“Open a folder…” in %s opens the file input, which hands over files named with colons '
                  '(%s)' % (name, str(e).strip().splitlines()[0][:120]))
            page.close()
            return
        read = page.evaluate('''() => ({
          compiled: LeanBrowse.state.project.stats.compiledBlueprint,
          lakeLeftOut: !!LeanBrowse.state.source.lakeLeftOut,
          withColon: LeanBrowse.state.source.files.filter(file => file.path.includes(':')).length,
          build: LeanBrowseParser.FLAGS.BUILD })''')
        found = ask(page, 'resultsAndLinks')
        opened = ask(page, 'snapshot')
        no_errors(errors)
        page.close()
        labels = [label for label, _ in found['results']]
        by_lean = [flags & read['build'] for user, used, flags in found['links']
                   if labels[user] == 'bp:lem-uses-instance' and labels[used] == 'bp:inst-zero']
        if name == 'webkit':
            check(read['lakeLeftOut'] and read['compiled'] == 'none' and not read['withColon'],
                  'in WebKit, whose file input leaves .lake out as Safari’s does, the %d files named with colons are '
                  'not read, and lakeLeftOut has the page say why (compiled blueprint: %s)'
                  % (len(named), read['compiled']))
            return
        colons = sum(label.startswith('bp:') for label in labels)
        check(len(named) == 17 and read['withColon'] == 17 and read['compiled'] == 'used' and colons == 17
              and by_lean and all(by_lean) and not read['lakeLeftOut'],
              'through the file input of %s, a compiled blueprint whose %d files are named after labels with a '
              'colon is read and used (compiled blueprint: %s): Lean’s own link from bp:lem-uses-instance to the '
              'instance bp:inst-zero, which the text does not show, is drawn' % (name, read['withColon'],
                                                                                 read['compiled']))
        if name == 'chromium':
            out = os.path.join(tmp, 'out')
            run = run_tool('cache.py', project, '--id', 'colons', '--out', out)
            cached, _, cached_errors = read_copy(browser, url, out, 'colons')
            check(run.returncode == 0 and cached == opened and json.loads(cached)['stats']['compiledBlueprint']
                  == 'used', 'a cached copy of that project reads the same as the opened folder, with its compiled '
                  'blueprint')
            no_errors(cached_errors)


# ---------------------------------------------------------------- limits on what a folder makes the page read

LIMITS = ['ENTRY_LIMIT', 'DEPTH_LIMIT', 'FILE_LIMIT', 'TOTAL_LIMIT']
PLAIN = 'import Architect\n@[blueprint "a" (statement := /-- a -/)]\ntheorem a : True := trivial\n'
# A small project, and limits low enough that each alone stops the reading of it. tools/cache.py counts 50 files and
# folders: 39 outside the skipped folders, .lake among them, and 11 in its build. The file input counts 53: 38, and
# 15 in the build with the folders above it; it would count 43 without the folders, and 38 without the build. The
# deepest folder is 5 deep, in the build (4 outside .lake, as in WebKit); B.lean holds 5 kB, and the files read come
# to 7 kB.
MANY = {'A.lean': PLAIN, 'B.lean': '-- %s\n' % ('b' * 5000), 'deeper/a/b/c/C.lean': '-- c\n',
        **{'Many/M%d.lean' % i: '-- one of many files\n' * 3 for i in range(30)},
        **{'.lake/build/lib/lean/Old/O%d.olean' % i: 'not read\n' for i in range(10)}}
LOWERED = {'ENTRY_LIMIT': 45, 'DEPTH_LIMIT': 3, 'FILE_LIMIT': 4000, 'TOTAL_LIMIT': 6000}
# WebKit's file input leaves every file and folder whose name starts with a dot out of its list, .lake among them:
# there the input counts 38, and 33 without the folders
IN_WEBKIT = {'ENTRY_LIMIT': 35}
# and one whose own settings are larger than that FILE_LIMIT
OWN_SETTINGS = {'leanbrowse.json': '{"supporting": ["%s"]}' % ('s' * 4500), 'A.lean': PLAIN}
# Notes the size of every file or part of one that the page reads. And the text of a whole file goes on past the
# size it was listed with, as Firefox gives it for a file that grew after it was chosen.
WATCH_READING = """() => {
  const text = Blob.prototype.text;
  window.readSizes = [];
  Blob.prototype.text = function () {
    window.readSizes.push(this.size);
    return text.call(this).then(read => (this instanceof File ? read + '\\n-- grown since it was chosen\\n' : read));
  };
}"""


def limits_stop_reading(browser, url):
    """What one folder can make the page read is limited as in tools/cache.py: past a limit, “Open a folder…” stops,
    says which limit, and shows nothing of the project; past FILE_LIMIT or TOTAL_LIMIT, it stops before it reads past
    the limit. The limits are lowered for small projects, as hostile.py does for cache.py's."""
    print('limits on what the page reads from a folder · %s' % browser.browser_type.name)
    with tempfile.TemporaryDirectory() as tmp:
        for name, files in (('many', MANY), ('own-settings', OWN_SETTINGS)):
            write_tree(os.path.join(tmp, name), files)
        page, errors = open_page(browser, url)
        limits = page.evaluate('(window.LeanBrowseConfig || {}).LIMITS || null')
        check(limits == {name: getattr(cache, name) for name in LIMITS},
              "the page's LIMITS in js/config.js equal tools/cache.py's: %s" % limits)
        if not limits:
            page.close()
            return
        page.evaluate(WATCH_READING)

        def attempt(name, lowered):
            """Open the folder `name` with the `lowered` limits: (what the page said, whether it shows another
            project now, the sizes it read)."""
            page.evaluate('() => { LeanBrowse.hideToast(); window.before = LeanBrowse.state.project; '
                          'readSizes.length = 0; }')
            page.evaluate('lowered => Object.assign(LeanBrowseConfig.LIMITS, lowered)', lowered)
            try:
                choose_folder(page, os.path.join(tmp, name))
                page.wait_for_function('() => LBCheck.isIdle() && !document.querySelector("#toast").hidden',
                                       timeout=60000)
            finally:
                page.evaluate('limits => Object.assign(LeanBrowseConfig.LIMITS, limits)', limits)
            shown = page.evaluate('LeanBrowse.state.project !== window.before')
            return ask(page, 'text', '#toast span'), shown, page.evaluate('readSizes.slice()')

        for limit, lowered in LOWERED.items():
            if browser.browser_type.name == 'webkit':
                lowered = IN_WEBKIT.get(limit, lowered)
            said, shown, read = attempt('many', {limit: lowered})
            now = dict(limits, **{limit: lowered})
            check(said.startswith('“many” was not opened: LeanBrowse ') and '(%s in js/config.js)' % limit in said
                  and not shown and max(read, default=0) <= now['FILE_LIMIT'] and sum(read) <= now['TOTAL_LIMIT'],
                  'past %s, “Open a folder…” stops, says which limit, shows nothing, and has read no more than '
                  'FILE_LIMIT and TOTAL_LIMIT allow (%s)' % (limit, said[-110:]))
        said, shown, read = attempt('own-settings', {'FILE_LIMIT': LOWERED['FILE_LIMIT']})
        check('“leanbrowse.json” is larger' in said and not shown and max(read, default=0) <= LOWERED['FILE_LIMIT'],
              'a leanbrowse.json past FILE_LIMIT stops the opening too, and is not read (%s)' % said[-60:])
        said, shown, _ = attempt('many', {})
        texts = dict(page.evaluate('LeanBrowse.state.source.files.map(file => [file.path, file.text])'))
        check(shown and texts == {path: text for path, text in MANY.items() if path.endswith('.lean')},
              'within the limits, the same folder opens, and each file is read only as far as the size counted, '
              'even one that grew after it was chosen (%s)' % said)
        no_errors(errors)
        page.close()


# ---------------------------------------------------------------- tools/website.py

def own_website(tmp):
    """A site of your own projects, read from their folders: one that is refused does not stop the others."""
    out, verso = os.path.join(tmp, 'site-own'), os.path.join(tmp, 'verso-for-site')
    write_tree(verso, VERSO_SAMPLE)
    run = run_tool('website.py', out, EXAMPLE, verso)
    listed = cache.read_list(os.path.join(out, 'data', 'index.js'))
    for entry in listed:
        entry.pop('cached')                              # today's date
    is_page = all(os.path.exists(os.path.join(out, *name.split('/'))) for name in website.PAGE)
    check(run.returncode == 1 and 'Left out %s: ' % verso in run.stdout and is_page
          and listed == [{'id': 'first-project', 'title': 'Example project', 'folder': 'first-project',
                          'file': 'data/first-project.js'}],
          'website.py puts the page and a copy of the project it read together, names the one it left out, and '
          'ends with exit status 1')
    again = run_tool('website.py', out, EXAMPLE)
    check(again.returncode == 2 and 'exists already' in again.stderr,
          'website.py stops, with exit status 2, when its folder exists already')
    document = os.path.join(out, 'docs', 'getting-started.md')
    check(os.path.exists(document) and read_text(document) == read_text(ROOT, 'docs', 'getting-started.md'),
          'the site has docs/getting-started.md, one of the Markdown documents that the page links to')


def website_without_links(tmp):
    """website.py copies the page from LeanBrowse's folder: a symbolic link there, as in a checkout someone changed,
    could lead to any file of the computer, and the site would publish it. Here the page is a made-up one."""
    root, out = os.path.join(tmp, 'page-with-link'), os.path.join(tmp, 'site-with-link')
    for name in website.PAGE:                          # a file or a folder of each name, as in LeanBrowse's folder
        is_folder = os.path.isdir(os.path.join(ROOT, *name.split('/')))
        write_tree(root, {name + '/a.txt' if is_folder else name: 'part of the page\n'})
    write_tree(tmp, {'secret.txt': 'a secret of the computer that builds the site\n'})
    os.symlink(os.path.join(tmp, 'secret.txt'), os.path.join(root, 'css', 'linked.css'))
    shown, website.ROOT = website.ROOT, root
    try:
        website.add_page(out)
        refused = False
    except ValueError:
        refused = True
    finally:
        website.ROOT = shown
    leaked = [name for parent, _, names in os.walk(out) for name in names
              if 'a secret of the computer' in read_text(parent, name)]
    check(refused and not leaked, 'website.py refuses a symbolic link among the files of the page, and publishes '
                                  'nothing it leads to' + (': %s' % leaked if leaked else ''))


def website_log(tmp):
    """A project's file names reach the log of the GitHub workflow that builds the site: none may start a line
    there, where ::warning and the like are commands."""
    if os.name == 'nt':
        return                                    # Windows refuses a line break in a file name
    project, out = os.path.join(tmp, 'log'), os.path.join(tmp, 'site-log')
    write_tree(project, {'A.lean': 'import Architect\n',
                         'B\n::warning title=Injected::x.lean': 'import VersoBlueprint\n'})
    command = [sys.executable, os.path.join(ROOT, 'tools', 'website.py'), out, project]
    in_workflow = dict(os.environ, GITHUB_ACTIONS='true')
    run = subprocess.run(command, capture_output=True, text=True, timeout=120, env=in_workflow)
    lines = run.stdout.splitlines()
    check(run.returncode == 1 and not any(line.startswith('::warning') for line in lines)
          and any('B\\n::warning' in line for line in lines),
          'website.py prints the names in a project on one line each: a line break in a file name cannot write '
          'a command into the log of a GitHub workflow')
