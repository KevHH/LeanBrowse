#!/usr/bin/env python3
"""Put together LeanBrowse's own demo website: LeanBrowse with a copy of each public project in DEMO below, and a
website around it. The downloads of a release leave this file out, with the website's other files: site.html,
css/site.css, tools/checks/demo_site.py and .github/workflows/website.yml. tools/website.py, which makes a site of
your own projects, stays, and so does the docs.html that tools/docs_html.py makes for both.

    python3 tools/demo_website.py assemble OUT [--from DIR] [--compiled DIR]
    python3 tools/demo_website.py compile NAME OUT [--from DIR]

assemble writes the website into OUT, which must be a new folder. OUT/index.html, made from site.html, says what
LeanBrowse is, links to each project's copy, and says how to download LeanBrowse and help with it; OUT/docs.html
shows the documents of docs/, made from their Markdown each time (tools/docs_html.py). Both read what they say of
LeanBrowse from CITATION.cff: index.html its title, version, abstract, authors, licence and address on GitHub;
docs.html its title, version and address, and on the website the licence too, in the foot it shares with index.html.
LeanBrowse itself goes into OUT/demo/, with the copies; there its links to the documents go to
docs.html.

Each project is fetched at the commit that DEMO pins, without its history, from GitHub, or with --from from
DIR/<name> on this computer, without network. Its licence file must still say the licence written in DEMO; it is
published beside the copy, and the project menu names the licence, the authors, the repository and the commit.
assemble runs nothing from a project. Its arrows are read from its text, and the page says so, unless --compiled
hands it Lean's build of the project (below). What a repository holds in .lake is never read, since it could pass
for Lean's build.

compile takes any project of DEMO, but assemble uses the builds of those named in BUILT only, whose arrows gain most
from Lean's own. It fetches the project NAME, compiles it with `lake build` and `lake build :blueprint` (first
fetching Mathlib's compiled files with `lake exe cache get`, if it uses Mathlib), and writes into the new folder OUT
BUILD_ARCHIVE, one JSON object that gives the path and the text of only the files of the build that a copy reads, its
.ilean files, Lake's traces beside them and its compiled blueprint, or else NOT_COMPILED, which says why there are
none. LeanArchitect names a file of the compiled blueprint after its label, which mostly holds a colon, and GitHub's
upload-artifact refuses a colon in a file's name: the JSON file's own name is plain. compile runs the project's code,
which can change any file it can reach, so it runs apart from the site: .github/workflows/website.yml compiles each
project in a job of its own, and hands OUT to the job that assembles the site. There, assemble --compiled DIR reads
DIR/<name>/BUILD_ARCHIVE text by text, and takes it only if each is that of a file of the build, within MAX_BUILD_FILES
and the sizes beside it, checked before any is written (handed_over). compile needs elan (Lean's version manager), and
takes some minutes and several GB.

A project that cannot be fetched or read is left out and the others go ahead. With --compiled, a project of BUILT
that was not compiled, or whose build was refused or has no compiled blueprint, is published from its text. The
command then names it and ends with exit status 1. Without --compiled, every project is published from its text, as
for a quick look on your own computer.
assemble puts the site together beside OUT, and gives it the name OUT only when it is complete: if no project can be
read, or anything else goes wrong, nothing is written to OUT.

Needs Python 3.9 or newer, and git.

In reading order: the projects (DEMO, BUILT), one project (fetch, add_clone), compiling (compile_project,
handed_over), the website around the demo (add_website), the command.
"""
import argparse
import html
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata

import cache
import docs_html
from cache import ROOT, own_path, printable

