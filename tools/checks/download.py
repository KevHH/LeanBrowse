"""Checks of the download that tools/release.py packages. It holds exactly the files listed there, with docs.html;
tools/release.py refuses a package that is not right. Opened from disk, the package's page links to the documents in
docs.html, beside it, and not to their Markdown, and each link opens the right document there; the logo of docs.html
leads to the LeanBrowse website, in a new tab; neither page asks for anything outside the package; both have
LeanBrowse's icon for the tab, from the package, also through its tools/serve.py; and packaging leaves LeanBrowse's
own files as they are. The rest of docs.html is checked in demo_site.py. check.py runs these only when
tools/release.py and tools/docs_html.py are there: a download has neither.
"""
import hashlib
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from unittest.mock import patch

import release
from checks.common import (ROOT, VERSO_SAMPLE, check, choose_folder, focus_shows, has_tab_icons, is_logo_link,
                           logo_links, new_page, no_errors, opens_in_new_tab, read_text, serving, tab_icons, wait_until,
                           watch, write_tree)

# a link of the page that leads to a document, as written in LeanBrowse's folder or in the package
TO_A_DOCUMENT = re.compile(r'(^|/)docs/[\w-]+\.md|(^|/)docs\.html(#|$)')


def own_files():
    """LeanBrowse's index.html and js/**/*.js, the files whose links a package changes, as {path: fingerprint}; and
    whether a docs.html lies beside index.html, which would make the page's checks expect a download."""
    names = ['index.html'] + sorted(os.path.relpath(os.path.join(parent, name), ROOT).replace(os.sep, '/')
                                    for parent, _, files in os.walk(os.path.join(ROOT, 'js'))
                                    for name in files if name.endswith('.js'))
    fingerprints = {}
    for name in names:
        with open(os.path.join(ROOT, *name.split('/')), 'rb') as f:
            fingerprints[name] = hashlib.sha256(f.read()).hexdigest()
    return fingerprints, os.path.exists(os.path.join(ROOT, release.DOCS))


def download_checks(browser):
    print('the download that tools/release.py packages, opened from disk · %s' % browser.browser_type.name)
    with tempfile.TemporaryDirectory() as tmp:
        before = own_files()
        try:
            folder = release.package(tmp, as_is=True)       # work not yet committed too: these check the packaging
        except (Exception, SystemExit) as e:            # a refusal, or a failure of the converter
            check(False, 'tools/release.py packages LeanBrowse: %s' % e)
            return
        check(own_files() == before, 'packaging leaves LeanBrowse’s own index.html and js/**/*.js as they are, and '
                                     'puts no docs.html beside them')
        exactly_the_listed_files(folder)
        if browser.browser_type.name == 'chromium':      # tools/release.py does not depend on the browser
            wrong_packages_refused(folder, tmp)
            command_makes_zip(tmp)
            if is_git_clone():
                only_what_is_committed(tmp)
            else:
                print('(this copy of LeanBrowse is no git clone, or git cannot be run: the checks that tools/release.py '
                      'takes only committed files were skipped)')
            published_map(folder, tmp)
            sources_of_the_repository(folder, tmp)
        links = page_links(browser, folder, tmp)
        for link in sorted(links):
            document_shown(browser, folder, link, links[link])
        agent_page_in_docs(browser, folder)
        logo_in_docs(browser, folder)
        search_in_docs(browser, folder)
        search_keeps_its_state(browser, folder)
        icons_in_download(browser, folder)          # last: its tools/serve.py may write bytecode into the package


# files of LeanBrowse's folder that a download must not hold: the owner's, the website's, and what makes a release
NEVER_IN_A_DOWNLOAD = ['docs/codebase.html', 'tools/layout_metrics.py', 'tools/demo_website.py', 'tools/docs_html.py',
                       'tools/release.py', 'tools/checks/demo_site.py', 'site.html', 'docs-page.html', 'css/site.css',
                       '.github/workflows/website.yml', '.github/workflows/checks.yml', '.gitignore']


def exactly_the_listed_files(folder):
    """The package holds the files of GOES_IN, docs.html and what it needs, and nothing else; none of the owner's or
    the website's files, nor a file that a computer makes by itself, such as .DS_Store."""
    held = sorted(os.path.relpath(os.path.join(parent, name), folder).replace(os.sep, '/')
                  for parent, _, names in os.walk(folder) for name in names)
    listed = sorted(set(release.files_of(release.GOES_IN)) | set(release.files_of(release.docs_html.FILES))
                    | {release.DOCS})
    kept_out = [name for name in held if name in NEVER_IN_A_DOWNLOAD or name.startswith(('research/', 'data/'))
                or '__pycache__' in name or name.endswith('.DS_Store')]
    check(held == listed and not kept_out and 'tools/checks/download.py' in held,
          'the package holds the %d files that tools/release.py lists, with docs.html, and none that stay out%s'
          % (len(held), ' (%s)' % (kept_out or sorted(set(held) ^ set(listed))[:5]) if held != listed or kept_out
             else ''))


