#!/usr/bin/env python3
"""Keep a cached copy of a Lean project, so the LeanBrowse page opens it from its menu.

    python3 tools/cache.py <project-folder> [--id NAME] [--out FOLDER] [--linked-build]

For anyone who uses LeanBrowse; optional, since the page can also open a folder by itself.

This collects the same files the page reads when you press "Open a folder…" and saves them in
data/<id>.js as the page keeps them: the places in the compiled blueprint made relative to the project, and of
Lake's traces only their fingerprints. Of the build's .ilean files it keeps only what the page uses. The page then
reads them with its own reader each time it opens the project, so a cached copy and an opened folder give the same
picture. The copy does not follow later changes to the project: run the command again to refresh it.

A project can come from anyone, so this tool keeps four rules:
- It runs nothing from the project, and writes only the copy and the list of copies, in --out.
- It follows a symbolic link only to a file that it would read anyway: any other could lead to any file on this
  computer; but on Windows, which has no O_NOFOLLOW, also a link put in place of such a file after the folder
  was listed (see open_plain). It never enters a linked folder (on Windows, a junction either), nor .git, which
  can hold a login, nor .lake but for its build parts, whatever the project's own settings say; the settings name
  only ordinary files.
  The one exception: with --linked-build, a .lake folder that is a link is read, for projects you trust.
- It reads at most so much from one project (ENTRY_LIMIT and the four below it), and stops past that.
- It saves the files as data, not as code: the page treats every text in them as untrusted.

Needs Python 3.9 or newer and nothing else. tools/serve.py, tools/website.py, tools/demo_website.py,
tools/layout_metrics.py and the checks use the functions here too.

In reading order: which files to read (read_settings), reading them (collect), recognising a LeanArchitect
project (why_refused), libraries whose files it cannot match (libraries_elsewhere), whether the build is up to date
(why_out_of_date), and saving the copy (save).
"""
import argparse
import collections
import datetime
import errno
import json
import os
import re
import stat
import struct
import sys
import tempfile
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))    # the folder that holds index.html
PROJECT_FILE, REPO_FILE = 'leanbrowse.json', 'leanbrowse.config.js'
# For the patterns here that do what the page does: what JavaScript's \s and trim() take for a space (Python's \s
# also takes \x1c-\x1f and \x85, and not \ufeff), and what ends a line for JavaScript's . and its // comments
JS_SPACES = '\t\n\v\f\r \xa0\u1680' + ''.join(map(chr, range(0x2000, 0x200b))) + '\u2028\u2029\u202f\u205f\u3000\ufeff'
JS_SPACE = '[%s]' % JS_SPACES
LINE_ENDS = '\n\r\u2028\u2029'
# The only parts of .lake that are read, as in js/config.js (isBuildFile): this project's own .ilean files, and
# Lake's A/B.trace beside them; the file for each result that LeanArchitect's `lake build :blueprint` writes,
# A/B.artifacts/<label>.tex for module A.B, its list of them, A/B.tex, and Lake's A/B.tex.trace beside them. The list
# is only used, not kept (without_leftovers), and of a trace, only its fingerprints are kept: see with_trace_hashes.
BUILD = '.lake/build/lib/lean'
COMPILED = '.lake/build/blueprint/module'
BUILD_PARTS = [
    (BUILD, lambda path: path.endswith(('.ilean', '.trace'))),
    (COMPILED, lambda path: re.search(r'\.artifacts/[^%s]+\.tex\Z' % LINE_ENDS, path) is not None
     if '.artifacts/' in path else path.endswith(('.tex', '.tex.trace'))),
]
# Lake's traces also hold its log, a few kB, rarely 200 kB; one over TRACE_LIMIT is read as empty, as in js/config.js
TRACE_LIMIT = 1000000
# What one project may make this read. Past a limit it stops, saves nothing, and says which limit: only a broken or
# hostile folder gets there. The largest of the seven projects on the demo website, 8 December 2026, are given beside
# each: formal-mathfin, compiled, looks at 14155 and reads 41.5 MB; the deepest folder is 10 deep, in
# infinity-cosmos's build; the largest file read, Graphon/Lovasz.lean, 0.71 MB.
ENTRY_LIMIT = 200000            # files and folders looked at, outside the skipped folders or in .lake's build (14155)
DEPTH_LIMIT = 64                # folders inside one another, counted from the project's top folder (10)
LEAN_LIMIT = 20000              # Lean files that are read (818, in formal-mathfin)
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
# BUILD_PARTS are read, each on its own. In any case: macOS and Windows take .LAKE for .lake, and macOS a k written as
# the sign of the kelvin too, which casefold() makes a k. As in js/config.js (reader).
ALWAYS_SKIP = {'.git', '.lake'}
# What each path in the settings may name: a file of this kind, with no backslash and no part of its path empty or
# starting with a dot, as in js/config.js (isProjectFile), so that it cannot name .env, .git/config or the like.
# '' names none.
PATH_ENDINGS = {'content': '.tex', 'web': '.tex', 'supporting': '.json'}