# The public demo: (folder, repository, commit, licence, authors), in the order of the project menu and of the cards
# on the front page; the first opens first. It is one of BUILT, so that the demo opens on Lean's own arrows, without
# the warning about arrows from the text (tools/checks/demo_site.py checks it); cliquefree is small too. Each licence
# was read in the project's LICENSE on 7 December 2026, and the authors in the file named after them. Each project is
# pinned to the commit the demo was last built from: its text is published and, for those of BUILT, its code is run,
# so moving a pin forward is a change to review, after reading what changed in the project.
DEMO = [
    ('cliquefree', 'https://github.com/ed359/cliquefree',
     '40a7ec158d5f88bb23f16ad1d13c74814082a095', 'Apache-2.0', 'Ewan Davies'),          # lean/formalization.yaml
    ('PrimeNumberTheoremAnd', 'https://github.com/AlexKontorovich/PrimeNumberTheoremAnd',
     'a4fb6989b07e9c76b511807ae93e33e25b820e9b', 'Apache-2.0', 'Alex Kontorovich, Terence Tao'),    # CITATION.cff
    ('HironakaLean-public', 'https://github.com/daattavya98/HironakaLean-public',
     '2984ad7547b665ee0f3ae21376a6abcff2beff5c', 'Apache-2.0',
     'Daattavya Aggarwal, Minhyong Kim, Oisin Kim'),                                                 # README.md
    ('formal-mathfin', 'https://github.com/formal-applied-math/formal-mathfin',
     '7ce7adf4174de03cf346435673eee52b9f34c634', 'Apache-2.0', 'Raphael Coelho'),                    # CITATION.cff
    ('QECLean', 'https://github.com/QECLean/QECLean',
     '47876ae4e0e204e850ae30993d12a3c22c6e4511', 'Apache-2.0', 'Stavan Jain, Aws Albarghouthi'),    # CITATION.cff
    ('graphon', 'https://github.com/cameronfreer/graphon',
     '9f7be59fa754d260a544b4cfd83d6a5b94f7552e', 'Apache-2.0', 'Cameron Freer'),                     # LICENSE
    ('infinity-cosmos', 'https://github.com/emilyriehl/infinity-cosmos',
     '89d7dc3ed861824535e540da489a46469dcc8e56', 'Apache-2.0',
     'Emily Riehl, Dominic Verity'),                                                       # blueprint/src/print.tex
]
# The projects of DEMO that compile builds, chosen by the owner on 7 December 2026: the two whose arrows gain most
# from Lean's own graph for the least building. .github/workflows/website.yml compiles the same; tools/checks/demo_site.py
# compares them (workflow_pins).
BUILT = {'cliquefree', 'infinity-cosmos'}
BUILD_TIMEOUT = 3600                             # seconds for each lake command
GIT_TIMEOUT = 900                                # seconds for each git command
# What is kept of what a command prints, from its end, for its output and its errors each: Lake can print for an
# hour, and only an error line of it is shown.
OUTPUT_LIMIT = 100_000                           # bytes
# What assemble takes from what compile handed over, at most: it comes from a job that ran a project's code. For
# scale, a copy of formal-mathfin, the largest project of DEMO, holds some 3,400 files and 34 MB with its build (its
# traces among them, cut down to their fingerprints), and no file of any project of DEMO is above 1 MB.
MAX_BUILD_FILES, MAX_BUILD_FILE_BYTES, MAX_BUILD_BYTES = 10_000, 10_000_000, 100_000_000
# The largest BUILD_ARCHIVE that assemble reads. In UTF-8, JSON writes a quote or a line break as two bytes, and
# most others as they are: with that, and their names, the builds of three projects of DEMO took 1.1 times their size.
MAX_ARCHIVE_BYTES = 2 * MAX_BUILD_BYTES
# The longest name of a file of the build that assemble takes, and of one part of it, in bytes: what file systems
# usually take. It takes none deeper than cache.DEPTH_LIMIT folders either. Checked first, these keep each rule that
# reads the name quick.
MAX_NAME_BYTES, MAX_PART_BYTES = 4096, 255
BUILD_ARCHIVE = 'build.json'                     # what compile writes, the files of the build, if it compiled
NOT_COMPILED = 'NOT-COMPILED.txt'                # what compile writes, saying why, when it did not compile
# How a licence of DEMO is recognised: words that its licence file must hold.
LICENCES = {'Apache-2.0': ('Apache License', 'Version 2.0')}
LICENCE_FILES = ('LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING')
NOTICE_FILES = ('NOTICE', 'NOTICE.md', 'NOTICE.txt')

# The website: site.html becomes its front page, and its bar and foot frame docs.html, which tools/docs_html.py makes
# from docs/*.md; LeanBrowse itself goes into the folder APP. What the website says of LeanBrowse, its version,
# title, abstract, authors, licence and address on GitHub, is read from CITATION.cff, and so is the address of its
# raw files on GitHub, RAW in place of GITHUB.
APP = 'demo'
# What the page needs, from LeanBrowse's own folder. Never data/, which holds the owner's own cached projects. The
# Markdown documents go too: docs.html links to one of them, for agents.
PAGE = ['index.html', 'leanbrowse.config.js', 'LICENSE', 'NOTICE', 'css', 'js', 'vendor', 'examples/cached'] + [
    'docs/' + name for name in sorted(os.listdir(os.path.join(ROOT, 'docs'))) if name.endswith('.md')]
WEBSITE = docs_html.FILES + ['css/site.css']                  # what site.html and docs.html need, beside them
GITHUB, RAW = 'https://github.com/', 'https://raw.githubusercontent.com/'


# What went wrong with a project, as the command says it.
LEFT_OUT, FROM_TEXT = 'Left out', 'Not compiled'
WORKFLOW_TITLES = {LEFT_OUT: 'Left out of the site', FROM_TEXT: 'Published without Lean’s build'}


class LeftOut(Exception):
    """Why a project is left out of the site."""


class NotCompiled(Exception):
    """Why a project that was to be compiled has no build in its copy: its copy is then read from its text."""


# ---------------------------------------------------------------- one project

