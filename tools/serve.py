#!/usr/bin/env python3
"""Serve LeanBrowse and one project folder on this computer; with --allow-edit, let the page edit it.

    python3 tools/serve.py ../My-Project [--allow-edit] [--port 8000] [--linked-build] [--no-browser]

For anyone who uses LeanBrowse; optional, and the only way to edit a project from the page. It prints an
address such as http://127.0.0.1:8000/?token=… and opens it. The page reads the project from this server,
fresh from disk each time, so there is no cache step and nothing is stale.

Standard library only, and tools/cache.py for which files to read. It runs nothing: no lake, no shell
commands. The rules it keeps:

- It listens on 127.0.0.1 only, so other computers cannot reach it.
- The project's files are given only to a request carrying the random token from the printed address,
  so other people's pages, and other users of this computer, cannot read them. LeanBrowse's own files
  are served to anyone who reaches the port, but never data/ (your cached copies), and no HTML page but
  index.html and, in a release's download, the docs.html beside it, with the files it links to (CONTRIBUTING.md
  and the example's files) and README.md as text. A project's own files are never served as files: the page
  gets them as JSON. A connection that sends nothing is closed after a while.
- Every request must name this server in its Host header, and a request that says where it comes
  from (Origin) must come from this server: this blocks websites that point a name of their own at
  127.0.0.1 (DNS rebinding). No other site may show its pages in a frame, and the address with the token
  is never sent on to another site (Referrer-Policy).
- It hands out the files tools/cache.py would collect: it follows a symbolic link only to a file inside the
  project that it hands out anyway, and a .lake folder that is a link only with --linked-build, for projects you
  trust. Nothing in .lake can be edited, whatever the project's settings say: it holds other projects.
- Without --allow-edit it writes nothing. With it, it accepts one kind of write, a list of edits
  {path, expected, text}, one for each file: `expected` is the file's text as the page read it, and `text`
  replaces it. Each path must be a .lean file this server handed out; if it is a symbolic link, the file it
  leads to must be one too, and that file is changed. The file must still begin with `expected` (text added at
  its end since then is kept). All
  edits are checked before any file is written; each file is written to a temporary file and moved into
  place, keeping its byte-order mark and permissions (but not setuid and the like), and its Windows line
  endings if it uses them throughout. A file that is no longer an ordinary file, such as a FIFO, is refused. If writing fails halfway, the answer says
  which files were written.

In reading order: reading the project, checking and writing edits (apply_edits), the server with its
request rules (Handler.refusal), and the command.
"""
import argparse
import codecs
import hmac
import http.server
import json
import os
import secrets
import stat
import sys
import tempfile
import threading
import urllib.parse
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import cache  # noqa: E402  (tools/cache.py: the same files the page and the cache read)

# The parts of LeanBrowse that are served: these files, and what is in these folders. Never data/, and no HTML page
# but index.html and docs.html, which only a release's download has beside it (tools/release.py) and to which its
# page's links lead: docs/ may hold pages of the author's own.
FILES = ('index.html', 'docs.html', 'leanbrowse.config.js')
FOLDERS = ('css/', 'js/', 'vendor/', 'examples/cached/', 'docs/')
# What docs.html links to beyond those, and README.md, which it does not link to: served, as text, only where a
# docs.html lies beside index.html, that is in a release's download. These are LeanBrowse's own files, never a
# project's.
WITH_DOCS = ('README.md', 'CONTRIBUTING.md')
WITH_DOCS_FOLDERS = ('examples/first-project/',)
TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/plain; charset=utf-8',          # a document that docs.html links to as Markdown
    '.lean': 'text/plain; charset=utf-8',        # the example's files, which docs.html links to
    '.toml': 'text/plain; charset=utf-8',
    '.png': 'image/png',                         # the pictures of the documents
    '.svg': 'image/svg+xml',
}
MAX_BODY = 8 * 1024 * 1024