# ---------------------------------------------------------------- LeanBrowse's own files

def own_path(root, name):
    """The file or folder `name` (a path with /) of `root`, checked: it is in `root`, and neither it, nor a folder
    on the way to it, nor anything in it is a symbolic link. A link could lead to any file of the computer that puts
    the site together, and the site would publish it: GitHub's upload of a site follows links. ValueError if not."""
    path = os.path.join(root, *name.split('/'))
    if os.path.realpath(path) != os.path.join(os.path.realpath(root), *name.split('/')):
        raise ValueError('%s is a symbolic link, or leads through one: a site holds only plain files' % name)
    for parent, folders, files in os.walk(path):          # nothing, if it is a file
        links = [entry for entry in folders + files if os.path.islink(os.path.join(parent, entry))]
        if links:
            found = os.path.relpath(os.path.join(parent, links[0]), root).replace(os.sep, '/')
            raise ValueError('%s is a symbolic link: a site holds only plain files' % found)
    return path


# ---------------------------------------------------------------- what is printed

def printable(text):
    """Text that may come from a project, such as a file's name or a title, safe to print on one line of a terminal or a
    log: there, a control character could start a colour or clear the screen, and in the log of a GitHub workflow a line
    break or ##[ could start a command, such as ::warning. Each is written as an escape, such as \\n."""
    escaped = ''.join(c if c.isprintable() else c.encode('unicode_escape').decode('ascii') for c in str(text))
    return escaped.replace('##[', '##\\x5b')


# ---------------------------------------------------------------- the settings: which files to read

# What leanbrowse.config.js may write in another way than JSON does: strings, and spaces and comments; then, with those
# as JSON has them, a name before its colon, and a comma after the last item
STRING_OR_SPACE = re.compile(r'''(?P<string>'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")|%s|//[^%s]*|/\*.*?\*/'''
                             % (JS_SPACE, LINE_ENDS), re.S)
NAME_OR_COMMA = re.compile(r'''(?P<string>"(?:[^"\\]|\\.)*")|(?P<name>(?<![A-Za-z0-9_$])[A-Za-z_$][A-Za-z0-9_$]*)(?=[ \n]*:)'''
                           r'''|(?P<comma>,)(?=[ \n]*[}\]])''', re.S)
# A comment, passed over, or where the settings start: the first "window.LEANBROWSE_CONFIG =" outside a comment
SETTINGS_START = re.compile(r'//[^%s]*|/\*.*?(?:\*/|\Z)|(?P<start>window\.LEANBROWSE_CONFIG%s*=)'
                            % (LINE_ENDS, JS_SPACE), re.S)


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

    def blank(text):
        return re.sub(r'[^\n]', ' ', text)               # the lines stay as they are, for a message to name
    text = blank(text[:start.end()]) + STRING_OR_SPACE.sub(
        lambda found: json_string(found.group()) if found.group('string') else blank(found.group()), text[start.end():])
    text = NAME_OR_COMMA.sub(
        lambda found: {'string': '%s', 'name': '"%s"', 'comma': ' '}[found.lastgroup].replace('%s', found.group()), text)
    try:
        settings, _ = json.JSONDecoder(parse_constant=not_json).raw_decode(text, len(text) - len(text.lstrip(' \n')))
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
    try:
        opened = open_plain(path)
        if opened is None:
            return None, {}, []
        with opened as f:
            data = f.read(FILE_LIMIT + 1)
    except OSError as e:
        raise cannot_read(project, e) from None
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


class NotRead(SystemExit):
    """A project past one of the limits (ENTRY_LIMIT and those below it), or with a file that this user may not read. A
    SystemExit, so that the command, and each tool that catches one for a project it cannot read, shows the message,
    which names the limit or the file."""


def too_large(project, why, limit):
    return NotRead('Stopped reading %s: %s (%s in tools/cache.py).' % (printable(project), printable(why), limit))


class WentAway(NotRead):
    """A file of the project went away while the project was read, as while Lake builds."""


