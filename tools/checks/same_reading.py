"""Checks that a project reads the same however it is opened: as a cached copy that tools/cache.py made, or through
the file input, which every browser opens a folder with; that the file input stops at the limits of tools/cache.py;
and that it reads a compiled blueprint whose files are named with colons. It also checks that tools/cache.py reads
the settings, the title and the files of the build as the page does, which projects it refuses, and the site of
one project that tools/website.py puts together from such a copy. LeanBrowse's own demo website has its
checks in demo_site.py.
"""
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time

import cache
import website
from cache import lake_hash
from checks.common import (EXAMPLE, FIXTURES, ROOT, VERSO_SAMPLE, ask, check, choose_folder, copy_scripts, new_page,
                           no_errors, open_folder, open_page, read_text, run_tool, wait_until, watch, write_tree)

# Some ways to import Architect that the page accepts, and some projects that it refuses; tools/tests/declarations.js
# tests the page on samples of its own
WITH_ARCHITECT = [
    'import Mathlib\nimport Architect\n',
    '  import Architect\n',
    'module\npublic import Architect\n',
    'import all Architect\n',
    'import Architect.Attribute\n',
    'import «Architect»\n',
    'import «Architect».Attribute\n',
    'import /- defines the tags -/ Architect\n',
    'import«Architect»\n',                           # no space is needed before a guillemet
    'import Architect\ndef «import VersoBlueprint» := 0\n',
    'import Architect\ndef «example import«VersoBlueprint» := 2\n',        # a name may have a « in it
    'import Architect\ndef «example import VersoBlueprint» := 2\n',
    "import Architect\nimport VersoBlueprint'\n",
    'import Architect\n-- import VersoBlueprint\nimport VersoBlueprintExtras\n',
    'import\N{ZERO WIDTH NO-BREAK SPACE}Architect\n',            # a space to JavaScript, not to Python's \s
]
WITHOUT_ARCHITECT = [
    '',
    'import Architecture\n',
    "import Architect'\n",
    'import Architect\nimport «VersoBlueprint»\n',
    'import Architect\nimport /- a -/ VersoBlueprint.Basic\n',
    'import Architect\nimport«VersoBlueprint»\n',
    '-- import Architect\n',
    '/-\nimport Architect\n-/\n',
    '/- a /- nested -/ import Architect -/\n',       # block comments nest
    'def s := "import Architect"\n',                 # an import in a string is none
    'import Architect\nimport VersoBlueprint\n',
    'import Architect import VersoBlueprint\n',
    'module\nimport Architect\npublic meta import all VersoBlueprint.Basic\n',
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
        for folder in [EXAMPLE] + [os.path.join(FIXTURES, name) for name in ('core-build', 'module-build', 'configured')]:
            copy_equals_folder(browser, url, folder, tmp)
        shipped_copy_is_fresh(tmp)
        page, errors = open_page(browser, url)          # for the page's own reader, to compare cache.py's with
        refused_by_cache(tmp, page)
        name_of_the_list(tmp)
        names_the_page_uses(tmp)
        copies_replace_links(tmp)
        failed_write_keeps_file(tmp)
        labels_like_skipped_folders(tmp)
        links_in_a_build(tmp)
        copies_of_one_name(tmp)
        ids_fit_an_address(tmp)
        title_as_the_page_reads_it(page)
        title_past_the_input_limit()
        settings_as_the_page_reads_them(browser, page, tmp)
        build_as_the_page_reads_it(page)
        old_builds(tmp, page)
        uses_kept_of_a_build(page)
        libraries_as_the_page_finds_them(page)
        leftovers_as_the_page_drops_them(page)
        no_errors(errors)
        page.close()
        list_without_disk(tmp)
        places_without_disk(browser, url, tmp)
        code_in_subfolder(browser, url, tmp)
        own_website(browser, tmp)
        website_without_links(tmp)
        names_in_a_terminal(tmp)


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


def names_the_page_uses(tmp):
    """The page takes “local” for a folder opened in it and calls one from tools/serve.py “served”, and __proto__ is no name for
    an entry of a JavaScript object: a copy with such an id would be taken for something else."""
    out = os.path.join(tmp, 'out-reserved')
    runs = {key: run_tool('cache.py', EXAMPLE, '--id', key, '--out', out)
            for key in ('local', 'Served', '__proto__')}
    taken = [key for key, run in runs.items() if run.returncode != 1 or '--id' not in run.stderr]
    check(not taken and not os.path.exists(out), 'cache.py asks for another name than local, served or __proto__, which '
          'the page uses itself, and writes nothing%s' % (': it took %s' % ', '.join(taken) if taken else ''))


def copies_replace_links(tmp):
    """A symbolic link already in --out, in place of a copy or of the list, is replaced, not written through."""
    if os.name == 'nt':
        return
    out, elsewhere = os.path.join(tmp, 'out-linked'), os.path.join(tmp, 'elsewhere')
    write_tree(elsewhere, {'copy.txt': 'mine', 'list.txt': ''})
    os.mkdir(out)
    os.symlink(os.path.join(elsewhere, 'copy.txt'), os.path.join(out, 'example.js'))
    # a list that cache.py wrote, reached through a link: read, then replaced
    write_tree(elsewhere, {'list.txt': 'window.LEANBROWSE_INDEX = (window.LEANBROWSE_INDEX || []).concat([]);\n'})
    os.symlink(os.path.join(elsewhere, 'list.txt'), os.path.join(out, 'index.js'))
    run = run_tool('cache.py', EXAMPLE, '--id', 'example', '--out', out)
    usual = os.stat(os.path.join(elsewhere, 'copy.txt')).st_mode
    left = read_text(elsewhere, 'copy.txt'), 'example' in read_text(elsewhere, 'list.txt')
    files = {name: os.lstat(os.path.join(out, name)) for name in sorted(os.listdir(out))}
    check(run.returncode == 0 and left == ('mine', False) and list(files) == ['example.js', 'index.js']
          and all(info.st_mode == usual for info in files.values()),
          'cache.py replaces a symbolic link in --out by the copy or the list that it writes, and leaves the file it '
          'leads to as it was; both have the permissions of any new file (%s)' % ', '.join(files))


def failed_write_keeps_file(tmp):
    """replace_file, by which cache.py writes copies and serve.py writes edits, leaves the file whole when it fails."""
    folder = os.path.join(tmp, 'full-disk')
    write_tree(folder, {'A.lean': 'mine'})

    def fail(*_):
        raise OSError('the disk is full')
    replace, os.replace = os.replace, fail
    try:
        cache.replace_file(os.path.join(folder, 'A.lean'), b'new', 0o644)
        said = 'nothing'
    except OSError as error:
        said = str(error)
    finally:
        os.replace = replace
    check(said == 'the disk is full' and os.listdir(folder) == ['A.lean'] and read_text(folder, 'A.lean') == 'mine',
          'a write that fails leaves the file as it was, and no other file beside it (%s)' % os.listdir(folder))


def labels_like_skipped_folders(tmp):
    """The settings name folders to skip, such as tmp, but a result labelled tmp/x has its file in one of the build."""
    folder, place = os.path.join(tmp, 'label-tmp'), '.lake/build/blueprint/module/A.artifacts/tmp/x.tex'
    write_tree(folder, {'A.lean': '', 'lakefile.toml': '', place: 'x'})
    paths, skip, *_ = cache.read_settings(folder)
    check(place in [f['path'] for f in cache.collect(folder, paths, skip)],
          'the compiled file of a result labelled tmp/x is read, though a project’s own folder tmp is skipped')


def links_in_a_build(tmp):
    """A link in Lean's build is not read: by its name, a link to Lake's record of the build would pass for the text of a
    result, and bring the paths and settings of this computer into a copy."""
    folder, compiled = os.path.join(tmp, 'linked-part'), os.path.join('.lake', 'build', 'blueprint', 'module')
    shutil.copytree(os.path.join(FIXTURES, 'compiled'), folder)
    part = os.path.join(folder, compiled, 'Example', 'Extra.artifacts', 'lem-uses-instance.tex')
    write_tree(folder, {compiled + '/Example/Extra.tex.trace': '{"log": "/home/me/secret"}'})
    os.remove(part)
    os.symlink(os.path.join('..', 'Extra.tex.trace'), part)
    paths, skip, *_ = cache.read_settings(folder)
    files = cache.collect(folder, paths, skip)
    check(any(f['path'].endswith('lem-admit.tex') for f in files) and not any('/home/me' in f['text'] for f in files),
          'a link in a project’s build is not read, so none can bring Lake’s record of the build into a copy')


def copies_of_one_name(tmp):
    """Two folders of the same name have the same id: the second copy takes the place of the first. Whether they are the
    same project cannot be told, so cache.py names the copy that went each time. Two ids that differ in upper and lower
    case alone would be one file on macOS and Windows: refused."""
    out, said, kept = os.path.join(tmp, 'out-same'), [], []
    for title in ('First', 'Second', 'Second'):
        folder = os.path.join(tmp, title, 'Same')
        write_tree(folder, {'A.lean': 'import Architect\n', 'blueprint/src/web.tex': '\\title{%s}' % title})
        run = run_tool('cache.py', folder, '--out', out)
        said += [re.findall(r'^This replaces the copy .*“(.*)”', run.stdout, re.M)]
        listed = cache.read_list(os.path.join(out, 'index.js'))
        kept.append((title in read_text(out, 'same.js'), [entry['title'] for entry in listed]))
    before = read_text(out, 'index.js')
    other = run_tool('cache.py', folder, '--id', 'SAME', '--out', out)
    check(said == [[], ['First'], ['Second']] and kept == [(True, ['First']), (True, ['Second']), (True, ['Second'])],
          'cache.py says which copy a new one of the same name replaces, and lists one (%s %s)' % (said, kept))
    empty = run_tool('cache.py', folder, '--id', '', '--out', out)
    check(empty.returncode == 1 and '--id' in empty.stderr and read_text(out, 'index.js') == before,
          'cache.py refuses an empty --id')
    check(other.returncode == 1 and '“same”' in other.stderr and read_text(out, 'index.js') == before,
          'cache.py refuses an --id that differs from that of another copy in upper and lower case alone (%s)'
          % other.stderr.strip()[-150:])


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
    '\\href {https://a.org/b%20c}{x}\\title{After a link}',       # TeX passes over a space after a command's name
    '\\title{\\href{https://a.org/b%20c}{Of} 5\\% \\\\% not this\n sets}',     # a % in an address is no comment
    '\\title\N{ZERO WIDTH NO-BREAK SPACE}{After a space}',     # spaces are JavaScript's, not those of Python's \s
    '\\title\x85{Not after a space}',
    '\\title{\x1c Not a space }',
    '\\input{\N{ZERO WIDTH NO-BREAK SPACE}front }\n',
    '\\input{../../A.lean}\\input{../../.lake/build/blueprint/module/A.artifacts/a}\\input{front}\n',   # only .tex, none of .lake
]
FRONT = '\\title {In {another} file}\n'
NO_FRONT = ['A.lean', '.lake/build/blueprint/module/A.artifacts/a.tex']


