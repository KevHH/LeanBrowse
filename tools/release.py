#!/usr/bin/env python3
"""Package a release of LeanBrowse: the tool alone, as someone downloads it.

    python3 tools/release.py OUT
    python3 tools/release.py --sources OUT

This makes OUT/LeanBrowse-v<version>/ and OUT/LeanBrowse-v<version>.zip, with the version that CITATION.cff gives,
and stops if either is there already. With --sources it puts into OUT, new or empty, the files of the public
repository instead (sources()): the same files with their links to the Markdown and no docs.html, the files that make
the download, the website's files, checks.yml, the form for reporting a problem and .gitignore: what a clone of it
holds, and none of the owner's files, which git ignores. Only the download and the website are made into HTML.

The package holds the files that GOES_IN lists, and nothing else of LeanBrowse's folder: not the website's own files,
nor the owner's (research/, docs/codebase.html, tools/layout_metrics.py), nor those of a clone, such as .git. Each
must be a file that git keeps, as it was last committed, and so must the files that make the package: a release is
made from a commit, and a stray file in a folder that goes in, such as an editor's backup or the build of the example,
stays out. It also holds docs.html, the documents as one page, made by tools/docs_html.py as for the website, with the
files that page needs. In the package, the page's links to the documents lead to docs.html, because a browser shows a
Markdown file as plain text. LeanBrowse's own folder is not changed: a clone keeps its links to the Markdown, which
GitHub shows.

Before it zips, it checks the package (verify) and stops, saying what is wrong, unless:
  - it holds exactly those files;
  - every link of the page to docs.html names a part of docs.html, and none still leads to the Markdown;
  - every address in its HTML and its own CSS that is not on the web reaches a file of the package, and the part of it
    named after #;
  - no text in it names a folder of this computer.
Nothing is left behind when it stops. OUT must be outside LeanBrowse's folder.

For whoever makes a release; it is not in the download. Needs Python 3.9 or newer and nothing else.
"""
import argparse
import glob
import html.parser
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import zipfile

import docs_html
from cache import own_path

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))    # the folder that holds index.html

# What a download holds: the only list of it. A path that ends in / is that folder and everything in it; docs/*.md is
# every Markdown file of docs/ itself. Nothing else of LeanBrowse's folder goes in.
GOES_IN = [
    'index.html', 'leanbrowse.config.js', 'css/app.css', 'js/', 'vendor/',     # the page
    'examples/',                                                               # the example, and its cached copy
    'tools/cache.py', 'tools/serve.py', 'tools/website.py',                    # a copy; serving, editing; a map
    'docs/*.md', 'docs/images/',                                               # the documents
    'README.md', 'LICENSE', 'NOTICE', 'CITATION.cff',
    'CONTRIBUTING.md', 'tools/check.py', 'tools/checks/', 'tools/tests/',     # for those who change the code
    'tools/tests.html', 'tools/tests.js', 'tools/fixtures/', 'tools/requirements-dev.txt', 'tools/layout-measure.js',
]
# in a folder that goes in, but not part of the download: the checks of the demo website
LEFT_OUT = ['tools/checks/demo_site.py']
NEVER = {'__pycache__', '.DS_Store'}                  # files and folders that a computer makes by itself, anywhere
# what the page loads only if its user made it: index.html lists the copies that tools/cache.py saves in data/
MADE_LATER = {'data/index.js'}
DOCS = 'docs.html'                                     # the documents as one page, beside index.html
# what makes the package without going in: it too must be as committed, or docs.html is made by unrecorded code
MAKERS = ['tools/release.py', 'tools/docs_html.py', 'docs-page.html']
# what the public repository holds beside the download's files and MAKERS (see sources()): the checks' workflow, the
# form for reporting a problem, .gitignore, and the website's files, which make the website and never go into a download
REPOSITORY_ONLY = ['.github/workflows/checks.yml', '.github/ISSUE_TEMPLATE/problem.md', '.gitignore',
                   'site.html', 'css/site.css', 'tools/demo_website.py', 'tools/checks/demo_site.py',
                   '.github/workflows/website.yml']
# a text of the page's that still leads to a document's Markdown, as 'docs/user-guide.md': point_to_docs missed it
TO_MARKDOWN = re.compile(r'''["'](?:\./)?docs/[\w.-]+\.md''')
CSS_ADDRESS = re.compile(r'''url\(\s*["']?([^"')]+)''')
# folders of this computer, which no file of the download may name
DISK = [ROOT, os.path.realpath(ROOT), '/Users/', '/Volumes/']