def attempt(project, *arguments):
    """Add one project with add_clone(). Returns what went wrong: [(name, why, LEFT_OUT or FROM_TEXT)], or []."""
    name = project[0]
    try:
        saved = add_clone(project, *arguments)
    except (LeftOut, SystemExit) as reason:      # cache.save() exits when, for example, no .lean file imports Architect
        return [(name, str(reason), LEFT_OUT)]
    except Exception as e:                       # whatever goes wrong with one project must not stop the others
        return [(name, '%s: %s' % (type(e).__name__, e), LEFT_OUT)]
    compiled = ', with its compiled blueprint (%d results)' % saved['compiled'] if saved['compiled'] else ''
    print('%s: %d Lean files, %s, %s%s' % (printable(name), saved['lean'], megabytes(saved['bytes']),
                                           printable(saved['entry']['folder']), compiled))
    not_compiled = saved['notCompiled']
    return [(name, not_compiled + '; published from its text', FROM_TEXT)] if not_compiled else []


def megabytes(size):
    return '%.1f MB' % (size / 1e6)


def run(command, timeout, **options):
    """Run `command` for at most `timeout` seconds: (exit status, the end of what it printed, the end of its
    errors). Both go to temporary files rather than to memory, and only their last OUTPUT_LIMIT bytes are read."""
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        done = subprocess.run(command, stdout=out, stderr=err, timeout=timeout, **options)
        return done.returncode, last_part(out), last_part(err)


def last_part(file):
    file.seek(max(0, file.seek(0, os.SEEK_END) - OUTPUT_LIMIT))
    return file.read().decode('utf-8', errors='replace')


def git(*arguments):
    """Run git, which must never wait for a password nor download large files: what it prints."""
    environment = dict(os.environ, GIT_TERMINAL_PROMPT='0', GIT_LFS_SKIP_SMUDGE='1')
    words = list(arguments)
    while words[:1] in (['-C'], ['-c']):                  # the folder, or a setting: the command comes after
        words = words[2:]
    command = words[0] if words else 'git'
    try:
        status, out, err = run(['git', *arguments], GIT_TIMEOUT, env=environment)
    except FileNotFoundError:
        raise LeftOut('git was not found: install it, https://git-scm.com')
    except subprocess.TimeoutExpired:
        raise LeftOut('git %s took more than %g seconds' % (command, GIT_TIMEOUT))
    if status:
        message = (err.strip().splitlines() or ['exit status %d' % status])[-1]
        raise LeftOut('git %s failed: %s' % (command, message))
    return out.strip()


def fetch(source, commit, folder):
    """Check out the one commit `commit` of the repository at `source` into the new folder `folder`, without its
    history: a branch could move to code that nobody here has read. LeftOut if it cannot be had."""
    if not re.fullmatch(r'[0-9a-f]{40}', commit):
        raise LeftOut('its pin in DEMO, %s, is not a full commit: write the 40 characters of one' % commit)
    git('init', '-q', folder)
    git('-C', folder, 'fetch', '-q', '--depth', '1', source, commit)
    git('-C', folder, 'checkout', '-q', 'FETCH_HEAD')
    head = git('-C', folder, 'rev-parse', 'HEAD')
    if head != commit:
        raise LeftOut('its clone is at %s, not at the commit DEMO pins, %s' % (head, commit))


def source_of(project, clones_from):
    """Where to fetch a project of DEMO from: its repository, or DIR/<name> on this computer, as a file:// address."""
    if clones_from:
        return pathlib.Path(clones_from, project[0]).absolute().as_uri()
    return project[1]


def own_file(folder, names):
    """The first of `names` that is a plain file in `folder`, or None. A symbolic link in a clone could lead to any
    file on this computer, so none is followed."""
    for name in names:
        path = os.path.join(folder, name)
        if os.path.isfile(path) and not os.path.islink(path):
            return path
    return None


def short_address(repository):
    """A repository as the project menu names it, short enough to fit there: owner/name on GitHub."""
    address = repository.split('://')[-1]
    if address.startswith('github.com/'):
        return address[len('github.com/'):] + ' on GitHub'
    return address


def says(path, words):
    """Whether the file holds every one of `words`."""
    with open(path, encoding='utf-8', errors='replace') as f:
        text = f.read()
    return all(word in text for word in words)


def licensed(folder, licence):
    """The licence file of the clone in `folder`, which must say `licence`. LeftOut if it does not."""
    licence_file = own_file(folder, LICENCE_FILES)
    if not licence_file or not says(licence_file, LICENCES[licence]):
        raise LeftOut('its licence file no longer says %s: read it, then correct DEMO in this tool' % licence)
    return licence_file


def lake_root(folder):
    """The folder of the shallowest lakefile in the clone `folder`, '' or 'some/folder/', chosen as tools/cache.py
    and the page choose it; but it looks in every folder except .git and .lake, where they also leave out the
    folders that the project's settings skip. A folder that is a symbolic link is not entered, so this one is the
    clone's own."""
    lakefiles = []
    for parent, folders, names in os.walk(folder):
        folders[:] = [name for name in folders if name not in ('.git', '.lake')]
        lakefiles += [{'path': os.path.relpath(os.path.join(parent, name), folder).replace(os.sep, '/')}
                      for name in names if name in ('lakefile.toml', 'lakefile.lean')]
    return cache.lean_root(lakefiles)


