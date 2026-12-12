#!/usr/bin/env python3
"""Keep a cached copy of a Lean project, so the LeanBrowse page opens it from its menu.

    python3 tools/cache.py <project-folder> [--id NAME] [--out FOLDER] [--linked-build]

For anyone who uses LeanBrowse; optional, since the page can also open a folder by itself.

This collects the same files the page reads when you press "Open a folder…" and saves them in
data/<id>.js as the page keeps them: the places in the compiled blueprint made relative to the project, and of
Lake's traces only their fingerprints. The page then reads them with its own reader each time it opens the project,
so a cached copy and an opened folder give the same picture. The copy does not follow later
changes to the project: run the command again to refresh it.

A project can come from anyone, so this tool keeps four rules:
- It runs nothing from the project, and writes only the copy and the list of copies, in --out.
- It follows a symbolic link only to a file that it would read anyway: any other could lead to any file on this
  computer; but on Windows, which has no O_NOFOLLOW, also a link put in place of such a file after the folder
  was listed (see open_plain). It never enters a linked folder (on Windows, a junction either), nor .git, which
  can hold a login, nor .lake but for its build parts, whatever the project's own settings say; the settings name
  only ordinary files.
  The one exception: with --linked-build, a .lake folder that is a link is read, for projects you trust.
- It reads at most so much from one project (ENTRY_LIMIT and the three below it), and stops past that.
- It saves the files as data, not as code: the page treats every text in them as untrusted.

Needs Python 3.9 or newer and nothing else. tools/serve.py, tools/website.py, tools/demo_website.py,
tools/layout_metrics.py and the checks use the functions here too.

In reading order: which files to read (read_settings), reading them (collect), recognising a LeanArchitect
project (why_refused), and saving the copy (save).
"""
import argparse
import datetime
import errno
import json
import os
import re
import stat
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))    # the folder that holds index.html
PROJECT_FILE, REPO_FILE = 'leanbrowse.json', 'leanbrowse.config.js'
# For the patterns here that do what the page does: what JavaScript's \s and trim() take for a space (Python's \s
# also takes \x1c-\x1f and \x85, and not \ufeff), and what ends a line for JavaScript's . and its // comments
JS_SPACES = '\t\n\v\f\r \xa0\u1680' + ''.join(map(chr, range(0x2000, 0x200b))) + '\u2028\u2029\u202f\u205f\u3000\ufeff'
JS_SPACE = '[%s]' % JS_SPACES
LINE_ENDS = '\n\r\u2028\u2029'
# The only parts of .lake that are read, as in js/config.js (isBuildFile): this project's own .ilean files, and
# Lake's A/B.trace beside them; the file for each result that LeanArchitect's `lake build :blueprint` writes,
# A/B.artifacts/<label>.tex for module A.B, and Lake's A/B.tex.trace beside them. Of a trace, only its
# fingerprints are kept: see with_trace_hashes.
BUILD = '.lake/build/lib/lean'
COMPILED = '.lake/build/blueprint/module'
BUILD_PARTS = [
    (BUILD, lambda path: path.endswith(('.ilean', '.trace'))),
    (COMPILED, lambda path: re.search(r'\.artifacts/[^%s]+\.tex\Z' % LINE_ENDS, path) is not None
     or (path.endswith('.tex.trace') and '.artifacts/' not in path)),
]
# Lake's traces also hold its log, a few kB, rarely 200 kB; one over TRACE_LIMIT is read as empty, as in js/config.js
TRACE_LIMIT = 1000000
# What one project may make this read. Past a limit it stops, saves nothing, and says which limit: only a broken or
# hostile folder gets there. The largest of the seven projects on the demo website, 8 December 2026, are given beside
# each: formal-mathfin, compiled, looks at 14155 and reads 41.5 MB; the deepest folder is 10 deep, in
# infinity-cosmos's build; the largest file read, Graphon/Lovasz.lean, 0.71 MB.
ENTRY_LIMIT = 200000            # files and folders looked at, outside the skipped folders or in .lake's build (14155)
DEPTH_LIMIT = 64                # folders inside one another, counted from the project's top folder (10)
FILE_LIMIT = 32 * 1000000       # bytes in one file that is read (0.71 MB)
TOTAL_LIMIT = 256 * 1000000     # bytes in all the files that are read (41.5 MB)

# The two settings that decide which files are read. These must equal DEFAULTS in js/config.js;
# tools/check.py fails if they drift apart.
DEFAULT_PATHS = {
    'content': 'blueprint/src/content.tex',
    'web': 'blueprint/src/web.tex',
    'supporting': '',
}
DEFAULT_SKIP = ['.lake', '.git', 'node_modules', 'site', 'tmp', '.venv', '__pycache__']
# Never entered, whatever skipFolders says: .git can hold a login, and .lake the dependencies. Of .lake, only the
# BUILD_PARTS are read, each on its own.
ALWAYS_SKIP = {'.git', '.lake'}
# What each path in the settings may name: a file of this kind, with no backslash and no part of its path empty or
# starting with a dot, as in js/config.js (isProjectFile), so that it cannot name .env, .git/config or the like.
# '' names none.
PATH_ENDINGS = {'content': '.tex', 'web': '.tex', 'supporting': '.json'}