def is_served(path):
    """Whether one of LeanBrowse's own files, as a path inside LeanBrowse with /, may be served."""
    if path in FILES or (path.startswith(FOLDERS) and not path.endswith('.html')):
        return True
    linked_from_docs = path in WITH_DOCS or (path.startswith(WITH_DOCS_FOLDERS) and not path.endswith('.html'))
    return linked_from_docs and os.path.isfile(os.path.join(ROOT, 'docs.html'))


def read_project(project, linked_build=False):
    """The files the page reads, fresh from disk, and the text of the project's own settings."""
    paths, skip, own, _ = cache.read_settings(project)
    return {
        'name': os.path.basename(os.path.abspath(project)),
        'files': cache.collect(project, paths, skip, linked_build),
        'own': own,
    }


# ---------------------------------------------------------------- editing

class WriteFailed(Exception):
    """Writing a file failed after the edits were checked; `written` are the paths written before it."""
    def __init__(self, path, written, error):
        super().__init__('%s could not be written: %s' % (path, error.strerror or error))
        self.written = written


class Refused(Exception):
    """An edit that is not allowed; nothing is written. `path` names the file when one is to blame."""
    def __init__(self, message, path=None):
        super().__init__(message)
        self.path = path


def file_to_edit(project, handed_out, edit):
    """The full path of the file an edit may change. Refuses any other."""
    if not isinstance(edit, dict):
        raise Refused('an edit must be an object')
    has_texts = all(isinstance(edit.get(key), str) for key in ('path', 'expected', 'text'))
    if not has_texts or not edit['expected']:
        raise Refused('an edit needs path, expected and text')
    path = edit['path']
    if not path.endswith('.lean') or path.startswith('/') or '\\' in path or '\0' in path:
        raise Refused('only .lean files inside the project can be edited', path)
    if path not in handed_out:
        raise Refused('not a file this server handed out', path)
    # a link may have been put there since: only a file that was handed out under its own name may change
    top = os.path.realpath(project)
    file = os.path.realpath(os.path.join(top, *path.split('/')))
    if file[len(top) + 1:].replace(os.sep, '/') not in handed_out or not file.startswith(top + os.sep):
        raise Refused('the file is reached through a symbolic link that leads elsewhere', path)
    return file


def edited_bytes(file, edit):
    """What `file` will hold after the edit, with its byte-order mark kept, and its Windows line endings if it uses
    them throughout."""
    # no symbolic link at the last step, and no waiting: a FIFO put there would block this thread for ever
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    try:
        handle = os.open(file, flags)
    except OSError:
        raise Refused('the file cannot be read: it was moved, or replaced by a link', edit['path'])
    with os.fdopen(handle, 'rb') as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            raise Refused('it is no longer an ordinary file', edit['path'])
        old_bytes = f.read()
    try:
        old_text = old_bytes.decode('utf-8-sig')
    except UnicodeDecodeError:
        raise Refused('the file is not UTF-8', edit['path'])
    if not old_text.startswith(edit['expected']):
        raise Refused('the file changed after the page read it: read the project again', edit['path'])
    added_since = old_text[len(edit['expected']):]
    new_text = edit['text'] + added_since
    # The page sends an edited field with \n. In a Windows file it becomes \r\n again; in a file that mixes the two
    # everything stays as the page sent it, so that no line outside the field changes.
    if old_text.count('\r\n') == old_text.count('\n') > 0:
        new_text = new_text.replace('\r\n', '\n').replace('\n', '\r\n')
    mark = codecs.BOM_UTF8 if old_bytes.startswith(codecs.BOM_UTF8) else b''
    return mark + new_text.encode('utf-8')


def replace_file(file, content):
    """Write a temporary file beside `file` and move it into place, so that no file is ever half written."""
    handle, temporary = tempfile.mkstemp(dir=os.path.dirname(file), prefix='.leanbrowse-', suffix='.tmp')
    try:
        with os.fdopen(handle, 'wb') as f:
            f.write(content)
        os.chmod(temporary, os.stat(file).st_mode & 0o777)      # not setuid, setgid or sticky
        os.replace(temporary, file)
    except BaseException:
        if os.path.exists(temporary):
            os.unlink(temporary)
        raise