def refusal(function, *arguments):
    """What tools/release.py says when it refuses; '' if it does not."""
    try:
        function(*arguments)
    except SystemExit as e:
        return str(e)
    return ''


def wrong_packages_refused(folder, tmp):
    """tools/release.py checks each package before it zips it: a package with a file too many, a link of the page
    that docs.html does not have, an address in its HTML that leads nowhere, or a text that names a folder of this
    computer, is refused, and so is a symbolic link among the files that go in."""
    held = sorted(os.path.relpath(os.path.join(parent, name), folder).replace(os.sep, '/')
                  for parent, _, names in os.walk(folder) for name in names)
    good = ['docs.html#getting-started']
    faults = {
        'a file too many': ({'docs/codebase.html': '<p>the guide to the code</p>'}, good, 'docs/codebase.html'),
        'a link to a part docs.html lacks': ({}, ['docs.html#getting-started/nowhere'], 'getting-started/nowhere'),
        'an address that leads nowhere': ({'index.html': '<link rel="stylesheet" href="css/gone.css">'}, good,
                                          'css/gone.css'),
        'a folder of this computer': ({'README.md': 'Made in %s.\n' % ROOT}, good, ROOT),
        'a link of the page still to the Markdown': ({'js/app/details.js': "const more = 'docs/user-guide.md';\n"},
                                                      good, 'docs/user-guide.md'),
        'a stylesheet that asks for a missing file': ({'css/app.css': '.x { background: url(gone.png); }\n'}, good,
                                                      'gone.png'),
        'an address from the top of the disk': ({'index.html': '<script src="/js/app.js"></script>'}, good,
                                                '/js/app.js'),
    }
    said = {}
    for fault, (files, addresses, named) in faults.items():
        copy = os.path.join(tmp, 'wrong')
        shutil.rmtree(copy, ignore_errors=True)
        shutil.copytree(folder, copy)
        for name, text in files.items():
            with open(os.path.join(copy, *name.split('/')), 'a', encoding='utf-8') as f:
                f.write(text)
        said[fault] = refusal(release.verify, copy, held, addresses)
        check(named in said[fault], 'tools/release.py refuses a package with %s (%s)' % (fault, said[fault][-90:]))
    check(not refusal(release.verify, folder, held, good), 'tools/release.py accepts the package it made')
    out, point_to_docs = os.path.join(tmp, 'out-wrong'), release.docs_html.point_to_docs
    with patch.object(release.docs_html, 'point_to_docs', lambda *given: point_to_docs(*given) + ['docs.html#nowhere']):
        said = refusal(release.package, out, True)
    check('nowhere' in said and not os.path.exists(release.package_folder(out)),
          'it checks each package before it names it: a wrong one is not made (%s)' % said[-90:])

    root = os.path.join(tmp, 'with-link')               # LeanBrowse's folder, as if a file of it were a link
    for name in release.GOES_IN:
        write_tree(root, {name.rstrip('/').replace('*', 'a') + ('/a.txt' if name.endswith('/') else ''): 'a\n'})
    os.remove(os.path.join(root, 'tools', 'serve.py'))
    os.symlink(os.path.join(root, 'README.md'), os.path.join(root, 'tools', 'serve.py'))
    with patch.object(release, 'ROOT', root):
        said = refusal(release.files_of, release.GOES_IN)
    check('symbolic link' in said, 'tools/release.py refuses a symbolic link among the files that go in (%s)' % said)


def git_says(untracked=(), changed=()):
    """While it lasts, tools/release.py takes these files for what git does not keep, and for what has changed since the
    last commit; none, if not given, whatever the work of today has left."""
    return patch.multiple(release, untracked=lambda names: list(untracked), changed=lambda names: list(changed))


def is_git_clone():
    """Whether LeanBrowse's folder is a git clone, and git runs: tools/release.py asks git what is committed."""
    return refusal(release.untracked, []) == ''