def cannot_read(project, error):
    """What to raise for `error`, an OSError while `project` was read."""
    start, file = 'Stopped reading %s: ' % printable(project), printable(error.filename or 'one of its files')
    if isinstance(error, FileNotFoundError):
        return WentAway(start + '%s went away meanwhile. Try again in a moment.' % file)
    if not isinstance(error, PermissionError):
        return NotRead(start + '%s cannot be read (%s).' % (file, printable(error.strerror or error)))
    skip = ('' if '.lake' in file.split(os.sep) else ', or name a folder that holds it, and no Lean or blueprint files, in '
            '“skipFolders” in the project’s ' + PROJECT_FILE)
    return NotRead(start + 'this user may not read %s. Change its permissions%s.' % (file, skip))


class Budget:
    """What one project has made this read so far, against the limits."""

    def __init__(self, project):
        self.project = project
        self.entries = 0                           # files and folders looked at
        self.lean_files = 0                        # Lean files read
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
        self.lean_files += path.endswith('.lean')
        if self.lean_files > LEAN_LIMIT:
            raise too_large(self.project, 'it holds more than %d Lean files; name folders that can be left out in '
                            '“skipFolders” in its %s' % (LEAN_LIMIT, PROJECT_FILE), 'LEAN_LIMIT')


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


def is_skipped(name, skip):
    """Whether a folder called `name` is not entered: the settings skip it, or it is in ALWAYS_SKIP."""
    return name in skip or name.casefold() in ALWAYS_SKIP


def read_folder(folder, prefix, wanted, skip, budget, read_one=None, follow_links=True):
    """Every file in `folder` and below, outside the folders named in `skip`, that wanted(path) accepts, as
    [{path, text, mtime}].

    `prefix` is the folder's own path in the project, '' or 'some/folder/'. A symbolic link could lead out of the
    project (A.lean to ~/.ssh/id_rsa) or round in circles, and so can a junction on Windows: a folder is entered only if
    it is neither and lies inside `folder`, and a linked file is read only if this function reads its target too. In
    a build, without `follow_links`, none is: what is kept of a file there goes by its name, and under another name
    Lake's record of the build, with this computer's paths and settings, would be kept whole.
    Reading a named pipe would never end. `budget` counts what is read, against the limits. `read_one`: what reads a
    file, in place of read_file; tools/serve.py only looks at its time and size.
    """
    top = os.path.realpath(folder)

    def target_of_link(link):
        """The file that a link leads to, or None if it is not one of those read here."""
        target = os.path.realpath(link)
        if not target.startswith(top + os.sep) or not os.path.isfile(target):
            return None
        parts = target[len(top) + 1:].split(os.sep)
        is_hidden = any(is_skipped(part, skip) for part in parts)
        return target if wanted(prefix + '/'.join(parts)) and not is_hidden else None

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
                    if not is_skipped(entry.name, skip) and can_enter(entry.path):
                        files += read(entry.path, path + '/')
                    continue
                if entry.is_symlink():
                    file = target_of_link(entry.path) if follow_links else None
                else:
                    file = entry.path if entry.is_file() else None
                found = (read_one or read_file)(path, file, budget) if file and wanted(path) else None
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
    if os.path.realpath(folder) != folder:
        return None
    try:                                           # not isdir(), which passes over a folder that may not be read
        if not stat.S_ISDIR(os.stat(folder).st_mode):
            return None
    except (FileNotFoundError, NotADirectoryError):
        return None
    # macOS and Windows open .LAKE as .lake: only a folder of that very name counts, as in the page
    return folder if linked_build or '.lake' in os.listdir(os.path.dirname(lake)) else None


def lean_root(files):
    """The folder of the shallowest lakefile, '' or 'some/folder/', as js/config.js lakeRoot() finds it."""
    lakefiles = [f['path'] for f in files if file_name(f['path']) in ('lakefile.toml', 'lakefile.lean')]
    if not lakefiles:
        return ''
    shallowest = min(lakefiles, key=lambda path: (path.count('/'), page_order(path)))
    return shallowest[:shallowest.rfind('/') + 1]


def collect(project, paths, skip, linked_build=False, read_one=None):
    """The files the page's reader uses, as [{path, text, mtime}], in the order the page sorts them. `read_one`: see
    read_folder()."""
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

    skip = set(skip)
    budget = Budget(project)
    try:
        files = read_folder(project, '', wanted, skip, budget, read_one)
        root = lean_root(files)
        for part, is_part in BUILD_PARTS:
            folder = build_folder(project, root, part, linked_build)
            if folder:
                files += read_folder(folder, root + part + '/', is_part, ALWAYS_SKIP, budget, read_one, False)
    except OSError as e:
        raise cannot_read(project, e) from None
    files = with_relative_places(without_leftovers(files, root), root)
    return sorted(with_trace_hashes(files, root), key=lambda f: page_order(f['path']))


MISSING = '% missing: '                          # as in js/config.js