class Refused(SystemExit):
    """The package cannot be made, or is not right: the message says why."""


def files_of(entries):
    """The files that `entries`, written as GOES_IN is, name in LeanBrowse's folder: paths with /, sorted. Refuses a
    symbolic link, which could lead to any file of this computer."""
    found = set()
    for entry in entries:
        if '*' in entry:
            paths = sorted(glob.glob(os.path.join(glob.escape(ROOT), *entry.split('/'))))
            names = [os.path.relpath(path, ROOT).replace(os.sep, '/') for path in paths if os.path.isfile(path)]
        elif entry.endswith('/') or os.path.isdir(os.path.join(ROOT, *entry.split('/'))):
            names = []
            try:
                top = own_path(ROOT, entry.rstrip('/'))
            except ValueError as e:                        # a symbolic link in it
                raise Refused(only_plain_files(e)) from None
            for parent, folders, files in os.walk(top):
                folders[:] = sorted(name for name in folders if name not in NEVER)
                names += [os.path.relpath(os.path.join(parent, name), ROOT).replace(os.sep, '/')
                          for name in files if name not in NEVER]
        else:
            names = [entry]
        if not names:
            raise Refused('%s names nothing in LeanBrowse’s folder: correct GOES_IN in tools/release.py' % entry)
        for name in names:
            try:
                is_file = os.path.isfile(own_path(ROOT, name))
            except ValueError as e:                        # a symbolic link
                raise Refused(only_plain_files(e)) from None
            if not is_file:
                raise Refused('%s is not a file of LeanBrowse’s folder: correct GOES_IN in tools/release.py' % name)
        found.update(names)
    return sorted(found - set(LEFT_OUT))


def only_plain_files(error):
    """cache.own_path()'s message that a file is a symbolic link, said of a download."""
    return str(error).rsplit(':', 1)[0] + ': a download holds only plain files'


def untracked(names, root=ROOT):
    """Those of `names`, files of the folder `root`, LeanBrowse's, that git does not keep."""
    kept = listed_by_git(root, 'ls-files', '-z')
    return [name for name in names if name not in kept]


def changed(names, root=ROOT):
    """Those of `names`, files of the folder `root`, LeanBrowse's, that differ from its last commit, and every file
    that has gone since: `names` are read from the folder, so they cannot hold one."""
    differ = listed_by_git(root, 'diff', '--name-only', '-z', 'HEAD')
    gone = listed_by_git(root, 'diff', '--name-only', '--no-renames', '--diff-filter=D', '-z', 'HEAD')
    return [name for name in names if name in differ] + sorted(gone.difference(names))


def listed_by_git(root, *arguments):
    """The paths that `git arguments` names in the folder `root`, each ended by a zero byte."""
    run = subprocess.run(['git', '-C', root] + list(arguments), capture_output=True)
    if run.returncode:
        raise Refused('LeanBrowse’s folder is no git clone, or git cannot be run: a release is made from a commit')
    return set(filter(None, run.stdout.decode('utf-8').split('\0')))


def package_folder(out):
    """OUT/LeanBrowse-v<version>; refused if OUT lies in LeanBrowse's folder, where a package would go into the next."""
    outside_leanbrowse(out)
    return os.path.join(out, 'LeanBrowse-v' + about()['version'])


def outside_leanbrowse(out):
    """Refuse an OUT in LeanBrowse's folder, whose files would go into the next package."""
    inside = os.path.join(os.path.realpath(ROOT), '')
    if os.path.join(os.path.realpath(out), '').startswith(inside):
        raise Refused('%s is inside LeanBrowse’s folder: give an OUT outside it' % out)


def only_committed(names):
    """Refuse unless each of `names`, files of LeanBrowse's folder, is as last committed."""
    stray = untracked(names) + changed(names)
    if stray:
        raise Refused('not as last committed: %s. A release is made from a commit: commit first, or remove what '
                      'git should not keep'
                      % (', '.join(stray[:5]) + (' and %d more' % (len(stray) - 5) if len(stray) > 5 else '')))


def copy_files(names, folder):
    """Copy `names`, plain files of LeanBrowse's folder, into `folder`, at the same paths."""
    for name in names:
        target = os.path.join(folder, *name.split('/'))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        shutil.copy2(own_path(ROOT, name), target)