def remove_builds(folder):
    """Remove every .lake from the clone in `folder`, and every folder that macOS takes for one, such as .LAKE: a
    repository can commit files there that pass for Lean's build, and a copy must hold only what Lean built for it,
    here. A .lake that is a symbolic link is removed as a link; os.walk enters no link, and rmtree follows none, so
    nothing outside the clone is removed."""
    for parent, folders, _ in os.walk(folder):
        for name in folders:
            if same_name(name) == '.lake':
                lake = os.path.join(parent, name)
                if os.path.islink(lake):
                    os.unlink(lake)
                else:
                    shutil.rmtree(lake)
        folders[:] = [name for name in folders if name != '.git' and same_name(name) != '.lake']


def same_name(name):
    """`name` as a file system that ignores case and Unicode normalisation, as macOS's does, compares it: there, two
    names with the same key name one file. This Python's Unicode tables decide, so handed_over() refuses a name with
    a character that they do not know."""
    return unicodedata.normalize('NFD', unicodedata.normalize('NFD', name).casefold())


def add_clone(project, source, out, tmp, compiled=None):
    """Fetch `project`, a line of DEMO, from `source`, check its licence, and cache it into the site `out`: from its
    text alone, or with the files of Lean's build that compile wrote into the folder `compiled`, if that is given.
    What cache.save() reports, and in 'notCompiled' why its arrows are not Lean's own, if they were to be."""
    name, repository, commit, licence, authors = project
    folder = os.path.join(tmp, name)
    fetch(source, commit, folder)
    licence_file = licensed(folder, licence)
    remove_builds(folder)
    not_compiled = None
    if compiled:
        try:
            add_build(folder, compiled)
        except NotCompiled as reason:
            not_compiled = str(reason)
    about = '%s · %s · %s at %s' % (licence, authors, short_address(repository), commit[:8])
    saved = add_with_licence(folder, out, about, licence_file)
    if compiled and not not_compiled and not saved['compiled']:
        not_compiled = 'its build holds no whole result of a compiled blueprint'
    saved['notCompiled'] = not_compiled
    return saved


def add_with_licence(folder, out, about, licence_file):
    """Cache the clone in `folder` into the site `out`, with its licence file, and its NOTICE file if it has one,
    beside the copy: Apache-2.0 asks that whoever receives the work gets them. They go first, and cache.save()
    lists the copy last, so that a project that fails halfway is never listed without its licence. What it reports."""
    data = os.path.join(out, 'data')
    key = cache.default_key(os.path.basename(folder))               # the name cache.save() gives the copy
    copied = [(licence_file, os.path.join(data, key + '-LICENSE.txt'))]
    notice = own_file(folder, NOTICE_FILES)
    if notice:
        copied.append((notice, os.path.join(data, key + '-NOTICE.txt')))
    os.makedirs(data, exist_ok=True)
    try:
        for source, target in copied:
            shutil.copyfile(source, target)
        return cache.save(folder, out=data, page=out, about=about)
    except BaseException:                        # SystemExit too, with which cache.save() refuses a project
        for _, target in copied:
            if os.path.exists(target):
                os.remove(target)
        raise


def build_demo(out, clones_from=None, projects=DEMO, compiled=None, built=BUILT):
    """Copies of the projects of DEMO, fetched from GitHub or from the folders in `clones_from`. With `compiled`,
    each project named in `built` takes Lean's build from compiled/<name>, which compile wrote. Returns what went
    wrong, as attempt() says it."""
    problems = []
    with tempfile.TemporaryDirectory() as tmp:
        for project in projects:
            name = project[0]
            build = os.path.join(compiled, name) if compiled and name in built else None
            problems += attempt(project, source_of(project, clones_from), out, tmp, build)
    return problems


# ---------------------------------------------------------------- compiling, apart from the site

def compile_project(project, out, clones_from=None):
    """compile: fetch `project`, a line of DEMO, check its licence, compile it, and write into the new folder `out`
    BUILD_ARCHIVE, holding the files of its build that a copy reads, each at its path in the project, or else
    NOT_COMPILED, which says why there are none. The exit status: 0 if it compiled."""
    def make(folder):
        with tempfile.TemporaryDirectory() as tmp:
            try:
                clone, root = compiled_clone(project, source_of(project, clones_from), tmp)
                files = build_files(clone, root)
                # bytes that are not UTF-8 are replaced, as a copy replaces them (cache.py)
                texts = {path: pathlib.Path(source).read_bytes().decode('utf-8', 'replace') for path, source in files}
                archive = os.path.join(tmp, BUILD_ARCHIVE)
                with open(archive, 'w', encoding='utf-8', errors='surrogatepass') as f:
                    json.dump(texts, f, ensure_ascii=False)
                handed_over(archive, root)       # as assemble will read it: what it would refuse is said here
            except (LeftOut, NotCompiled) as reason:
                print('Not compiled %s: %s' % (printable(project[0]), printable(reason)))
                write(os.path.join(folder, NOT_COMPILED), str(reason))
                return 1, True
            shutil.copyfile(archive, os.path.join(folder, BUILD_ARCHIVE))
        print('%s: compiled; %d files of its build handed over in %s'
              % (printable(project[0]), len(files), BUILD_ARCHIVE))
        return 0, True
    return staged(out, make)