def without_leftovers(files, root):
    """The files, without those that LeanArchitect left in the compiled blueprint from an earlier run: it deletes none.
    Left out are those of a module without a Lean file, a file of A/B.artifacts/ that A/B.tex, the list of the results
    of A.B, does not name. Of A/B.tex itself, which holds paths of the disk it was written on, only the labels stay
    whose file is missing. As in js/config.js, withoutLeftovers, which says when upper and lower case count as the
    same."""
    folder = root + COMPILED + '/'

    def folded(text):
        return unicodedata.normalize('NFC', text).lower()

    def place_of(path):
        """Of a file in the compiled blueprint: ('A/B', the label of its result, or None)."""
        module, mark, file = unicodedata.normalize('NFC', path[len(folder):]).partition('.artifacts/')
        if not mark:
            return re.sub(r'\.tex(\.trace)?\Z', '', module), None
        return module, file[:-len('.tex')]

    sources = {folded(f['path'][len(root):-len('.lean')]) for f in files
               if f['path'].startswith(root) and f['path'].endswith('.lean')}
    present = {place_of(f['path']) for f in files if f['path'].startswith(folder)}
    files_of = {}                                  # 'A/B' -> the labels that have a file
    for module, label in present:
        files_of.setdefault(module, set()).add(label)
    listed = {}                                    # 'A/B' -> the labels of its results, and those without a file
    kept = []
    for f in files:
        in_folder = f['path'].startswith(folder) and f['path'].endswith('.tex')
        if not in_folder or place_of(f['path'])[1] is not None:
            kept.append(f)
        elif '\\newleanmodule{' in f['text']:      # as LeanArchitect writes it
            module, _ = place_of(f['path'])
            found = re.findall(r'(?:^|\n)\\newleannode\{([^%s]+?)\}\{\\input\{' % LINE_ENDS, f['text'])
            labels = dict.fromkeys(unicodedata.normalize('NFC', label) for label in found)
            missing = [label for label in labels if (module, label) not in present]
            listed[module] = labels, {folded(label) for label in missing}
            others = collections.Counter(folded(label) for label in files_of[module] if label and label not in labels)
            lost = []                              # each other file can be that of one label, in another case
            for label in missing:
                if not others[folded(label)]:
                    lost.append(label)
                else:
                    others[folded(label)] -= 1
            if lost:
                kept.append(dict(f, text='\n'.join(MISSING + label for label in lost)))

    def is_leftover(path):
        if not path.startswith(folder):
            return False
        module, label = place_of(path)
        if folded(module) not in sources:
            return True
        labels, missing = listed.get(module, ((), ()))
        return label is not None and module in listed and label not in labels and folded(label) not in missing

    return [f for f in kept if not is_leftover(f['path'])]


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
# The form of a trace, which it names since Lean 4.25: one in a form unknown here counts as missing.
TRACE_SCHEMA, KNOWN_SCHEMA = re.compile(r'"schemaVersion"[ \t\n\r]*:[ \t\n\r]*"([^"]*)"'), '2025-09-10'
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

    schema = TRACE_SCHEMA.search(text)
    if schema and schema.group(1) != KNOWN_SCHEMA:
        return ''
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


def with_library_uses(files):
    """The files, with each .ilean file cut down to what the page reads of it (recordedUses in js/parser/build.js,
    which describes its two forms): the places where each name of a declaration is used. The rest, most of all the
    places of variables, is over half of it: a copy without it is about a third smaller, and gives the same picture. A
    file of another shape stays as it is, for the page to judge."""
    def is_constant(name):
        if isinstance(name, list):                       # from version 6 on
            return len(name) == 3 and name[0] == 0
        name = json_value(name)
        return isinstance(name, dict) and 'c' in name

    def shortened(text):
        ilean = json_value(text)
        references = ilean.get('references') if isinstance(ilean, dict) else None
        if isinstance(references, dict):
            pairs = list(references.items())
        elif isinstance(references, list) and len(references) % 2 == 0:
            pairs = list(zip(references[::2], references[1::2]))
        else:
            return text
        if not all(isinstance(uses, dict) and isinstance(uses.get('usages'), list)
                   and all(isinstance(place, list) for place in uses['usages']) for _, uses in pairs):
            return text
        kept = [(name, {'usages': [place[:4] for place in uses['usages']]})
                for name, uses in pairs if uses['usages'] and is_constant(name)]
        ilean['references'] = dict(kept) if isinstance(references, dict) else [part for pair in kept for part in pair]
        cut = json.dumps({key: ilean[key] for key in ('version', 'references') if key in ilean}, ensure_ascii=False,
                         separators=(',', ':'))
        try:
            cut.encode('utf-8')
        except UnicodeEncodeError:                       # half a character, which the file wrote as an escape
            return text
        return cut

    return [dict(f, text=shortened(f['text'])) if f['path'].endswith('.ilean') else f for f in files]


