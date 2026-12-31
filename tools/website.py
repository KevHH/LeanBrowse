#!/usr/bin/env python3
"""Put together a website that shows one Lean project in LeanBrowse: the page, and a cached copy of the project.

    python3 tools/website.py OUT FOLDER [--any-build]

OUT must be a new folder. It holds plain files for any web host, for example GitHub Pages, and works from any
address on the site, such as https://you.github.io/my-project/. Open OUT/index.html to look at it first.

The site shows the project as it is now, and nothing else: it has no menu of projects and no “Open a folder…”, and
its links to the documents lead to LeanBrowse's own website. What goes in: the page (PAGE), LeanBrowse's LICENSE and
NOTICE, and in data/ a copy of the project as tools/cache.py makes it. Nothing from your own data/ goes in.

The copy holds what the page reads when it opens the folder, committed or not: the full text of every .lean file,
lakefile.toml and lake-manifest.json, the blueprint's .tex files and the other files that the project's settings
name, and those settings, from leanbrowse.json; also the compiled blueprint, what the page uses of the build's
.ilean files, and the fingerprints of Lake's traces. It leaves out .git, the rest of .lake, and the folders that the
settings skip. Nothing from the project is run.

The project must be built, with `lake build :blueprint`, from its files as they are now (why_out_of_date in
tools/cache.py), so that readers see Lean's own arrows. Otherwise the command writes nothing and says why. With
--any-build it goes ahead, and the page tells readers that some arrows are read from the text.

Needs Python 3.9 or newer.
"""
import argparse
import os
import re
import shutil
import sys

import cache
from cache import printable

ROOT = cache.ROOT
# What the page needs, from LeanBrowse's own folder. Never data/, which holds your own cached projects.
PAGE = ['index.html', 'leanbrowse.config.js', 'LICENSE', 'NOTICE', 'css/app.css', 'css/favicon.svg',
        'css/favicon-32.png', 'css/apple-touch-icon.png', 'js', 'vendor']
# A link of the page to a document, as LeanBrowse's folder has it, docs/user-guide.md#arrows, or as a release's
# download has it, docs.html#user-guide/arrows
DOC_LINK = re.compile(r'''(href(?:=|:\s*)["'])docs(?:/([\w-]+)\.md(?:#([\w-]+))?|\.html#([\w/-]+))(?=["'])''')
# In index.html: the list of the example's cached copy, which a site does not hold; and what tells the page, and
# css/app.css, that it is a site (isSite in js/app.js)
EXAMPLES = '<script defer src="examples/cached/index.js"></script>\n'
HTML, SITE = '<html lang="en">', '<html lang="en" data-site>'
# and the name beside the logo, which is a link of its own there: the project's name comes first (css/app.css)
NAME, CREDIT = '</span></a>LeanBrowse</div>', '</span>Powered by LeanBrowse</a></div>'


def add_page(out):
    """Copy the page into the site, as a page that shows one project."""
    documents = documents_address()
    for name in PAGE:
        source, target = cache.own_path(ROOT, name), os.path.join(out, *name.split('/'))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        if os.path.isdir(source):
            shutil.copytree(source, target, ignore=shutil.ignore_patterns('docs.js', '.*'))      # docs.html's script; .DS_Store
        else:
            shutil.copyfile(source, target)
    for parent, _, names in os.walk(out):
        for name in names:
            if name.endswith('.js') and os.path.basename(parent) in ('js', 'app') or name == 'index.html':
                rewrite(os.path.join(parent, name), lambda text: to_website(text, documents))
    rewrite(os.path.join(out, 'index.html'), as_site)


def rewrite(path, change):
    with open(path, encoding='utf-8') as f:         # with \n for the \r\n of a checkout on Windows
        text = f.read()
    with open(path, 'w', encoding='utf-8', newline='') as f:
        f.write(change(text))


def as_site(text):
    """index.html as the page of a site."""
    for piece in (EXAMPLES, HTML, NAME):
        if text.count(piece) != 1:
            raise ValueError('index.html no longer holds %s once: correct tools/website.py' % piece.strip())
    return text.replace(EXAMPLES, '').replace(HTML, SITE).replace(NAME, CREDIT)


def documents_address():
    """The address of the documents on LeanBrowse's own website, which CITATION.cff names."""
    with open(cache.own_path(ROOT, 'CITATION.cff'), encoding='utf-8') as f:
        website = re.search(r'^url: "(https://[\w./-]+/)"$', f.read(), re.M)
    if not website:
        raise ValueError('CITATION.cff names no website of LeanBrowse (url)')
    return website.group(1) + 'docs.html'


def to_website(text, documents):
    """A file of the page, with its links to the documents leading to `documents`."""
    def link(match):
        start, name, heading, key = match.groups()
        return '%s%s#%s' % (start, documents, key or name + ('/' + heading if heading else ''))
    return DOC_LINK.sub(link, text)


def refuse_old_build(files, folder):
    why = cache.why_out_of_date(files)
    lake = os.path.join(folder, cache.lean_root(files), '.lake')
    if why and os.path.lexists(lake) and cache.is_link(lake):
        raise SystemExit('Nothing was written: %s is a symbolic link, as in some git worktrees, and is not followed. Give '
                         'the project a .lake folder of its own and run `lake build :blueprint`, or add --any-build: the '
                         'page then tells readers that some arrows are read from the text.' % printable(lake))
    if why:
        raise SystemExit('Nothing was written: %s. Run `lake build :blueprint` in the project, then this command '
                         'again. Or add --any-build: the page then tells readers that some arrows are read from the '
                         'text.' % printable(why) + ''.join('\n' + cache.elsewhere(*library) for library in cache.libraries_elsewhere(files)))


def main(argv=None):
    options = argparse.ArgumentParser(
        description='Put together a website that shows one Lean project in LeanBrowse: the page, and a cached copy '
                    'of the project.')
    options.add_argument('out', metavar='OUT', help='the folder to write, which must not exist yet')
    options.add_argument('folder', metavar='FOLDER',
                         help="the project's top folder, read as it is, uncommitted files included")
    options.add_argument('--any-build', action='store_true',
                         help='go ahead without an up-to-date compiled blueprint; the page then says so')
    args = options.parse_args(argv)
    out = os.path.abspath(args.out)
    if os.path.exists(out):
        options.error('%s exists already: name a new folder' % args.out)
    if not os.path.isdir(args.folder):
        options.error('%s is not a folder' % args.folder)
    # the site holds one copy, so its name matters little: a folder's that cannot be one gives way
    key = cache.default_key(os.path.basename(os.path.abspath(args.folder)))
    saved = cache.save(args.folder, 'project' if key in cache.RESERVED else key, out=os.path.join(out, 'data'), page=out,
                       check=None if args.any_build else lambda files: refuse_old_build(files, args.folder))
    add_page(out)
    for problem in saved['problems']:
        print('Ignored setting: ' + printable(problem))
    cache.say_elsewhere(saved)
    if not saved['built']:
        print('The build has no .ilean files, so the site shows no names of library declarations, such as those of '
              'Mathlib. To have them, run `lake build` in the project, delete the new folder and run this command again.')
    print('Wrote %s: “%s”, %d Lean files, a copy of %.1f MB. Open %s to look at it.' % (
        args.out, printable(saved['entry']['title']), saved['lean'], saved['bytes'] / 1e6,
        os.path.join(args.out, 'index.html')))


if __name__ == '__main__':
    sys.stdout.reconfigure(errors='backslashreplace')      # a title that the output cannot show stops nothing
    sys.exit(main())