def command_makes_zip(tmp):
    """The command makes the package and its zip, which unzips into the package's folder, and stops rather than
    write over either, or than take a file that git does not keep, or than write into LeanBrowse's folder."""
    out = os.path.join(tmp, 'out')
    name = 'LeanBrowse-v' + release.docs_html.citation()['version']
    folder, archive = os.path.join(out, name), os.path.join(out, name + '.zip')
    stray = 'js/app/details.js.orig'
    with git_says(untracked=[stray]):                                      # as if an editor left that
        not_kept = refusal(release.main, [out])
    check(stray in not_kept and not os.path.exists(folder),
          'tools/release.py takes only files that git keeps, and refuses one it does not (%s)' % not_kept[-70:])
    inside = os.path.join(ROOT, 'out-of-a-check')
    check('inside LeanBrowse' in refusal(release.main, [inside]) and not os.path.exists(inside),
          'tools/release.py puts nothing inside LeanBrowse’s folder, where the next package would take it in')

    theirs = {name + '.part/notes.txt': 'not the package’s\n', name + '.zip.part': 'not the zip’s\n'}
    write_tree(out, theirs)
    with git_says():
        said = refusal(release.main, [out])
    held = sorted(name + '/' + os.path.relpath(os.path.join(parent, file), folder).replace(os.sep, '/')
                  for parent, _, files in os.walk(folder) for file in files)
    zipped = sorted(zipfile.ZipFile(archive).namelist()) if os.path.exists(archive) else []
    check(not said and held and zipped == held,
          'python3 tools/release.py OUT makes OUT/%s/ and OUT/%s.zip, which holds the same %d files%s'
          % (name, name, len(held), ' (%s)' % said if said else ''))
    lost = [path for path, text in theirs.items()
            if not os.path.exists(os.path.join(out, path)) or read_text(out, path) != text]
    left = sorted(set(os.listdir(out)) - {name, name + '.zip', name + '.part', name + '.zip.part'})
    check(not lost and not left, 'tools/release.py leaves the files of OUT that are not its own, also one named as a '
                                 'half-made package, and none of its own but the two%s'
          % (': lost %s, left %s' % (lost, left) if lost or left else ''))
    again = refusal(release.main, [out])
    shutil.rmtree(folder)
    once_more = refusal(release.main, [out])
    check('exists already' in again and archive in once_more and not os.path.exists(folder),
          'tools/release.py writes over neither the package nor its zip (%s)' % once_more[-60:])


def only_what_is_committed(tmp):
    """A file that git keeps but that has changed or gone since the last commit is refused, as one that git does not
    keep is: a release is made from a commit. Tried in a git folder of its own, whatever LeanBrowse's folder holds now."""
    repo = os.path.join(tmp, 'committed')
    write_tree(repo, {'kept.txt': 'one\n', 'edited.txt': 'one\n', 'gone.txt': 'one\n', 'moved.txt': 'two\n'})

    def git(*arguments):
        return subprocess.run(['git', '-C', repo, '-c', 'user.name=check', '-c', 'user.email=check@example.invalid',
                               '-c', 'commit.gpgsign=false'] + list(arguments), capture_output=True).returncode
    made = [git('init', '-q'), git('config', 'diff.renames', 'true'), git('add', '-f', '.'),
            git('commit', '-q', '-m', 'one')]
    write_tree(repo, {'edited.txt': 'two\n', 'new.txt': 'new\n'})
    os.remove(os.path.join(repo, 'gone.txt'))
    moved = git('mv', 'moved.txt', 'elsewhere.txt')                   # gone too, though git calls it a renaming
    names = ['kept.txt', 'edited.txt', 'new.txt']
    out, sources = os.path.join(tmp, 'out-changed'), os.path.join(tmp, 'sources-changed')
    with git_says(changed=['index.html']):
        said = refusal(release.main, [out])
        said_of_sources = refusal(release.main, ['--sources', sources])
    check(made + [moved] == [0] * 5 and release.changed(names, repo) == ['edited.txt', 'gone.txt', 'moved.txt']
          and release.untracked(names, repo) == ['new.txt'] and 'index.html' in said and 'index.html' in said_of_sources
          and not os.path.exists(out) and not os.path.exists(sources),
          'tools/release.py, also with --sources, takes only what was last committed: it refuses a file that git keeps '
          'but that has changed or gone since, as well as one that git does not keep, and leaves nothing behind (%s)' % said[:70])


def sources_of_the_repository(folder, tmp):
    """--sources puts into a new folder the files of the public repository: the package's, but with no docs.html and
    the page's links to the Markdown as in LeanBrowse's folder, and what makes the package, the website's files,
    checks.yml, the form for reporting a problem and .gitignore. It refuses a folder that is not empty."""
    def files(top):
        return sorted(os.path.relpath(os.path.join(parent, name), top).replace(os.sep, '/')
                      for parent, _, names in os.walk(top) for name in names)

    def text(top, name):
        with open(os.path.join(top, *name.split('/')), 'rb') as f:
            return f.read()
    out = os.path.join(tmp, 'sources')
    with git_says():
        said = refusal(release.main, ['--sources', out])
        again = refusal(release.main, ['--sources', out])
    held = files(out) if os.path.isdir(out) else []
    wanted = sorted((set(files(folder)) - {release.DOCS}) | set(release.MAKERS) | set(release.REPOSITORY_ONLY))
    page = [name for name in held if name == 'index.html' or name.startswith('js/')]
    check(not said and held == wanted and 'not empty' in again and page
          and all(text(out, name) == text(ROOT, name) for name in page),
          'python3 tools/release.py --sources OUT puts the %d files of the public repository into OUT: the '
          'package’s with the page’s links to the Markdown and no docs.html, what makes the package, the website’s '
          'files, checks.yml, the form for problems and .gitignore%s' % (len(held), ' (%s)' % said if said else ''))