def json_value(text):
    """What a JSON text holds, or None if it is not JSON, or nests too deep to read."""
    try:
        return json.loads(text)
    except (ValueError, RecursionError):
        return None


# ---------------------------------------------------------------- whether the build is up to date

def why_out_of_date(files):
    """Why the compiled blueprint among `files` is not of the project's text as it is now, or None if it is. As the
    page (readCompiledBlueprint in js/parser/compiled.js), it goes by Lake's fingerprints: that of the text each
    module was built from, and that of the build each part of the blueprint was written from. It is stricter: every
    module with a tag must have its part, every Lean file that was built must be unchanged since, and a build, or one
    file's build, without fingerprints does not count, where the page would go by the dates."""
    root = lean_root(files)
    build, compiled = root + BUILD + '/', root + COMPILED + '/'
    texts = {f['path']: f['text'] for f in files}
    places = {path: path[len(compiled):] for path in texts if path.startswith(compiled)}
    written = {place.partition('.artifacts/')[0] for place in places.values() if '.artifacts/' in place}
    if not written:
        return 'it has no compiled blueprint'
    for path, text in sorted(texts.items()):
        is_list = path in places and path.endswith('.tex') and '.artifacts/' not in places[path]
        is_result = path in places and path.endswith('.tex') and '.artifacts/' in places[path]
        if is_list and text.startswith(MISSING) or is_result and is_cut_short(text):
            return ('the compiled blueprint of %s.lean lacks the file of a result, or holds one that was cut short '
                    '(delete the folder %s first)'
                    % (re.sub(r'\.artifacts/.*|\.tex\Z', '', places[path], flags=re.S), root + '.lake/build/blueprint'))
        if not path.endswith('.lean') or path.startswith('scripts/'):         # as readLeanFiles in js/parser.js
            continue
        if not path.startswith(root):                                         # no module of the lakefile
            if has_tag(blank_comments(text)):
                return '%s has a @[blueprint] tag, and is not in the compiled blueprint' % path
            continue
        module = path[len(root):-len('.lean')]
        trace = dict(line.split() for line in texts.get(build + module + '.trace', '').splitlines())
        if not trace and (build + module + '.ilean' in texts or compiled + module + '.tex.trace' in texts):
            return 'Lake left no fingerprint of the build of %s' % path
        if trace and trace.get('source') != lake_hash(text):
            return '%s has changed since the build' % path
        if module in written or has_tag(blank_comments(text)):
            if module not in written:
                return '%s has a @[blueprint] tag, and is not in the compiled blueprint' % path
            from_build = texts.get(compiled + module + '.tex.trace', '').split()[1:]
            if not trace.get('depHash') or from_build != [trace['depHash']]:
                return 'the compiled blueprint of %s was not written from its last build' % path
    return None


def is_cut_short(text):
    """Whether the compiled file of a result lacks its end, as isCutShort in js/parser/compiled.js."""
    begin, lines = re.match(r'\\begin\{([^{}]+)\}', text), re.split(r'\r?\n', text.rstrip(JS_SPACES))
    if not begin:                                        # cut inside its first line, or empty
        return len(lines) == 1 and '\\begin{'.startswith(lines[0]) or bool(re.match(r'\\begin\{[^{}]*\Z', text))
    end = '\\end{%s}' % begin.group(1)
    return end not in lines or lines[-1] not in (end, '\\end{proof}')


def has_tag(source):
    """Whether Lean code, without its comments, holds a @[… blueprint …] or attribute [… blueprint …]. What lies
    between two ] is read once, so that no file can make this slow."""
    for piece in source.split(']'):
        opened = OPENED.search(piece)
        if opened and re.compile(r'\bblueprint\b').search(piece, opened.end()):
            return True
    return False


OPENED = re.compile(r'(?:@|\battribute%s*)\[' % JS_SPACE)
MASK, MULTIPLIER = 2 ** 64 - 1, 0xc6a4a7935bd1e995