# ---------------------------------------------------------------- the settings: which files to read

# What leanbrowse.config.js may hold after "window.LEANBROWSE_CONFIG =", piece by piece.
PIECE = re.compile(r'''
      (?P<space>%s+ | //[^%s]* | /\*.*?\*/)
    | (?P<string>'(?:[^'\\\n]|\\.)*' | "(?:[^"\\\n]|\\.)*")
    | (?P<word>[A-Za-z_$][A-Za-z0-9_$]*)
    | (?P<number>-?\d+(?:\.\d+)?)
    | (?P<mark>[{}\[\]:,])
''' % (JS_SPACE, LINE_ENDS), re.S | re.X)
# A comment, passed over, or where the settings start: the first "window.LEANBROWSE_CONFIG =" outside a comment
SETTINGS_START = re.compile(r'//[^%s]*|/\*.*?(?:\*/|\Z)|(?P<start>window\.LEANBROWSE_CONFIG%s*=)'
                            % (LINE_ENDS, JS_SPACE), re.S)


def split_js_settings(text, position):
    """The pieces of the { … } at `position`, as [(kind, piece, line)], without spaces and comments."""
    pieces = []
    depth = 0
    while position < len(text):
        line = text.count('\n', 0, position) + 1
        found = PIECE.match(text, position)
        if not found:
            unknown = text[position:position + 20].split('\n')[0]
            raise ValueError('line %d: only plain values are understood here, not %r' % (line, unknown))
        position = found.end()
        kind, piece = found.lastgroup, found.group()
        if kind == 'space':
            continue
        pieces.append((kind, piece, line))
        if piece in ('{', '['):
            depth += 1
        elif piece in ('}', ']'):
            depth -= 1
            if depth == 0:
                break
    return pieces


def json_string(quoted):
    """A JavaScript string, in either kind of quotes, as JSON writes it."""
    if quoted[0] == '"':
        return quoted
    changed = {"\\'": "'", '"': '\\"'}             # the two things '…' and "…" write differently
    inside = re.sub(r'\\.|"', lambda m: changed.get(m.group(), m.group()), quoted[1:-1], flags=re.S)
    return '"' + inside + '"'


def read_js_settings(text):
    """The settings object in the text of leanbrowse.config.js, as a Python dict.

    That file is a script, because a page opened from disk cannot read a JSON file next to it. Python
    cannot run a script, so this reads only what the file is meant to hold: the { … } after the first
    "window.LEANBROWSE_CONFIG =" outside a comment, of plain values (text in quotes, numbers, true/false/null,
    lists, groups) and comments. Anything else in that { … } raises ValueError. Nothing after it is read: a
    later "window.LEANBROWSE_CONFIG.skipFolders = …", which the page would carry out, is ignored here.
    """
    start = next((found for found in SETTINGS_START.finditer(text) if found.group('start')), None)
    if not start:
        raise ValueError('no "window.LEANBROWSE_CONFIG = { … }" found')
    pieces = split_js_settings(text, start.end())
    as_json = []
    for i, (kind, piece, line) in enumerate(pieces):
        if kind == 'string':
            piece = json_string(piece)
        elif kind == 'word' and piece not in ('true', 'false', 'null'):
            if i + 1 == len(pieces) or pieces[i + 1][1] != ':':
                raise ValueError('line %d: only plain values are understood here, not the name %s'
                                 % (line, piece))
            piece = json.dumps(piece)              # the name of a setting, which JSON writes in quotes
        elif piece in ('}', ']') and as_json and as_json[-1] == ',':
            as_json.pop()                          # JavaScript allows a comma after the last item, JSON does not
        as_json.append(piece)
    try:
        settings = json.loads(''.join(as_json))
    except ValueError as e:
        raise ValueError('only plain values are understood here (%s)' % e)
    if not isinstance(settings, dict):
        raise ValueError('it must hold one { … } of settings')
    return settings


def read_shared_settings(repo):
    """The settings in leanbrowse.config.js in the folder `repo`: {} when there is no such file."""
    path = os.path.join(repo, REPO_FILE)
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding='utf-8-sig') as f:
            return read_js_settings(f.read())
    except ValueError as e:
        raise SystemExit("Could not read %s: %s.\n"
                         "Keep that file to plain values, or put the setting in the project's %s instead."
                         % (REPO_FILE, e, PROJECT_FILE))