def published_map(folder, tmp):
    """“Publish a map” from the package, with its own tools/website.py on a built project: the site leaves docs.html
    out, and each of its links to the documents, on LeanBrowse's own website, names a part of that docs.html."""
    out = os.path.join(tmp, 'map')
    # -B: no bytecode (tools/__pycache__) written into the package, whose files the checks after this one compare
    command = [sys.executable, '-B', os.path.join(folder, 'tools', 'website.py'), out,
               os.path.join(folder, 'tools', 'fixtures', 'compiled')]
    run = subprocess.run(command, capture_output=True, text=True, timeout=120)
    with open(os.path.join(folder, release.DOCS), encoding='utf-8') as f:
        ids = set(re.findall(r'\bid="([^"]+)"', f.read()))
    links, near = [], []
    for parent, _, names in os.walk(out):
        for name in names:
            if name == 'index.html' or name.endswith('.js') and os.path.basename(parent) in ('js', 'app'):
                with open(os.path.join(parent, name), encoding='utf-8') as f:
                    text = f.read()
                links += re.findall(r'https://[^"\'#]+/docs\.html#([\w/-]+)', text)
                near += re.findall(r'["\']docs\.html#[\w/-]+', text)
    missing = sorted(set(link for link in links if link not in ids))
    check(run.returncode == 0 and links and not near and not missing
          and not os.path.exists(os.path.join(out, release.DOCS)),
          '“Publish a map” from the download (its tools/website.py) leaves docs.html out, and each of its %d links to '
          'the documents on LeanBrowse’s website names a part of docs.html%s'
          % (len(links), ' (%s)' % (near or missing[:3] or (run.stderr or run.stdout)[-150:])
             if run.returncode or near or missing else ''))


def opened(browser, folder, name):
    """A page of the package opened from disk: (page, script errors, requests outside the package, requests that
    failed). WebKit refuses the maths fonts of a page opened from disk, which is allowed for and nothing else."""
    page = new_page(browser)
    errors, outside, failed = watch(page), [], []
    base = pathlib.Path(folder).as_uri() + '/'
    page.on('request', lambda request: request.url.startswith((base, 'data:')) or outside.append(request.url))

    def on_failure(request):
        address = request.url[len(base):] if request.url.startswith(base) else request.url
        is_font = browser.browser_type.name == 'webkit' and re.fullmatch(r'vendor/katex/fonts/[\w-]+\.woff2?',
                                                                         address)
        if not is_font and address not in release.MADE_LATER:
            failed.append(address)
    page.on('requestfailed', on_failure)
    page.goto(base + name)
    return page, errors, outside, failed


def page_links(browser, folder, tmp):
    """The links to the documents that the page in the package shows: {address: where it was shown}. The start panel
    has two, Getting started and More about arrows; the page shown when nothing opens, one; and a project that is
    refused gets one, to the part of Getting started that says how to prepare it."""
    page, errors, outside, failed = opened(browser, folder, 'index.html')
    wait_until(page, 'isReady')
    shown = page.evaluate('''() => [...document.querySelectorAll('a[href]')].map(a => [a.getAttribute('href'),
        a.closest('.welcome') ? 'the start panel'
          : a.closest('#empty') ? 'the page when nothing opens' : 'the page'])''')
    refused = os.path.join(tmp, 'verso')
    write_tree(refused, VERSO_SAMPLE)
    choose_folder(page, refused)
    try:
        page.wait_for_selector('#toast:not([hidden]) a[href]', timeout=20000)
        shown.append([page.get_attribute('#toast a', 'href'), 'the message that a project was refused'])
    except Exception:                                # no link: the check below says so
        pass
    links = {href: where for href, where in shown if TO_A_DOCUMENT.search(href)}
    in_panel = [href for href, where in shown if where == 'the start panel' and TO_A_DOCUMENT.search(href)]
    wrong = sorted(href for href in links if not href.startswith(release.DOCS + '#'))
    check(len(in_panel) >= 2 and len(links) >= 3 and not wrong,
          'opened from disk, the download’s page links to the documents in docs.html: %d links, %d in the start '
          'panel, the message of a refused project among them%s'
          % (len(links), len(in_panel), ' (not: %s)' % ', '.join(wrong) if wrong else ''))
    check(not outside and not failed,
          'the download’s page asks for nothing outside its folder, and finds all it asks for there%s'
          % (': %s' % (outside + failed)[:3] if outside or failed else ''))
    no_errors(errors)
    page.close()
    return {href: where for href, where in links.items() if href not in wrong}