def apply_edits(project, handed_out, edits):
    """Check every edit, then write. Returns the paths written. Raises Refused before writing anything."""
    if not isinstance(edits, list) or not edits:
        raise Refused('no edits')
    files = [file_to_edit(project, handed_out, edit) for edit in edits]
    if len(set(files)) < len(files):
        raise Refused('two edits change the same file')
    contents = [edited_bytes(file, edit) for file, edit in zip(files, edits)]
    written = []
    for file, content, edit in zip(files, contents, edits):
        try:
            replace_file(file, content)
        except OSError as error:
            raise WriteFailed(edit['path'], written, error)
        written.append(edit['path'])
    return written


# ---------------------------------------------------------------- the server

class Server(http.server.ThreadingHTTPServer):
    """Serves one project to the holder of one token. Port 0 picks a free port."""

    # the page asks for its forty or so files at once; Python's default line of 5 waiting connections refuses some of
    # them when this computer is slow to take them, and the page then lacks a script
    request_queue_size = 64

    def __init__(self, project, allow_edit, port, linked_build=False):
        super().__init__(('127.0.0.1', port), Handler)
        self.project = project
        self.allow_edit = allow_edit
        self.linked_build = linked_build
        self.token = secrets.token_urlsafe(24)
        self.own_names = {'127.0.0.1:%d' % self.server_port, 'localhost:%d' % self.server_port}
        self.handed_out = set()                    # the .lean files the page was given: only these can be edited
        self.lock = threading.Lock()               # held while that set changes, and while files are written


