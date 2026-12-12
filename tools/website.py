#!/usr/bin/env python3
"""Put together a website that shows your Lean projects in LeanBrowse: the page, and a cached copy of each project.

    python3 tools/website.py OUT FOLDER…

OUT must be a new folder. It holds plain files for any web host, for example GitHub Pages, and works from any
address on the site, such as https://you.github.io/LeanBrowse/. Open OUT/index.html to look at it first.

What goes in: the page (index.html, leanbrowse.config.js, css/, js/, vendor/, examples/cached/), LeanBrowse's
LICENSE and NOTICE, the Markdown documents of docs/, and in data/ a copy of each project as tools/cache.py makes
it, with the list of copies. Run from a download of LeanBrowse, whose page links to the documents in docs.html, it
also takes docs.html and the pictures it shows, docs/images/.
Nothing from your own data/ goes in.

A copy holds what the page reads when it opens the folder, committed or not: the full text of every .lean file,
lakefile.toml and lake-manifest.json, the blueprint's .tex files and the other files that the project's settings
name, and those settings, from leanbrowse.json; also the compiled blueprint, the build's .ilean files and the
fingerprints of Lake's traces, if the folder has them. It leaves out .git, the rest of .lake, and the folders that
the settings skip. Nothing from a project is run.

A project that cannot be read is left out and the others go ahead. The command then names it and ends with exit
status 1. If no project can be read, it writes nothing.

Needs Python 3.9 or newer.

In reading order: one project (add_copy, attempt), the site (add_page, finish), the command.
"""
import argparse
import os
import shutil
import sys

import cache

ROOT = cache.ROOT
# What the page needs, from LeanBrowse's own folder. Never data/, which holds your own cached projects. The
# Markdown documents go too: the page links to Getting started, and a browser shows them as text.
PAGE = ['index.html', 'leanbrowse.config.js', 'LICENSE', 'NOTICE', 'css', 'js', 'vendor', 'examples/cached'] + [
    'docs/' + name for name in sorted(os.listdir(os.path.join(ROOT, 'docs'))) if name.endswith('.md')]
# In a download, the page links to the documents in docs.html beside it, which tools/release.py made: it goes too,
# with its pictures. Its stylesheet and script come with css/ and js/.
if os.path.isfile(os.path.join(ROOT, 'docs.html')):
    PAGE += ['docs.html', 'docs/images']
# What went wrong with a project, as the command says it. A tool that compiles projects first can also say that
# one was not compiled, in 'notCompiled' of what it adds.
LEFT_OUT, NOT_COMPILED = 'Left out', 'Not compiled'
WORKFLOW_TITLES = {LEFT_OUT: 'Left out of the site', NOT_COMPILED: 'Published without Lean’s build'}


class LeftOut(Exception):
    """Why a project is left out of the site."""


# ---------------------------------------------------------------- one project

def add_copy(folder, out, about=None):
    """Cache the project in `folder` into the site `out`: what cache.save() reports. `about`: see cache.save()."""
    try:
        return cache.save(folder, out=os.path.join(out, 'data'), page=out, about=about)
    except SystemExit as refused:                # for example, no .lean file imports Architect
        raise LeftOut(str(refused))


def attempt(name, add, *arguments):
    """Add one project with add(*arguments). Returns what went wrong: [(name, why, LEFT_OUT or NOT_COMPILED)], or
    []."""
    try:
        saved = add(*arguments)
    except LeftOut as reason:
        return [(name, str(reason), LEFT_OUT)]
    except Exception as e:                       # whatever goes wrong with one project must not stop the others
        return [(name, '%s: %s' % (type(e).__name__, e), LEFT_OUT)]
    compiled = ', with its compiled blueprint (%d results)' % saved['compiled'] if saved['compiled'] else ''
    print('%s: %d Lean files, %s, %s%s' % (printable(name), saved['lean'], megabytes(saved['bytes']),
                                           printable(saved['entry']['folder']), compiled))
    not_compiled = saved.get('notCompiled')
    return [(name, not_compiled + '; published from its text', NOT_COMPILED)] if not_compiled else []


def printable(text):
    """Text that may come from a project, safe to print on one line of a log: a line break could start a command
    such as ::warning in the log of a GitHub workflow. A control character is written as an escape, such as \\n."""
    return ''.join(c if c.isprintable() else c.encode('unicode_escape').decode('ascii') for c in str(text))


def megabytes(size):
    return '%.1f MB' % (size / 1e6)


# ---------------------------------------------------------------- the site

def build_own(out, folders):
    """Copies of the project folders, read as they are. Returns what went wrong, as attempt() says it."""
    problems = []
    for folder in folders:
        problems += attempt(folder, add_copy, folder, out)
    return problems


def add_page(out):
    """Copy the page into the site, around the copies already in out/data."""
    for name in PAGE:
        source, target = own_path(ROOT, name), os.path.join(out, name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        if os.path.isdir(source):
            shutil.copytree(source, target)
        else:
            shutil.copyfile(source, target)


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


def folder_size(folder):
    sizes = [os.path.getsize(os.path.join(parent, name)) for parent, _, names in os.walk(folder) for name in names]
    return sum(sizes)


def finish(given_out, out, app, problems, count, more=None):
    """Say what went wrong with each of the `count` projects; then, unless none could be read, put the page around
    the copies in `app` and do `more`, if given. `given_out`: OUT as the command was given it. The exit status."""
    for name, reason, kind in problems:
        print('%s %s: %s' % (kind, printable(name), printable(reason)))
        if os.environ.get('GITHUB_ACTIONS') == 'true':           # GitHub shows this on the page of the run
            message = ('%s: %s' % (name, reason)).replace('%', '%25').replace('\r', '%0D').replace('\n', '%0A')
            print('::error title=%s::%s' % (WORKFLOW_TITLES[kind], message))
    left_out = sum(kind == LEFT_OUT for _, _, kind in problems)
    if left_out == count:
        print('No project could be read, so nothing was written.')
        return 1
    add_page(app)
    if more:
        more()
    print('Wrote %s: %d of %d projects, %s in all. Open %s to look at it.' % (
        given_out, count - left_out, count, megabytes(folder_size(out)), os.path.join(given_out, 'index.html')))
    return 1 if problems else 0


# ---------------------------------------------------------------- the command

def main(argv=None):
    options = argparse.ArgumentParser(
        description='Put together a website that shows your Lean projects in LeanBrowse: the page, and a cached '
                    'copy of each project.')
    options.add_argument('out', metavar='OUT', help='the folder to write, which must not exist yet')
    options.add_argument('folders', nargs='+', metavar='FOLDER',
                         help='a project folder, read as it is, uncommitted files included')
    args = options.parse_args(argv)
    out = os.path.abspath(args.out)
    if os.path.exists(out):
        options.error('%s exists already: name a new folder' % args.out)
    return finish(args.out, out, out, build_own(out, args.folders), len(args.folders))


if __name__ == '__main__':
    sys.exit(main())