def compiled_clone(project, source, tmp):
    """Fetch `project` from `source` into the folder `tmp`, check its licence, and compile it: (the clone, the
    folder of its lakefile in it, '' or 'some/folder/')."""
    name, _, commit, licence, _ = project
    clone = os.path.join(tmp, name)
    fetch(source, commit, clone)
    licensed(clone, licence)
    remove_builds(clone)                         # so that what is handed over is what this build wrote
    root = lake_root(clone)
    print('%s: compiling with Lake, which runs its code…' % printable(name), flush=True)
    compile_blueprint(os.path.join(clone, root))
    return clone, root


def compile_blueprint(root):
    """Build the clone whose lakefile is in the folder `root`, then its blueprint: `lake build :blueprint` has
    LeanArchitect write what each result uses, and \\leanok, into .lake/build/blueprint. This runs the project's
    code. Lake runs with the Lean that the project names, through elan. Raises NotCompiled if either build fails,
    or if lake is missing or a step takes too long; a failed `lake exe cache get` only means a longer build. Then
    none of what it wrote is handed over."""
    if uses_mathlib(root):
        # Mathlib's compiled files, in place of an hour of building; if they cannot be had, lake build makes them
        run_lake(root, 'exe', 'cache', 'get', must_work=False)
    run_lake(root, 'build')
    run_lake(root, 'build', ':blueprint')