def read_own_settings(project):
    """The project's own leanbrowse.json: (its text or None, its settings, problems)."""
    path = os.path.join(project, PROJECT_FILE)
    if not os.path.isfile(path) or os.path.islink(path):
        return None, {}, []
    opened = open_plain(path)
    if opened is None:
        return None, {}, []
    with opened as f:
        data = f.read(FILE_LIMIT + 1)
    if len(data) > FILE_LIMIT:
        raise too_large(project, '%s is larger than %g MB' % (PROJECT_FILE, FILE_LIMIT / 1e6), 'FILE_LIMIT')
    text = data.decode('utf-8-sig', errors='replace')
    try:
        settings = json.loads(text, parse_constant=not_json)
    except ValueError as e:
        return text, {}, ['%s: not valid JSON, so the whole file is ignored (%s)' % (PROJECT_FILE, e)]
    except RecursionError:                         # Chromium's JSON.parse reads it
        return text, {}, [PROJECT_FILE + ': nested too deeply for Python, so the whole file is ignored here']
    if not isinstance(settings, dict):
        return text, {}, [PROJECT_FILE + ': must hold one { … } of settings, so the whole file is ignored']
    return text, settings, []


def not_json(constant):
    """Refuses `constant`, NaN, Infinity or -Infinity: Python's json reads them, the page's JSON.parse does not."""
    raise ValueError('%s is not JSON' % constant)


def read_settings(project, repo=ROOT):
    """Which files to read from `project`: (paths, skip, own, problems).

    Laid over each other as the page does it (js/config.js): the built-in defaults, then
    leanbrowse.config.js in `repo`, then the project's own leanbrowse.json. Only `paths` and
    `skipFolders` matter here; the page checks every other setting when it opens the project.
    `own` is the text of the project's leanbrowse.json, or None when that is no ordinary file: a link is not read.
    """
    shared = read_shared_settings(repo)
    own, own_settings, problems = read_own_settings(project)
    paths, skip = dict(DEFAULT_PATHS), list(DEFAULT_SKIP)
    for settings_file, settings in ((REPO_FILE, shared), (PROJECT_FILE, own_settings)):
        new_paths = settings.get('paths')
        if isinstance(new_paths, dict):
            for key, path in new_paths.items():
                if key not in paths:
                    continue                       # the page reports settings it does not know
                if not isinstance(path, str):
                    problems.append('%s: “paths.%s” must be text in quotes' % (settings_file, key))
                elif not is_ordinary_path(key, path):
                    problems.append('%s: “paths.%s” must be the path of a %s file in the project, with no part '
                                    'starting with a dot, and no empty part or backslash'
                                    % (settings_file, key, PATH_ENDINGS[key]))
                else:
                    paths[key] = path
        elif new_paths is not None:
            problems.append(settings_file + ': “paths” must be a { … } group of settings')
        new_skip = settings.get('skipFolders', skip)
        if isinstance(new_skip, list) and all(isinstance(name, str) for name in new_skip):
            skip = new_skip
        else:
            problems.append(settings_file + ': “skipFolders” must be a list of names in quotes')
    return paths, skip, own, problems


def is_ordinary_path(key, path):
    """Whether `path`, given as paths.<key>, may be read: see PATH_ENDINGS."""
    if path == '':
        return True
    return (path.endswith(PATH_ENDINGS[key]) and '\\' not in path
            and all(part and not part.startswith('.') for part in path.split('/')))


# ---------------------------------------------------------------- reading the project's files

def page_order(path):
    """Sorts paths as the page does: JavaScript compares UTF-16 units."""
    return path.encode('utf-16-be')


def file_name(path):
    return path.rsplit('/', 1)[-1]


class TooLarge(SystemExit):
    """A project past one of the limits (ENTRY_LIMIT and those below it). A SystemExit, so that the command, and each
    tool that catches one for a project it cannot read, shows the message, which names the limit."""


def too_large(project, why, limit):
    return TooLarge('Stopped reading %s: %s (%s in tools/cache.py).' % (project, why, limit))


class Budget:
    """What one project has made this read so far, against the limits."""

    def __init__(self, project):
        self.project = project
        self.entries = 0                           # files and folders looked at
        self.bytes = 0                             # bytes read

    def look(self):
        """One more file or folder is looked at."""
        self.entries += 1
        if self.entries > ENTRY_LIMIT:
            raise too_large(self.project, 'it holds more than %d files and folders, outside the skipped '
                            'folders or in the build folders of .lake; name those that hold no Lean or blueprint '
                            'files in “skipFolders” in its %s' % (ENTRY_LIMIT, PROJECT_FILE), 'ENTRY_LIMIT')

    def enter(self, folder):
        """The folder at `folder` in the project, 'some/folder/', is about to be read."""
        if folder.count('/') > DEPTH_LIMIT:
            raise too_large(self.project, 'the folder %r lies more than %d folders deep' % (folder, DEPTH_LIMIT),
                            'DEPTH_LIMIT')

    def check(self, path, size):
        """Raises unless `size` more bytes, of the file at `path`, are within the limits."""
        if size > FILE_LIMIT:
            raise too_large(self.project, '%r is larger than %g MB' % (path, FILE_LIMIT / 1e6), 'FILE_LIMIT')
        if self.bytes + size > TOTAL_LIMIT:
            raise too_large(self.project, 'the files to read come to more than %g MB, at %r'
                            % (TOTAL_LIMIT / 1e6, path), 'TOTAL_LIMIT')

    def take(self, path, size):
        """`size` bytes of the file at `path` were read."""
        self.check(path, size)
        self.bytes += size