def lake_hash(text):
    """The hash that Lake notes for the text of a Lean file, as 16 hex digits. js/parser/build.js (lakeHash) says
    what it is, and tools/checks/same_reading.py compares the two."""
    data = text.replace('\r\n', '\n').encode('utf-8', 'replace')
    whole = len(data) // 8 * 8
    hashed = 11 ^ (len(data) * MULTIPLIER & MASK)
    for (piece,) in struct.iter_unpack('<Q', data[:whole]):
        piece = piece * MULTIPLIER & MASK
        hashed = (hashed ^ ((piece ^ piece >> 47) * MULTIPLIER & MASK)) * MULTIPLIER & MASK
    if whole < len(data):
        hashed = (hashed ^ int.from_bytes(data[whole:], 'little')) * MULTIPLIER & MASK
    hashed = (hashed ^ hashed >> 47) * MULTIPLIER & MASK
    mixed = (hashed ^ hashed >> 47) * MULTIPLIER & MASK
    return '%016x' % ((1723 ^ mixed ^ mixed >> 47 ^ MULTIPLIER) * MULTIPLIER & MASK)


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
    js/parser.js), and one of Verso Blueprint among the imports its reader lists, as imports_of does here.
    The page also refuses a project with no @[blueprint] tag, which this does not look for: such a copy opens with the
    page's message.
    """
    def naming(package):                                 # first, as it is quick
        return (f for f in files if f['path'].endswith('.lean') and package in f['text'])

    def uses_verso(text):
        return any(module.replace('«', '').replace('»', '').split('.')[0] == 'VersoBlueprint'
                   for module in imports_of(blank_comments(text)))

    verso = next((f['path'] for f in naming('VersoBlueprint')
                  if not f['path'].startswith('scripts/') and uses_verso(f['text'])), None)      # as in the page
    if verso:
        return 'it uses Verso Blueprint (%s)' % verso
    architect = re.compile(r"(?<![\w«])%s(?:Architect|«Architect»)(?![\w'!?])" % IMPORT_WORD)
    if any(architect.search(blank_comments(f['text'])) for f in naming('Architect')):
        return None
    return 'no .lean file in it imports Architect'


# ---------------------------------------------------------------- libraries that keep their files elsewhere

def libraries_elsewhere(files):
    """The libraries with a srcDir that costs them links or their build, as [(name, folder)]: as librariesElsewhere in
    js/parser/lakefile.js, which says when that is."""
    root = lean_root(files)
    texts = {f['path']: f['text'] for f in files}
    lakefile = next((root + name for name in ('lakefile.lean', 'lakefile.toml') if root + name in texts), None)
    parts = (toml_parts if (lakefile or '').endswith('.toml') else lean_parts)(texts.get(lakefile, ''))
    package = next((srcdir for kind, _, srcdir in parts if kind == 'package'), '')
    library_at = {}
    for kind, name, srcdir in parts:
        folder = '/'.join(part for part in (package + '/' + srcdir).split('/') if part not in ('', '.'))
        if kind == 'lean_lib' and folder:
            library_at.setdefault(folder, (name, folder))
    if not library_at:
        return []
    lean = [path for path in texts if path.endswith('.lean') and not path.startswith('scripts/')]    # as in the page
    paths = [path[len(root):-len('.lean')] for path in lean if path.startswith(root)]
    build = root + BUILD + '/'
    named = {path[len(build):-len('.ilean')] for path in texts if path.startswith(build) and path.endswith('.ilean')}
    for path in lean:
        named.update(module.replace('«', '').replace('»', '').replace('.', '/')
                     for module in imports_of(blank_comments(texts[path])))
    modules, found = set(paths), []
    for path in sorted(paths, key=page_order):
        parts_of = path.split('/')
        for k in range(1, len(parts_of)):
            library = library_at.get('/'.join(parts_of[:k]))
            module = '/'.join(parts_of[k:])
            if library and library not in found and module in named and (
                    parts_of[k] == library[0] or module not in modules):
                found.append(library)
    return found


def imports_of(source):
    """The modules that a Lean file, without its comments, imports: there may be several on a line, and a name may
    follow on the next line. No text is read twice, so that no file can make this slow."""
    modules, end = [], 0
    for line in IMPORT_LINE.finditer(source):
        if line.start() < end:                           # read with the line before it
            continue
        end = MODIFIERS.match(source, line.start()).end()
        found = IMPORT.match(source, end)
        while found:
            modules.append(found.group(1))
            end = MODIFIERS.match(source, found.end()).end()
            found = IMPORT.match(source, end)
    return modules


# A line that starts with an import, which only the header of a file has
IMPORT_LINE = re.compile(r'^(?=[ \t]*(?:module|prelude|public|private|meta|import)\b)', re.M)
MODIFIERS = re.compile(r'%s*(?:(?:module|prelude|public|private|meta)%s+)*' % (JS_SPACE, JS_SPACE))
IMPORT_WORD = r'import(?:%s+(?:all(?:%s+|(?=«)))?|(?=«))' % (JS_SPACE, JS_SPACE)       # before « no space is needed
IMPORT = re.compile(IMPORT_WORD + r'((?:«[^«»]*»|[^\s«]+|«)+)')


def toml_parts(text):
    """The package and the libraries of a lakefile.toml, as [(kind, name, srcDir)]: tomlParts in the page."""
    parts = [['package', '', '']]
    for line in text.split('\n'):
        table = re.match(r'%s*\[+%s*([A-Za-z_]+)' % (JS_SPACE, JS_SPACE), line)
        if table:
            parts.append([table.group(1), '', ''])
        field = re.match(r'''%s*(name|srcDir)%s*=%s*(?:"([^"]*)"|'([^']*)')''' % ((JS_SPACE,) * 3), line)
        if field:
            value = field.group(3) if field.group(2) is None else field.group(2)
            parts[-1][1 if field.group(1) == 'name' else 2] = value
    return parts


def lean_parts(text):
    """The same of a lakefile.lean: leanParts in the page."""
    parts, start = [], 0
    for command in re.split(r'\n(?=[^%s})\]])' % JS_SPACES, blank_comments(text)):
        opening = re.match(r'(?:@\[[^\]]*\]%s*)?(package|lean_lib)%s+("[^"]*"|«[^»]*»|[^%s{]+)'
                           % (JS_SPACE, JS_SPACE, JS_SPACES), command)
        field = re.search(r'\bsrcDir%s*:=%s*"([^"]*)"' % (JS_SPACE, JS_SPACE), command)

        def written(match, group):
            return text[start + match.start(group):start + match.end(group)]
        if opening:
            name = re.sub('[«»"]', '', written(opening, 2))
            parts.append([opening.group(1), name, written(field, 1) if field else ''])
        start += len(command) + 1
    return parts


# ---------------------------------------------------------------- saving the copy

def as_script(value):
    """JSON that is also safe to load as a script."""
    text = json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    return text.replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')


def replace_file(file, content, mode):
    """Write the bytes `content` to a temporary file beside `file` and move it into place, with the permissions `mode`:
    no file is ever half written, and a symbolic link at `file` is replaced, not written through."""
    handle, temporary = tempfile.mkstemp(dir=os.path.dirname(file), prefix='.leanbrowse-', suffix='.tmp')
    try:
        with os.fdopen(handle, 'wb') as f:
            f.write(content)
        os.chmod(temporary, mode)
        os.replace(temporary, file)
    except BaseException:
        if os.path.exists(temporary):
            os.unlink(temporary)
        raise


def usual_mode():
    """The permissions that a new file gets here: a temporary file is for its owner alone, and a web server may have to
    read a site's files as another user."""
    mask = os.umask(0o077)
    os.umask(mask)
    return 0o666 & ~mask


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
        if '.lake' in parts:                             # the compiled blueprint
            return None
        return texts.get(path if path.endswith('.tex') else path + '.tex', texts.get(path + '.tex'))

    left = [5e6]                                   # characters: files can input one another many times over

    def expand(text, around):
        def one(match):
            found = find(match.group(1).strip(JS_SPACES))
            size = None if found is None else len(found.encode('utf-16-le')) // 2   # as the page counts
            if found is None or found in around or len(around) > 10 or size > left[0]:
                return ''
            left[0] -= size
            return '\n\n' + expand(found, around + [found]) + '\n\n'
        without_comments = re.sub(r'(\\(?:href|url)%s*\{[^{}\n]*\}|\\[\s\S])|%%[^%s]*' % (JS_SPACE, LINE_ENDS),
                                  lambda match: match[1] or '', text)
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


