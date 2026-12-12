"""Checks tools/serve.py: what it serves, what it refuses, what it writes, and editing a project through the page.

Most of it happens on a temporary copy of examples/first-project with a few awkward files added; the checks of a
download's docs.html use a made-up download and one that tools/release.py packages, and some read LeanBrowse's own
folder.
"""
import codecs
import http.client
import json
import os
import shutil
import socket
import stat
import sys
import tempfile
import threading

from checks.common import (EXAMPLE, TOOLS, VERSO_SAMPLE, ask, check, new_page, no_errors, read_text, run_tool,
                           serving, wait_until, watch, write_tree)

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


def make_project(tmp):
    project = os.path.join(tmp, 'first-project')
    shutil.copytree(EXAMPLE, project)
    write_tree(project, {
        'notes.txt': 'not Lean\n',
        'Example/Shared.lean': SHARED_LEAN,
        'Example/Swapped.lean': 'def swapped : Nat := 1\n',
        'Example/Plain.lean': 'def plain : Nat := 1\n',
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
            refused_edits(client, texts, project, tmp)
            odd_files(client, texts, project)
            written_edit(client, texts, project)
            edit_through_link(client, texts, project)
            failed_write(client, texts, project)
        with serving(project) as (_, port, token):
            text = texts['Example/MyNat.lean']
            check(Client(port, token).edit(('Example/MyNat.lean', text, text))[0] == 403,
                  'without --allow-edit, serve.py writes nothing')
        verso_is_refused(tmp)
        lake_is_not_edited(tmp)
        too_large_is_answered(tmp)
        stalled_connections()
        many_requests_at_once(project)
        with serving(project, '--allow-edit') as (address, _, _):
            token_leaves_address(browser, address)
            reload_keeps_address(browser, address)
            edit_through_page(browser, address, project)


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
                      'docs/getting-started.md': 'steps', 'data/copy.js': 'private'})
    os.symlink(os.path.join(home, 'data'), os.path.join(home, 'docs', 'data'))
    os.mkdir(os.path.join(home, 'tools'))
    for name in ('serve.py', 'cache.py'):
        shutil.copy(os.path.join(TOOLS, name), os.path.join(home, 'tools'))
    with serving(project, home=home) as (_, port, _):
        paths = ('/', '/docs/getting-started.md', '/docs/codebase.html', '/index.html.bak', '/docs/data/copy.js',
                 '/js%5C..%5Cdata%5Ccopy.js', '/docs.html')
        answers = [Client(port, '').request('GET', path) for path in paths]
    check([status for status, _ in answers] == [200, 200, 404, 404, 404, 404, 404] and answers[0][1] == b'page',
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
        policy = page.evaluate("(document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]') || {}).content")
        # every link of docs.html into the download, as a reader would follow it
        targets = page.evaluate('''() => [...new Set([...document.querySelectorAll('a[href]')]
          .map(a => a.getAttribute('href')).filter(href => !/^(#|[a-z]+:)/i.test(href))
          .map(href => href.split('#')[0]))]''')
        page.close()
        statuses = {target: status_of(port, target) for target in targets}
        project_file = status_of(port, 'NOTES.md')
    check(not missing and policy and "script-src 'self'" in policy,
          'docs.html of a download, through serve.py, finds all it asks for and keeps its own strict policy%s'
          % (': missing %s' % missing[:3] if missing else ''))
    broken = sorted(target for target, status in statuses.items() if status != 200)
    check(targets and not broken and project_file == 404,
          'every link of a download\'s docs.html into the download is served by serve.py (%d), and a file of the '
          'project is not%s' % (len(targets), ': not served %s' % broken[:4] if broken else ''))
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


def stalled_connections():
    """serve.py is set to close a connection that sends nothing for a while (Handler.timeout), so that one that never
    sends its request cannot hold a thread for ever. Only the setting is checked: no connection is left to stall."""
    sys.path.insert(0, TOOLS)
    import serve
    check(isinstance(serve.Handler.timeout, (int, float)) and 0 < serve.Handler.timeout <= 60,
          'serve.py is set to close a connection that sends nothing for %s seconds (Handler.timeout)'
          % serve.Handler.timeout)


def many_requests_at_once(project):
    """The page asks for its forty or so files at once. serve.py lets them wait in line rather than refuse some, even
    when it is slow to take them, as on a busy computer: 20 requests made before it takes any are all answered."""
    sys.path.insert(0, TOOLS)
    import serve
    server = serve.Server(project, False, 0)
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


# ---------------------------------------------------------------- through the page

def edit_through_page(browser, address, project):
    page = new_page(browser, viewport={'width': 1300, 'height': 900})
    errors = watch(page, console=True)
    page.goto(address)
    wait_until(page, 'isShowing', 'served')
    warning = ask(page, 'text', '.welcome .note.warn')
    check('reload the page' in warning and 'cache.py' not in warning,
          'a project that tools/serve.py serves is read again by reloading the page, and its warning says so')
    edit_one_result(page, project)
    edit_shared_tag(page, project)
    edit_mixed_lines(page, project)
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
    check(shown == 'New shared.' and 'and for sa:' in shared_note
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