# In the reparse tag of a file on Windows: a junction or a link, which leads to another path (IsReparseTagNameSurrogate)
NAME_SURROGATE = 0x20000000


def is_link(path):
    """Whether `path` is a symbolic link or, on Windows, a junction or another reparse point that leads to another path.
    os.lstat() reads those three as they are, without following them."""
    info = os.lstat(path)
    if stat.S_ISLNK(info.st_mode):
        return True
    is_reparse_point = getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    return bool(is_reparse_point and getattr(info, 'st_reparse_tag', 0) & NAME_SURROGATE)


def read_folder(folder, prefix, wanted, skip, budget):
    """Every file in `folder` and below, outside the folders named in `skip`, that wanted(path) accepts, as
    [{path, text, mtime}].

    `prefix` is the folder's own path in the project, '' or 'some/folder/'. A symbolic link could lead out of the
    project (A.lean to ~/.ssh/id_rsa) or round in circles, and so can a junction on Windows: a folder is entered only if
    it is neither and lies inside `folder`, and a linked file is read only if this function reads its target too.
    Reading a named pipe would never end. `budget` counts what is read, against the limits.
    """
    top = os.path.realpath(folder)

    def target_of_link(link):
        """The file that a link leads to, or None if it is not one of those read here."""
        target = os.path.realpath(link)
        if not target.startswith(top + os.sep) or not os.path.isfile(target):
            return None
        parts = target[len(top) + 1:].split(os.sep)
        return target if wanted(prefix + '/'.join(parts)) and not skip.intersection(parts) else None

    def can_enter(subfolder):
        return not is_link(subfolder) and os.path.realpath(subfolder).startswith(os.path.join(top, ''))

    def read(subfolder, start):
        budget.enter(start)
        files = []
        with os.scandir(subfolder) as entries:
            for entry in entries:
                budget.look()
                path = start + entry.name
                if entry.is_dir(follow_symlinks=False):
                    if entry.name not in skip and can_enter(entry.path):
                        files += read(entry.path, path + '/')
                    continue
                if entry.is_symlink():
                    file = target_of_link(entry.path)
                else:
                    file = entry.path if entry.is_file() else None
                found = read_file(path, file, budget) if file and wanted(path) else None
                if found:
                    files.append({'path': path, 'text': found[0], 'mtime': found[1]})
        return files

    return read(folder, prefix)


NO_FOLLOW = getattr(os, 'O_NOFOLLOW', 0)          # not on Windows, which then opens a link put in place of a file
NO_WAIT = getattr(os, 'O_NONBLOCK', 0)            # a named pipe opens at once, and is then refused, not read


def open_plain(file):
    """`file`, opened to read its bytes; None if what was opened is no ordinary file, but a link or a named pipe.
    That is checked on the file opened, so that one swapped for a link or a pipe after it was listed is refused too,
    except on Windows, which has no O_NOFOLLOW: there a link put in its place is followed to the file it leads to."""
    try:
        handle = os.open(file, os.O_RDONLY | getattr(os, 'O_BINARY', 0) | NO_FOLLOW | NO_WAIT)
    except OSError as e:
        if e.errno in (errno.ELOOP, errno.EMLINK):  # a link, which O_NOFOLLOW refuses to open
            return None
        raise
    opened = os.fdopen(handle, 'rb')
    if not stat.S_ISREG(os.fstat(handle).st_mode):
        opened.close()
        return None
    return opened


def read_file(path, file, budget):
    """The text of `file`, at `path` in the project, and the time it changed, as (text, mtime); None if it is no
    ordinary file once opened (see open_plain). The text is '' for a trace too large to read, as the page does."""
    opened = open_plain(file)
    if opened is None:
        return None
    with opened as f:
        info = os.fstat(f.fileno())
        mtime = int(info.st_mtime * 1000)
        if path.endswith('.trace') and info.st_size > TRACE_LIMIT:
            return '', mtime
        budget.check(path, info.st_size)           # before reading, so that a file past the limits is not read at all
        data = f.read(FILE_LIMIT + 1)              # nor more of it than that, should it grow meanwhile
        budget.take(path, len(data))
    return data.decode('utf-8-sig', errors='replace'), mtime