def document_shown(browser, folder, link, where):
    """Follow a link of the page to docs.html: the document it names is shown, alone, with its title, at the heading
    it names, from the package alone, with the maths of all of them typeset."""
    page, errors, outside, failed = opened(browser, folder, link)
    key, _, heading = link.partition('#')[2].partition('/')
    with open(os.path.join(folder, 'docs', 'README.md' if key == 'overview' else key + '.md'), encoding='utf-8') as f:
        title = re.match(r'# (.+)', f.read()).group(1)
    seen = page.evaluate('''target => {
        const shown = [...document.querySelectorAll('article.doc')].filter(article => !article.hidden);
        const there = document.getElementById(target);
        return { shown: shown.map(article => article.id), title: document.title,
                 inside: !!there && shown.length === 1 && shown[0].contains(there),
                 raw: [...document.querySelectorAll('.doc .math')].filter(e => !e.querySelector('.katex')).length };
    }''', key + ('/' + heading if heading else ''))
    right = (seen['shown'] == [key] and seen['inside'] and seen['title'].startswith(title + ' · ')
             and not seen['raw'])
    check(right and not outside and not failed,
          'the link to %s in %s opens the download’s docs.html at that document, alone, titled “%s”, at its '
          'heading, its maths typeset, and nothing outside the package is asked for%s'
          % (link, where, title, '' if right and not outside and not failed else ' (%s)' % [seen, outside, failed]))
    no_errors(errors)
    page.close()


AGENT = 'for-your-agent'                               # the document written for an AI agent


def agent_page_in_docs(browser, folder):
    """For your agent, written for an AI agent, is a document of the download's docs.html like the others: shown
    alone at its address, with the headings of its Markdown, and its entry in the list with them. The other
    documents' links to it lead there, and a click on one shows it; its own links lead to a part of docs.html or to a
    file of the package. Its Markdown stays in the package too, as docs/*.md all do."""
    with open(os.path.join(folder, 'docs', AGENT + '.md'), encoding='utf-8') as f:
        markdown = re.sub(r'^```.*?^```', '', f.read(), flags=re.S | re.M)              # without code blocks
    page, errors, outside, failed = opened(browser, folder, release.DOCS + '#' + AGENT)
    seen = page.evaluate('''key => {
        const article = document.getElementById(key);
        const entry = document.querySelector(`.doc-list li[data-doc="${key}"]`);
        const links = [...document.querySelectorAll('article.doc a[href]')];
        return {
          shown: [...document.querySelectorAll('article.doc')].filter(article => !article.hidden)
            .map(article => article.id),
          title: document.title,
          entry: entry ? entry.firstElementChild.textContent : null,
          headings: article ? [...article.querySelectorAll('h2')].map(h => [h.id, h.textContent]) : [],
          parts: entry ? [...entry.querySelectorAll(':scope ul a')].map(a => a.getAttribute('href').slice(1)) : [],
          to: links.filter(a => a.closest('article.doc').id !== key && a.getAttribute('href').includes(key))
            .map(a => a.getAttribute('href')),
          own: links.filter(a => a.closest('article.doc').id === key).map(a => a.getAttribute('href')),
        };
    }''', AGENT)
    headings = [heading.strip() for heading in re.findall(r'^## (.+)$', markdown, re.M)]
    beside = [href for href in seen['own'] if not re.match(r'#|[a-z]+:', href)]
    within = [href[1:] for href in seen['own'] if href.startswith('#')]
    broken = ([href for href in beside if not os.path.exists(os.path.join(folder, *href.split('#')[0].split('/')))]
              + [part for part in within if not page.evaluate('id => !!document.getElementById(id)', part)])
    is_right = (seen['shown'] == [AGENT] and seen['entry'] and seen['title'].startswith(seen['entry'] + ' · ')
                and [text for _, text in seen['headings']] == headings and headings
                and seen['parts'] == [key for key, _ in seen['headings']]
                and len(seen['to']) >= 2 and all(href.startswith('#' + AGENT) for href in seen['to'])
                and seen['own'] and not broken)
    page.goto(pathlib.Path(folder, release.DOCS).as_uri() + '#getting-started')
    link = page.query_selector('#getting-started a[href^="#%s"]' % AGENT)
    if link:                                            # none: the check below says so
        link.click()
        page.wait_for_timeout(300)
    clicked = page.evaluate("[...document.querySelectorAll('article.doc')].filter(a => !a.hidden).map(a => a.id)")
    kept = os.path.isfile(os.path.join(folder, 'docs', AGENT + '.md'))
    check(is_right and clicked == [AGENT] and kept and not outside and not failed,
          'the download’s docs.html shows %s.md as a document, alone at #%s, titled “%s”, with its %d headings, '
          'and its entry in the list with them; the other documents’ %d links to it lead there, and one from Getting '
          'started opens it; its %d links lead to parts of docs.html or to files of the package; and its Markdown '
          'stays in the package' % (AGENT, AGENT, seen['entry'], len(headings), len(seen['to']), len(seen['own']))
          + ('' if is_right and clicked == [AGENT] and kept and not outside and not failed
             else ': %s' % [seen, headings, broken, clicked, kept, outside, failed]))
    no_errors(errors)
    page.close()