def run_lake(folder, *arguments, must_work=True):
    command = 'lake ' + ' '.join(arguments)
    try:
        status, out, err = run(['lake', *arguments], BUILD_TIMEOUT, cwd=folder)
    except FileNotFoundError:
        raise NotCompiled('lake was not found: install elan, https://github.com/leanprover/elan')
    except subprocess.TimeoutExpired:
        raise NotCompiled('%s took more than %d minutes' % (command, BUILD_TIMEOUT // 60))
    if status and must_work:
        # Lake ends with "error: build failed": the first error before it says more
        lines = (out + '\n' + err).strip().splitlines()
        errors = [line for line in lines if 'error' in line.lower() and 'build failed' not in line]
        raise NotCompiled('%s failed: %s' % (command, (errors or lines or ['exit status %d' % status])[0]))


def uses_mathlib(folder):
    """Whether the lake-manifest.json in `folder` names Mathlib among the packages. A manifest that is a symbolic
    link is not read: it could lead to any file on this computer."""
    manifest = own_file(folder, ['lake-manifest.json'])
    if not manifest:
        return False
    try:
        with open(manifest, encoding='utf-8') as f:
            packages = json.load(f).get('packages', [])
    except (OSError, ValueError):
        return False
    return any(isinstance(package, dict) and package.get('name') == 'mathlib' for package in packages)


def is_build_file(path, root):
    """Whether `path`, in a project whose lakefile is in its folder `root`, is a file of Lean's build that a copy
    reads (cache.BUILD_PARTS)."""
    return any(path.startswith(root + part + '/') and is_part(path) for part, is_part in cache.BUILD_PARTS)


def build_files(clone, root):
    """The files of Lean's build in `clone`, whose lakefile is in its folder `root`, that a copy reads: [(path in the
    project, full path)], none through a symbolic link, within MAX_BUILD_FILES and the sizes beside it (over_limits)."""
    build = (root + '.lake/build').split('/')
    if os.path.realpath(os.path.join(clone, *build)) != os.path.join(os.path.realpath(clone), *build):
        raise NotCompiled('its .lake/build is a symbolic link, or leads through one')
    files = []
    for parent, folders, names in os.walk(os.path.join(clone, *build)):      # enters no link
        for name in names:
            full = os.path.join(parent, name)
            path = os.path.relpath(full, clone).replace(os.sep, '/')
            if is_build_file(path, root) and os.path.isfile(full) and not os.path.islink(full):
                files.append((path, full))
    if not files:                                # then compile writes NOT_COMPILED, not an empty BUILD_ARCHIVE
        raise NotCompiled('its build holds no file that a copy reads')
    sizes = [os.path.getsize(full) for _, full in files]
    too_large = over_limits(len(files), sum(sizes), max(sizes, default=0))
    if too_large:
        raise NotCompiled(too_large)
    return files


def handed_over(archive, root):
    """The files in `archive`, the BUILD_ARCHIVE that compile wrote for a project whose lakefile is in its folder
    `root`: [(path in the project, its bytes)], at least one. It comes from a job that ran the project's code, so the
    whole of it is refused, with NotCompiled and what is wrong, unless it is as texts_in() reads it, and each path is
    that of a file of the build that a copy reads, relative, with no '..' and no control character, within
    MAX_NAME_BYTES, MAX_PART_BYTES and cache.DEPTH_LIMIT, there once even where case and Unicode normalisation are
    ignored, and the files are within MAX_BUILD_FILES and the sizes beside it. Nothing in it is ever run: add_build()
    writes the files, into the clone's .lake/build, once all are checked."""
    def refused(why):
        return NotCompiled('what its compile job handed over was refused: %s' % why)
    files, total, largest = [], 0, 0
    try:
        with open(archive, 'rb') as f:
            data = f.read(min(os.fstat(f.fileno()).st_size, MAX_ARCHIVE_BYTES) + 1)     # makes room for as much
        if len(data) > MAX_ARCHIVE_BYTES:
            raise refused('its %s is larger than %s, the most that is read (MAX_ARCHIVE_BYTES in '
                          'tools/demo_website.py)' % (BUILD_ARCHIVE, megabytes(MAX_ARCHIVE_BYTES)))
        for name, text in texts_in(data.decode('utf-8')):      # one by one, so that a limit stops it early
            shown = shortened(name)
            # first, before any rule reads more of the name: a long or deep one makes them slow, or large
            if (len(name) > MAX_NAME_BYTES or name.count('/') > cache.DEPTH_LIMIT
                    or len(name.encode('utf-8', 'surrogatepass')) > MAX_NAME_BYTES
                    or any(len(part.encode('utf-8', 'surrogatepass')) > MAX_PART_BYTES
                           for part in name.split('/'))):
                raise refused('%s is longer than file systems take (%d bytes, %d in one part), or deeper than '
                              '%d folders' % (shown, MAX_NAME_BYTES, MAX_PART_BYTES, cache.DEPTH_LIMIT))
            kinds = {unicodedata.category(c) for c in name}
            # Cs: half of a character, which UTF-8 cannot write; Cn: a character unknown here
            if kinds & {'Cs', 'Cn'}:
                raise refused('%s is not UTF-8, or holds a character that this Python, with Unicode %s, does not '
                              'know: it cannot tell which names macOS takes for it'
                              % (shown, unicodedata.unidata_version))
            if name.startswith('/'):
                raise refused('%s is an absolute path' % shown)
            if 'Cc' in kinds or '\\' in name or (os.name == 'nt' and ':' in name):     # C:x would leave the folder
                raise refused('%s holds a control character or a backslash, or on Windows a colon' % shown)
            if {'', '.', '..'} & set(name.split('/')):
                raise refused("%s holds '..', '.' or an empty part" % shown)
            if not is_build_file(name, root):
                raise refused('%s is not a file of Lean’s build that a copy reads' % shown)
            try:
                files.append((name, text.encode('utf-8')))
            except UnicodeEncodeError:
                raise refused('%s is no text: it holds half of a character' % shown)
            total, largest = total + len(files[-1][1]), max(largest, len(files[-1][1]))
            too_large = over_limits(len(files), total, largest)
            if too_large:
                raise refused('at %s, %s' % (shown, too_large))
    except (ValueError, OSError) as e:
        raise refused('its %s is not one JSON object of paths and texts: %s' % (BUILD_ARCHIVE, shortened(str(e))))
    # The same name twice, or a file that is a folder too, refused as a file system that ignores case and Unicode
    # normalisation, as macOS's does, would mix them up. With '/' as the least character, a name sorts just before the
    # names in its folder.
    keys = sorted((same_name(name).replace('/', '\0'), name) for name, _ in files)
    for (key, _), (next_key, name) in zip(keys, keys[1:]):
        if next_key == key or next_key.startswith(key + '\0'):
            raise refused('%s is in it twice, as a file or as a folder, where case and Unicode normalisation are '
                          'ignored' % shortened(name))
    return files


def texts_in(source):
    """The pairs (path, text) of `source`, a JSON object of texts exactly as json.dump() writes it, one after the
    other; ValueError where it is anything else. A path that is there twice comes twice. Only strings are ever
    parsed: at a number, a list or an object inside it, however long or deep, this stops before Python reads it."""
    read, at, before = json.JSONDecoder().raw_decode, 0, '{'
    while True:
        pair = []
        for mark in (before, ': '):
            if not source.startswith(mark + '"', at):
                raise ValueError('no %r and a text at character %d' % (mark, at))
            string, at = read(source, at + len(mark))
            pair.append(string)
        yield pair
        if source[at:at + 2] == '}':                   # and nothing after it
            return
        before = ', '


def shortened(text):
    """`text`, which can come from a project, cut to 200 characters for a message."""
    return text if len(text) <= 200 else text[:200] + '…'


def over_limits(count, total, largest):
    """Why `count` files of the build, `total` bytes in all, the largest `largest` bytes, are more than a copy takes,
    or None if they are within MAX_BUILD_FILES and the sizes beside it."""
    if count > MAX_BUILD_FILES or total > MAX_BUILD_BYTES or largest > MAX_BUILD_FILE_BYTES:
        return ('its build is larger than a copy takes: %d files, %s, the largest %s (MAX_BUILD_FILES and the sizes '
                'beside it in tools/demo_website.py)' % (count, megabytes(total), megabytes(largest)))
    return None


def add_build(folder, compiled):
    """Put into the clone in `folder` the files of Lean's build that compile wrote into the folder `compiled`, in
    BUILD_ARCHIVE, once handed_over() has checked and read them all, and each would be written inside the clone's
    .lake/build. NotCompiled if there are none, if compile said why it did not compile, or if any is refused or
    cannot be written: then none of them is left in the clone."""
    if os.path.islink(compiled) or not os.path.isdir(compiled):
        raise NotCompiled('its compile job handed nothing over: the log of that job says why')
    why = own_file(compiled, [NOT_COMPILED])
    if why:
        with open(why, encoding='utf-8', errors='replace') as f:
            raise NotCompiled(f.read(1000).strip() or 'it did not compile')
    archive = own_file(compiled, [BUILD_ARCHIVE])
    if not archive:
        raise NotCompiled('its compile job handed over neither %s nor %s: the log of that job says why'
                          % (BUILD_ARCHIVE, NOT_COMPILED))
    root = lake_root(folder)
    files = handed_over(archive, root)
    # On macOS, which ignores case, a link .LAKE that the repository commits would stand for .lake, which
    # remove_builds() removed, and lead out of the clone: each file must land in the clone's own .lake/build
    build = os.path.join(os.path.realpath(os.path.join(folder, *root.split('/'))), '.lake', 'build')
    for path, _ in files:
        parent = os.path.realpath(os.path.dirname(os.path.join(folder, *path.split('/'))))
        if parent != build and not parent.startswith(build + os.sep):
            raise NotCompiled('what its compile job handed over was refused: %s would be written outside the '
                              'clone’s .lake/build, through a link' % shortened(path))
    # a new file each time, never through a link at the file itself, nor over a file already there
    new_file = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_BINARY', 0)
    try:
        for path, data in files:
            # written after the clone was checked out, so newer than its .lean files: the page then takes the build
            target = os.path.join(folder, *path.split('/'))
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with os.fdopen(os.open(target, new_file, 0o644), 'wb') as f:
                f.write(data)
    except OSError as e:
        remove_builds(folder)
        raise NotCompiled('what its compile job handed over could not be written: %s' % shortened(str(e)))


def staged(out, make):
    """Run make(folder), which puts something together in `folder`, a new folder beside `out`, and returns (exit
    status, whether to keep it). Kept, it takes the name `out`, whole and at once; otherwise, or if make fails
    halfway, nothing is left at `out`, where the next step, such as GitHub's upload of the site, would take it for
    complete. The exit status."""
    parent = os.path.dirname(os.path.abspath(out))
    os.makedirs(parent, exist_ok=True)
    folder = tempfile.mkdtemp(prefix='.%s-' % os.path.basename(out), dir=parent)
    os.chmod(folder, 0o755)                      # mkdtemp keeps it to its owner; a web server must read the site
    try:
        status, keep = make(folder)
        if keep:
            os.rename(folder, out)
        return status
    finally:
        shutil.rmtree(folder, ignore_errors=True)         # nothing is there any more, once it is renamed


# ---------------------------------------------------------------- the website around the demo

def folder_size(folder):
    sizes = [os.path.getsize(os.path.join(parent, name)) for parent, _, names in os.walk(folder) for name in names]
    return sum(sizes)


def add_page(out):
    """Copy the page into the site, around the copies already in out/data."""
    for name in PAGE:
        source, target = own_path(ROOT, name), os.path.join(out, name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        if os.path.isdir(source):
            shutil.copytree(source, target, ignore=shutil.ignore_patterns('.*'))      # .DS_Store
        else:
            shutil.copyfile(source, target)


def finish(given_out, out, app, problems, projects):
    """Say what went wrong with `projects`; then, unless none could be read, put the page around the copies in `app`,
    and the website around it. `given_out`: OUT as the command was given it. The exit status."""
    for name, reason, kind in problems:
        print('%s %s: %s' % (kind, printable(name), printable(reason)))
        if os.environ.get('GITHUB_ACTIONS') == 'true':           # GitHub shows this on the page of the run
            message = printable('%s: %s' % (name, reason)).replace('%', '%25')
            print('::error title=%s::%s' % (WORKFLOW_TITLES[kind], message))
    count, left_out = len(projects), sum(kind == LEFT_OUT for _, _, kind in problems)
    if left_out == count:
        print('No project could be read, so nothing was written.')
        return 1
    add_page(app)
    add_website(out, projects)
    print('Wrote %s: %d of %d projects, %s in all. Open %s to look at it.' % (
        given_out, count - left_out, count, megabytes(folder_size(out)), os.path.join(given_out, 'index.html')))
    return 1 if problems else 0


def assemble(out, clones_from=None, compiled=None, projects=DEMO, built=BUILT):
    """assemble: the website, in the new folder `out`, written only once complete. The exit status."""
    def make(site):
        app = os.path.join(site, APP)            # LeanBrowse, with the copies
        problems = build_demo(app, clones_from, projects, compiled, built)
        status = finish(out, site, app, problems, projects)
        return status, os.path.exists(os.path.join(site, 'index.html'))    # none if no project could be read
    return staged(out, make)


def add_website(out, projects=DEMO):
    """The website around LeanBrowse, which add_page() put into out/APP: index.html, made from site.html,
    with a card for each project of `projects` that has a copy there; docs.html, made from docs/*.md with the same
    bar and foot; the files they need; and the page's links to the documents, pointed at docs.html. Each file of
    LeanBrowse's that it reads or copies is checked by cache.own_path(), and CITATION.cff, docs-page.html and the
    documents by tools/docs_html.py (read_document): a symbolic link is refused."""
    about = docs_html.citation()
    app = os.path.join(out, APP)
    copies = cache.read_list(os.path.join(app, 'data', 'index.js'))
    listed = [entry['id'] for entry in copies]
    cards = [project_card(project) for project in projects if cache.default_key(project[0]) in listed]
    values = {key: about[key] for key in ('title', 'version', 'abstract', 'authors', 'license')}
    values.update(repository=about['repository-code'], raw=about['repository-code'].replace(GITHUB, RAW, 1),
                  copied=max(entry['cached'] for entry in copies))
    front = docs_html.fill(docs_html.read_document(ROOT, 'site.html'),
                           dict({key: html.escape(value) for key, value in values.items()}, projects='\n'.join(cards)),
                           'site.html')
    write(os.path.join(out, 'index.html'), front)
    write(os.path.join(out, 'docs.html'),
          docs_html.page(own_path(ROOT, 'docs'), about['repository-code'], about, APP + '/', site=front))
    for name in WEBSITE:
        source, target = own_path(ROOT, name), os.path.join(out, name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        (shutil.copytree if os.path.isdir(source) else shutil.copyfile)(source, target)
    docs_html.point_to_docs(app, '../docs.html')


def project_card(project):
    """The card of one project of the demo, a line of DEMO, on the website: it opens the project's copy in
    LeanBrowse."""
    name, repository, _, licence, authors = project
    return ('<article class="project"><h3><a href="%s/index.html#%s">%s</a></h3><p>%s</p><p class="meta">'
            '<span class="tag">%s</span><a href="%s">Source<span aria-hidden="true"> ↗</span></a></p></article>'
            % (APP, cache.default_key(name), html.escape(name), html.escape(authors), html.escape(licence),
               html.escape(repository)))


def write(path, text):
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


# ---------------------------------------------------------------- the command

def main(argv=None):
    options = argparse.ArgumentParser(
        description='Put together LeanBrowse’s demo website: LeanBrowse with a copy of each public project in '
                    'DEMO, and a website around it.')
    steps = options.add_subparsers(dest='step', metavar='STEP')
    steps.required = True
    together = steps.add_parser(
        'assemble', help='put the website together, from the projects’ text and what compile handed over')
    together.add_argument('out', metavar='OUT', help='the folder to write, which must not exist yet')
    together.add_argument('--compiled', metavar='DIR',
                          help='take Lean’s build of %s from DIR/<name>, which compile wrote; without it, '
                               'every project is read from its text' % ' and '.join(sorted(BUILT)))
    one = steps.add_parser(
        'compile', help='compile one project with Lake, and write the files of its build that a copy reads. It runs '
                        'the project’s code, needs elan, and takes minutes and GB')
    one.add_argument('name', metavar='NAME', choices=[project[0] for project in DEMO],
                     help='a project of DEMO: %s' % ', '.join(project[0] for project in DEMO))
    one.add_argument('out', metavar='OUT', help='the folder to write, which must not exist yet')
    for step in (together, one):
        step.add_argument('--from', dest='clones_from', metavar='DIR',
                          help='clone each project from DIR/<name> on this computer instead of GitHub, e.g. ..')
    args = options.parse_args(argv)
    out = os.path.abspath(args.out)
    if os.path.exists(out):
        options.error('%s exists already: name a new folder' % args.out)
    if args.step == 'compile':
        project = next(project for project in DEMO if project[0] == args.name)
        return compile_project(project, out, args.clones_from)
    return assemble(out, args.clones_from, args.compiled and os.path.abspath(args.compiled))


if __name__ == '__main__':
    sys.exit(main())