def build_folder(project, root, part, linked_build):
    """The folder of the build part `part` of BUILD_PARTS for the Lean code in `root`, or None if there is none, or a
    link leads to it. With `linked_build`, the .lake folder may be a link, as in some git worktrees: it is followed,
    but no link below it, so that all that is read stays inside the .lake folder it leads to."""
    lake = os.path.join(os.path.realpath(project), *(root + '.lake').split('/'))
    if os.path.realpath(os.path.dirname(lake)) != os.path.dirname(lake):
        return None
    if linked_build:
        lake = os.path.realpath(lake)
    folder = os.path.join(lake, *part.split('/')[1:])
    return folder if os.path.realpath(folder) == folder and os.path.isdir(folder) else None


def lean_root(files):
    """The folder of the shallowest lakefile, '' or 'some/folder/', as js/config.js lakeRoot() finds it."""
    lakefiles = [f['path'] for f in files if file_name(f['path']) in ('lakefile.toml', 'lakefile.lean')]
    if not lakefiles:
        return ''
    shallowest = min(lakefiles, key=lambda path: (path.count('/'), page_order(path)))
    return shallowest[:shallowest.rfind('/') + 1]


def collect(project, paths, skip, linked_build=False):
    """The files the page's reader uses, as [{path, text, mtime}], in the order the page sorts them."""
    # the TeX files in the folders of web.tex and content.tex, and below them, what their \input lines may name; for
    # one in the top folder, only the .tex files there
    tex_folders = [path[:path.rfind('/') + 1] for path in (paths['content'], paths['web']) if path]

    def is_outline(path):
        if not path.endswith('.tex'):
            return False
        return any(path.startswith(folder) if folder else '/' not in path for folder in tex_folders)

    def wanted(path):
        return (path.endswith('.lean') or path in paths.values() or is_outline(path)
                or file_name(path) in ('lakefile.toml', 'lake-manifest.json'))

    skip = ALWAYS_SKIP | set(skip)
    budget = Budget(project)
    files = read_folder(project, '', wanted, skip, budget)
    root = lean_root(files)
    for part, is_part in BUILD_PARTS:
        folder = build_folder(project, root, part, linked_build)
        if folder:
            files += read_folder(folder, root + part + '/', is_part, skip, budget)
    return sorted(with_trace_hashes(with_relative_places(files, root), root), key=lambda f: page_order(f['path']))


# a place that LeanArchitect notes in its compiled blueprint: % at /home/me/proj/A/B.lean:12.0-15.8
PLACE = re.compile(r'% at ([^\r]+):([0-9]+\.[0-9]+-[0-9]+\.[0-9]+)(\r?)')


def with_relative_places(files, root):
    """The files, with the paths of the disk where the compiled blueprint was built made relative to the project:
    the longest end of each that is a Lean file of the project, or else the file's name alone. As in js/config.js
    (withRelativePlaces), so that the page reads a folder as this reads it, and no copy keeps such a path.
    """
    lean_files = {f['path'] for f in files if f['path'].endswith('.lean')}

    def relative(place):
        parts = place.replace('\\', '/').split('/')[-50:]
        ends = ['/'.join(parts[i:]) for i in range(len(parts))]
        return next((end for end in ends if end in lean_files), parts[-1])

    def with_places(text):
        lines = text.split('\n')
        for i, line in enumerate(lines):
            at = PLACE.fullmatch(line)
            if at:
                lines[i] = '%% at %s:%s%s' % (relative(at.group(1)), at.group(2), at.group(3))
        return '\n'.join(lines)

    compiled = root + COMPILED + '/'
    return [dict(f, text=with_places(f['text'])) if f['path'].startswith(compiled) and f['path'].endswith('.tex')
            else f for f in files]


# An input of a trace, as Lake writes it: ["/home/me/proj/A/B.lean", "0123456789abcdef"]. The same expressions as
# in js/config.js, with the same meaning there: only JSON's own spaces, and \\ followed by anything.
TRACE_INPUT = re.compile(r'\[[ \t\n\r]*"((?:[^"\\]|\\[\s\S])*)"[ \t\n\r]*,[ \t\n\r]*"([0-9a-f]{16})"[ \t\n\r]*\]')
DEP_HASH = re.compile(r'"depHash"[ \t\n\r]*:[ \t\n\r]*"([0-9a-f]{16})"')


