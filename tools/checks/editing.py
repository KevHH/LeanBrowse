"""Checks tools/serve.py: what it serves, what it refuses, what it writes, and editing a project through the page.

Most of it happens on a temporary copy of examples/first-project with a few awkward files added; the checks of a
download's docs.html use a made-up download and one that tools/release.py packages, and some read LeanBrowse's own
folder.
"""
import codecs
import contextlib
import http.client
import json
import os
import shutil
import socket
import stat
import sys
import tempfile
import threading
from unittest import mock

import cache
from checks.common import (DOCS_POLICY, EXAMPLE, POLICY_OF, TOOLS, VERSO_SAMPLE, ask, cancel_opening, check, new_page,
                           no_errors, open_folder, read_text, run_tool, serving, sooner, wait_until, watch,
                           write_tree)

# one tag for two results, and a tagged library declaration
SHARED_LEAN = '''import Architect
def sa : Nat := 1
def sb : Nat := 2
attribute [blueprint (statement := /-- Old shared. -/)] sa sb
attribute [blueprint "ext:succ" (statement := /-- From a library. -/)] Nat.succ
'''
# a file with a byte-order mark and Windows line ends
CRLF_LEAN = (codecs.BOM_UTF8 + b'import Architect\r\n@[blueprint "crlf" (statement := /-- Old. -/)]\r\n'
             b'theorem crlf : True := trivial\r\n')
# a file that mixes Windows and other line ends
MIXED_LEAN = (b'import Architect\r\n\r\n@[blueprint "mixed" (statement := /-- Old. -/)]\n'
              b'theorem mixed : True := trivial\n\n-- a\r\n-- b\n')

# a statement in quotes, on one line, with a line break and a quote written as escapes
QUOTED_LEAN = r'''import Architect
@[blueprint "lem:quoted" (statement := "One.\nIt\'s two.")]
theorem quoted : True := trivial
'''


def make_project(tmp):
    project = os.path.join(tmp, 'first-project')
    shutil.copytree(EXAMPLE, project)
    write_tree(project, {
        'notes.txt': 'not Lean\n',
        'Example/Shared.lean': SHARED_LEAN,
        'Example/Swapped.lean': 'def swapped : Nat := 1\n',
        'Example/Plain.lean': 'def plain : Nat := 1\n',
        'Example/Quoted.lean': QUOTED_LEAN,
        'Example/Odd.lean': 'def odd : Nat := 1\n',
        'Example/Second.lean': 'def second : Nat := 1\n',
        'Locked/Locked.lean': 'def locked : Nat := 1\n',
    })
    for name, content in {'Crlf': CRLF_LEAN, 'Mixed': MIXED_LEAN, 'Latin1': b'-- caf\xe9\n'}.items():
        with open(os.path.join(project, 'Example', name + '.lean'), 'wb') as f:
            f.write(content)
    write_tree(tmp, {'Outside.lean': '@[blueprint]\ntheorem outside : True := trivial\n'})
    os.symlink(os.path.join(tmp, 'Outside.lean'), os.path.join(project, 'Example', 'Link.lean'))
    os.symlink('Plain.lean', os.path.join(project, 'Example', 'Inside.lean'))
    return project


class Client:
    """Sends requests to a running serve.py, with its token unless told otherwise."""
    def __init__(self, port, token, timeout=20):
        self.port = port
        self.token = token
        self.timeout = timeout

    def request(self, method, path, body=None, token=None, **headers):
        """The answer: (status, its JSON, or its bytes when it is something else). (None, b'') when none comes."""
        headers['X-LeanBrowse-Token'] = self.token if token is None else token
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=self.timeout)
        connection.request(method, path, body, headers)
        try:
            response = connection.getresponse()
        except (ConnectionError, socket.timeout):    # socket.timeout: Python 3.9 has no TimeoutError here
            return None, b''
        data = response.read()
        connection.close()
        try:
            return response.status, json.loads(data)
        except ValueError:
            return response.status, data

    def edit(self, *edits):
        """Ask for edits, each given as (path, expected, text)."""
        as_sent = [dict(zip(('path', 'expected', 'text'), edit)) for edit in edits]
        return self.request('POST', '/api/edits', json.dumps({'edits': as_sent}))


def editing_checks(browser):
    print('editing through tools/serve.py · a copy of examples/first-project')
    with tempfile.TemporaryDirectory() as tmp:
        project = make_project(tmp)
        with serving(project, '--allow-edit') as (_, port, token):
            client = Client(port, token)
            texts = reading_rules(client)
            own_files(project, tmp)
            own_files_exactly(project, tmp)
            docs_page_of_a_download(browser, project, tmp)
            bad_requests(client, texts)
            writing_rules(client, texts, project)
            refused_edits(client, texts, project, tmp)
            odd_files(client, texts, project)
            written_edit(client, texts, project)
            edit_through_link(client, texts, project)
            failed_write(client, texts, project)
        saved_while_applying(tmp)
        with serving(project) as (_, port, token):
            text = texts['Example/MyNat.lean']
            before = read_text(project, 'Example', 'MyNat.lean')
            status = Client(port, token).edit(('Example/MyNat.lean', text, text + '-- more\n'))[0]
            check(status == 403 and read_text(project, 'Example', 'MyNat.lean') == before,
                  'without --allow-edit, serve.py refuses an edit, and the file stays as it was')
        verso_is_refused(tmp)
        lake_is_not_edited(tmp)
        too_large_is_answered(tmp)
        unreadable_is_answered(tmp)
        stalled_connections()
        many_requests_at_once(project)
        only_this_computer(project)
        with serving(project, '--allow-edit') as (address, _, _):
            token_leaves_address(browser, address)
            reload_keeps_address(browser, address)
            edit_through_page(browser, address, project)
        several_folders(browser, tmp)
        live_reading(browser, tmp)
        edits_and_reading_again(browser, tmp)
        typed_text_is_not_lost(browser, tmp)
        edits_of_unnamed_instances(browser, tmp)
        unchanged_fields_stay(browser, tmp)
        failed_apply_stays_said(browser, tmp)
        place_is_kept(browser, tmp)
        many_results(browser, tmp)
        last_chosen_wins(browser, tmp)
        when_it_cannot_follow(browser, tmp)


def reading_rules(client):
    """Who is given the project's files, and which. Returns them: {path: text}."""
    status, project = client.request('GET', '/api/project')
    texts = {f['path']: f['text'] for f in project['files']} if status == 200 else {}
    check(status == 200 and project['editable']
          and 'Example/MyNat.lean' in texts and 'Example/Link.lean' not in texts
          and texts.get('Example/Inside.lean') == texts['Example/Plain.lean'],
          'serve.py hands out the project to a request carrying its token: '
          'a file linked inside the project too, but not one reached through a link leading out of it')
    check(client.request('GET', '/api/project', token='')[0] == 403,
          'without the token the project is refused')
    check(client.request('GET', '/api/project', Host='rebound.example:%d' % client.port)[0] == 403,
          'a request that names another host is refused (DNS rebinding)')
    check(client.request('GET', '/api/project', Origin='http://elsewhere.example')[0] == 403,
          'a request from another site is refused')
    return texts


def own_files(project, tmp):
    """What a small copy of LeanBrowse, with a cached copy in its data/, serves to anyone."""
    home = os.path.join(tmp, 'LeanBrowse')
    write_tree(home, {'js/app.js': 'app', 'data/index.js': 'private', 'data/copy.js': 'private'})
    os.mkdir(os.path.join(home, 'tools'))
    for name in ('serve.py', 'cache.py'):
        shutil.copy(os.path.join(TOOLS, name), os.path.join(home, 'tools'))
    with serving(project, home=home) as (_, port, _):
        paths = ('/js/app.js', '/data/index.js', '/data/copy.js', '/js/../data/copy.js', '/js/%2e%2e/data/copy.js')
        app, *private = [Client(port, '').request('GET', path)[1] for path in paths]
    check(app == b'app' and b'private' not in private,
          "LeanBrowse's own files are served, but never your cached copies in data/")


def own_files_exactly(project, tmp):
    """Only the listed files and folders are served: no other HTML (such as the author's docs/codebase.html), no
    file whose name merely starts like a listed one, and nothing a link inside a listed folder leads to."""
    home = os.path.join(tmp, 'LeanBrowse-exact')
    write_tree(home, {'index.html': 'page', 'index.html.bak': 'old', 'docs/codebase.html': 'author only',
                      'docs/getting-started.md': 'steps', 'data/copy.js': 'private', 'js/page.html': 'not for all'})
    os.symlink(os.path.join(home, 'data'), os.path.join(home, 'docs', 'data'))
    os.mkdir(os.path.join(home, 'tools'))
    for name in ('serve.py', 'cache.py'):
        shutil.copy(os.path.join(TOOLS, name), os.path.join(home, 'tools'))
    with serving(project, home=home) as (_, port, _):
        paths = ('/', '/docs/getting-started.md', '/docs/codebase.html', '/index.html.bak', '/docs/data/copy.js',
                 '/js%5C..%5Cdata%5Ccopy.js', '/docs.html', '/js/Page.HTML')
        answers = [Client(port, '').request('GET', path) for path in paths]
    check([status for status, _ in answers] == [200, 200, 404, 404, 404, 404, 404, 404] and answers[0][1] == b'page',
          'serve.py serves index.html and the documents, but no other HTML page, no file named like a listed one, '
          'nothing a link in docs/ leads to, no path with a backslash, and no docs.html where there is none')