def logo_in_docs(browser, folder):
    """The logo in the bar of the download's docs.html, opened from disk, is a link to the LeanBrowse website, at the
    address that CITATION.cff gives as url, in a new tab, with a name for screen readers and a tooltip; the name beside
    it still leads to LeanBrowse's page beside docs.html. Keyboard focus shows on the logo, and a click opens the
    website in a new tab, which knows neither docs.html nor its address, while docs.html stays where it was."""
    about = release.docs_html.citation()
    address, label = about.get('url', '(CITATION.cff gives no url)'), about['title'] + ' website'
    page, errors, outside, failed = opened(browser, folder, release.DOCS)
    links = logo_links(page)
    name = page.evaluate('''() => { const name = document.querySelector('.site-head .brand a:last-child');
                                    return name && !name.querySelector('.logo') && name.getAttribute('href'); }''')
    focus = focus_shows(page, '.site-head .brand a:last-child', '.site-head .brand a:first-child')
    clicked = opens_in_new_tab(page, '.site-head .brand a:first-child')
    is_right = len(links) == 1 and is_logo_link(links[0], address, label) and name == 'index.html'
    check(is_right, 'the logo in the bar of the download’s docs.html is a link to %s, the url of CITATION.cff, in a '
                    'new tab, with rel noopener noreferrer, named “%s” for screen readers and in its tooltip; the '
                    'name beside it leads to LeanBrowse’s page beside it' % (address, label)
          + ('' if is_right else ': %s %s' % (links, name)))
    is_right = focus[0] and clicked == [address, False, [None], True]
    check(is_right and not outside and not failed,
          'keyboard focus shows on that logo, and clicking it opens the LeanBrowse website in a new tab, which knows '
          'neither docs.html nor its address (no opener, no Referer), while docs.html stays where it was and asks '
          'for nothing outside the package' + ('' if is_right and not outside and not failed
                                                else ': %s' % [focus[1], clicked, outside, failed]))
    no_errors(errors)
    page.close()


def icons_in_download(browser, folder):
    """The download's index.html and docs.html declare LeanBrowse's icon for the browser's tab, and each icon, a file
    of the package, loads and decodes under the page's own policy: opened from disk, and through the download's own
    tools/serve.py, which serves docs.html beside index.html."""
    with serving(os.path.join(folder, 'examples', 'first-project'), home=folder) as (served, _, _):
        for name, address in (('index.html', served), (release.DOCS, served.split('?')[0] + release.DOCS)):
            for how, url in (('opened from disk', pathlib.Path(folder, name).as_uri()),
                             ('through its tools/serve.py', address)):
                is_right, seen = has_tab_icons(tab_icons(browser, url))
                check(is_right, 'the download’s %s, %s, declares LeanBrowse’s icon for the tab, and each of its '
                                'files loads and decodes under the page’s own policy%s' % (name, how, seen))


SEARCHED = 'PUBLISH map'                               # two words, in any case, that the heading "Publish a map" holds
FOUND = 'user-guide/publish-a-map'