def sources(out, as_is=False):
    """Put into the folder `out`, new or empty, the files of LeanBrowse's public repository, as they are here: those of
    the download, with their links to the Markdown and without docs.html; the files that make the download; and
    REPOSITORY_ONLY, the website's files among them. The download and the website are made from them. Returns their
    paths. `as_is`: as for package()."""
    outside_leanbrowse(out)
    if os.path.exists(out) and os.listdir(out):
        raise Refused('%s is not empty: give a new or empty folder' % out)
    listed = files_of(GOES_IN)
    names = sorted(set(listed + files_of(docs_html.FILES) + MAKERS + REPOSITORY_ONLY))
    if not as_is:
        only_committed(names)
    made = not os.path.exists(out)
    try:
        copy_files(names, out)
    except BaseException:
        if made:
            shutil.rmtree(out, ignore_errors=True)
        raise
    return names


def about():
    """What CITATION.cff says of LeanBrowse."""
    try:
        return docs_html.citation()
    except ValueError as e:
        raise Refused(str(e)) from None


def package(out, as_is=False):
    """Put the package together in `out`, check it, and return its folder, OUT/LeanBrowse-v<version>. It is made
    in a new folder of its own in `out` first, and named so only once it is right. `as_is`: take the files as they
    are, whether committed or not, as the checks do with work not yet committed."""
    folder = package_folder(out)
    if os.path.exists(folder):
        raise Refused('%s exists already: give another OUT, or remove it first' % folder)
    listed = files_of(GOES_IN)
    needed = [name for name in files_of(docs_html.FILES) if name not in listed]   # what docs.html needs beside it
    if not as_is:
        only_committed(listed + needed + MAKERS)
    os.makedirs(out, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.making-', dir=out) as tmp:
        making = os.path.join(tmp, 'package')
        copy_files(listed + needed, making)
        try:
            text = docs_html.page(own_path(ROOT, 'docs'), None, about(), '')
            with open(os.path.join(making, DOCS), 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
            addresses = docs_html.point_to_docs(making, DOCS)
        except ValueError as e:                            # a document the converter does not read, for example
            raise Refused('docs.html cannot be made: %s' % e) from None
        verify(making, listed + needed + [DOCS], addresses)
        os.rename(making, folder)
    return folder


# ---------------------------------------------------------------- checking the package

class Addresses(html.parser.HTMLParser):
    """The ids of an HTML file, and the addresses in its href, src and srcset."""

    def __init__(self, text):
        super().__init__()
        self.ids, self.addresses = set(), []
        self.feed(text)

    def handle_starttag(self, tag, attributes):
        for name, value in attributes:
            if name == 'id' and value:
                self.ids.add(value)
            elif name in ('href', 'src') and value is not None:
                self.addresses.append(value)
            elif name == 'srcset' and value:
                self.addresses += [part.split()[0] for part in value.split(',') if part.strip()]


def is_on_the_web(address):
    return urllib.parse.urlsplit(address).scheme.lower() in ('https', 'http', 'mailto') or address.startswith('//')


def addresses_in(folder, name, page_at):
    """The addresses that the file `name` of the package asks for or links to: in HTML its href, src and srcset, in
    CSS its url()."""
    if name.endswith('.html'):
        return page_at(name).addresses
    with open(os.path.join(folder, *name.split('/')), encoding='utf-8') as f:
        return CSS_ADDRESS.findall(f.read())


def verify(folder, wanted, addresses):
    """Refused unless the package in `folder` is right: see the top of this file. `wanted`: the files it must hold;
    `addresses`: the links to docs.html that point_to_docs() wrote."""
    held = sorted(os.path.relpath(os.path.join(parent, name), folder).replace(os.sep, '/')
                  for parent, _, names in os.walk(folder) for name in names)
    extra, missing = sorted(set(held) - set(wanted)), sorted(set(wanted) - set(held))
    if extra or missing:
        raise Refused('the package holds files it should not (%s), or lacks some (%s)'
                      % (', '.join(extra) or 'none', ', '.join(missing) or 'none'))
    pages = {}

    def page_at(name):
        if name not in pages:
            with open(os.path.join(folder, *name.split('/')), encoding='utf-8') as f:
                pages[name] = Addresses(f.read())
        return pages[name]

    if not addresses:
        raise Refused('the page has no link to the documents for docs.html to take')
    for address in addresses:
        name, _, part = address.partition('#')
        if name != DOCS or part not in page_at(DOCS).ids:
            raise Refused('the page links to %s, which names no part of %s' % (address, DOCS))
    for name in ['index.html'] + [name for name in held if name.startswith('js/') and name.endswith('.js')]:
        with open(os.path.join(folder, *name.split('/')), encoding='utf-8') as f:
            left = [found.group(0) for found in TO_MARKDOWN.finditer(f.read())]
        if left:
            raise Refused('%s still leads to %s: correct DOC_LINK in tools/docs_html.py' % (name, left[0]))
    # KaTeX's stylesheet also names the older kinds of its fonts, which browsers ask for only when they cannot read
    # the .woff2 that vendor/ keeps: only LeanBrowse's own stylesheets are read
    for name in [name for name in held if name.endswith('.html') or name.startswith('css/') and name.endswith('.css')]:
        for address in addresses_in(folder, name, page_at):
            problem = broken(set(held), name, address, page_at)
            if problem:
                raise Refused('%s links to %s, %s' % (name, address, problem))
    for name in held:
        with open(os.path.join(folder, *name.split('/')), 'rb') as f:
            data = f.read()
        try:
            text = data.decode('utf-8')
        except UnicodeDecodeError:
            continue                                   # a picture or a font
        named = [place for place in DISK if place in text]
        if named:
            raise Refused('%s names %s, a folder of this computer' % (name, named[0]))


def broken(held, page, address, page_at):
    """Why `address`, in the file `page` of the package, leads nowhere; None if it reaches its target."""
    if is_on_the_web(address) or address == '':
        return None
    parts = urllib.parse.urlsplit(address)
    if parts.scheme.lower() == 'data':
        return None
    if parts.scheme or parts.netloc or parts.path.startswith('/'):
        return 'which is not an address inside the package'
    path, part = urllib.parse.unquote(parts.path), urllib.parse.unquote(parts.fragment)
    if path:
        name = os.path.normpath(os.path.join(os.path.dirname(page), *path.split('/'))).replace(os.sep, '/')
        if name.startswith('../') or name == '..':
            return 'outside the package'
        if name in MADE_LATER:
            return None
        if name not in held:
            is_folder = any(path.startswith(name.rstrip('/') + '/') for path in held)
            return None if is_folder and not part else 'which is not in the package'
    else:
        name = page
    if part and name.endswith('.html') and part not in page_at(name).ids:
        return 'but %s has no part #%s' % (name, part)
    return None


# ---------------------------------------------------------------- the command

def zip_folder(folder, archive):
    """Zip `folder` into `archive`, each file under the folder's own name, so that it unzips into that folder."""
    top = os.path.basename(folder)
    with tempfile.TemporaryDirectory(prefix='.making-', dir=os.path.dirname(archive) or '.') as tmp:
        making = os.path.join(tmp, 'zip')
        with zipfile.ZipFile(making, 'w', zipfile.ZIP_DEFLATED, strict_timestamps=False) as zipped:
            for parent, folders, names in os.walk(folder):
                folders.sort()
                for name in sorted(names):
                    path = os.path.join(parent, name)
                    zipped.write(path, top + '/' + os.path.relpath(path, folder).replace(os.sep, '/'))
        os.rename(making, archive)


def main(argv=None):
    options = argparse.ArgumentParser(description='Package a release of LeanBrowse: a folder, and its zip.')
    options.add_argument('out', metavar='OUT', help='the folder to put the package and its zip in, outside LeanBrowse')
    options.add_argument('--sources', action='store_true',
                         help='instead, put into OUT, new or empty, the files of the public repository')
    chosen = options.parse_args(argv)
    out = chosen.out
    if chosen.sources:
        names = sources(out)
        print('Put the %d files of the public repository into %s.' % (len(names), out))
        return
    folder = package_folder(out)
    archive = folder + '.zip'
    for path in (folder, archive):
        if os.path.exists(path):
            raise Refused('%s exists already: give another OUT, or remove it first' % path)
    made_out = not os.path.exists(out)
    os.makedirs(out, exist_ok=True)
    try:
        package(out)
    except BaseException:
        if made_out:
            shutil.rmtree(out, ignore_errors=True)      # OUT was made for this package: nothing is left behind
        raise
    try:
        zip_folder(folder, archive)
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)       # no package without its zip, which a second try would refuse
        raise
    count = sum(len(names) for _, _, names in os.walk(folder))
    print('Made %s (%d files) and %s (%.1f MB).' % (folder, count, archive, os.path.getsize(archive) / 1e6))


if __name__ == '__main__':
    sys.exit(main())