def with_trace_hashes(files, root):
    """The files, with each trace of Lake cut down to the fingerprints that the page compares, one to a line,
    and a trace that has none left out. A trace also holds paths on the disk where the project was built, and the
    environment of the build: none of that is kept, so that no copy keeps it. As in js/config.js, withTraceHashes.
    """
    build, compiled = root + BUILD + '/', root + COMPILED + '/'
    kept = []
    for f in files:
        is_trace = f['path'].endswith('.trace') and any(
            f['path'].startswith(root + part + '/') and is_part(f['path']) for part, is_part in BUILD_PARTS)
        if not is_trace:
            kept.append(f)
            continue
        if f['path'].startswith(build):
            text = trace_hashes(f['text'], f['path'][len(build):-len('.trace')], True)
        else:
            text = trace_hashes(f['text'], f['path'][len(compiled):-len('.tex.trace')], False)
        if text:
            kept.append(dict(f, text=text))
    return kept


def trace_hashes(text, module, is_build):
    """The fingerprints in the text of a trace of the module at `module` (A/B for A.B): `source` and `depHash`
    for its build, `depHash` for its compiled blueprint; '' if there are none."""
    def is_input(key):
        if is_build:
            return ('/' + key.replace('\\', '/')).endswith('/' + module + '.lean')
        return key == module.replace('/', '.')

    found = None
    for match in TRACE_INPUT.finditer(text):
        key = json_text(match.group(1))
        if key is not None and is_input(key):
            found = match.group(2)
            break
    if not is_build:
        return 'depHash %s\n' % found if found else ''
    dep_hash = DEP_HASH.search(text)
    return ('source %s\n' % found if found else '') + ('depHash %s\n' % dep_hash.group(1) if dep_hash else '')


def json_text(written):
    """The text that a JSON string holds, given what stands between its quotes; None if that is not JSON."""
    try:
        return json.loads('"' + written + '"')
    except ValueError:
        return None


# What starts something that is not plain code, as OPENING in js/parser/lean-text.js: a comment, a character, a
# string, a name in guillemets. Python's \w stands for the page's [\p{L}\p{N}_].
OPENING = re.compile(r'''(?P<line>--)|(?P<block>/-)|(?<![\w'!?])(?P<character>'(?:\\[^\n]|[^\\'\n])')'''
                     r'''|(?<![\w'.])(?P<raw>r#*")|(?P<string>")|«''')


def blank_comments(source):
    """`source` with its comments and the contents of its strings made spaces, as blankComments in
    js/parser/lean-text.js does for the page: block comments nest, and an import in a string is none."""
    kept, done, position = [], 0, 0
    while True:
        match = OPENING.search(source, position)
        if not match:
            return ''.join(kept) + source[done:]
        start, inside, kind = match.start(), match.end(), match.lastgroup
        blank = (start, None)                            # from where to where it is made spaces
        if kind == 'line':
            end = source.find('\n', start)
            end = len(source) if end < 0 else end
            blank = (start, end)
        elif kind == 'block':
            end = block_comment_end(source, start)
            blank = (start, end)
        elif kind == 'character':
            end = inside
            blank = (start + 1, end - 1)
        elif kind in ('raw', 'string'):                  # r#"…"# ends with "#, and an ordinary string with "
            close = '"' + '#' * (len(match.group('raw')) - 2) if kind == 'raw' else '"'
            text_end = source.find(close, inside) if kind == 'raw' else string_end(source, inside)
            end = len(source) if text_end < 0 else text_end
            blank = (inside, end)
            end += len(close)
        else:                                            # a name in guillemets: nothing starts inside it
            end = source.find('»', start) + 1 or len(source)
        if blank[1] is not None:
            kept += [source[done:blank[0]], re.sub(r'[^\n]', ' ', source[blank[0]:blank[1]])]
            done = blank[1]
        position = end


def block_comment_end(source, start):
    """Where the block comment that opens at `start` ends. Block comments nest."""
    depth = 1
    for mark in re.compile(r'/-|-/').finditer(source, start + 2):
        depth += 1 if mark.group() == '/-' else -1
        if depth == 0:
            return mark.end()
    return len(source)


def string_end(source, position):
    """Where the quote is that ends a string, whose text starts at `position`."""
    end = position
    while end < len(source) and source[end] != '"':
        end += 2 if source[end] == '\\' else 1
    return min(end, len(source))


def why_refused(files):
    """Why this is no project for LeanBrowse, which draws LeanArchitect blueprints only, or None. The page refuses
    these two too (js/app/open.js, refusal): it finds an import of Architect with the same test (importsArchitect in
    js/parser.js), and one of Verso Blueprint among the imports its reader lists, which also counts one written
    «VersoBlueprint»; this looks for that with the test for Architect. The page also refuses a project with no
    @[blueprint] tag, which this does not look for: such a copy opens with the page's message.
    """
    def importing(package):
        found = re.compile(r'\bimport%s+(?:all%s+)?%s\b' % (JS_SPACE, JS_SPACE, package))
        return [f['path'] for f in files if f['path'].endswith('.lean') and found.search(f['text'])
                and found.search(blank_comments(f['text']))]

    verso = [path for path in importing('VersoBlueprint') if not path.startswith('scripts/')]    # as in the page
    if verso:
        return 'it uses Verso Blueprint (%s)' % verso[0]
    return None if importing('Architect') else 'no .lean file in it imports Architect'