def search_in_docs(browser, folder):
    """docs.html's search, in the download opened from disk. "/" focuses the box. Two words, in any case, find the
    section whose heading holds both, first. ↓ and Enter open it at its heading, with the words marked there, and put
    the words into the address. Esc clears the box, the list, the marks and the address. docs.html?q= opens with the
    search filled in. A search that finds nothing says so, as text. Nothing outside the package is asked for, and
    docs.html runs no script but its own files."""
    with open(os.path.join(folder, release.DOCS), encoding='utf-8') as f:
        text = f.read()
    policy = re.search(r'http-equiv="Content-Security-Policy" content="([^"]*)"', text)
    scripts = re.findall(r'<script\b[^>]*>', text)
    check(policy and "script-src 'self';" in policy.group(1) and scripts and all(' src="' in s for s in scripts),
          'the download’s docs.html keeps its policy, script-src \'self\', and runs only script files of its own')

    page, errors, outside, failed = opened(browser, folder, release.DOCS)
    state = '''() => {
        const box = document.getElementById('doc-search'), list = document.getElementById('doc-results');
        const none = document.getElementById('doc-search-none');
        return { focused: document.activeElement === box, value: box && box.value,
                 open: !!list && !list.hidden, options: list ? list.querySelectorAll('[role="option"]').length : 0,
                 active: box && box.getAttribute('aria-activedescendant'),
                 first: (document.querySelector('#doc-result-0 .doc-result-title') || {}).textContent,
                 hash: decodeURIComponent(location.hash.slice(1)), query: location.search,
                 marks: [...document.querySelectorAll('mark.doc-hit')].filter(m => !m.closest('#doc-results'))
                        .map(m => m.textContent.toLowerCase()),
                 none: none && !none.hidden ? none.textContent : null,
                 noneMarkup: none ? none.querySelectorAll('*:not(mark)').length : -1 };
    }'''
    seen = {}
    try:
        page.wait_for_selector('.doc-search:not([hidden])', timeout=5000)
        page.keyboard.press('/')
        seen['slash'] = page.evaluate(state)
        page.keyboard.type(SEARCHED)
        page.wait_for_selector('#doc-results [role="option"]', timeout=5000)
        seen['typed'] = page.evaluate(state)
        page.keyboard.press('ArrowDown')
        seen['down'] = page.evaluate(state)
        page.keyboard.press('Enter')
        page.wait_for_function('location.hash.length > 1', timeout=5000)
        seen['opened'] = page.evaluate(state)
        seen['in_view'] = page.evaluate('''id => { const h = document.getElementById(id);
            const box = h && h.getBoundingClientRect(); const article = h && h.closest('article.doc');
            return !!box && box.top >= 0 && box.top < innerHeight && !!article && !article.hidden &&
                   [...article.querySelectorAll('mark.doc-hit')].length > 0; }''', FOUND)
        page.click('#doc-search')
        page.keyboard.press('Escape')
        seen['escaped'] = page.evaluate(state)
    except Exception as e:                              # no search, or one that does not answer: the check says so
        seen['error'] = str(e).splitlines()[0]
    words = SEARCHED.lower().split()
    slash, typed, down, opened_, escaped = (seen.get(k) or {} for k in ('slash', 'typed', 'down', 'opened', 'escaped'))
    right = (slash.get('focused') and slash.get('value') == ''
             and typed.get('open') and (typed.get('first') or '').endswith('Publish a map')
             and down.get('active') == 'doc-result-0'
             and opened_.get('hash') == FOUND and 'q=' in (opened_.get('query') or '') and seen.get('in_view')
             and opened_.get('marks') and all(mark in words for mark in opened_['marks'])
             and escaped.get('value') == '' and not escaped.get('open') and not escaped.get('marks')
             and escaped.get('query') == '')
    check(right and not outside and not failed,
          'docs.html’s search, from disk: “/” focuses it; “%s” finds “Publish a map” first; ↓ and Enter open it at '
          'its heading with the words marked; Esc clears the box, the list, the marks and the address%s'
          % (SEARCHED, '' if right and not outside and not failed else ' (%s)' % [seen, outside, failed]))
    no_errors(errors)
    page.close()

    page, errors, outside, failed = opened(browser, folder, release.DOCS + '?q=' + SEARCHED.replace(' ', '%20'))
    seen = {}
    try:
        page.wait_for_selector('#doc-results [role="option"]', timeout=5000)
        seen['filled'] = page.evaluate(state)
        page.fill('#doc-search', '<img src=x onerror=alert(1)> zqxjv')
        page.wait_for_selector('#doc-search-none:not([hidden])', timeout=5000)
        seen['nothing'] = page.evaluate(state)
    except Exception as e:
        seen['error'] = str(e).splitlines()[0]
    filled, nothing = seen.get('filled') or {}, seen.get('nothing') or {}
    right = (filled.get('value') == SEARCHED and filled.get('open') and filled.get('options', 0) > 0
             and 'No section matches' in (nothing.get('none') or '') and '<img src=x' in (nothing.get('none') or '')
             and nothing.get('noneMarkup') == 0 and not nothing.get('options'))
    check(right and not outside and not failed,
          'docs.html?q=%s opens with the search filled in and its results listed; a search that finds nothing says '
          '“No section matches …”, and shows the search as text%s'
          % (SEARCHED.replace(' ', '%20'), '' if right and not outside and not failed
             else ' (%s)' % [seen, outside, failed]))
    no_errors(errors)
    page.close()