def update_list(list_file, entries, entry):
    """Put `entry` last in the list of cached projects, `entries`, after taking out any with the same id.

    The file adds to the page's list rather than replacing it: the page loads two such files, data/index.js
    and examples/cached/index.js. The list goes wherever the copies go, even onto a website, so it does not say
    where a project lies on this computer; "source", which older lists held, is dropped from every entry.
    """
    entries = [e for e in entries if e.get('id') != entry['id']] + [entry]
    for listed in entries:
        listed.pop('source', None)
    text = ('window.LEANBROWSE_INDEX = (window.LEANBROWSE_INDEX || []).concat(%s);\n'
            % json.dumps(entries, ensure_ascii=False, indent=1))
    replace_file(list_file, text.encode('utf-8'), usual_mode())


# No names for a copy: index.js is the list of copies, the page takes 'local' for a folder opened in it (isFolder in
# js/app/shared.js) and calls one from tools/serve.py 'served' (js/app/open.js), and __proto__ is no name for an entry of
# a JavaScript object.
RESERVED = ('', 'index', 'local', 'served', '__proto__')


def default_key(folder):
    """The name of a copy of the project in the folder called `folder`, unless --id gives another: the demo website
    links to its copies by it."""
    return re.sub(r'[^a-z0-9]+', '-', folder.lower()).strip('-')