class Handler(http.server.BaseHTTPRequestHandler):
    """Answers one request."""
    server_version = 'LeanBrowse'
    sys_version = ''
    timeout = 30                                   # seconds: a connection that sends nothing holds no thread for ever

    def log_message(self, format, *args):          # quiet: no line for each request
        pass

    def do_GET(self):
        path = urllib.parse.urlsplit(self.path).path
        is_api = path.startswith('/api/')
        refusal = self.refusal(needs_token=is_api)
        if refusal:
            self.send(403, {'error': refusal})
        elif path == '/api/project':
            self.send_project()
        elif is_api:
            self.send(404, {'error': 'unknown'})
        else:
            self.send_own_file(path)

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        refusal = self.refusal(needs_token=True)
        if refusal:
            self.send(403, {'error': refusal})
        elif path != '/api/edits':
            self.send(404, {'error': 'unknown'})
        elif not self.server.allow_edit:
            self.send(403, {'error': 'this server was started without --allow-edit'})
        else:
            self.receive_edits()

    def do_PUT(self):
        self.send(405, {'error': 'not allowed'})

    do_DELETE = do_PATCH = do_PUT

    def refusal(self, needs_token):
        """Why this request is refused, or None. The reasons for these rules are in the header above."""
        if self.headers.get('Host') not in self.server.own_names:
            return 'this server answers only to its own address'
        origin = self.headers.get('Origin')
        if origin is not None and origin not in {'http://' + name for name in self.server.own_names}:
            return 'requests from other sites are refused'
        token = self.headers.get('X-LeanBrowse-Token', '')
        if needs_token and not hmac.compare_digest(token.encode('utf-8'), self.server.token.encode('utf-8')):
            return 'wrong or missing token'
        return None

    def send(self, code, body, content_type='application/json'):
        data = body if isinstance(body, bytes) else json.dumps(body).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cache-Control', 'no-store')
        # index.html holds the page's own Content-Security-Policy; this part can only be sent as a header:
        # no other site may show these pages in a frame. The address holds the token, so it is never sent on.
        self.send_header('Content-Security-Policy', "frame-ancestors 'none'")
        self.send_header('Referrer-Policy', 'no-referrer')
        self.end_headers()
        self.wfile.write(data)

    def send_project(self):
        # read under the lock, so that an older request that ends later cannot hand out an older set of files
        with self.server.lock:
            try:
                project = read_project(self.server.project, self.server.linked_build)
            except cache.TooLarge as too_large:       # past one of cache.py's limits: say which, keep serving
                return self.send(413, {'error': str(too_large)})
            self.server.handed_out = {f['path'] for f in project['files']
                                      if f['path'].endswith('.lean') and '.lake' not in f['path'].split('/')}
        project['editable'] = self.server.allow_edit
        self.send(200, project)

    def send_own_file(self, url_path):
        """One of LeanBrowse's own files: only those that is_served() allows (FILES, FOLDERS, and beside a docs.html
        WITH_DOCS and WITH_DOCS_FOLDERS), and never one a link leads to elsewhere."""
        path = urllib.parse.unquote(url_path).lstrip('/') or 'index.html'
        if path == 'data/index.js':                # the page asks for your cached copies; none are served
            return self.send(200, b'/* data/ is not served by tools/serve.py */\n', TYPES['.js'])
        if not is_served(path) or '..' in path.split('/') or '\0' in path or '\\' in path:
            return self.send(404, b'not found', 'text/plain')
        # where a link leads must be served too: a link in docs/ may not lead to data/
        root = os.path.realpath(ROOT)
        file = os.path.realpath(os.path.join(root, *path.split('/')))
        inside = os.path.relpath(file, root).replace(os.sep, '/')
        if not file.startswith(root + os.sep) or not is_served(inside) or not os.path.isfile(file):
            return self.send(404, b'not found', 'text/plain')
        with open(file, 'rb') as f:
            self.send(200, f.read(), TYPES.get(os.path.splitext(file)[1], 'application/octet-stream'))

    def receive_edits(self):
        try:
            length = int(self.headers.get('Content-Length') or 0)
            if length <= 0 or length > MAX_BODY:
                return self.send(413, {'error': 'no body, or too large'})
            body = json.loads(self.rfile.read(length).decode('utf-8'))
            edits = body.get('edits') if isinstance(body, dict) else None
            with self.server.lock:
                written = apply_edits(self.server.project, self.server.handed_out, edits)
        except Refused as refused:
            self.send(409, {'error': str(refused), 'path': refused.path})
        except WriteFailed as failed:
            self.send(500, {'error': str(failed), 'written': failed.written})
        except (ValueError, RecursionError):       # not a number, not JSON, nested too deeply, or half a character
            self.send(400, {'error': 'this is not a list of edits'})
        else:
            self.send(200, {'written': written})


# ---------------------------------------------------------------- the command

def main(argv=None):
    options = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    options.add_argument('project', help='the project folder, e.g. ../My-Project')
    options.add_argument('--allow-edit', action='store_true', help='let the page write edits to the .lean files')
    options.add_argument('--port', type=int, default=8000, help='0 picks a free port')
    options.add_argument('--linked-build', action='store_true',
                         help='also read a .lake folder that is a symbolic link, as in some git worktrees; '
                              'only for projects you trust')
    options.add_argument('--no-browser', action='store_true', help='print the address but do not open it')
    args = options.parse_args(argv)
    project = os.path.abspath(args.project)
    if not os.path.isdir(project):
        raise SystemExit('%s is not a folder' % project)
    reason = cache.why_refused(read_project(project)['files'])
    if reason:
        raise SystemExit('%s is not served: %s. LeanBrowse draws LeanArchitect blueprints only.' % (project, reason))

    server = Server(project, args.allow_edit, args.port, args.linked_build)
    url = 'http://127.0.0.1:%d/?token=%s' % (server.server_port, server.token)
    how = 'for editing: the page may write to its .lean files' if args.allow_edit else 'read-only'
    print('Serving %s %s.' % (project, how))
    print('Open %s' % url)
    print('Press Ctrl+C to stop.', flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