def search_keeps_its_state(browser, folder):
    """docs.html's search keeps the page, the address and the list in step, in every browser, from disk. After Back,
    the document shown is the one the address names, also after typing and after opening a result, which is one
    step of history. A search in the address with no section to show leaves no list open. Tab leaves the box for
    the page, not for the list. A closed list leaves no chosen result behind. After fast typing, the address holds
    what the box holds (Safari limits how often a page may rewrite its address)."""
    state = '''() => ({ shown: [...document.querySelectorAll('article.doc')].filter(a => !a.hidden).map(a => a.id).join(),
                       hash: decodeURIComponent(location.hash.slice(1)).split('/')[0],
                       open: !document.getElementById('doc-results').hidden,
                       focus: document.activeElement ? document.activeElement.id : '',
                       active: document.getElementById('doc-search').getAttribute('aria-activedescendant'),
                       box: document.getElementById('doc-search').value,
                       query: new URLSearchParams(location.search).get('q') })'''
    seen = {}

    def page_at(address):
        page, errors, _, _ = opened(browser, folder, address)
        page.wait_for_selector('.doc-search:not([hidden])', timeout=5000)
        return page, errors

    def back(page):
        page.evaluate('history.back()')
        page.wait_for_timeout(500)
        return page.evaluate(state)
    try:
        page, errors = page_at(release.DOCS + '#getting-started')
        page.click('.doc-list a[href="#reference"]')
        page.keyboard.press('/')
        page.keyboard.type('ma')
        page.wait_for_timeout(300)
        page.mouse.click(5, 400)
        seen['back after typing'] = back(page)
        page.click('.doc-list a[href="#reference"]')
        page.keyboard.press('/')
        page.keyboard.type(SEARCHED)
        page.wait_for_selector('#doc-results [role="option"]', timeout=5000)
        page.keyboard.press('ArrowDown')
        page.keyboard.press('ArrowDown')
        page.keyboard.press('Enter')
        page.wait_for_timeout(300)
        seen['after opening'] = page.evaluate(state)
        page.click('#doc-search')
        page.keyboard.press('Escape')
        seen['after Esc'] = page.evaluate(state)
        page.keyboard.type('map')
        page.wait_for_selector('#doc-results [role="option"]', timeout=5000)
        page.keyboard.press('ArrowDown')
        seen['reopened'] = page.evaluate(state)
        page.keyboard.press('Tab')
        seen['tab'] = page.evaluate(state)
        page.click('#doc-search')
        page.keyboard.press('Escape')
        page.click('.doc-list a[href="#reference"]')
        page.click('#doc-search')
        page.keyboard.type(SEARCHED)
        page.wait_for_selector('#doc-results [role="option"]', timeout=5000)
        page.keyboard.press('ArrowDown')
        page.keyboard.press('Enter')
        page.wait_for_timeout(300)
        seen['back after opening'] = back(page)
        page.click('#doc-search')
        page.keyboard.press('Escape')
        for _ in range(5):
            page.keyboard.type(SEARCHED)
            for _ in range(len(SEARCHED)):
                page.keyboard.press('Backspace')
        page.keyboard.type('settings')
        page.wait_for_timeout(1500)
        seen['fast typing'] = page.evaluate(state)
        no_errors(errors)
        page.close()

        page, errors = page_at(release.DOCS + '?q=' + SEARCHED.replace(' ', '%20') + '#nonexistent')
        page.mouse.click(5, 400)
        page.keyboard.press('Escape')
        page.wait_for_timeout(200)
        seen['no such section'] = page.evaluate(state)
        no_errors(errors)
        page.close()
    except Exception as e:                              # no search, or one that does not answer: the check says so
        seen['error'] = str(e).splitlines()[0]
    a, o, e, r, t, b, f, n = (seen.get(k) or {} for k in ('back after typing', 'after opening', 'after Esc',
                                                           'reopened', 'tab', 'back after opening', 'fast typing',
                                                           'no such section'))
    found = {
        'Back after typing': a.get('shown') == 'getting-started' == a.get('hash'),
        'Back after opening a result': b.get('shown') == 'reference' == b.get('hash'),
        'no list left open': n.get('open') is False,
        'Tab': bool(t) and t.get('focus') != 'doc-results',
        'no chosen result once closed': (bool(o) and not o.get('active') and not e.get('active')
                                         and r.get('active') == 'doc-result-0'),
        'address after fast typing': f.get('box') == 'settings' and f.get('query') == 'settings',
    }
    wrong = [name for name, ok in found.items() if not ok]
    check(not wrong,
          'docs.html’s search keeps the page, the address and the list in step: after Back the document shown is '
          'the one the address names, after typing and after opening a result; a search in the address with no '
          'section leaves no list open; Tab does not land on the list; a closed list keeps no chosen result; after '
          'fast typing the address holds the box’s words%s' % ('' if not wrong else ' (wrong: %s; %s)'
                                                             % (', '.join(wrong), str(seen)[:1200])))