def save(project, key=None, out=None, repo=ROOT, linked_build=False, page=ROOT, about=None, check=None):
    """Cache `project` as <out>/<key>.js and list it in <out>/index.js. Returns what main() reports.

    `page`: the folder of the index.html that will list the copy. `about`: what the project menu shows under the
    title, in place of the folder's name; the demo website puts the licence, authors, repository and commit there.
    `check`: given the files before anything is saved, it stops the copy by raising an exception.
    """
    project = os.path.abspath(project)
    folder = os.path.basename(project)
    out = os.path.abspath(out or os.path.join(ROOT, 'data'))
    key = default_key(folder) if key is None else key
    if key.lower() in RESERVED:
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
                         % (printable(project), printable(reason)))
    if check:
        check(files)
    list_file = os.path.join(out, 'index.js')
    entries = read_list(list_file)
    listed = {str(entry.get('id')): entry for entry in entries}
    if key not in listed and key.lower() in map(str.lower, listed):
        raise SystemExit('There is a copy called “%s”, and macOS and Windows take the two names for one file: give --id '
                         'that name, or another.' % next(name for name in listed if name.lower() == key.lower()))

    copy = {'name': folder, 'cached': today, 'files': with_library_uses(files)}
    if own is not None:
        copy['own'] = own                          # the page lays it over leanbrowse.config.js
    os.makedirs(out, exist_ok=True)
    text = '(window.LEANBROWSE_DATA = window.LEANBROWSE_DATA || {})[%s] = %s;\n' % (json.dumps(key), as_script(copy))
    replace_file(copy_file, text.encode('utf-8'), usual_mode())
    entry = {
        'id': key,
        'title': blueprint_title(files, paths['web']) or folder,
        'folder': about or folder,
        'file': from_page(copy_file, page),
        'cached': today,
    }
    update_list(list_file, entries, entry)
    lean_files = [f for f in files if f['path'].endswith('.lean')]
    return {
        'entry': entry,
        'file': copy_file,
        'replaced': listed.get(key),
        'bytes': os.path.getsize(copy_file),
        'problems': problems,
        'elsewhere': libraries_elsewhere(files),
        'lean': len(lean_files),
        'lines': sum(f['text'].count('\n') for f in lean_files),
        'built': sum(f['path'].endswith('.ilean') for f in files),
        'other': [f['path'] for f in files if not f['path'].endswith(('.lean', '.ilean')) and '.lake/' not in f['path']],
        'compiled': sum(COMPILED in f['path'] and '.artifacts/' in f['path'] and not is_cut_short(f['text'])
                        for f in files),
    }


# ---------------------------------------------------------------- the command

def elsewhere(name, folder):
    """What is said of a library whose files the page cannot match with their modules."""
    return ('The library “%s” keeps its Lean files in “%s” (srcDir), which LeanBrowse does not follow: links between '
            'its files are missing, and its build is not used.\n  To show them, move what is in that folder beside the '
            'lakefile, and take out the srcDir line.' % (printable(name), printable(folder)))


def say_elsewhere(saved):
    for library in saved['elsewhere']:
        print(elsewhere(*library))


def report(saved, project):
    """Tell the user what was read, what was left out, and where the copy is."""
    print('Read %d Lean file%s (%d lines) from %s.'
          % (saved['lean'], '' if saved['lean'] == 1 else 's', saved['lines'], printable(project)))
    print('Also read: %s.'
          % (printable(', '.join(saved['other'])) or 'nothing else (no blueprint files at the paths in the settings)'))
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
        print('Ignored setting: ' + printable(problem))
    say_elsewhere(saved)

    if saved['replaced']:
        print('This replaces the copy of the same name from %s, “%s”. For two projects, give one another --id.'
              % (printable(saved['replaced'].get('cached')), printable(saved['replaced'].get('title'))))
    if saved['bytes'] >= 1e5:
        size = '%.2f MB' % (saved['bytes'] / 1e6)
    else:
        size = '%d KB' % max(1, round(saved['bytes'] / 1e3))
    if os.path.dirname(saved['file']) in (os.path.join(ROOT, 'data'), os.path.join(ROOT, 'examples', 'cached')):
        print('Saved %s (%s). Reload the page: “%s” is in the project menu at the top left.'
              % (from_page(saved['file']), size, printable(saved['entry']['title'])))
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
    sys.stdout.reconfigure(errors='backslashreplace')      # a title that the output cannot show stops nothing
    sys.exit(main())