# ---------------------------------------------------------------- saving the copy

def as_script(value):
    """JSON that is also safe to load as a script."""
    text = json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    return text.replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')


def from_page(path, page=ROOT):
    """A path as the index.html in the folder `page` refers to it: from that folder, with forward slashes."""
    try:
        return os.path.relpath(path, page).replace(os.sep, '/')
    except ValueError:                             # another drive, on Windows
        return path.replace(os.sep, '/')


def blueprint_title(files, web_path):
    """The \\title{…} of the project, read as the page reads it (followInputs and readTitlePage in
    js/parser/latex.js): comments left out, \\input and \\include followed from the folder of web.tex, and braces
    inside the title kept. None if there is none."""
    texts = {f['path']: f['text'] for f in files}
    if web_path not in texts:
        return None
    folder = web_path[:web_path.rfind('/') + 1]

    def find(name):
        parts = []
        for part in (folder + name).split('/'):
            if part == '..':
                parts[-1:] = []
            elif part and part != '.':
                parts.append(part)
        path = '/'.join(parts)
        return texts.get(path, texts.get(path + '.tex'))

    left = [5e6]                                   # characters: files can input one another many times over

    def expand(text, around):
        def one(match):
            found = find(match.group(1).strip(JS_SPACES))
            size = None if found is None else len(found.encode('utf-16-le')) // 2   # as the page counts
            if found is None or found in around or len(around) > 10 or size > left[0]:
                return ''
            left[0] -= size
            return '\n\n' + expand(found, around + [found]) + '\n\n'
        without_comments = re.sub(r'(^|[^\\])%%[^%s]*' % LINE_ENDS, r'\1', text, flags=re.M)
        return re.sub(r'\\(?:input|include)%s*\{([^{}]*)\}' % JS_SPACE, one, without_comments)

    tex = expand(texts[web_path], [texts[web_path]])
    found = re.search(r'\\title%s*\{' % JS_SPACE, tex)
    return (found and braced(tex, found.end() - 1).strip(JS_SPACES)) or None


def braced(text, opening):
    """The text between the brace at `opening` and the one that closes it; \\{ and \\} do not count."""
    depth, i = 0, opening
    while i < len(text):
        if text[i] == '\\':
            i += 1
        elif text[i] == '{':
            depth += 1
        elif text[i] == '}':
            depth -= 1
            if depth == 0:
                return text[opening + 1:i]
        i += 1
    return text[opening + 1:]


def read_list(list_file):
    """The cached projects listed in an index.js that update_list() wrote: [] when there is no such file."""
    if not os.path.exists(list_file):
        return []
    with open(list_file, encoding='utf-8') as f:
        text = f.read()
    try:
        return json.loads(text[text.index('concat(') + len('concat('):text.rindex(')')])
    except ValueError:
        raise SystemExit(
            'Could not read the list of cached projects in %s. '
            'Delete that file and run this command again for each project.' % list_file)


def update_list(list_file, entry):
    """Put `entry` last in the list of cached projects, after taking out any with the same id.

    The file adds to the page's list rather than replacing it: the page loads two such files, data/index.js
    and examples/cached/index.js. The list goes wherever the copies go, even onto a website, so it does not say
    where a project lies on this computer; "source", which older lists held, is dropped from every entry.
    """
    entries = [e for e in read_list(list_file) if e.get('id') != entry['id']] + [entry]
    for listed in entries:
        listed.pop('source', None)
    with open(list_file, 'w', encoding='utf-8', newline='\n') as f:
        f.write('window.LEANBROWSE_INDEX = (window.LEANBROWSE_INDEX || []).concat(%s);\n'
                % json.dumps(entries, ensure_ascii=False, indent=1))


def default_key(folder):
    """The name of a copy of the project in the folder called `folder`, unless --id gives another: the demo website
    links to its copies by it."""
    return re.sub(r'[^a-z0-9]+', '-', folder.lower()).strip('-')