def docs_page_of_a_download(browser, project, tmp):
    """In a release's download the page's links lead to docs.html beside index.html (tools/release.py): serve.py
    serves it, and what it needs, its pictures with their types, under the same headers as the page. Still no other
    HTML page, nothing of tools/ or research/, and never a project's own docs.html, whose files reach the page only
    as JSON. In a folder made like LeanBrowse's, with no docs.html, own_files_exactly() gets a 404 for it."""
    home = os.path.join(tmp, 'LeanBrowse-download')
    write_tree(home, {'index.html': 'page', 'docs.html': 'documents', 'css/docs.css': 'style', 'js/docs.js': 'script',
                      'docs/images/a.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>', 'docs/codebase.html': 'author',
                      'docs/for-your-agent.md': 'steps', 'docs.html.bak': 'old', 'other.html': 'other',
                      'research/notes.html': 'private'})
    with open(os.path.join(home, 'docs', 'images', 'a.png'), 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
    os.mkdir(os.path.join(home, 'tools'))
    for name in ('serve.py', 'cache.py'):
        shutil.copy(os.path.join(TOOLS, name), os.path.join(home, 'tools'))
    write_tree(project, {'docs.html': '<p>the project’s own</p>'})      # untrusted: never served as a file
    paths = ['/docs.html', '/css/docs.css', '/js/docs.js', '/docs/images/a.png', '/docs/images/a.svg',
             '/docs/for-your-agent.md', '/docs/codebase.html', '/docs.html.bak', '/other.html', '/research/notes.html',
             '/tools/serve.py']
    answers, headers = [], None
    try:
        with serving(project, home=home) as (_, port, _):
            for path in paths:
                connection = http.client.HTTPConnection('127.0.0.1', port, timeout=20)
                connection.request('GET', path)
                response = connection.getresponse()
                body = response.read()
                answers.append((response.status, (response.getheader('Content-Type') or '').split(';')[0]))
                if path == '/docs.html':
                    headers = (body, response.getheader('Content-Security-Policy'))
                connection.close()
    finally:
        os.remove(os.path.join(project, 'docs.html'))
    expected = [(200, 'text/html'), (200, 'text/css'), (200, 'text/javascript'), (200, 'image/png'),
                (200, 'image/svg+xml'), (200, 'text/plain')] + [(404, 'text/plain')] * 5
    check(answers == expected and headers == (b'documents', "frame-ancestors 'none'"),
          'in a download, serve.py serves its own docs.html beside index.html, never the project’s, under the same '
          'policy header; its stylesheet, script, pictures and Markdown with their types; and still no other HTML '
          'page, nothing of research/ or tools/ (%s)' % ', '.join('%s %s %s' % (path, *answer)
                                                                  for path, answer in zip(paths, answers)))
    real_download_served(browser, project, tmp)


def real_download_served(browser, project, tmp):
    """docs.html of a real download, opened through serve.py: all it asks for is there, and no script fails."""
    if not os.path.exists(os.path.join(TOOLS, 'release.py')):
        return                                      # a download, which has no tools/release.py: nothing to package
    import release
    try:
        folder = release.package(os.path.join(tmp, 'packaged'), as_is=True)
    except (Exception, SystemExit) as e:
        check(False, 'tools/release.py packages LeanBrowse for serve.py: %s' % e)
        return
    write_tree(project, {'NOTES.md': 'the project\'s own notes\n'})    # a project's file: never served
    with serving(project, home=folder) as (_, port, _):
        page = new_page(browser)
        errors, missing = watch(page, console=True), []
        page.on('response', lambda response: response.status >= 400 and missing.append(response.url))
        page.goto('http://127.0.0.1:%d/docs.html#user-guide' % port)
        page.wait_for_timeout(500)
        policy = page.evaluate(POLICY_OF)
        # every link of docs.html into the download, as a reader would follow it
        targets = page.evaluate('''() => [...new Set([...document.querySelectorAll('a[href]')]
          .map(a => a.getAttribute('href')).filter(href => !/^(#|[a-z]+:)/i.test(href))
          .map(href => href.split('#')[0]))]''')
        page.close()
        statuses = {target: status_of(port, target) for target in targets}
        project_file, read_me = status_of(port, 'NOTES.md'), status_of(port, 'README.md')
    check(not missing and policy == DOCS_POLICY,
          'docs.html of a download, through serve.py, finds all it asks for and keeps its own strict policy%s'
          % (': missing %s' % missing[:3] if missing else ''))
    broken = sorted(target for target, status in statuses.items() if status != 200)
    check(targets and not broken and project_file == read_me == 404,
          'every link of a download\'s docs.html into the download is served by serve.py (%d), and neither a file of '
          'the project nor README.md, which it does not link to, is%s' % (len(targets), ': not served %s' % broken[:4] if broken else ''))
    no_errors(errors)


def status_of(port, path):
    """The HTTP status that serve.py answers for `path`, as a relative link writes it: a file of the download, or one
    of the project's."""
    connection = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
    try:
        connection.request('GET', '/' + path, headers={'Host': '127.0.0.1:%d' % port})
        return connection.getresponse().status
    finally:
        connection.close()


def bad_requests(client, texts):
    text = texts['Example/MyNat.lean']
    answers = [
        client.request('GET', '/api/project', token='é'),
        client.request('GET', '/js/%00'),
        client.request('POST', '/api/edits', **{'Content-Length': 'abc'}),
        client.request('POST', '/api/edits', '[' * 100000),
        client.edit(('Example/MyNat.lean', text, text + '\ud800')),        # half a character
    ]
    statuses = [status for status, _ in answers]
    check(statuses == [403, 404, 400, 400, 400], 'requests that make no sense are answered too (%s)'
          % ', '.join(map(str, statuses)))


def writing_rules(client, texts, project):
    """Only the page that serve.py serves may write, and no request may fill the computer's memory."""
    text, before = texts['Example/MyNat.lean'], read_text(project, 'Example', 'MyNat.lean')
    edit = json.dumps({'edits': [{'path': 'Example/MyNat.lean', 'expected': text, 'text': 'theirs'}]})
    strangers = {'no token': {'token': ''}, 'another host': {'Host': 'rebound.example:%d' % client.port},
                 'another site': {'Origin': 'http://elsewhere.example'}}
    said = {who: client.request('POST', '/api/edits', edit, **how)[0] for who, how in strangers.items()}
    check(set(said.values()) == {403} and read_text(project, 'Example', 'MyNat.lean') == before,
          'an edit without the token, for another host (DNS rebinding) or from another site is refused, and the file '
          'stays as it was (%s)' % said)
    large = {'Content-Length': str(8 * 1024 * 1024 + 1)}         # announced, not sent: refused before it is read
    status = Client(client.port, client.token, timeout=5).request('POST', '/api/edits', **large)[0]
    check(status == 413, 'a request with more than 8 MB of edits is refused before it is read (%s)' % status)


def refused_edits(client, texts, project, tmp):
    mynat, crlf = texts['Example/MyNat.lean'], texts['Example/Crlf.lean']
    latin1, swapped = texts['Example/Latin1.lean'], texts['Example/Swapped.lean']
    good = ('Example/MyNat.lean', mynat, 'y')
    outside = os.path.join(tmp, 'Outside.lean')
    outside_text = read_text(outside)
    # a file that becomes a link leading out, after it was handed out
    os.remove(os.path.join(project, 'Example', 'Swapped.lean'))
    os.symlink(outside, os.path.join(project, 'Example', 'Swapped.lean'))

    answers = {                                   # the reason serve.py must give → its answer
        'only .lean files': client.edit(('notes.txt', 'not Lean\n', 'x')),
        'not a file this server handed out': client.edit(('Example/Link.lean', outside_text, 'x')),
        'symbolic link': client.edit(('Example/Swapped.lean', swapped, 'x')),
        'changed after': client.edit(('Example/MyNat.lean', 'XXXXXX', 'y')),
        'not UTF-8': client.edit(('Example/Latin1.lean', latin1, 'x')),
        'same file': client.edit(good, good),
        'needs path': client.edit(('Example/MyNat.lean', '', 'y')),
    }
    batches = [
        client.edit(('../Outside.lean', outside_text, 'x')),
        client.edit(good, ('Example/Crlf.lean', 'XX' + crlf, 'z')),
    ]
    untouched = read_text(project, 'Example', 'MyNat.lean') == mynat and read_text(outside) == outside_text
    all_refused = all(status == 409 for status, _ in list(answers.values()) + batches)
    check(all_refused and untouched and all(reason in answer['error'] for reason, (_, answer) in answers.items()),
          'refused, and nothing written: a path out of the project, a link leading out, a file that is not Lean or '
          'not UTF-8, text that changed, an edit without the text it expects, two edits of one file, and a batch '
          'with one bad edit')
    os.remove(os.path.join(project, 'Example', 'Swapped.lean'))


def odd_files(client, texts, project):
    """A handed-out file that became a FIFO is refused at once, and an edit drops setuid and the like."""
    odd = os.path.join(project, 'Example', 'Odd.lean')
    os.remove(odd)
    os.mkfifo(odd)
    try:
        status, answer = Client(client.port, client.token, timeout=5).edit(('Example/Odd.lean', texts['Example/Odd.lean'], 'x'))
    finally:
        os.remove(odd)
    check(status == 409 and 'ordinary file' in str(answer),
          'an edit of a file that is now a FIFO is refused at once, without waiting for it to be written to')
    second = os.path.join(project, 'Example', 'Second.lean')
    os.chmod(second, 0o4755)
    status, _ = client.edit(('Example/Second.lean', texts['Example/Second.lean'], 'def second : Nat := 2\n'))
    mode = stat.S_IMODE(os.stat(second).st_mode)
    check(status == 200 and mode == 0o755, 'an edited file keeps its permissions, but not setuid (%o)' % mode)


def failed_write(client, texts, project):
    """A write that fails halfway is answered: which files were written, and why the rest was not."""
    plain = os.path.join(project, 'Example', 'Plain.lean')
    locked = os.path.join(project, 'Locked')
    os.chmod(locked, 0o555)                      # no temporary file can be made beside Locked.lean
    try:
        status, answer = client.edit(('Example/Plain.lean', read_text(plain), 'def plain : Nat := 3\n'),
                                     ('Locked/Locked.lean', texts['Locked/Locked.lean'], 'x'))
    finally:
        os.chmod(locked, 0o755)
    check(status == 500 and isinstance(answer, dict) and answer.get('written') == ['Example/Plain.lean']
          and 'Locked/Locked.lean' in answer.get('error', ''),
          'a write that fails on the second file is answered, and says that the first was written')


def saved_while_applying(tmp):
    """A file that someone saves while Apply writes the files before it is not written over: each is compared once more
    just before it is written. The answer names what was written, and what was not."""
    sys.path.insert(0, TOOLS)
    import serve
    replace = serve.cache.replace_file

    def apply_while(happens):
        """Edits A.lean and in/B.lean of a new project; happens(its folder) comes between the two. What is said, and
        the folder."""
        folder = tempfile.mkdtemp(dir=tmp)
        write_tree(folder, {'A.lean': 'a', 'in/B.lean': 'b', 'C.lean': 'b'})

        def replace_and_wait(file, content, mode):
            replace(file, content, mode)
            if file.endswith('A.lean'):
                happens(folder)
        serve.cache.replace_file = replace_and_wait
        try:
            serve.apply_edits(folder, {'A.lean', 'in/B.lean', 'C.lean'}, [
                {'path': 'A.lean', 'expected': 'a', 'text': 'mine'},
                {'path': 'in/B.lean', 'expected': 'b', 'text': 'mine'}])
            return 'both written', folder
        except serve.WriteFailed as failed:
            return '%s; written: %s' % (failed, failed.written), folder
        finally:
            serve.cache.replace_file = replace
    said, folder = apply_while(lambda folder: write_tree(folder, {'in/B.lean': 'theirs'}))
    left = read_text(folder, 'A.lean'), read_text(folder, 'in', 'B.lean')
    check(left == ('mine', 'theirs') and said.startswith('in/B.lean') and "written: ['A.lean']" in said,
          'a file saved by someone else while Apply writes another is kept, and the answer says so (%s, %s)' % (left, said))

    outside = tempfile.mkdtemp(dir=tmp)
    write_tree(outside, {'B.lean': 'b'})

    def lead_out(folder):
        os.rename(os.path.join(folder, 'in'), os.path.join(folder, 'was-in'))
        os.symlink(outside, os.path.join(folder, 'in'))
    said, _ = apply_while(lead_out)
    check(read_text(outside, 'B.lean') == 'b' and said.startswith('in/B.lean') and 'symbolic link' in said
          and "written: ['A.lean']" in said,
          'nor does Apply follow a folder that becomes a link out of the project meanwhile (%s)' % said)

    def lead_to_c(folder):
        os.remove(os.path.join(folder, 'in', 'B.lean'))
        os.symlink(os.path.join(folder, 'C.lean'), os.path.join(folder, 'in', 'B.lean'))
    said, folder = apply_while(lead_to_c)
    check(read_text(folder, 'C.lean') == 'b' and said.startswith('in/B.lean') and "written: ['A.lean']" in said,
          'nor a file that becomes a link to another file of the project (%s)' % said)


def lake_is_not_edited(tmp):
    """Even when the project's settings skip no folder, no file in .lake can be edited: it holds dependencies."""
    project = os.path.join(tmp, 'with-lake')
    shutil.copytree(EXAMPLE, project)
    write_tree(project, {'leanbrowse.json': '{"skipFolders": []}', '.lake/packages/Dep/Dep.lean': 'def dep : Nat := 1\n'})
    dependency = os.path.join(project, '.lake', 'packages', 'Dep', 'Dep.lean')
    with serving(project, '--allow-edit') as (_, port, token):
        client = Client(port, token)
        client.request('GET', '/api/project')
        status, _ = client.edit(('.lake/packages/Dep/Dep.lean', 'def dep : Nat := 1\n', 'def dep : Nat := 2\n'))
    check(status == 409 and read_text(dependency) == 'def dep : Nat := 1\n',
          'a file in .lake cannot be edited, even when the settings ask to read .lake')


def too_large_is_answered(tmp):
    """A project that grows past one of tools/cache.py's limits while it is served gets an answer saying which."""
    project = os.path.join(tmp, 'growing')
    shutil.copytree(EXAMPLE, project)
    with serving(project) as (_, port, token):
        os.makedirs(os.path.join(project, *['d'] * 70))
        status, answer = Client(port, token).request('GET', '/api/project')
    check(status == 413 and 'DEPTH_LIMIT' in str(answer),
          'a project past one of cache.py\'s limits is answered with the limit, not by a dropped connection')


def unreadable_is_answered(tmp):
    """A folder or a file that this user may not read stops cache.py, website.py and serve.py with a message that names
    it, and serve.py answers so while it runs; a folder that the settings skip does not."""
    project, out = os.path.join(tmp, 'locked-project'), os.path.join(tmp, 'locked-out')
    shutil.copytree(EXAMPLE, project)
    secret, code = os.path.join(project, 'secret'), os.path.join(project, 'Example.lean')
    os.makedirs(secret)
    with serving(project) as (_, port, token):
        os.chmod(code, 0)
        if os.access(code, os.R_OK):
            print('(this user may read every file, so the check on unreadable files was skipped)')
            return
        status, answer = Client(port, token).request('GET', '/api/project')
        os.chmod(code, 0o644)
    build = os.path.join(project, '.lake', 'build')
    os.makedirs(build)
    os.chmod(build, 0)
    locked = run_tool('cache.py', project, '--out', out)
    os.chmod(build, 0o755)
    paths, skip, _, _ = cache.read_settings(project)
    failed = []
    for error in (OSError(5, 'I/O error', 'A.lean'), FileNotFoundError(2, 'No such file', 'A.lean')):
        with mock.patch.object(cache, 'open_plain', side_effect=error):
            try:
                cache.collect(project, paths, skip)
            except cache.NotRead as why:
                failed.append(str(why))
    check(locked.returncode == 1 and '.lake/build' in locked.stderr and 'skipFolders' not in locked.stderr
          and len(failed) == 2 and all('A.lean' in why for why in failed),
          'so is a build that cannot be read, a file on a failing disk, and one that goes away meanwhile (%s %s)'
          % (locked.stderr.strip()[-150:], failed))
    os.chmod(secret, 0)
    try:
        runs = [run_tool('cache.py', project, '--out', out), run_tool('website.py', out, project, '--any-build'),
                run_tool('serve.py', project, '--port', '0', '--no-browser')]
        write_tree(project, {'leanbrowse.json': '{"skipFolders": [".lake", "secret"]}'})
        skipped = run_tool('cache.py', project, '--out', out)
    finally:
        os.chmod(secret, 0o755)
    said = [run.returncode == 1 and 'secret' in run.stderr and 'Traceback' not in run.stderr for run in runs]
    check(status == 413 and 'Example.lean' in str(answer) and all(said) and skipped.returncode == 0,
          'a file or folder that cannot be read is named in a message by cache.py, website.py and serve.py, and in the '
          'answer of a running serve.py; a skipped folder is not looked into (%s %s %s)'
          % (status, said, skipped.returncode))


def stalled_connections():
    """serve.py is set to close a connection that sends nothing for a while (Handler.timeout), so that one that never
    sends its request cannot hold a thread for ever. Only the setting is checked: no connection is left to stall."""
    sys.path.insert(0, TOOLS)
    import serve
    check(isinstance(serve.Handler.timeout, (int, float)) and 0 < serve.Handler.timeout <= 60,
          'serve.py is set to close a connection that sends nothing for %s seconds (Handler.timeout)'
          % serve.Handler.timeout)


def only_this_computer(project):
    """serve.py listens at 127.0.0.1, which other computers of the network cannot reach."""
    sys.path.insert(0, TOOLS)
    import serve
    server = serve.Server(serve.described([project]), False, 0)
    host = server.server_address[0]
    server.server_close()
    check(host == '127.0.0.1', 'serve.py answers this computer alone, not the network (%s)' % host)


def many_requests_at_once(project):
    """The page asks for its forty or so files at once. serve.py lets them wait in line rather than refuse some, even
    when it is slow to take them, as on a busy computer: 20 requests made before it takes any are all answered."""
    sys.path.insert(0, TOOLS)
    import serve
    server = serve.Server(serve.described([project]), False, 0)
    port, waiting, refused, answered = server.server_port, [], 0, 0
    for _ in range(20):
        connection = socket.socket()
        connection.settimeout(5)
        try:
            connection.connect(('127.0.0.1', port))
            connection.sendall(b'GET /index.html HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nConnection: close\r\n\r\n' % port)
            waiting.append(connection)
        except OSError:
            refused += 1
            connection.close()
    taking = threading.Thread(target=server.serve_forever, daemon=True)
    taking.start()
    for connection in waiting:
        answer = b''
        try:
            while True:                          # the whole answer, so that the server is not cut off while it writes
                part = connection.recv(65536)
                if not part:
                    break
                answer += part
        except OSError:
            pass
        answered += answer.startswith(b'HTTP/1.')
        connection.close()
    server.shutdown()
    server.server_close()
    check(not refused and answered == 20,
          'serve.py answers 20 requests made at once, before it takes any, and refuses none (%d refused, %d answered)'
          % (refused, answered))


def token_leaves_address(browser, address):
    """The token is a password: once the page shows the project, the address holds no token, nor after a result is
    chosen or after a reload."""
    page = new_page(browser)
    page.goto(address)
    wait_until(page, 'isShowing', 'served')
    first = page.url
    ask(page, 'select', 'MyNat.add_comm')
    after_click = page.url
    page.reload()
    wait_until(page, 'isShowing', 'served')
    check('token' not in first and 'token' not in after_click and 'token' not in page.url,
          'the address holds no token once the page shows the project, nor after a result is chosen or after a '
          'reload, which still reads the project')
    page.close()


def reload_keeps_address(browser, address):
    """The address of a page that tools/serve.py serves names the view and the result, and a reload shows them."""
    page = new_page(browser)
    errors = watch(page)
    page.goto(address)
    wait_until(page, 'isShowing', 'served')
    ask(page, 'select', 'MyNat.add_comm')
    page.click('#views [data-view="read"]')
    named = page.evaluate('decodeURIComponent(location.hash)')
    page.reload()
    wait_until(page, 'isShowing', 'served')
    shown = page.evaluate('''() => { const { view, selected, graph } = LeanBrowse.state;
        return [view, selected == null ? null : graph.nodes[selected].id]; }''')
    check(named == '#served/read/MyNat.add_comm' and shown == ['read', 'MyNat.add_comm'],
          'a reload of a page that tools/serve.py serves shows the view and the result its address names '
          '(%s: %s)' % (named, shown))
    no_errors(errors)
    page.close()


def edit_through_link(client, texts, project):
    link, plain = os.path.join(project, 'Example', 'Inside.lean'), os.path.join(project, 'Example', 'Plain.lean')
    status, _ = client.edit(('Example/Inside.lean', texts['Example/Inside.lean'], 'def plain : Nat := 2\n'))
    twice, _ = client.edit(('Example/Inside.lean', read_text(plain), 'x'), ('Example/Plain.lean', read_text(plain), 'y'))
    check(status == 200 and os.path.islink(link) and read_text(plain) == 'def plain : Nat := 2\n' and twice == 409,
          'an edit of a file linked inside the project changes that file, and leaves the link as it is; two edits '
          'of that file, one under each of its names, are refused')


def written_edit(client, texts, project):
    file = os.path.join(project, 'Example', 'Crlf.lean')
    added_since = b'-- added after the page read the file\r\n'
    with open(file, 'ab') as f:
        f.write(added_since)
    old = texts['Example/Crlf.lean']
    status, _ = client.edit(('Example/Crlf.lean', old, old.replace('Old.', 'New, on 𝒮.')))
    with open(file, 'rb') as f:
        written = f.read()
    check(status == 200 and written == CRLF_LEAN.replace(b'Old.', 'New, on 𝒮.'.encode('utf-8')) + added_since,
          'an edit is written with the byte-order mark and the Windows line ends kept, and text added at the end '
          'since the page read the file is kept too')


def verso_is_refused(tmp):
    verso = os.path.join(tmp, 'verso')
    write_tree(verso, VERSO_SAMPLE)
    run = run_tool('serve.py', verso, '--allow-edit', '--port', '0', '--no-browser')
    check(run.returncode == 1 and 'uses Verso Blueprint' in run.stderr and 'Open http' not in run.stdout,
          'serve.py does not serve a Verso Blueprint project, so nothing can edit it, and says why')


# ---------------------------------------------------------------- several folders, and files that change

def tagged(*names):
    """A Lean file with a tagged definition for each name."""
    return 'import Architect\n' + ''.join('@[blueprint "%s" (statement := /-- About %s. -/)]\ndef %s : Nat := 1\n'
                                          % (name, name, name) for name in names)


def several_folders(browser, tmp):
    """serve.py with several folders: all are in the project menu, each read from its folder when it is opened, at an
    address of its own; an edit is for one of them, and what is staged for one is not another's."""
    one, two = os.path.join(tmp, 'My Project'), os.path.join(tmp, 'other', 'My Project')
    for folder, name in ((one, 'first'), (two, 'second')):
        write_tree(folder, {'A.lean': tagged(name, 'both'), 'blueprint/src/web.tex': '\\title{The %s}' % name})
    with serving(one, two, '--allow-edit') as (address, port, token):
        client = Client(port, token)
        listed = client.request('GET', '/api/projects')
        statuses = [client.request('GET', path, token=given)[0] for path, given in (
            ('/api/projects', ''), ('/api/stamp?id=my-project', ''), ('/api/project?id=my-project', ''),
            ('/api/project?id=else', None), ('/api/project', None), ('/api/project?id=my-project', None))]
        check(listed == (200, [{'id': 'my-project', 'title': 'The first', 'folder': 'My Project'},
                               {'id': 'my-project-2', 'title': 'The second', 'folder': 'My Project'}])
              and statuses == [403, 403, 403, 404, 404, 200],
              'serve.py with two folders lists both, each with a name of its own, to a request with its token, and gives '
              'only the project that is asked for by name (%s, %s)' % (listed, statuses))
        edit = {'path': 'A.lean', 'expected': tagged('second', 'both'), 'text': 'x'}
        refused = [client.request('POST', '/api/edits', json.dumps(dict(body, edits=[edit])))[0]
                   for body in ({}, {'project': 'my-project'}, {'project': 'my-project-2'}, {'project': ['my-project']})]
        check(refused == [409] * 4 and read_text(two, 'A.lean') == edit['expected'],
              'an edit that names no project, or whose file was not handed out for that project, is refused')

        page = new_page(browser)
        errors = watch(page, console=True)
        page.goto(address)
        wait_until(page, 'isShowing', 'my-project')
        page.click('#project > button')
        menu = ask(page, 'projectMenu')[:2]
        open_editor(page, 'both')
        page.fill('[data-f="statement"]', 'Staged for the first.')
        page.click('[data-act="stage"]')
        page.click('#project > button')
        page.click('[data-project="my-project-2"]')
        wait_until(page, 'isShowing', 'my-project-2')
        ask(page, 'select', 'second')
        of_second = page.locator('.staged').count(), page.evaluate('location.hash')
        page.reload()
        wait_until(page, 'isShowing', 'my-project-2')
        open_editor(page, 'both')
        page.fill('[data-f="statement"]', 'Of the second.')
        page.click('[data-act="stage"]')
        page.click('[data-act="review"]')
        apply_changes(page)
        page.go_back()
        page.close()
    check(menu == [['my-project', 'The first My Project · read from its folder'],
                   ['my-project-2', 'The second My Project · read from its folder']],
          'both are in the project menu (%s)' % menu)
    check(of_second == (0, '#my-project-2/map/second'),
          'the address names the one that is open, also after a reload, and what was staged for the other is not '
          'shown for it (%s)' % (of_second,))
    check('Of the second.' in read_text(two, 'A.lean') and read_text(one, 'A.lean') == tagged('first', 'both'),
          'Apply writes to the files of the open one, and to no other')
    no_errors(errors)


ASK_SOONER = sooner(2000, 1000)                  # of tools/serve.py: ASK_EVERY and ASK_AGAIN in js/app/open.js


# Keeps each message of the page in `said`, from then on
NOTE_MESSAGES = """() => { window.said = []; new MutationObserver(() => said.push(document.querySelector('#toast span')
    .textContent)).observe(document.querySelector('#toast span'), { childList: true }); }"""


def live_reading(browser, tmp):
    """A page that serve.py serves reads the project again when a file changes, and keeps the reader's place; not while
    an edit is open or staged, and then it says so."""
    project = os.path.join(tmp, 'Changing')
    lean, outline = os.path.join(project, 'A.lean'), 'blueprint/src/content.tex'
    chapters = '\\chapter{One}\n\\inputleannode{a}\n\\chapter{Two}\n\\inputleannode{b}\n'
    write_tree(project, {'A.lean': tagged('a', 'b'), outline: chapters})
    place = """() => { const { state, mapView } = LeanBrowse, { groups, nodes, idIndex } = state.graph;
        return { results: nodes.map(node => node.id).sort().join(' '), view: state.view,
                 chosen: state.selected == null ? null : nodes[state.selected].id,
                 open: [...mapView.open].map(id => groups.get(id).title).sort(),
                 zoom: [mapView.canvas.zoom, mapView.canvas.left, mapView.canvas.top].map(Math.round) }; }"""

    def said():
        return page.evaluate("document.querySelector('#toast').hidden ? '' : "
                             "document.querySelector('#toast span').textContent")

    def waits_for(ids):
        try:
            page.wait_for_function("ids => LeanBrowse.state.graph.nodes.map(node => node.id).sort().join(' ') === ids"
                                   " && LBCheck.isIdle()", arg=ids, timeout=12000)
        except Exception:
            pass                                 # what the page shows then fails the check
        page.wait_for_timeout(500)               # the map moves for a moment
        return page.evaluate(place)

    with serving(project, '--allow-edit') as (address, port, token):
        client = Client(port, token)
        stamps = [client.request('GET', '/api/stamp') for _ in range(2)]
        page = new_page(browser)
        page.add_init_script(ASK_SOONER)
        errors = watch(page, console=True)
        page.goto(address)
        wait_until(page, 'isShowing', 'served')
        page.click('.grp:has-text("Two") .gh')
        page.wait_for_timeout(600)
        page.click('#view-map [data-zoom="1.25"]')
        ask(page, 'select', 'b')
        page.wait_for_timeout(600)
        before = page.evaluate(place)
        # a chapter more, before the others, so that the numbers of groups and results change
        write_tree(project, {'A.lean': tagged('z', 'a', 'b'), outline: '\\chapter{New}\n\\inputleannode{z}\n' + chapters})
        after = waits_for('a b z')
        message = said()
        stamps.append(client.request('GET', '/api/stamp'))
        check(after == dict(before, results='a b z') and before['open'] and 'read the project again' in message,
              'when files change on the disk, the page reads the project again and says so; the chosen result, the '
              'open boxes and the place on the map stay (%s; %s)' % (after, message))
        check(stamps[0] == stamps[1] != stamps[2] and stamps[0][0] == 200 and list(stamps[0][1]) == ['stamp'],
              'it asks serve.py for no more than a stamp, which changes with the files')

        page.keyboard.press('/')
        page.keyboard.type('b')
        write_tree(project, {'A.lean': tagged('b', 'z', 'a')})
        page.evaluate('LeanBrowse.readKeepingEdits()')       # a link in a message asks for this
        page.wait_for_function("() => LeanBrowse.state.graph.nodes[0].id === 'b'")
        page.keyboard.press('Enter')
        chosen = page.evaluate(place)['chosen']
        check(chosen == 'b' and page.is_hidden('#palette'),
              'a search that is open meanwhile lists the results as they are now (%s)' % chosen)

        in_search = '''() => { const on = document.querySelector('#palette li.on'), { nodes, groups } = LeanBrowse.state.graph;
            return on && (on.dataset.g ? groups.get(on.dataset.g).title : nodes[on.dataset.n].id); }'''

        def found_after(words, downs, names, chapters_now):
            """What is highlighted in a search before and after the files are read again with these results and chapters."""
            page.keyboard.press('Control+k')
            page.keyboard.type(words)
            for _ in range(downs):
                page.keyboard.press('ArrowDown')
            was = page.evaluate(in_search)
            read_again(names, chapters_now)
            now = page.evaluate(in_search)
            page.keyboard.press('Escape')
            return was, now

        def read_again(names, chapters_now):
            write_tree(project, {'A.lean': tagged(*names), outline: chapters_now})
            page.evaluate('LeanBrowse.readKeepingEdits()')
            page.wait_for_function("ids => LeanBrowse.state.graph.nodes.map(node => node.id).join('') === ids", arg=names)

        kept = [found_after('about', 2, 'zab', chapters),
                found_after('t', 0, 'azb', '\\chapter{Then}\n\\inputleannode{z}\n' + chapters)]
        gone = found_after('about', 1, 'zb', chapters)
        found_after('', 0, 'zab', chapters)
        found_after('about b', 0, 'zab', chapters)
        for names in ('z', 'za', 'zab'):             # the search is closed, and what was highlighted there gone
            read_again(names, chapters)
        check(kept == [('b', 'b'), ('Two', 'Two')] and gone == ('a', 'b'),
              'and keeps the result or chapter that is highlighted there, if it still is one (%s, %s)' % (kept, gone))

        open_editor(page, 'b')
        page.fill('[data-f="statement"]', 'Typed.')
        page.evaluate(NOTE_MESSAGES)
        write_tree(project, {'A.lean': tagged('y', 'z', 'a', 'b')})
        try:
            page.wait_for_function("() => document.querySelector('#toast').matches('.stays:not([hidden])')", timeout=12000)
        except Exception:
            pass
        during = page.evaluate(place)['results'], said(), page.input_value('[data-f="statement"]')
        page.click('[data-act="stage"]')
        page.wait_for_timeout(700)
        staged = page.evaluate(place)['results']
        times = page.evaluate("said.filter(text => text.includes('once no edit is open or staged')).length")
        page.click('[data-act="discard"]')
        check(during[0] == staged == 'a b z' and 'once no edit is open or staged' in during[1] and during[2] == 'Typed.'
              and times == 1 and waits_for('a b y z')['results'] == 'a b y z',
              'while an edit is typed or staged, the page says once that files have changed and keeps it, and reads them '
              'once the edit is discarded (%s, %s, said %d times)' % (during, staged, times))
        # an edit opened while the changed files are on their way
        asked = []
        page.route('**/api/project?*', lambda route: asked.append(route))
        write_tree(project, {'A.lean': tagged('x', 'y', 'z', 'a', 'b')})
        waited = 0
        while not asked and waited < 12000:
            page.wait_for_timeout(100)
            waited += 100
        open_editor(page, 'b')
        page.fill('[data-f="statement"]', 'Typed meanwhile.')
        for route in asked:
            route.continue_()
        page.unroute('**/api/project?*')
        page.wait_for_timeout(500)
        kept = page.evaluate(place)['results'], page.input_value('[data-f="statement"]')
        page.click('[data-act="cancel-edit"]')
        check(asked and kept == ('a b y z', 'Typed meanwhile.') and waits_for('a b x y z')['results'] == 'a b x y z',
              'an edit opened while the page fetches the changed files is kept, and they are read after it (%s)' % (kept,))

        # Read shows chapter Two, with another result chosen than the one it shows
        ask(page, 'select', 'a')
        page.click('#views [data-view="read"]')
        page.click('#outline .orow:has-text("Two")')
        group = "() => LeanBrowse.state.graph.groups.get(LeanBrowse.state.readGroup).title"
        reading = page.evaluate(group)
        write_tree(project, {'A.lean': tagged('z', 'a', 'b'), outline: '\\chapter{Newer}\n\\chapter{New}\n'
                             '\\inputleannode{z}\n' + chapters})
        now = waits_for('a b z')
        check(reading == page.evaluate(group) == 'Two' and [now['view'], now['chosen']] == ['read', 'a'],
              'in Read, the chapter that is open stays open when the project is read again (%s, %s)'
              % (page.evaluate(group), now))
        no_errors(errors)
        page.close()


# ---------------------------------------------------------------- reading again, in more detail

@contextlib.contextmanager
def opened(browser, *folders, shows='served', options=('--allow-edit',)):
    """A page on `folders`, served: (page, port). At the end, it had no script error."""
    with serving(*folders, *options) as (address, port, _):
        page = new_page(browser)
        page.add_init_script(ASK_SOONER)
        errors = watch(page)
        page.goto(address)
        wait_until(page, 'isShowing', shows)
        yield page, port
        no_errors(errors)
        page.close()


def happens(page, condition, seconds=12):
    """Whether a condition, a JavaScript expression, comes true in that time, with the page done."""
    try:
        page.wait_for_function('() => (%s) && LBCheck.isIdle()' % condition, timeout=1000 * seconds)
        return True
    except Exception:
        return False


HAS = "LeanBrowse.state.graph.idIndex.has('%s')"
SAYS = "!document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes('%s')"


@contextlib.contextmanager
def held(page, pattern):
    """The requests for `pattern` wait until the end: a list of them."""
    routes = []
    page.route(pattern, lambda route: routes.append(route))
    yield routes
    for route in routes:
        route.continue_()
    page.unroute(pattern)


def waits_in(page, routes):
    for _ in range(120):
        if routes:
            return
        page.wait_for_timeout(100)


def stage_text(page, name, text):
    open_editor(page, name)
    page.fill('[data-f="statement"]', text)
    page.click('[data-act="stage"]')


def type_text(page, name, text):
    open_editor(page, name)
    page.fill('[data-f="statement"]', text)


def typed_text(page):
    return page.input_value('[data-f="statement"]') if page.locator('[data-f="statement"]').count() else None


def edits_and_reading_again(browser, tmp):
    """Reading the project again loses no edit: not after Apply, nor when a file was changed elsewhere."""
    project = os.path.join(tmp, 'Edits')
    write_tree(project, {'A.lean': tagged('a', 'b', 'c')})
    with opened(browser, project) as (page, _):
        stage_text(page, 'b', 'New b.')
        type_text(page, 'c', 'New c.')
        page.click('[data-act="review"]')
        page.click('[data-act="apply"]')
        happens(page, "!document.querySelector('[data-act=\"apply\"]')")
        kept = typed_text(page)
        if kept:
            page.click('[data-act="stage"]')
            page.click('[data-act="review"]')
            page.click('[data-act="apply"]')
        happens(page, "!document.querySelector('.staged, [data-act=\"apply\"]')")
        after = read_text(project, 'A.lean')
        check(kept == 'New c.' and 'New b.' in after and 'New c.' in after,
              'after Apply, the text typed in the form of another result of the same file is kept, and can be applied '
              'too (%r)' % kept)

    # changed elsewhere while edits are staged and typed: one in the same place, one not
    write_tree(project, {'A.lean': tagged('a', 'b', 'c')})
    with opened(browser, project) as (page, _):
        stage_text(page, 'b', 'Mine b.')
        type_text(page, 'c', 'Mine c.')
        elsewhere = tagged('a', 'b', 'c').replace('About b.', 'Theirs b.').replace('About a.', 'Theirs a.')
        write_tree(project, {'A.lean': elsewhere})
        page.click('[data-act="review"]')
        page.click('[data-act="apply"]')
        happens(page, "document.querySelector('#detail-body').textContent.includes('Nothing was written')")
        refused = read_text(project, 'A.lean') == elsewhere
        offers = page.locator('#detail-body [data-act="read-again"]').count()
        if offers:
            page.click('#detail-body [data-act="read-again"]')
            happens(page, SAYS % 'Read again')
        review = ask(page, 'text', '#detail-body')
        check(refused and offers == 1 and 'since you edited it: b. Apply replaces that change' in review
              and 'Theirs b.' in review and 'Mine b.' in review,
              'an edit of a file that was changed elsewhere is refused, with a way to read it again; the review then says '
              'which edit would replace that change, and shows both texts')
        page.click('[data-act="unreview"]')
        kept = typed_text(page), page.locator('.edit .note.warn').count()
        if offers:
            page.click('[data-act="review"]')
            page.click('[data-act="apply"]')
            happens(page, "!document.querySelector('[data-act=\"apply\"]')")
        after = read_text(project, 'A.lean')
        check(kept == ('Mine c.', 0) and typed_text(page) == 'Mine c.' and 'Mine b.' in after and 'Theirs a.' in after,
              'the text typed in a form is kept through it, with no such note where nothing else changed it; Apply then '
              'keeps the changes made elsewhere to other results (%s)' % (kept,))

        # without Apply: the message that files have changed offers the same
        write_tree(project, {'A.lean': after.replace('About c.', 'Theirs c.')})
        offered = happens(page, "document.querySelector('#toast [data-act=\"read-again\"]')")
        if offered:
            page.click('#toast [data-act="read-again"]')
            happens(page, SAYS % 'has changed in the files too')
        check(offered and typed_text(page) == 'Mine c.' and page.locator('.edit .note.warn').count() == 1,
              'the message that files have changed offers to read them now; an edit whose text was changed there is kept, '
              'with a note')
        page.click('[data-act="cancel-edit"]')

    # a result with a staged edit goes, and returns with another text; the same after an Apply whose re-reading was
    # cut short by opening another project
    write_tree(project, {'A.lean': tagged('a', 'b', 'c')})
    other = os.path.join(tmp, 'Other')
    write_tree(other, {'A.lean': tagged('z')})
    theirs = tagged('a', 'b', 'c').replace('About b.', 'Theirs b.')

    def read_now(lean, condition):
        write_tree(project, {'A.lean': lean})
        if happens(page, "document.querySelector('#toast [data-act=\"read-again\"]')"):
            page.click('#toast [data-act="read-again"]')
        happens(page, condition)

    is_marked = "[...LeanBrowse.state.staged.values()].map(change => !!change.isOvertaken)"
    with opened(browser, project, other, shows='edits') as (page, _):
        stage_text(page, 'b', 'Mine b.')
        read_now(tagged('a', 'c'), '!' + HAS % 'b')
        read_now(theirs, HAS % 'b')
        returned = page.evaluate(is_marked)
        page.click('#detail [data-act="discard"]')

        stage_text(page, 'b', 'Mine again.')
        page.click('[data-act="review"]')
        with held(page, '**/api/project?*') as reading:
            page.click('[data-act="apply"]')
            waits_in(page, reading)
            page.evaluate("LeanBrowse.openProject('other')")
        wait_until(page, 'isShowing', 'other')
        page.evaluate("LeanBrowse.openProject('edits')")
        wait_until(page, 'isShowing', 'edits')
        stage_text(page, 'b', 'Mine at last.')
        read_now(theirs, "LeanBrowse.state.project.nodes.some(node => node.statement === 'Theirs b.')")
        check(returned == page.evaluate(is_marked) == [True], 'an edit is marked as overtaken also if its result was away '
              'for a while, or if another project was opened after Apply (%s, %s)' % (returned, page.evaluate(is_marked)))

        # changed while another project is open; and an Apply answered only then, which is no change made elsewhere
        page.click('#detail [data-act="discard"]')
        stage_text(page, 'a', 'Mine a.')
        page.evaluate("LeanBrowse.openProject('other')")
        wait_until(page, 'isShowing', 'other')
        write_tree(project, {'A.lean': theirs.replace('About a.', 'Theirs a.')})
        page.evaluate("LeanBrowse.openProject('edits')")
        wait_until(page, 'isShowing', 'edits')
        away = page.evaluate(is_marked)
        page.click('#detail [data-act="discard"]')
        stage_text(page, 'c', 'First c.')
        page.click('[data-act="review"]')
        with held(page, '**/api/edits') as writing:
            page.click('[data-act="apply"]')
            waits_in(page, writing)
            page.click('[data-act="unreview"]')
            stage_text(page, 'c', 'Second c.')
            page.evaluate("LeanBrowse.openProject('other')")
            wait_until(page, 'isShowing', 'other')
        page.wait_for_timeout(700)
        page.evaluate("LeanBrowse.openProject('edits')")
        wait_until(page, 'isShowing', 'edits')
        check(away == [True] and page.evaluate(is_marked) == [False] and 'First c.' in read_text(project, 'A.lean'),
              'so is one whose text was changed while another project was open, but not one that only Apply overtook '
              '(%s, %s)' % (away, page.evaluate(is_marked)))

        # Apply is answered late, and meanwhile c is edited once more, the file changed and the project opened again
        theirs = tagged('a', 'b', 'c').replace('About c.', 'Theirs c.')
        for wins, leaves in ((True, True), (False, True), (True, False)):
            page.click('#detail [data-act="discard"]')
            write_tree(project, {'A.lean': tagged('a', 'b', 'c')})
            happens(page, "LeanBrowse.state.project.nodes.some(node => node.statement === 'About c.')")
            stage_text(page, 'c', 'Applied c.')
            page.click('[data-act="review"]')
            late = []

            def answer_late(route):
                late.append((route, route.fetch() if wins else None))
            page.route('**/api/edits', answer_late)
            page.click('[data-act="apply"]')
            waits_in(page, late)
            page.click('[data-act="unreview"]')
            stage_text(page, 'c', 'Mine c.')
            write_tree(project, {'A.lean': theirs})
            if leaves:
                page.evaluate("LeanBrowse.openProject('other')")
                wait_until(page, 'isShowing', 'other')
                page.evaluate("LeanBrowse.openProject('edits')")
                wait_until(page, 'isShowing', 'edits')
            route, response = late[0]
            page.evaluate('window.before = LeanBrowse.state.source')
            route.fulfill(response=response) if wins else route.continue_()
            page.unroute('**/api/edits')
            answered = happens(page, 'LeanBrowse.state.source !== window.before' if wins
                               else SAYS % 'still staged' + " && !LeanBrowse.state.applyError")
            seen = happens(page, "LeanBrowse.state.project.nodes.some(node => node.statement === 'Theirs c.')")
            marked = page.evaluate(is_marked)
            check(answered and seen and marked == [True], 'an edit staged while Apply waits is marked when its text is '
                  'changed elsewhere, if Apply %s and another project was%s opened (%s, %s, %s)'
                  % ('succeeds' if wins else 'fails', '' if leaves else ' not', answered, seen, marked))

        # Apply succeeds, but the project cannot be read again at first, and the text is changed elsewhere before it can
        page.click('#detail [data-act="discard"]')
        write_tree(project, {'A.lean': tagged('a', 'b', 'c')})
        happens(page, "LeanBrowse.state.project.nodes.some(node => node.statement === 'About c.')")
        stage_text(page, 'c', 'Applied c.')
        page.click('[data-act="review"]')
        page.route('**/api/project?*', lambda route: route.abort())
        page.click('[data-act="apply"]')
        failed = happens(page, SAYS % 'could not be read again')
        stage_text(page, 'c', 'Mine c.')
        write_tree(project, {'A.lean': theirs})
        page.unroute('**/api/project?*')
        page.evaluate('LeanBrowse.readServedAgain()')
        seen = happens(page, "LeanBrowse.state.project.nodes.some(node => node.statement === 'Theirs c.')")
        check(failed and seen and page.evaluate(is_marked) == [True], 'and also if the project could not be read right after Apply '
              '(%s, %s, %s)' % (failed, seen, page.evaluate(is_marked)))

        # what Apply itself wrote is no change made elsewhere, in a hint as in a text; another text, or the one from
        # before Apply, is one
        for elsewhere in (None, ('cluster = Applied', 'cluster = Theirs'), ('Applied c.', 'About c.')):
            page.click('#detail [data-act="discard"]')
            write_tree(project, {'A.lean': tagged('a', 'b', 'c')})
            happens(page, "LeanBrowse.state.source.files.every(file => !/Applied|Theirs/.test(file.text))")
            open_editor(page, 'c')
            page.fill('[data-f="statement"]', 'Applied c.')
            page.fill('[data-h="cluster"]', 'Applied')
            page.click('[data-act="stage"]')
            page.click('[data-act="review"]')
            with held(page, '**/api/edits') as writing:
                page.click('[data-act="apply"]')
                waits_in(page, writing)
                page.click('[data-act="unreview"]')
                open_editor(page, 'c')
                page.fill('[data-f="statement"]', 'Mine c.')
                page.fill('[data-h="cluster"]', 'Mine')
                page.click('[data-act="stage"]')
                with held(page, '**/api/project?*') as reading:
                    for route in writing:
                        route.continue_()
                    writing.clear()
                    waits_in(page, reading)
                    if elsewhere:
                        write_tree(project, {'A.lean': read_text(project, 'A.lean').replace(*elsewhere)})
            seen = happens(page, "LeanBrowse.state.source.files.some(file => file.text.includes('%s'))"
                           % (elsewhere[1] if elsewhere else 'cluster = Applied'))
            check(seen and page.evaluate(is_marked) == [bool(elsewhere)], 'an edit staged while Apply waits is %s (%s, %s)'
                  % ('marked if “%s” that Apply wrote becomes “%s”' % elsewhere if elsewhere
                     else 'not marked for what Apply itself wrote', seen, page.evaluate(is_marked)))

    write_tree(project, {'A.lean': tagged('a', 'b', 'c')})
    with opened(browser, project) as (page, _):
        stage_text(page, 'b', 'First.')
        page.click('[data-act="review"]')
        with held(page, '**/api/edits') as writing:
            page.click('[data-act="apply"]')
            waits_in(page, writing)
            page.click('[data-act="unreview"]')
            stage_text(page, 'c', 'Second.')
        happens(page, "LeanBrowse.state.project.nodes.some(node => node.statement === 'First.')")
        check(page.evaluate('[...LeanBrowse.state.staged.keys()]') == ['id c'] and 'First.' in read_text(project, 'A.lean'),
              'an edit staged while Apply writes another stays staged')


def many_results(browser, tmp):
    """With hundreds of results: their boxes appear at once, the search says that it lists only some, and
    Escape closes the project menu."""
    project = os.path.join(tmp, 'Many')
    names = ['r%d' % k for k in range(320)]
    write_tree(project, {'A.lean': tagged(*names)})
    with opened(browser, project) as (page, _):
        fading = """depth => { document.querySelector(`[data-depth="${depth}"]`).click();
            return [document.querySelectorAll('#map .items > *').length,
                    document.getAnimations().filter(a => a.animationName === 'pop').length]; }"""
        many, few = page.evaluate(fading, '1'), page.evaluate(fading, 'all')     # opened, and closed again
        check(many == [321, 0] and few == [1, 1], 'more than 300 boxes appear on the map without fading in, and few with '
              'it (%s of %s fade in, and %s of %s)' % (*many[::-1], *few[::-1]))

        page.click('#search-btn')
        page.fill('#palette input', 'about')
        said = page.text_content('#palette-count')
        page.fill('#palette input', 'r319')
        one = page.text_content('#palette-count')
        listed = page.evaluate("document.querySelectorAll('#palette li').length")
        page.keyboard.press('Escape')
        check(said == '320 matches, the best 40 listed' and one == '1 match' and listed == 1,
              'the search says when it lists only some of what it found (%r, %r)' % (said, one))

        page.click('#project > button')
        was_open = page.locator('#project-menu').is_visible()
        page.keyboard.press('Escape')
        check(was_open and not page.locator('#project-menu').is_visible()
              and page.evaluate("document.activeElement === document.querySelector('#project > button')"),
              'Escape closes the project menu, and the keyboard focus is on its button')


def typed_text_is_not_lost(browser, tmp):
    """Text typed and not staged stays when another project is opened, and when what is staged for other results is
    discarded. The form of another result takes its place only if the reader agrees."""
    one, two = os.path.join(tmp, 'Typed'), os.path.join(tmp, 'Aside')
    write_tree(one, {'A.lean': tagged('a', 'b').replace('About a.', 'On two\nlines.')})
    write_tree(two, {'A.lean': tagged('z')})
    asked, answers = [], [False, True]

    def answer(dialog):
        asked.append(dialog.message)
        dialog.accept() if answers.pop(0) else dialog.dismiss()
    with opened(browser, one, two, shows='typed') as (page, _):
        page.on('dialog', answer)

        def go_to(project):
            page.evaluate("id => { LeanBrowse.openProject(id); }", project)
            wait_until(page, 'isShowing', project)

        def asks_to_leave():
            page.evaluate("() => { dispatchEvent(window.left = new Event('beforeunload', { cancelable: true })); }")
            return page.evaluate('window.left.defaultPrevented')
        type_text(page, 'a', '\nTyped\na.')
        go_to('aside')
        aside = page.evaluate('[LeanBrowse.state.editing, LeanBrowse.state.staged.size]')
        warned = [asks_to_leave()]
        write_tree(one, {'A.lean': tagged('a', 'b').replace('About a.', 'On one line.')})
        go_to('typed')
        ask(page, 'select', 'a')
        broken = typed_text(page)
        page.click('[data-act="cancel-edit"]')
        warned.append(asks_to_leave())
        check(broken == '\nTyped\na.' and aside == [None, 0] and warned == [True, False],
              'text typed in a form is still there after another project, with its line breaks, and the other project has '
              'none of it; the browser asks before it is lost, and not once the form is cancelled (%r, %s, %s)'
              % (broken, aside, warned))

        stage_text(page, 'b', 'Staged b.')
        type_text(page, 'a', 'Typed a.')
        kept = [typed_text(page)]
        page.click('#detail [data-act="discard"]')
        kept.append(typed_text(page))
        none_staged = page.evaluate('LeanBrowse.state.staged.size') == 0
        check(kept == ['Typed a.'] * 2 and none_staged,
              'and it is still there after the staged edits of other results are discarded (%s)' % kept)

        for _ in range(2):                               # the reader says no, then yes
            open_editor(page, 'b')
            of_b = typed_text(page)
            ask(page, 'select', 'a')
            kept += [of_b, typed_text(page)]
        check(len(asked) == 2 and '“a”' in asked[0] and kept[2:] == [None, 'Typed a.', 'About b.', None],
              'the form of another result opens over typed text only if the reader agrees (%s, %s)' % (asked[:1], kept[2:]))


def edits_of_unnamed_instances(browser, tmp):
    """An instance without a name is called after its line. An edit of one, staged or typed, goes where the instance goes,
    never to another one that comes to stand on that line, and waits if the instance is gone."""
    project = os.path.join(tmp, 'Unnamed')

    def lean(*types, above=''):
        return 'import Architect\n' + above + ''.join(
            '@[blueprint (statement := /-- About %s. -/)]\ninstance : Inhabited %s := ⟨.a⟩\n' % (name, name) for name in types)

    def read_now(text):
        write_tree(project, {'A.lean': text})
        page.evaluate('LeanBrowse.readServedAgain()')
        happens(page, 'LeanBrowse.state.source.files.some(file => file.text === %s)' % json.dumps(text))

    def shown():
        """The name of the chosen result, its text in the form, and the staged text in the review."""
        page.click('[data-act="review"]')
        review = ask(page, 'text', '#detail-body')
        page.evaluate('LeanBrowse.review(false)')
        return page.evaluate("(LeanBrowse.state.graph.nodes[LeanBrowse.state.selected] || {}).name"), typed_text(page), review

    write_tree(project, {'A.lean': lean('Foo', 'Bar', 'Baz')})
    with opened(browser, project) as (page, _):
        stage_text(page, 'A.instance@L3', 'Mine Foo.')
        type_text(page, 'A.instance@L5', 'Mine Bar.')

        read_now(lean('Foo', 'Bar', 'Baz', above='-- one\n-- two\n'))
        name, typed, review = shown()
        check((name, typed) == ('A.instance@L7', 'Mine Bar.') and '-/)]' in review and 'About Foo' in review
              and 'About Bar' not in review and 'since you edited' not in review,
              'edits of instances without a name, staged and typed, stay with them when lines come above (%s, %r)' % (name, typed))

        read_now(lean('Baz'))
        name, typed, review = shown()
        ask(page, 'select', 'A.instance@L3')
        on_other = page.locator('#detail-body .note:has-text("staged changes")').count()
        check(typed is None and on_other == 0 and 'no longer in the project' in review and 'About Baz' not in review
              and page.evaluate('LeanBrowse.isTyped(LeanBrowse.state)'),
              'when such an instance is gone, another one on its line gets neither edit, and Review says so (%r, %r)'
              % (typed, review[-120:]))

        read_now(lean('Baz', 'Foo', 'Bar'))
        ask(page, 'select', 'A.instance@L7')
        name, typed, review = shown()
        page.click('[data-act="stage"]')
        page.click('[data-act="review"]')
        page.click('[data-act="apply"]')
        happens(page, "!document.querySelector('.staged, [data-act=\"apply\"]')")
        check(typed == 'Mine Bar.' and read_text(project, 'A.lean')
              == lean('Baz', 'Foo', 'Bar').replace('About Foo', 'Mine Foo').replace('About Bar', 'Mine Bar'),
              'once it is back, on another line, Apply writes each edit to its own instance (%r)' % typed)

        # two with the same header, which change places
        one, two = ('@[blueprint]\ninstance : Inhabited Foo := ⟨.%s⟩\n' % name for name in 'ab')
        read_now('import Architect\n' + one + two)
        stage_text(page, 'A.instance@L3', 'Mine one.')
        type_text(page, 'A.instance@L5', 'Mine two.')
        read_now('import Architect\n' + two + one)
        name, typed, review = shown()
        check(typed == 'Mine two.' and page.locator('.edit .note.warn').count() == 1 and 'since you edited it' in review,
              'edits of instances that cannot be told apart are marked as changed once their file has changed (%r)' % typed)
        page.click('[data-act="cancel-edit"]')
        page.click('#detail [data-act="discard"]')

        # the proof gets a doc comment, which takes the place of the proof idea
        by = 'import Architect\n@[blueprint "p" (hasProof := true)]\ndef p : Nat := by\n%s  exact 0\n'
        read_now(by % '')
        open_editor(page, 'p')
        page.fill('[data-f="proof"]', 'My proof.')
        read_now(by % '  /-- From source. -/\n')
        proof = page.locator('[data-f="proof"]')
        kept = proof.input_value() if proof.count() else None
        page.click('[data-act="stage"]')
        refused = page.locator('.edit .note.warn').all_text_contents()
        still = proof.input_value() if proof.count() else None
        if still:
            proof.fill('')
            page.click('[data-act="stage"]')
        check(kept == still == 'My proof.' and 'doc comments' in ''.join(refused) and page.locator('.edit').count() == 0
              and page.evaluate('LeanBrowse.state.staged.size') == 0, 'a proof idea that can no longer be written stays in '
              'the form to be copied, and is not staged (%r, %r, %s)' % (kept, still, refused))


def unchanged_fields_stay(browser, tmp):
    """What was not changed in the form is not staged: a size written as normal, and line ends of Windows."""
    project = os.path.join(tmp, 'Unchanged')
    lean = ('import Architect\r\n-- leanbrowse: size = huge\r\nsection\r\n-- leanbrowse: size = normal\r\n'
            '@[blueprint "a" (statement := /-- On two\r\nlines. -/)]\r\ndef a : Nat := 1\r\nend\r\n')
    os.makedirs(project)
    with open(os.path.join(project, 'A.lean'), 'w', encoding='utf-8', newline='') as f:
        f.write(lean)
    with opened(browser, project) as (page, _):
        open_editor(page, 'a')
        size = page.input_value('[data-h="size"]')
        page.click('[data-act="stage"]')
        staged = page.evaluate('[...LeanBrowse.state.staged.values()].map(change => change.changes)')
        check(staged == [], 'a form in which nothing was changed stages nothing, in a file with Windows line ends (%s)' % staged)

        open_editor(page, 'a')
        page.fill('[data-h="cluster"]', 'Box')
        page.click('[data-act="stage"]')
        page.click('[data-act="review"]')
        page.click('[data-act="apply"]')
        happens(page, "!document.querySelector('.staged, [data-act=\"apply\"]')")
        with open(os.path.join(project, 'A.lean'), encoding='utf-8', newline='') as f:
            after = f.read()
        check(size == 'normal' and after == lean.replace('size = normal', 'cluster = Box, size = normal'),
              'a change to one hint keeps “size = normal”, which overrides the size of the section (%r)' % size)


def failed_apply_stays_said(browser, tmp):
    """After an Apply that wrote only some files, Back leaves the review; the bar of staged changes still says which."""
    project = os.path.join(tmp, 'Partly')
    write_tree(project, {'A.lean': tagged('a', 'c'), 'In/B.lean': tagged('b')})
    locked = os.path.join(project, 'In')
    with opened(browser, project) as (page, _):
        stage_text(page, 'a', 'New a.')
        stage_text(page, 'b', 'New b.')
        page.click('[data-act="review"]')
        os.chmod(locked, 0o555)                          # no temporary file can be made beside B.lean
        try:
            with held(page, '**/api/edits') as writing:
                page.click('[data-act="apply"]')
                waits_in(page, writing)
                page.click('[data-act="unreview"]')
                for name in ('a', 'b'):                  # both once more, while Apply waits
                    stage_text(page, name, 'New %s.' % name)
                page.click('[data-act="review"]')
            answered = happens(page, "document.querySelector('#detail-body').textContent.includes('Written before')")
        finally:
            os.chmod(locked, 0o755)
        page.click('[data-act="unreview"]')
        said = [page.text_content('.staged')]
        page.click('[data-act="review"]')
        said.append(page.text_content('#detail-body'))
        page.route('**/declaration-data.bmp', lambda route: route.fulfill(
            json={'declarations': {}}, headers={'Access-Control-Allow-Origin': '*'}))
        page.evaluate('() => LeanBrowse.useOnlineIndex()')                 # shows the same files, with other names
        matched = page.evaluate("LeanBrowse.state.project.lib.source === 'index'")
        page.click('[data-act="unreview"]')
        said.append(page.text_content('.staged'))
        is_said = all('In/B.lean could not be written' in text and 'Written before that: A.lean' in text for text in said)
        check(answered and matched and is_said and 'Nothing has been written yet' not in said[1],
              'after an Apply that wrote only some files, the bar of staged changes and the review say so until the files '
              'are read again (%r)' % said[0][-160:])
        page.click('#detail-body [data-act="read-again"]')
        read = happens(page, SAYS % 'Read again') and page.evaluate(
            "LeanBrowse.state.source.files.some(file => file.text.includes('New a.'))")
        check(read and page.evaluate('LeanBrowse.state.applyError') == '' and
              'ritten before' not in page.text_content('#detail-body'), 'and no longer once they are')

        # an Apply that fails after its edits were discarded says nothing in the bar of the next ones
        page.click('[data-act="review"]')
        with held(page, '**/api/edits') as writing:
            page.click('[data-act="apply"]')
            waits_in(page, writing)
            page.click('#detail-body [data-act="discard"]')
            stage_text(page, 'c', 'New c.')
            for route in writing:
                route.abort()
            writing.clear()
            answered = happens(page, SAYS % 'did not answer')
        bar, toast = page.text_content('.staged'), ask(page, 'text', '#toast')
        check(answered and 'did not answer' not in bar and 'still staged' not in toast,
              'an Apply that fails after its edits were discarded is not said of the ones staged since (%r)' % toast)


def place_is_kept(browser, tmp):
    """What stays as it is when the project is read again: in Read, Focus and the details panel, the keyboard focus, and
    the online list of names."""
    project = os.path.join(tmp, 'Place')
    long_text = ' '.join('Sentence %d of a long text, with $x_{%d} + y^2$ in it.' % (k, k) for k in range(12))
    names = ['r%02d' % k for k in range(40)]
    lean = 'import Architect\n' + ''.join(
        '%s@[blueprint "%s" (statement := /-- %s: %s -/) (proof := /-- An idea. %s -/)]\ntheorem %s : %s := %s\n'
        % ('-- leanbrowse: supporting = a step\n' if k in (20, 21) else '', name, name, long_text, long_text, name,
           'Nat.succ 0 = 1' if not k else 'True ∧ 1 = 1', 'rfl' if not k else 'by have := %s; trivial' % names[k - 1])
        for k, name in enumerate(names))
    outline = '\\chapter{Long}\n' + ''.join('\\inputleannode{%s}\n' % name for name in names)
    write_tree(project, {'A.lean': lean, 'blueprint/src/content.tex': outline})

    def read_again(name):
        """A chapter more, before the others, so that the numbers of groups and results change."""
        write_tree(project, {'B%s.lean' % name: tagged(name),
                             'blueprint/src/content.tex': '\\chapter{New %s}\n\\inputleannode{%s}\n%s' % (name, name, outline)})
        return happens(page, HAS % name) and not page.wait_for_timeout(700)

    twins = os.path.join(tmp, 'Twins')
    parts = '\\chapter{One}\n\\section{Examples}\n\\inputleannode{a}\n\\section{Examples}\n\\inputleannode{b}\n'
    write_tree(twins, {'A.lean': tagged('a', 'b'), 'blueprint/src/content.tex': parts})
    with opened(browser, twins) as (page, _):
        page.click('#views [data-view="read"]')
        page.evaluate('''() => { const { state } = LeanBrowse;
            state.readGroup = [...state.graph.groups].find(([, group]) => group.title === 'Examples')[0];
             LeanBrowse.renderRead(); }''')
        shown = "[...document.querySelectorAll('#read-body .rc')].map(card => LeanBrowse.state.graph.nodes[card.dataset.n].id).join(' ')"
        before = page.evaluate(shown)
        write_tree(twins, {'A.lean': tagged('a', 'b', 'c')})
        happens(page, HAS % 'c')
        page.wait_for_timeout(500)
        check(before == page.evaluate(shown) == 'a', 'of two sections with the same title, Read keeps the one it showed '
              '(%r, %r)' % (before, page.evaluate(shown)))
        numbered = '\\chapter{One}\n' + ''.join('\\section{Examples}\n\\inputleannode{%s}\n' % name for name in 'dab')
        write_tree(twins, {'A.lean': tagged('a', 'b', 'c', 'd'), 'blueprint/src/content.tex': numbered})
        happens(page, HAS % 'd')
        page.wait_for_timeout(500)
        third = page.evaluate(shown)
        write_tree(twins, {'A.lean': tagged('a', 'b', 'c', 'd', 'e'), 'blueprint/src/content.tex': parts})
        happens(page, HAS % 'e')
        page.wait_for_timeout(500)
        check(third == page.evaluate(shown) == 'a', 'also when a third with that title comes before it, and when it goes '
              '(%r, %r)' % (third, page.evaluate(shown)))
        loose = '\\inputleannode{c}\n' + parts                    # c stands before the first chapter
        write_tree(twins, {'blueprint/src/content.tex': loose})
        page.click('#outline .orow:has-text("Outside any chapter")')
        page.wait_for_timeout(300)
        before = page.evaluate(shown)
        write_tree(twins, {'A.lean': tagged('a', 'b', 'c', 'd', 'e', 'f')})
        happens(page, HAS % 'f')
        page.wait_for_timeout(500)
        check(before == page.evaluate(shown) == 'c', 'also at the results that stand before the first chapter '
              '(%r, %r)' % (before, page.evaluate(shown)))
        page.evaluate("LeanBrowse.state.readGroup = [...LeanBrowse.state.graph.groups].find(([, group]) => "
                      "group.title === 'Examples')[0]; LeanBrowse.renderRead()")

        # sections with text only: by their labels, and without these in their order
        def prose(*texts):
            return parts + '\\chapter{Two}\n' + ''.join('\\section{Notes}%s\n' % text for text in texts)
        text_shown = """(({ graph, readGroup }) => graph.groups.get(readGroup).title === 'Notes'
            && document.querySelector('#read-body').innerText.includes('Second.'))(LeanBrowse.state)"""
        kept = []
        for k, (then, now) in enumerate([
                (('First.', 'Second.'), ('First.', 'Second.')),
                (('\\label{n}First.', '\\label{n}Second.'), ('\\label{n}First.', '\\label{n}Second.')),
                (('\\label{n}First.', '\\label{n}Second.'), ('First.', '\\label{n}Second.')),
                (('\\label{n1}First.', '\\label{n2}Second.'), ('\\label{n0}New.', '\\label{n1}First.', '\\label{n2}Second.'))]):
            for step, texts in enumerate((then, now)):
                name = 'p%d%d' % (k, step)
                write_tree(twins, {'A.lean': tagged('a', 'b', name), 'blueprint/src/content.tex': prose(*texts)})
                read = happens(page, HAS % name)
                page.wait_for_timeout(500)
                if not step:
                    page.evaluate('''() => { const { state } = LeanBrowse;
                        state.readGroup = [...state.graph.groups].filter(([, group]) => group.title === 'Notes')[1][0];
                        LeanBrowse.renderRead(); }''')
                kept.append(read and page.evaluate(text_shown))
        check(all(kept), 'and of such sections that hold only text, too (%s)' % kept)
        with held(page, '**/api/project?*') as reading:
            page.reload(wait_until='commit')
            waits_in(page, reading)
            page.evaluate("location.hash = ''")
            page.wait_for_timeout(300)
        check(happens(page, 'LeanBrowse.state.project'), 'the first project still opens if the address loses its end '
              'while it is read')

    top_card = """() => { const view = document.querySelector('#view-read').getBoundingClientRect().top;
        const card = [...document.querySelectorAll('#read-body .rc')].find(e => e.getBoundingClientRect().bottom > view);
        return [LeanBrowse.state.graph.nodes[card.dataset.n].id, Math.round(card.getBoundingClientRect().top - view),
                document.querySelectorAll('#read-body details[open]').length]; }"""
    stand_in = {'declarations': {'Nat.succ': {'docLink': './Init/Prelude.html#Nat.succ', 'kind': 'ctor'}}}
    with opened(browser, project) as (page, _):
        page.click('#views [data-view="read"]')
        page.click('#outline .orow:has-text("Long")')
        moved = []
        for k, (scroll, at) in enumerate((('r09', 40), ('r22', 5), ('r37', 80))):
            page.evaluate("""([id, at]) => { const view = document.querySelector('#view-read');
                for (const fold of document.querySelectorAll('#read-body details.support')) fold.open = true;
                const card = document.querySelector('#rc-' + LeanBrowse.state.graph.idIndex.get(id));
                for (let k = 0; k < 3; k++) { card.scrollIntoView(); }
                view.scrollTop += at; }""", [scroll, at])
            page.wait_for_timeout(500)
            page.evaluate("id => { for (const fold of document.querySelectorAll('#rc-' + "
                          "LeanBrowse.state.graph.idIndex.get(id) + ' details')) fold.open = true; }", scroll)
            page.wait_for_timeout(300)
            before = page.evaluate(top_card)
            read_again('n%d' % k)
            after = page.evaluate(top_card)
            if before[0] != after[0] or abs(before[1] - after[1]) > 1 or before[2] != after[2] or before[2] < 2:
                moved.append((before, after))
        check(not moved, 'in Read, a long chapter stays where it is when the project is read again, and what was '
              'unfolded stays so (%s)' % (moved or 'at three places'))

        # To check, with results added before others that it lists
        write_tree(project, {'Many.lean': 'import Mathlib\n' + tagged(*('s%02d' % k for k in range(60))),
                             **{'F%d.lean' % k: 'import Mathlib\n' + tagged('f%d' % k) for k in range(4)}})
        happens(page, HAS % 'f3')
        page.wait_for_timeout(700)
        page.keyboard.press('4')
        page.evaluate("""() => { document.querySelector('[data-module="Mathlib"] details').open = true;
            const card = document.querySelector(`#check-body [data-n="${LeanBrowse.state.graph.idIndex.get('s40')}"]`);
            card.scrollIntoView(); document.querySelector('#view-check').scrollTop += 9; card.focus({ preventScroll: true }); }""")
        place = """id => { const view = document.querySelector('#view-check').getBoundingClientRect().top, { nodes } = LeanBrowse.state.graph;
            const card = [...document.querySelectorAll('#check-body .nd')].find(e => (id ? nodes[e.dataset.n].id === id
                : e.getBoundingClientRect().bottom > view));
            const { n } = document.activeElement.dataset;
            return [nodes[card.dataset.n].id, Math.round(card.getBoundingClientRect().top - view), n && nodes[n].id,
                    [...document.querySelectorAll('.module:has(details[open])')].map(e => e.dataset.module).join()]; }"""
        before, counted = page.evaluate(place), "document.querySelectorAll('#check-body .nd').length"
        count = page.evaluate(counted)
        write_tree(project, {'Extra.lean': 'import Aesop\n' + tagged('e0', 'e1', 'e2', 'e3')})
        happens(page, HAS % 'e3')
        page.wait_for_timeout(700)
        after = page.evaluate(place, before[0])
        # to a pixel: WebKit scrolls by whole ones
        check(before[0] == after[0] and abs(before[1] - after[1]) <= 1 and before[2:] == after[2:] == ['s40', 'Mathlib'] and page.evaluate(counted) == count + 4,
              'To check keeps its place, the keyboard focus and the lists of files that are open, and lists the '
              'new results (%s, %s)' % (before, after))
        # and the folds of the untagged declarations, more than show at once, with the focus on one of them
        helpers = ''.join('def u%02d : Nat := %d\n' % (k, k) for k in range(20))
        use = 'import Architect\nimport U%s\n@[blueprint "%s"]\ntheorem %s : ' + ' + '.join('u%02d' % k for k in range(20)) + ' = 0 := sorry\n'
        write_tree(project, {'U2.lean': helpers, 'V2.lean': use % (2, 'v2', 'v2')})
        happens(page, HAS % 'v2')
        page.wait_for_timeout(700)
        page.evaluate("""() => { document.querySelector('[data-file="U2.lean"]').open = true;
            const card = document.querySelector(`[data-untagged='["U2.lean","u07"]']`);
            card.scrollIntoView(); document.querySelector('#view-check').scrollTop += 9;
            card.querySelector('button').focus({ preventScroll: true }); }""")
        place = """() => [Math.round(document.querySelector(`[data-untagged='["U2.lean","u07"]']`).getBoundingClientRect().top),
            (document.activeElement.closest('[data-untagged]') || { dataset: {} }).dataset.untagged,
            [...document.querySelectorAll('.by-file')].map(e => e.dataset.file + ' ' + e.open).join()]"""
        before = page.evaluate(place)
        more = helpers.replace('def u', 'def a')
        write_tree(project, {'U1.lean': more, 'V1.lean': (use % (1, 'v1', 'v1')).replace(': u', ': a').replace('+ u', '+ a')})
        happens(page, HAS % 'v1')
        page.wait_for_timeout(700)
        after = page.evaluate(place)
        check(abs(before[0] - after[0]) <= 1 and before[1] == after[1] and before[1:] == ['["U2.lean","u07"]', 'U2.lean true'] and after[2] == 'U1.lean false,U2.lean true',
              'and so do the untagged declarations: their place, the keyboard focus and the files that are open (%s, %s)' % (before, after))
        page.evaluate("document.querySelector('[data-file=\"U1.lean\"] summary').focus()")
        write_tree(project, {'U1.lean': more.replace('Nat := 3\n', 'Nat := sorry\n')})
        is_marked = happens(page, "document.querySelector('[data-file=\"U1.lean\"] summary .risk')")
        page.wait_for_timeout(700)
        is_focused = page.evaluate("document.activeElement.matches('[data-file=\"U1.lean\"] > summary')")
        check(is_marked and is_focused, 'the line of a file keeps the keyboard focus when its marks change (%s, %s)' % (is_marked, is_focused))
        page.focus("""[data-untagged='["U2.lean","u07"]'] button""")
        page.keyboard.press('Enter')
        source = page.evaluate("['.src', 'pre'].map(part => document.querySelector('#source-box ' + part).textContent.trim())")
        page.keyboard.press('Escape')
        check(source == ['U2.lean:8 · 1 line', 'def u07 : Nat := 7'], 'and its button shows the Lean code of the same declaration as before (%s)' % source)
        # an instance without a name has its line in its id, where another can stand after the next reading
        instance = '@[blueprint] instance : Inhabited %s := ⟨%s⟩\n'
        write_tree(project, {'I.lean': 'import Architect\n' + instance % ('Nat', 7)})
        happens(page, HAS % 'I.instance@L2')
        page.wait_for_timeout(700)
        page.evaluate("""() => document.querySelector(`#check-body [data-n="${LeanBrowse.state.graph.idIndex.get('I.instance@L2')}"]`).focus()""")
        write_tree(project, {'I.lean': 'import Architect\n' + instance % ('Bool', 'true') + instance % ('Nat', 7)})
        happens(page, HAS % 'I.instance@L3')
        page.wait_for_timeout(700)
        chosen = page.evaluate('(LeanBrowse.state.graph.nodes[document.activeElement.dataset.n] || {}).id')
        check(chosen == 'I.instance@L3', 'an instance without a name keeps the keyboard focus when another comes to stand on its line (%s)' % chosen)
        page.focus('[data-module="Mathlib"] summary')
        write_tree(project, {**{'Extra%d.lean' % k: 'import Aesop\n' + tagged('g%d' % k) for k in range(4)}})
        happens(page, HAS % 'g3')
        page.wait_for_timeout(700)
        module = page.evaluate("(document.activeElement.closest('[data-module]') || { dataset: {} }).dataset.module")
        check(module == 'Mathlib', 'the list of files with the keyboard focus keeps it when a library with such a list '
              'comes before it (%s)' % module)

        page.route('**/declaration-data.bmp', lambda route: route.fulfill(
            json=stand_in, headers={'Access-Control-Allow-Origin': '*'}))
        page.click('#views [data-view="map"]')
        ask(page, 'select', 'r05')
        page.evaluate('() => LeanBrowse.useOnlineIndex()')
        happens(page, "LeanBrowse.state.project.lib.source === 'index'")
        folds = "() => [...document.querySelectorAll('#detail-body > section > details')].map(fold => fold.open)"
        page.evaluate("() => { for (const fold of document.querySelectorAll('#detail-body > section > details')) "
                      "fold.open = !fold.open; }")
        page.locator('#detail-body summary').nth(1).focus()
        focus = "() => { const e = document.activeElement; return [e.localName, e.textContent.slice(0, 12)]; }"
        before = page.evaluate(folds), page.evaluate(focus)
        read_again('m1')
        after = page.evaluate(folds), page.evaluate(focus)
        check(before == after and before[1][0] == 'summary' and True in before[0] and False in before[0],
              'the details panel keeps what is folded, and the keyboard focus (%s, %s)' % (before, after))
        source = page.evaluate('LeanBrowse.state.project.lib.source')
        check(source == 'index', 'the online list of library names stays in use (%s)' % source)

        page.locator('#map .grp').last.focus()
        focus = "() => (document.activeElement.querySelector('.gt') || document.activeElement).textContent"
        before = page.evaluate(focus)
        read_again('m2')
        after = page.evaluate(focus)
        check(before == after and len(before) < 30, 'a box of the map keeps the keyboard focus (%r, %r)' % (before, after[:40]))

        ask(page, 'select', 'r12')
        page.evaluate("() => { LeanBrowse.focusView.pathTo = LeanBrowse.state.graph.idIndex.get('r08'); }")
        page.click('#views [data-view="focus"]')
        page.wait_for_timeout(400)
        page.click('#view-focus [data-zoom="1.25"]')
        page.wait_for_timeout(500)
        in_focus = """() => { const { graph, selected } = LeanBrowse.state, { pathTo, canvas } = LeanBrowse.focusView;
            const box = document.querySelector('#focus .nd.r-self').getBoundingClientRect();
            return [graph.nodes[selected].id, pathTo == null ? null : graph.nodes[pathTo].id,
                    Math.round(100 * canvas.zoom), Math.round(box.left), Math.round(box.top)]; }"""
        before = page.evaluate(in_focus)
        read_again('m3')
        after = page.evaluate(in_focus)
        check(before == after and before[1] == 'r08',
              'Focus keeps its zoom, its place and the other end of “Path to…” (%s, %s)' % (before, after))


def last_chosen_wins(browser, tmp):
    """Of projects chosen one after another, the last one opens, whichever answers first."""
    folders = [os.path.join(tmp, name) for name in ('Alpha', 'Beta', 'Gamma')]
    for folder in folders:
        write_tree(folder, {'A.lean': tagged('a', 'b')})

    def choose(name):
        cancel_opening(page)
        page.click('#project > button')
        page.click('[data-project="%s"]' % name)

    def shown():
        page.wait_for_timeout(1000)
        return page.evaluate('LeanBrowse.state.id'), page.evaluate('location.hash').split('/')[0]

    with opened(browser, *folders, shows='alpha') as (page, _):
        with held(page, '**/api/project?id=beta') as waiting:
            choose('beta')
            waits_in(page, waiting)
            choose('gamma')
            happens(page, "LeanBrowse.state.id === 'gamma'")
            type_text(page, 'b', 'Typed in Gamma.')
        served = shown() + (typed_text(page),)
        page.click('#detail-body [data-act="cancel-edit"]') if served[2] else None
        with held(page, '**/first-project.js') as waiting:
            choose('first-project')
            waits_in(page, waiting)
            choose('beta')
            happens(page, "LeanBrowse.state.id === 'beta'")
        cached = shown()
        with held(page, '**/api/project?id=gamma') as waiting:
            choose('gamma')
            waits_in(page, waiting)
            cancel_opening(page)
            open_folder(page, folders[0])
        folder = page.wait_for_timeout(1000), page.evaluate('LeanBrowse.state.id')
        check(served == ('gamma', '#gamma', 'Typed in Gamma.') and cached == ('beta', '#beta') and folder[1].startswith('local.'),
              'the project chosen last stays, with what was typed in it, when one chosen before arrives after it: served, a '
              'cached copy, or before a folder (%s, %s, %s)' % (served, cached, folder[1]))

        # the browser still lists a folder when the reader goes back to the one opened before
        with page.expect_file_chooser() as chooser:
            choose('@folder')
        choose(folder[1])
        waits = page.evaluate("document.getElementById('loading').hidden ? '' : document.querySelector('#loading p').textContent")
        chooser.value.set_files(folders[1])
        page.wait_for_timeout(1000)
        name = page.evaluate('LeanBrowse.state.source.name')
        check(waits == '' and name == 'Alpha', 'a folder that is listed late does not replace the opened one that was chosen '
              'after it (%r, %s)' % (waits[:40], name))

        choose('alpha')
        wait_until(page, 'isShowing', 'alpha')
        with held(page, '**/api/project?id=alpha') as waiting:
            write_tree(folders[0], {'A.lean': tagged('a', 'b', 'more')})
            waits_in(page, waiting)
            choose('gamma')
            happens(page, "LeanBrowse.state.id === 'gamma'")
        during = shown()
        choose('alpha')
        wait_until(page, 'isShowing', 'alpha')
        check(waiting and during == ('gamma', '#gamma') and page.evaluate(HAS % 'more'),
              'a project opened while another is read again stays (%s)' % (during,))

        # the project is changed while Apply writes, and the write is refused
        stage_text(page, 'b', 'Mine.')
        write_tree(folders[0], {'A.lean': tagged('b')})
        page.click('[data-act="review"]')
        with held(page, '**/api/edits') as waiting:
            page.click('[data-act="apply"]')
            waits_in(page, waiting)
            choose('gamma')
            happens(page, "LeanBrowse.state.id === 'gamma'")
        told = happens(page, SAYS % '“Alpha”') and ask(page, 'text', '#toast span')
        choose('alpha')
        wait_until(page, 'isShowing', 'alpha')
        check(told and 'Nothing was written' in told and page.evaluate('[...LeanBrowse.state.staged.keys()]') == ['id b'],
              'when Apply is refused after another project was opened, the page says so, and the edit stays staged (%s)' % told)


def when_it_cannot_follow(browser, tmp):
    """tools/serve.py stops, starts again, or cannot give the project: the page says so once, and asks no more than it
    needs to."""
    project = os.path.join(tmp, 'Following')
    write_tree(project, {'A.lean': tagged('a')})
    with opened(browser, project) as (page, port):
        page.evaluate(NOTE_MESSAGES)
        page.route('**/api/stamp?*', lambda route: route.fulfill(status=503, json={'error': 'a folder went away'}))
        told = happens(page, SAYS % 'a folder went away', 15)
        page.wait_for_timeout(700)
        times = page.evaluate('said.length')
        page.unroute('**/api/stamp?*')
        check(told and times == 1 and happens(page, "document.querySelector('#toast').hidden", 6),
              'when tools/serve.py cannot say whether files have changed, the page says so once, until it can (%d)' % times)

        # a limit passed: read once, not at every question
        asked = []

        def too_large(route):
            asked.append(route)
            route.fulfill(status=413, json={'error': 'too large'})

        page.route('**/api/project?*', too_large)
        write_tree(project, {'A.lean': tagged('a', 'b')})
        told = happens(page, SAYS % 'too large')
        page.wait_for_timeout(900)
        times = len(asked)
        page.unroute('**/api/project?*')
        write_tree(project, {'A.lean': tagged('a', 'b', 'c')})
        check(told and times == 1 and happens(page, HAS % 'c'),
              'a project past a limit is asked for again only when a file changes (%d)' % times)

        # a file that went away for a moment: quietly again
        page.evaluate('() => { said.length = 0; }')
        page.route('**/api/project?*', lambda route: route.fulfill(status=503, json={'error': 'went away'}), times=1)
        write_tree(project, {'A.lean': tagged('a', 'b', 'c', 'd')})
        read = happens(page, HAS % 'd')
        said = page.evaluate('said')
        check(read and len(said) == 1 and 'went away' not in said[0],
              'a file that goes away while the project is read again is no message: the page asks again (%s)' % said)

        # “Open a folder…” waits for the browser, while a file changes
        with page.expect_file_chooser():
            page.click('#project > button')
            page.click('[data-project="@folder"]')
        write_tree(project, {'A.lean': tagged('a', 'b', 'c', 'd', 'e')})
        page.wait_for_timeout(900)
        waits = page.is_visible('#loading') and 'Waiting for the browser' in ask(page, 'text', '#loading')
        page.evaluate("() => document.querySelector('#folder-input').dispatchEvent(new Event('cancel'))")
        check(waits and happens(page, HAS % 'e') and page.is_hidden('#loading'),
              'while “Open a folder…” waits for the browser, the message that it waits stays; a change is read after it')

        # files that keep changing, as in the middle of a build: another stamp each time
        asked, stamps = [], iter(range(1000))
        page.route('**/api/stamp?*', lambda route: route.fulfill(json={'stamp': 'changing-%d' % next(stamps)}))
        page.on('request', lambda request: asked.append(request.url) if '/api/project?' in request.url else None)
        page.wait_for_timeout(900)
        page.unroute('**/api/stamp?*')
        times = next(stamps)
        check(times > 2 and not asked, 'while files keep changing, as in a build, the page does not read them: only '
              'once two answers are the same (%d answers)' % times)

        # a new server at the same address has another token
        questions = []
        page.on('request', lambda request: questions.append(request.url) if '/api/' in request.url else None)
        page.route('**/api/stamp?*', lambda route: route.fulfill(status=403, json={'error': 'wrong or missing token'}))
        told = happens(page, SAYS % 'Open the address that it printed')
        questions.clear()
        page.wait_for_timeout(700)
        check(told and not questions, 'after tools/serve.py was started again, the page says to open the address that it '
              'printed, and asks no more (%d)' % len(questions))


# ---------------------------------------------------------------- through the page

def edit_through_page(browser, address, project):
    page = new_page(browser, viewport={'width': 1300, 'height': 900})
    errors = watch(page, console=True)
    page.goto(address)
    wait_until(page, 'isShowing', 'served')
    warning = ask(page, 'text', '.welcome .note.warn')
    check('the page reads the project again by itself' in warning and 'cache.py' not in warning,
          'a project that tools/serve.py serves is read again when its files change, and its warning says so')
    reload_asks_first(page)
    edit_one_result(page, project)
    edit_shared_tag(page, project)
    edit_mixed_lines(page, project)
    edit_quoted_string(page, project)
    keep_typed_text(page)
    leave_review(page)
    no_errors(errors)
    page.close()


def open_editor(page, label):
    ask(page, 'select', label)
    page.click('[data-act="edit"]')


def apply_changes(page):
    page.click('[data-act="apply"]')
    wait_until(page, 'hasApplied')


def reload_asks_first(page):
    """Edits that are typed or staged live in the page alone, so the browser asks before it leaves the page, and does
    not once there are none."""
    asked = []

    def answer(dialog):
        asked.append(dialog.type)
        dialog.dismiss()
    page.on('dialog', answer)

    def leave():
        """Whether the browser asks when the page is left. The reader answers that they stay."""
        asked.clear()
        page.evaluate("setTimeout(() => { location.href = '/docs/images/map-light.png'; })")
        for _ in range(50):                              # until it asks, or for five seconds
            page.wait_for_timeout(100)
            if asked:
                break
        return asked == ['beforeunload'] and page.evaluate('!!window.LeanBrowse')
    open_editor(page, 'MyNat.zero_add')
    page.fill('[data-f="statement"]', 'Typed.')
    typed = leave()
    page.click('[data-act="stage"]')
    staged = leave()
    kept = page.evaluate('LeanBrowse.state.staged.size')
    page.click('#detail [data-act="discard"]')
    page.evaluate("window.dispatchEvent(window.left = new Event('beforeunload', { cancelable: true }))")
    without = page.evaluate('window.left.defaultPrevented')
    page.remove_listener('dialog', answer)
    check(typed and staged and kept == 1 and not without, 'the browser asks before the page is left with an edit typed or '
          'staged, and only then (%s, %s, %s)' % (typed, staged, not without))


def edit_one_result(page, project):
    open_editor(page, 'MyNat.zero_add')
    page.fill('[data-f="statement"]', 'ends -/ early')
    page.click('[data-act="stage"]')
    warning = ask(page, 'text', '.edit .note.warn')
    page.fill('[data-f="statement"]', 'For every $n$, $0 + n = n$, checked by the editor.')
    page.select_option('[data-h="size"]', 'large')
    page.click('[data-act="stage"]')
    page.click('[data-act="review"]')
    review = ask(page, 'text', '#detail-body')
    apply_changes(page)
    check('-/' in warning and '1 file will change' in review and 'Example/MyNat.lean' in review,
          'the page refuses text that would break the file, then, before writing, shows which file will change')

    read_back = ask(page, 'statementAndSize', 'MyNat.zero_add')
    on_disk = read_text(project, 'Example', 'MyNat.lean')
    check(read_back == ['For every $n$, $0 + n = n$, checked by the editor.', 'large']
          and ask(page, 'openProject')['hasSelection']
          and 'checked by the editor. -/' in on_disk and '-- leanbrowse: size = large' in on_disk,
          'Apply writes the file, and the page reads the project again with the result still selected')


def edit_shared_tag(page, project):
    """Two results with one tag: a change to it through one is the other's too. A library declaration has only a tag."""
    open_editor(page, 'sa')
    page.fill('[data-f="statement"]', 'New shared.')
    page.click('[data-act="stage"]')
    open_editor(page, 'sb')
    shown = page.input_value('[data-f="statement"]')
    shared_note = ask(page, 'text', '.edit')
    page.select_option('[data-h="size"]', 'large')
    page.click('[data-act="stage"]')
    open_editor(page, 'ext:succ')
    library_note = ask(page, 'text', '.edit')
    fields_beside_tag = page.locator('.edit [data-h], .edit [data-f="doc"]').count()
    page.click('[data-act="cancel-edit"]')
    page.click('[data-act="review"]')
    apply_changes(page)
    check(shown == 'New shared.' and 'and for sa. Its title' in shared_note
          and fields_beside_tag == 0 and 'library declaration' in library_note,
          "one tag for two results: the second one's editor shows the change staged through the first, "
          'and says the tag is shared; a library declaration offers only its tag')

    read_back = [ask(page, 'statementAndSize', label) for label in ('sa', 'sb')]
    expected = SHARED_LEAN.replace('Old shared.', 'New shared.')
    expected = expected.replace('def sb', '-- leanbrowse: size = large\ndef sb')
    check(read_back == [['New shared.', None], ['New shared.', 'large']]
          and read_text(project, 'Example', 'Shared.lean') == expected,
          'Apply writes the shared statement once and the hint above its own declaration; '
          'both results read it back')


def edit_mixed_lines(page, project):
    open_editor(page, 'mixed')
    page.fill('[data-f="statement"]', 'New.')
    page.click('[data-act="stage"]')
    page.click('[data-act="review"]')
    apply_changes(page)
    with open(os.path.join(project, 'Example', 'Mixed.lean'), 'rb') as f:
        written = f.read()
    check(written == MIXED_LEAN.replace(b'Old.', b'New.'),
          'in a file that mixes line endings, Apply changes the edited line and no other')


def edit_quoted_string(page, project):
    """A text in quotes is shown in the form as the reader reads it, and its escapes stay escapes in the file."""
    open_editor(page, 'lem:quoted')
    shown = page.input_value('[data-f="statement"]')
    page.fill('[data-f="statement"]', shown + ' Three.')
    page.click('[data-act="stage"]')
    page.click('[data-act="review"]')
    apply_changes(page)
    written = read_text(project, 'Example', 'Quoted.lean')
    check(shown == "One.\nIt's two." and written == QUOTED_LEAN.replace(r"\'s two.", "'s two. Three."),
          'a statement in quotes is edited as it reads, with its line break, which the file still writes as \\n (%r, %r)'
          % (shown, written.split('\n')[1]))


def keep_typed_text(page):
    """The details panel is drawn again for many reasons, and the form with it."""
    open_editor(page, 'MyNat.zero_add')
    page.fill('[data-f="statement"]', 'Half a sent')
    page.select_option('[data-h="size"]', 'huge')
    page.click('#top [data-level="2"]')
    page.click('#settings-btn')
    page.click('[data-pref="theme"] [data-v="dark"]')
    page.keyboard.press('Escape')
    typed = page.input_value('[data-f="statement"]'), page.input_value('[data-h="size"]')
    page.click('[data-act="cancel-edit"]')
    check(typed == ('Half a sent', 'huge'), 'what is typed in the form survives another level of detail or theme')


def leave_review(page):
    open_editor(page, 'MyNat.zero_add')
    page.fill('[data-f="title"]', 'Zero')
    page.click('[data-act="stage"]')
    page.click('[data-act="review"]')
    page.click('#project > button')
    page.click('[data-project="first-project"]')
    wait_until(page, 'isShowing', 'first-project')
    check(page.is_visible('#detail .how'), 'opening another project while reviewing changes leaves the review')