def title_as_the_page_reads_it(page):
    """The project menu names a copy by the title that cache.py read in web.tex: it must be the one the page reads
    (followInputs and readTitlePage in js/parser/latex.js), with braces inside it, and not one in a comment."""
    web = 'blueprint/src/web.tex'
    others = [{'path': 'blueprint/src/front.tex', 'text': FRONT}]
    others += [{'path': path, 'text': '\\title{Not this}\n'} for path in NO_FRONT]
    found = [cache.blueprint_title([{'path': web, 'text': text}, *others], web) for text in TITLES]
    by_page = page.evaluate('''([texts, others]) => texts.map(text => {
      const files = [{ path: 'blueprint/src/web.tex', text }, ...others];
      const { meta } = LeanBrowseParser.parseProject(files, { name: '(none)' });
      return meta.title === '(none)' ? null : meta.title;
    })''', [TITLES, others])
    check(found == by_page and 'After a link' in found and found[:2] + found[-1:] == ['Weighted {\\em independent} sets: \\{a\\}'] + ['In {another} file'] * 2,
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
    "window.LEANBROWSE_CONFIG =\x85{ skipFolders: ['b'] };",          # JavaScript cannot run these three
    "window.LEANBROWSE_CONFIG = { skipFolders:\x1c['b'] };",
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
    began = time.monotonic()
    read_script('window.LEANBROWSE_CONFIG = {}; var %s = 0;' % ('x' * 20000))
    took = time.monotonic() - began
    check(took < 1, 'cache.py passes over a long name after the settings in %.2f s' % took)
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


# Lakefiles whose libraries keep files in src/, or do not: for libraries_as_the_page_finds_them()
LAKEFILES = [
    ('lakefile.toml', '[[lean_lib]]\nname = "A"\nsrcDir = "src"\n'),
    ('lakefile.toml', 'srcDir = "./src"\n[[lean_lib]] # A\n  name = \'A\'\n[[lean_lib]]\nname = "B"\nsrcDir = "."\n'),
    ('lakefile.toml', '# srcDir = "src"\n[[lean_lib]]\nname = "A"\n[[lean_exe]]\nname = "e"\nsrcDir = "src"\n'),
    ('lakefile.lean', 'package p\n\n@[default_target]\nlean_lib «A-b» where\n  -- srcDir := "x"\n  srcDir := "src"\n'),
    ('lakefile.lean', 'package p where\n  srcDir := "src"\nlean_lib "A" {\n  roots := #[`A]\n}\n'),
    ('lakefile.lean', 'package p\nlean_lib A\nlean_exe e where\n  srcDir := "src"\n/- lean_lib A where srcDir := "src" -/\n'),
]


def libraries_as_the_page_finds_them(page):
    """cache.py names the same libraries that keep their Lean files elsewhere (srcDir) as the page's warning does."""
    found, by_page = [], []
    header = 'module\npublic import A.One\n'
    # the first again: where only a file in scripts/ imports the module, which does not count; and with two imports on a
    # line, with the name on the next line, and with a space in it
    cases = [(*lakefile, 'src/A.lean', header) for lakefile in LAKEFILES] + [
        (*LAKEFILES[0], 'scripts/A.lean', header), (*LAKEFILES[0], 'src/A.lean', 'import Architect import A.One\n'),
        (*LAKEFILES[0], 'src/A.lean', 'import\n  A.One\n'), (*LAKEFILES[0], 'src/A.lean', 'import A.«Else where»\n'),
        (*LAKEFILES[0], 'src/A.lean', 'module public import A.One\n'), (*LAKEFILES[0], 'src/A.lean', 'prelude import A.One\n'),
        (*LAKEFILES[0], 'A/One.lean', 'import A.One\n')]     # and where A/One.lean stands beside the lakefile too
    for name, text, importer, imports in cases:
        files = [{'path': name, 'text': text}, {'path': 'src/A/One.lean', 'text': 'import Architect\n'},
                 {'path': 'src/A/Else where.lean', 'text': 'import Architect\n'},
                 {'path': importer, 'text': imports}]
        found.append(['“%s” keeps its Lean files in “%s”' % library for library in cache.libraries_elsewhere(files)])
        by_page.append(page.evaluate('''files => LeanBrowseParser.parseProject(files).warnings.map(({ text }) => text)
            .filter(text => text.includes('srcDir')).map(text => /“.*?” keeps its Lean files in “.*?”/.exec(text)[0])''',
                                     files))
    check(found == by_page and [len(libraries) for libraries in found] == [1, 1, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1],
          'cache.py names the libraries whose srcDir hides their files as the page does, from %d lakefiles (%s)'
          % (len(found), 'the page %r, cache.py %r' % (by_page, found) if found != by_page else found))


def leftovers_as_the_page_drops_them(page):
    """cache.py leaves out the same files of an earlier run of LeanArchitect as the page: see without_leftovers."""
    module = cache.COMPILED + '/A/B'
    listed = ''.join('\\newleannode{%s}{\\input{/home/me/%s}}\n' % (label, label)
                     for label in ('new', 'thm:\u00e9', 'a\rb', 'lost', 'New', 'one', 'One'))
    files = [{'path': module + '.tex', 'text': listed + '\\newleanmodule{A.B}{}'},
             {'path': cache.COMPILED + '/C.tex', 'text': 'not a list'}] + [
        {'path': path, 'text': ''} for path in ('A/B.lean', 'C.lean', cache.COMPILED + '/Gone.artifacts/g.tex',
                                                module + '.artifacts/new.tex', module + '.artifacts/old.tex',
                                                module + '.artifacts/thm:e\u0301.tex', module + '.artifacts/a\rb.tex',
                                                cache.COMPILED + '/C.artifacts/c.tex', module + '.artifacts/ONE.tex',
                                                'D\u00e9.lean', cache.COMPILED + '/D\u00e9.artifacts/one.tex')]
    files.append({'path': cache.COMPILED + '/De\u0301.tex',
                  'text': '\\newleannode{one}{\\input{/home/me/one}}\n\\newleanmodule{D}{}'})
    left = cache.without_leftovers(files, '')
    by_page = page.evaluate('files => LeanBrowseConfig.withoutLeftovers(files, "")', files)
    found = [f['path'] for f in left]
    inside = [dict(f, path='x.artifacts/' + f['path']) for f in files]       # a lakefile in a folder of such a name
    left_inside = cache.without_leftovers(inside, 'x.artifacts/')
    check(left_inside == [dict(f, path='x.artifacts/' + f['path']) for f in left]
          and not any('/home/me' in f['text'] for f in left_inside),
          'nor does a copy hold the paths of the disk, whatever the folder of the lakefile is called')
    check(left == by_page and module + '.artifacts/old.tex' not in found
          and not any('Gone' in path for path in found) and len(found) == 9
          and {'path': module + '.tex', 'text': '% missing: lost\n% missing: New\n% missing: One'} in left,
          'cache.py leaves out what LeanArchitect left of an earlier run, and notes a result whose file is missing, as the '
          'page does (%r, the page %r)'
          % (found, by_page))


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

LIMITS = ['ENTRY_LIMIT', 'DEPTH_LIMIT', 'LEAN_LIMIT', 'FILE_LIMIT', 'TOTAL_LIMIT']
PLAIN = 'import Architect\n@[blueprint "a" (statement := /-- a -/)]\ntheorem a : True := trivial\n'
# A small project, and limits low enough that each alone stops the reading of it. tools/cache.py counts 50 files and
# folders: 39 outside the skipped folders, .lake among them, and 11 in its build. The file input counts 53: 38, and
# 15 in the build with the folders above it; it would count 43 without the folders, and 38 without the build. The
# deepest folder is 5 deep, in the build (4 outside .lake, as in WebKit); 33 are Lean files; B.lean holds 5 kB, and the files read come
# to 7 kB.
MANY = {'A.lean': PLAIN, 'B.lean': '-- %s\n' % ('b' * 5000), 'deeper/a/b/c/C.lean': '-- c\n',
        **{'Many/M%d.lean' % i: '-- one of many files\n' * 3 for i in range(30)},
        **{'.lake/build/lib/lean/Old/O%d.olean' % i: 'not read\n' for i in range(10)}}
LOWERED = {'ENTRY_LIMIT': 45, 'DEPTH_LIMIT': 3, 'LEAN_LIMIT': 32, 'FILE_LIMIT': 4000, 'TOTAL_LIMIT': 6000}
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

def own_website(browser, tmp):
    """A site of one project: it opens that project and nothing else, without warnings, its documents are those of
    LeanBrowse's own website, and nothing on it asks another site for anything."""
    built, out = os.path.join(FIXTURES, 'compiled'), os.path.join(tmp, 'site-own')
    run = run_tool('website.py', out, built)
    listed = cache.read_list(os.path.join(out, 'data', 'index.js')) if run.returncode == 0 else []
    check(run.returncode == 0 and [entry['id'] for entry in listed] == ['compiled'],
          'website.py makes a site of a project whose compiled blueprint is up to date%s'
          % ('' if run.returncode == 0 else ': ' + (run.stderr or run.stdout).strip()[-300:]))
    again = run_tool('website.py', out, built)
    check(again.returncode == 2 and 'exists already' in again.stderr,
          'website.py stops, with exit status 2, when its folder exists already')
    if run.returncode:
        return
    held = {os.path.relpath(os.path.join(parent, name), out).replace(os.sep, '/')
            for parent, _, names in os.walk(out) for name in names}
    extra = sorted(name for name in held if re.match(r'docs|examples|css/(docs|site)|js/docs', name))
    own = [name for name in held if name.endswith(('.html', '.js')) and not name.startswith(('data/', 'vendor/'))]
    text = {name: read_text(out, name) for name in own}
    links = sorted(set(re.findall(r'''["'](https://[^"'#]+/docs\.html)#''', ''.join(text.values()))))
    left = [name for name in own if re.search(r'''["'](?:\.\./)?docs(?:/[\w-]+\.md|\.html)''', text[name])]
    check(not extra and not left and links == [website.documents_address()],
          'the site holds none of the documents, and every link to them leads to %s%s'
          % (website.documents_address(), '' if not (extra or left) else ': %s %s' % (extra, left)))

    page = new_page(browser)
    page.add_init_script(STORAGE_USED)
    errors, outside = watch(page), []
    base = pathlib.Path(out).as_uri() + '/'
    page.on('request', lambda request: request.url.startswith((base, 'data:')) or outside.append(request.url))
    page.goto(base + 'index.html')
    wait_until(page, 'isIdle')
    page.wait_for_function('() => !!LeanBrowse.state.project')
    shown = page.evaluate("""() => {
      const pill = document.querySelector('#project > button'), seen = e => !!e.getClientRects().length;
      return { id: LeanBrowse.state.id, disabled: pill.disabled, name: pill.textContent.includes('Compiled') ||
                 !!document.querySelector('#project-name').textContent.trim(),
               opens: [...document.querySelectorAll('button')].filter(b => seen(b) && /open a folder/i.test(b.textContent)).length,
               warned: [...document.querySelectorAll('.from-text, #detail .warning')].filter(seen).length,
               panel: /Arrows from the source text|out of date/.test(document.querySelector('#detail').textContent) };
    }""")
    bars = []
    for width in (1500, 1300, 1000):
        page.set_viewport_size({'width': width, 'height': 800})
        bars.append(page.evaluate("""() => {
          const [panel, name, link, views] = ['[data-panel="side"]', '#project-name', '#top .logo-link', '#views']
            .map(selector => document.querySelector(selector)), left = e => e.getBoundingClientRect().left;
          const { fontSize } = getComputedStyle(name), height = document.querySelector('#top').offsetHeight;
          return left(panel) < left(name) && left(name) < left(link) && left(link) < left(views) && height < 50 &&
            link.innerText.replace(/\\s+/g, ' ').includes('Powered by LeanBrowse') &&
            parseFloat(getComputedStyle(link).fontSize) < parseFloat(fontSize);
        }"""))
    check(bars == [True] * 3, 'the bar of a site has the project’s name first, then “Powered by LeanBrowse”, smaller, as a '
          'link to its website, all in one row (%s)' % bars)
    page.locator('#project > button').click(force=True)
    menu = page.is_visible('#project-menu')
    check(shown == {'id': 'compiled', 'disabled': True, 'name': True, 'opens': 0, 'warned': 0, 'panel': False}
          and not menu and not outside,
          'the site opens its project, named at the top, with no menu, no “Open a folder…” and no warning about '
          'the build, and asks no other site for anything: %s %s %s' % (shown, menu, outside))
    page.evaluate("() => { location.hash = '#local.0123456789abcdef'; }")
    page.wait_for_timeout(300)
    check(page.evaluate("LeanBrowse.state.id") == 'compiled' and not page.is_visible('#toast'),
          'an address of an opened folder does nothing there, as the site opens none')
    used = page.evaluate('window.storageUsed')
    page.reload()                                # at that address
    page.wait_for_function('() => !!LeanBrowse.state.project')
    page.evaluate('() => LeanBrowse.listKept()')
    page.wait_for_timeout(300)
    used += page.evaluate('window.storageUsed')
    check(used == 0 and page.evaluate("LeanBrowse.state.id") == 'compiled' and not page.is_visible('#toast'),
          'nor when the site starts there; and the site never opens the storage where the page keeps folders (%d times)'
          % used)
    no_errors(errors)
    page.close()


# Counts how often the page asks for the storage where it keeps the folders opened in it
STORAGE_USED = '''window.storageUsed = 0; const real = window.indexedDB;
  Object.defineProperty(window, 'indexedDB', { get: () => { window.storageUsed += 1; return real; } });'''


def old_builds(tmp, page):
    """tools/website.py publishes only a project whose build is of its files as they are now, unless --any-build."""
    lean = 'import Architect\n@[blueprint "a"]\ntheorem a : True := trivial\n'
    changes = {
        'has no compiled blueprint': lambda folder: shutil.rmtree(os.path.join(folder, '.lake', 'build', 'blueprint')),
        'Example/MyNat.lean has changed since the build':
            lambda folder: append(folder, 'Example/MyNat.lean', '-- later\n'),
        'was not written from its last build':
            lambda folder: write_tree(folder, {'.lake/build/blueprint/module/Example/MyNat.tex.trace':
                                               '{"inputs":[["Example.MyNat","00000000000000ff"]]}'}),
        'which LeanBrowse does not follow':
            lambda folder: write_tree(folder, {'lakefile.toml': 'name = "x"\n[[lean_lib]]\nname = "Lib"\nsrcDir = "src"\n',
                                               'src/Lib/One.lean': lean, 'Example/Two.lean': 'import Lib.One\n'}),
        'lacks the file of a result': lambda folder: os.remove(os.path.join(
            folder, '.lake', 'build', 'blueprint', 'module', 'Example', 'Extra.artifacts', 'lem-uses-instance.tex')),
        'Example.lean lacks the file of a result':          # which has no tag of its own
            lambda folder: write_tree(folder, {'.lake/build/blueprint/module/Example.tex':
                                               '\\newleannode{x}{\\input{/x}}\n\\newleanmodule{Example}{}'}),
        'the file of a result, or holds one that was cut short': lambda folder: cut_short(
            folder, '.lake/build/blueprint/module/Example/Extra.artifacts/lem-unfinished-instance.tex', '\\end{theorem}'),
        'one that was cut short': lambda folder: cut_short(        # inside its first line
            folder, '.lake/build/blueprint/module/Example/Extra.artifacts/lem-unfinished-instance.tex', '{theorem}'),
        'Lake left no fingerprint of the build of Example.lean':        # which has no tag of its own
            lambda folder: os.remove(os.path.join(folder, '.lake', 'build', 'lib', 'lean', 'Example.trace')),
        'is not in the compiled blueprint': lambda folder: write_tree(folder, {'Example/New.lean': lean}),
    }
    said = {}
    for k, (why, change) in enumerate(changes.items()):
        folder, out = os.path.join(tmp, 'old-%d' % k), os.path.join(tmp, 'old-site-%d' % k)
        shutil.copytree(os.path.join(FIXTURES, 'compiled'), folder)
        change(folder)
        run = run_tool('website.py', out, folder)
        anyway = run_tool('website.py', out, folder, '--any-build') if not os.path.exists(out) else None
        said[why] = (run.returncode == 1 and why in run.stderr and 'lake build :blueprint' in run.stderr
                     and anyway is not None and anyway.returncode == 0)
    check(said and all(said.values()),
          'website.py writes nothing for a project without a compiled blueprint, with a file changed since its build, '
          'with a blueprint of an older build, or without a result that it lists or a tag, and says why; --any-build goes '
          'ahead: %s' % (', '.join(why for why, ok in said.items() if not ok) or 'all %d' % len(said)))
    if os.name != 'nt':                          # Windows refuses a line break in a file name
        folder = os.path.join(tmp, 'log')
        shutil.copytree(os.path.join(FIXTURES, 'compiled'), folder)
        write_tree(folder, {'B\n::warning title=Injected::x.lean': lean})
        run = run_tool('website.py', os.path.join(tmp, 'site-log'), folder)
        check(run.returncode == 1 and 'B\\n::warning' in run.stderr and '\n::warning' not in run.stderr,
              'website.py prints a file name of the project on one line: a line break in it cannot write a command '
              'into the log of a GitHub workflow')
        folder = os.path.join(tmp, 'linked-lake')
        shutil.copytree(os.path.join(FIXTURES, 'compiled'), folder)
        os.rename(os.path.join(folder, '.lake'), os.path.join(tmp, 'lake-elsewhere'))
        os.symlink(os.path.join(tmp, 'lake-elsewhere'), os.path.join(folder, '.lake'))
        run = run_tool('website.py', os.path.join(tmp, 'site-linked-lake'), folder)
        check(run.returncode == 1 and 'symbolic link' in run.stderr and 'then this command again' not in run.stderr,
              'website.py says that it does not follow a .lake that is a link, rather than to build again (%s)'
              % run.stderr.strip()[-250:])
    folder = os.path.join(tmp, 'around')         # the project in a subfolder, and a file around it with a module's name
    shutil.copytree(os.path.join(FIXTURES, 'compiled'), os.path.join(folder, 'lean'))
    write_tree(folder, {'Example.lean': 'def standalone := 0\n'})
    runs = [run_tool('website.py', os.path.join(tmp, 'site-around'), folder)]
    write_tree(folder, {'Example.lean': lean})
    runs.append(run_tool('website.py', os.path.join(tmp, 'site-around-tagged'), folder))
    check(runs[0].returncode == 0 and runs[1].returncode == 1 and 'is not in the compiled blueprint' in runs[1].stderr,
          'website.py does not take a file outside the folder of the lakefile for the module of its name, but refuses '
          'one with a tag there (%s)' % runs[0].stderr.strip()[-150:])
    folder, out = os.path.join(tmp, 'Local'), os.path.join(tmp, 'site-renamed')
    shutil.copytree(os.path.join(FIXTURES, 'module-build'), folder)
    os.rename(os.path.join(folder, 'Example', 'Named.lean'), os.path.join(tmp, 'Named.lean'))
    run = run_tool('website.py', out, folder, '--any-build')
    check(run.returncode == 0 and os.path.isfile(os.path.join(out, 'data', 'project.js'))
          and 'Named.artifacts' not in read_text(out, 'data', 'project.js'),
          'website.py publishes nothing of the compiled blueprint of a Lean file that has gone, and takes a folder whose '
          'name cannot be that of a copy (%s)' % (run.stderr.strip() or 'Local'))
    folder, said = os.path.join(tmp, 'names'), []
    shutil.copytree(os.path.join(FIXTURES, 'module-build'), folder)
    for k in range(2):
        run = run_tool('website.py', os.path.join(tmp, 'site-names-%d' % k), folder)
        said.append((run.returncode, 'names of library declarations' in run.stdout))
        for path in list(pathlib.Path(folder).rglob('*.ilean')):
            path.unlink()
    check(said == [(0, False), (0, True)],
          'website.py says so if the build lacks the files that name the library declarations (%s)' % said)
    write_tree(tmp, {'windows.html': (website.EXAMPLES + website.HTML + website.NAME).replace('\n', '\r\n')})
    website.rewrite(os.path.join(tmp, 'windows.html'), website.as_site)
    check(read_text(tmp, 'windows.html') == website.SITE + website.CREDIT,
          'website.py takes the page as Git for Windows can check it out, with \\r\\n at the ends of its lines')
    began = time.monotonic()
    tagged = [cache.has_tag(text) for text in ('@[' * 20000, '@[ blueprin ' * 20000, '@[simp, blueprint "a"]', 'attribute [blueprint] a',
                                               'blueprint @[simp]')]
    imported = [cache.imports_of(text) for text in ('public\n' * 20000, 'import\n' * 20000, 'public meta import all A import B\nimport\n C')]
    took = time.monotonic() - began
    check(tagged == [False, False, True, True, False] and imported[0] == [] and imported[2] == ['A', 'B', 'C'] and took < 1,
          'cache.py finds the tags and the imports of files made to be slow in %.2f s' % took)
    start, end = '\\begin{lemma}\n\\label{a}\n', '\\end{lemma}\n'
    results = ['', '\n', 'odd', '\\beg', '\\begin{', '\\begin{lem', '\\beginning', start, start + end,
               start + end.replace('\n', '\r\n\r\n'), start + end + '\\begin{proof}\n',
               start + end + '\\begin{proof}\n\\end{proof}\n', start + '\\begin{proof}\n\\end{proof}\n', start + end + 'x']
    found = [cache.is_cut_short(text) for text in results]
    check(found == page.evaluate('texts => texts.map(LeanBrowseParser.isCutShort)', results)
          == [True, True, False, True, True, True, False, True, False, False, True, False, True, True],
          'cache.py and the page agree on which files of a result are cut short (%s)' % found)
    texts = ['', 'a', 'theorem é : ℝ\r\n', '1234567', '12345678', '123456789', 'x' * 4099]
    check([cache.lake_hash(text) for text in texts] == page.evaluate('texts => texts.map(LeanBrowseParser.lakeHash)', texts),
          'cache.py and the page work out the same Lake hash of a text (%d texts)' % len(texts))


def cut_short(folder, path, at):
    """Leave of the file at `path` only what comes before `at`."""
    text = read_text(folder, path)
    write_tree(folder, {path: text[:text.index(at)]})


def append(folder, path, text):
    with open(os.path.join(folder, *path.split('/')), 'a', encoding='utf-8', newline='') as f:
        f.write(text)


def uses_kept_of_a_build(page):
    """A copy keeps of an .ilean file only the uses that the page reads: it gives the same names, and is smaller."""
    odd = ['', 'null', '[]', '{"references": 3}', '{"references": {"{\\"c\\":1}": {"usages": 4}}}', '{"references": [1]}',
           '[' * 5000, '{"version":6,"references":[[0,"M\\ud800","N"],{"usages":[[1,2,1,3]]}]}']
    kept_odd = [f['text'] for f in cache.with_library_uses([{'path': 'odd.ilean', 'text': text} for text in odd])]
    found = {}
    for name in ('core-build', 'core-build-v6', 'module-build'):        # of versions 5 and 6 of the file
        files = cache.collect(os.path.join(FIXTURES, name), cache.DEFAULT_PATHS, cache.DEFAULT_SKIP)
        if name == 'core-build-v6':                      # it holds only another build of core-build's files
            files += [f for f in cache.collect(os.path.join(FIXTURES, 'core-build'), cache.DEFAULT_PATHS,
                                               cache.DEFAULT_SKIP) if '.lake/' not in f['path']]
        kept = cache.with_library_uses(files)
        same, names = page.evaluate("""([whole, kept]) => {
          const read = files => LeanBrowseParser.parseProject(files);
          return [JSON.stringify(read(whole)) === JSON.stringify(read(kept)), read(kept).lib.uses];
        }""", [files, kept])
        whole, less = [sum(len(f['text']) for f in some if f['path'].endswith('.ilean')) for some in (files, kept)]
        found[name] = same and names > 0 and less < whole
    check(all(found.values()) and kept_odd == odd,
          'a copy keeps of a build’s .ilean files only what the page reads, and gives the same project, for both forms '
          'of the file; one of another shape stays as it is: %s' % found)


def website_without_links(tmp):
    """website.py copies the page from LeanBrowse's folder: a symbolic link there, as in a checkout someone changed,
    could lead to any file of the computer, and the site would publish it. Here the page is a made-up one."""
    root, out = os.path.join(tmp, 'page-with-link'), os.path.join(tmp, 'site-with-link')
    for name in website.PAGE:                          # a file or a folder of each name, as in LeanBrowse's folder
        is_folder = os.path.isdir(os.path.join(ROOT, *name.split('/')))
        write_tree(root, {name + '/a.txt' if is_folder else name: 'part of the page\n'})
    write_tree(tmp, {'secret.txt': 'a secret of the computer that builds the site\n'})
    os.symlink(os.path.join(tmp, 'secret.txt'), os.path.join(root, 'js', 'linked.js'))
    write_tree(root, {'CITATION.cff': 'url: "https://example.org/LeanBrowse/"\n'})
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


def names_in_a_terminal(tmp):
    """A project's names and texts reach the terminal, or the log of a GitHub workflow: none may hold a control
    character, such as the one that starts a colour or clears the screen, or ##[, which starts a command in a log."""
    if os.name == 'nt':
        return                                    # Windows refuses such a file name
    odd = '\x1b[2J##[error]x'
    drawn, refused = os.path.join(tmp, 'odd-names'), os.path.join(tmp, 'odd-refused')
    write_tree(drawn, {'A.lean': 'import Architect\n', 'blueprint/src/%s.tex' % odd: 'x',
                       'blueprint/src/web.tex': '\\title{%s}' % odd,
                       'leanbrowse.json': '{"paths": {"content": 1}}'})
    write_tree(refused, {odd + '.lean': 'import VersoBlueprint\n'})
    out = os.path.join(tmp, 'odd-out')
    runs = {'cache.py': run_tool('cache.py', drawn, '--out', out),
            'cache.py on a project that it refuses': run_tool('cache.py', refused, '--out', out),
            'serve.py on a project that it refuses': run_tool('serve.py', refused, '--no-browser', '--port', '0'),
            'website.py': run_tool('website.py', os.path.join(tmp, 'odd-site'), drawn, '--any-build'),
            'website.py on a project that it refuses': run_tool('website.py', os.path.join(tmp, 'odd-none'), refused)}
    said = {tool: run.stdout + run.stderr for tool, run in runs.items()}
    env = dict(os.environ, PYTHONIOENCODING='cp1252')      # as on Windows, where the output goes to a file
    write_tree(drawn, {'blueprint/src/web.tex': '\\title{ℝ}'})
    run = subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'website.py'), os.path.join(tmp, 'odd-title'), drawn,
                          '--any-build'], env=env, capture_output=True)
    check(run.returncode == 0 and b'\\u211d' in run.stdout,
          'website.py writes a character that the output cannot show as an escape (%s)' % run.stderr[-100:])
    raw = [tool for tool, text in said.items() if '\x1b' in text or '##[' in text]
    named = [tool for tool, text in said.items() if '\\x1b[2J' in text]
    check(not raw and len(named) == len(said), 'cache.py, serve.py and website.py print a project’s file names and '
          'title with each control character, and ##[, as an escape%s' % (': not so %s' % ', '.join(raw) if raw else ''))