def save(project, key=None, out=None, repo=ROOT, linked_build=False, page=ROOT, about=None):
    """Cache `project` as <out>/<key>.js and list it in <out>/index.js. Returns what main() reports.

    `page`: the folder of the index.html that will list the copy. `about`: what the project menu shows under the
    title, in place of the folder's name; the demo website puts the licence, authors, repository and commit there.
    """
    project = os.path.abspath(project)
    folder = os.path.basename(project)
    out = os.path.abspath(out or os.path.join(ROOT, 'data'))
    key = key or default_key(folder)
    if key.lower() in ('', 'index'):               # index.js is the list of copies
        raise SystemExit('Choose a name for the copy with --id: it cannot be “%s”.' % key)
    if not re.fullmatch(r'[A-Za-z0-9_-]+', key):   # it goes as it is into the page's addresses, #<id>/map, data/<id>.js
        raise SystemExit('The name of a copy, --id, may hold only letters a to z, digits, “-” and “_”, as it goes '
                         'into the addresses of the page: “%s” cannot be used.' % key)
    copy_file = os.path.join(out, key + '.js')
    today = datetime.date.today().isoformat()

    paths, skip, own, problems = read_settings(project, repo)
    files = collect(project, paths, skip, linked_build)
    reason = why_refused(files)
    if reason:
        raise SystemExit('Nothing was saved from %s: %s. LeanBrowse draws LeanArchitect blueprints only.'
                         % (project, reason))

    copy = {'name': folder, 'cached': today, 'files': files}
    if own is not None:
        copy['own'] = own                          # the page lays it over leanbrowse.config.js
    os.makedirs(out, exist_ok=True)
    with open(copy_file, 'w', encoding='utf-8', newline='\n') as f:
        f.write('(window.LEANBROWSE_DATA = window.LEANBROWSE_DATA || {})[%s] = %s;\n'
                % (json.dumps(key), as_script(copy)))
    entry = {
        'id': key,
        'title': blueprint_title(files, paths['web']) or folder,
        'folder': about or folder,
        'file': from_page(copy_file, page),
        'cached': today,
    }
    update_list(os.path.join(out, 'index.js'), entry)
    lean_files = [f for f in files if f['path'].endswith('.lean')]
    return {
        'entry': entry,
        'file': copy_file,
        'bytes': os.path.getsize(copy_file),
        'problems': problems,
        'lean': len(lean_files),
        'lines': sum(f['text'].count('\n') for f in lean_files),
        'built': sum(f['path'].endswith('.ilean') for f in files),
        'other': [f['path'] for f in files if not f['path'].endswith(('.lean', '.ilean')) and '.lake/' not in f['path']],
        'compiled': sum('.lake/' in f['path'] and f['path'].endswith('.tex') for f in files),
    }


# ---------------------------------------------------------------- the command

def report(saved, project):
    """Tell the user what was read, what was left out, and where the copy is."""
    print('Read %d Lean file%s (%d lines) from %s.'
          % (saved['lean'], '' if saved['lean'] == 1 else 's', saved['lines'], project))
    print('Also read: %s.'
          % (', '.join(saved['other']) or 'nothing else (no blueprint files at the paths in the settings)'))
    if saved['compiled']:
        print('Found its compiled blueprint (lake build :blueprint): %d results, used to complete and check the arrows.'
              % saved['compiled'])
    if saved['built']:
        print("Found this project's Lean build: %d build files will be used to mark library names (Mathlib etc.)."
              % saved['built'])
    else:
        print('No Lean build was found there, so library names (Mathlib etc.) will be marked only if you use the '
              "page's online Mathlib index, which matches them by name.")
        print('  To have them marked exactly: run `lake build` in the project, then run this command again.')
        print('  If its .lake folder is a symbolic link, add --linked-build to read it.')
    for problem in saved['problems']:
        print('Ignored setting: ' + problem)

    if saved['bytes'] >= 1e5:
        size = '%.2f MB' % (saved['bytes'] / 1e6)
    else:
        size = '%d KB' % max(1, round(saved['bytes'] / 1e3))
    if os.path.dirname(saved['file']) in (os.path.join(ROOT, 'data'), os.path.join(ROOT, 'examples', 'cached')):
        print('Saved %s (%s). Reload the page: “%s” is in the project menu at the top left.'
              % (from_page(saved['file']), size, saved['entry']['title']))
    else:
        print('Saved %s (%s). The page lists only the copies in data/ and examples/cached/, '
              'so this one will not be in its menu.' % (saved['file'], size))


def main(argv=None):
    options = argparse.ArgumentParser(
        description='Keep a cached copy of a Lean project, so the LeanBrowse page opens it from its menu.')
    options.add_argument('project', help="the project's top folder "
                                         '(the one that holds lakefile.toml or lakefile.lean)')
    options.add_argument('--id', metavar='NAME', help='short name for the copy, used in data/<id>.js and in links; '
                                      "made from the folder's name when left out")
    options.add_argument('--out', metavar='FOLDER', help='folder to write to, in place of data/')
    options.add_argument('--linked-build', action='store_true',
                         help='also read a .lake folder that is a symbolic link, as in some git worktrees; '
                              'only for projects you trust')
    args = options.parse_args(argv)
    if not os.path.isdir(args.project):
        raise SystemExit('%s is not a folder.' % args.project)
    report(save(args.project, args.id, args.out, linked_build=args.linked_build), args.project)


if __name__ == '__main__':
    sys.exit(main())
