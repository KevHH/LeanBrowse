"""What the checks share. Read this first, then any other file in this folder.

    check(ok, what)                     prints one line, and remembers a failure
    open_page, open_folder, ask, …      LeanBrowse in a hidden browser
    long_messages, messages_are_short   blocks of the page's own messages longer than MESSAGE_LIMIT
    logo_links, opens_in_new_tab, …     the logo (⌕), a link to the LeanBrowse website, on each page
    tab_icons, has_tab_icons            the icon of the browser's tab, on each page
    run_tool, serving                   the tools, such as tools/cache.py and tools/serve.py, run as a user runs them
    copy_scripts                        the files tools/cache.py wrote, to load into a page in place of data/
    write_tree, VERSO_SAMPLE            small projects made for a check

Needs tools/checks/in_page.js, which holds most of what the checks ask of the page's insides; page.py, progress.py,
same_reading.py and editing.py also read LeanBrowse, LeanBrowseConfig or LeanBrowseParser directly.
"""
import contextlib
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import urllib.parse

CHECKS =os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(CHECKS)
ROOT = os.path.dirname(TOOLS)                       # the folder that holds index.html
FIXTURES = os.path.join(TOOLS, 'fixtures')
EXAMPLE = os.path.join(ROOT, 'examples', 'first-project')
DISK_URL = pathlib.Path(ROOT, 'index.html').as_uri()

# The Content-Security-Policy of each page, whole: a word added to it can let a project's file run or send something.
# The website's pages and docs.html ask nothing of another site; index.html may read the lists of library names.
DOCS_POLICY = ("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
               "img-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'")
POLICY = DOCS_POLICY.replace("img-src 'self'", "img-src 'self' data:; connect-src 'self' https:")
POLICY_OF = "() => (document.querySelector('meta[http-equiv=\"Content-Security-Policy\"]') || {}).content || ''"

failures = []


def check(ok, what):
    print(('  ok   ' if ok else '  FAIL ') + what)
    if not ok:
        failures.append(what)


# ---------------------------------------------------------------- pages

HAS_OWN_COPIES = os.path.exists(os.path.join(ROOT, 'data', 'index.js'))


def new_page(browser, scripts=(), **options):
    """An empty page that will load in_page.js, then `scripts` (files), before whatever it opens."""
    options.setdefault('viewport', {'width': 1440, 'height': 900})
    page = browser.new_page(**options)
    for path in [os.path.join(CHECKS, 'in_page.js'), *scripts]:
        page.add_init_script(path=path)
    return page


def watch(page, console=False):
    """The list that script errors on a page will be added to; with console=True also what it logs as an error."""
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def on_console(message):
        # a fresh copy has no data/index.js (your own cached projects), and the browser logs that it is missing
        address = (message.location or {}).get('url', '')
        is_expected = not HAS_OWN_COPIES and address.endswith('data/index.js')
        if message.type == 'error' and not is_expected:
            errors.append(message.text)
    if console:
        page.on('console', on_console)
    return errors


def no_errors(errors):
    check(not errors, 'no script errors' + (': ' + ' | '.join(errors[:3]) if errors else ''))


def ask(page, question, *arguments):
    """Call a function of in_page.js in the page: its answer."""
    return page.evaluate('([name, values]) => LBCheck[name](...values)', [question, list(arguments)])


def wait_until(page, condition, *arguments, timeout=20000):
    """Wait until a function of in_page.js answers true."""
    page.wait_for_function('([name, values]) => LBCheck[name](...values)', arg=[condition, list(arguments)],
                           timeout=timeout)


def open_page(browser, url, console=False, **options):
    """Open LeanBrowse and wait until it shows a project: (page, the list of its script errors)."""
    page = new_page(browser, **options)
    errors = watch(page, console)
    page.goto(url)
    wait_until(page, 'isReady')
    return page, errors


# How long a browser may take to list a real project's folder: Chromium took 104 seconds for the 148,212 files of a
# cliquefree with its .lake, on a busy computer.
LISTING_MS = 300000


def cancel_opening(page):
    """While a project opens, nothing can be clicked until that is cancelled."""
    if page.is_visible('#loading'):
        page.keyboard.press('Escape')


def choose_folder(page, folder):
    """Answer the page's “Open a folder…” with `folder`."""
    page.click('#project > button')
    with page.expect_file_chooser() as chooser:
        page.click('[data-project="@folder"]')
    chooser.value.set_files(folder, timeout=LISTING_MS)


def open_folder(page, folder):
    choose_folder(page, folder)
    wait_until(page, 'isShowingFolder', os.path.basename(folder), timeout=60000)


def open_files(page, name, files):
    """Open a small project of `files`, a dict from path to text, as a folder called `name`."""
    with tempfile.TemporaryDirectory() as tmp:
        write_tree(os.path.join(tmp, name), files)
        open_folder(page, os.path.join(tmp, name))


def sooner(*delays):
    """A script after which the page waits only a tenth of these `delays`, in milliseconds."""
    return """(() => { const wait = window.setTimeout, delays = %s;
      window.setTimeout = (run, ms, ...rest) => wait(run, delays.includes(ms) ? ms / 10 : ms, ...rest); })()""" \
        % list(delays)


# The most characters that a block of the page's own messages may hold: a paragraph, an item of a list, or a line of
# its own. About five lines of a note in the details panel; a longer warning or explanation comes in short paragraphs,
# or as a list.
MESSAGE_LIMIT = 280


def long_messages(page):
    """Each block of the page's own messages, warnings and explanations (messageBlocks in in_page.js) longer than
    MESSAGE_LIMIT, named by where it shows and its first words, with its length."""
    return {'%s: “%s…” (%d characters)' % (where, text[:60], len(text))
            for where, text in ask(page, 'messageBlocks') if len(text) > MESSAGE_LIMIT}


def messages_are_short(found, where):
    """Check that no state of the page looked at had a block that long: `found` holds what long_messages() gave."""
    check(not found, 'the page’s own warnings and explanations %s come in paragraphs or items of a list of at most '
          '%d characters%s' % (where, MESSAGE_LIMIT, ' (too long: %s)' % '; '.join(sorted(found)) if found else ''))


def screenshot(page, folder, name):
    """Save a picture of the page when --shots names a folder for them."""
    if folder:
        page.screenshot(path=os.path.join(folder, name + '.png'))


# ---------------------------------------------------------------- the logo, a link to the LeanBrowse website

def logo_links(page):
    """The link around each logo (⌕) of the page: [its address, target, rel (sorted), aria-label, title, whether the
    glyph is hidden from screen readers]; None for a logo in no link."""
    return page.evaluate('''() => [...document.querySelectorAll('.logo')].map(logo => {
        const link = logo.closest('a[href]');
        return link && [link.getAttribute('href'), link.target, [...link.relList].sort(),
                        link.getAttribute('aria-label'), link.title, logo.getAttribute('aria-hidden') === 'true'];
    })''')


def is_logo_link(found, address, label='LeanBrowse website'):
    """Whether `found`, an entry of logo_links(), leads to `address` in a new tab, passing on neither this page nor
    its address, named `label` for screen readers and in a tooltip."""
    return found == [address, '_blank', ['noopener', 'noreferrer'], label, label, True]


def focus_shows(page, start, selector):
    """Shift+Tab from `start` (Option+Shift+Tab in Safari, whose Tab skips links unless asked otherwise): whether it
    focuses `selector`, which then shows keyboard focus as an outline. With what was focused, for a message."""
    seen = [False, 'nothing: there is no %s' % start]
    for key in ('Shift+Tab', 'Alt+Shift+Tab'):
        if not page.locator(start).count():
            break
        page.focus(start)
        page.keyboard.press(key)
        seen = page.evaluate('''selector => { const element = document.activeElement, style = getComputedStyle(element);
            return [element.matches(selector) && element.matches(':focus-visible') && style.outlineStyle !== 'none'
                    && parseFloat(style.outlineWidth) > 0, element.outerHTML.slice(0, 60)]; }''', selector)
        if seen[0]:
            break
    return seen


def opens_in_new_tab(page, selector):
    """Click `selector`, a link to another site: [the address of the new tab it opens, whether that tab knows the
    page that opened it, the Referer sent with each page asked of other sites, whether this page stays where it was].
    The other site is not asked: an empty page answers in its place, so that this works offline."""
    sent, own = [], urllib.parse.urlsplit(page.url)[:2]

    def other_site(url):
        return url.startswith(('https:', 'http:')) and urllib.parse.urlsplit(url)[:2] != own

    def answer(route):
        if route.request.is_navigation_request():   # not a favicon that a browser may ask for
            sent.append(route.request.all_headers().get('referer'))
        route.fulfill(status=200, content_type='text/html', body='')
    page.context.route(other_site, answer)
    before = page.url
    try:
        with page.context.expect_page(timeout=5000) as opening:
            page.click(selector, timeout=5000)
        tab = opening.value
        tab.wait_for_load_state()
        seen = [tab.url, tab.evaluate('window.opener !== null'), sent, page.url == before]
        tab.close()
    except Exception as e:                              # no such link, or no new tab: the check says so
        seen = [str(e).splitlines()[0], None, sent, page.url == before]
    page.context.unroute(other_site, answer)
    return seen


# ---------------------------------------------------------------- the icon of the browser's tab

# The icons that each page declares, in this order: [rel, address, sizes, width, height]. The SVG is the logo drawn
# as shapes; the PNGs are for a browser without SVG icons, and for a phone's home screen.
ICONS = [['icon', 'css/favicon-32.png', '32x32', 32, 32], ['icon', 'css/favicon.svg', None, 32, 32],
         ['apple-touch-icon', 'css/apple-touch-icon.png', None, 180, 180]]
ICON_FILES = tuple(address.rsplit('/', 1)[1] for _, address, *_ in ICONS)


def tab_icons(browser, url):
    """Open `url` and load each icon the page declares into an image of the page, under the page's own
    Content-Security-Policy, whose img-src Firefox applies to the tab's icon: [[rel, address, sizes, width, height]
    …], with a width and height of 0 for an icon that does not load and decode; and what went wrong meanwhile with an
    icon: each address that img-src blocked, each request for an icon that failed, and each message logged as an
    error or warning that names an icon or the policy."""
    page = new_page(browser)
    page.add_init_script('''window.__blockedImages = [];
        document.addEventListener('securitypolicyviolation', event => {
          if (event.effectiveDirective === 'img-src') window.__blockedImages.push(event.blockedURI); });''')
    wrong = []

    def is_icon(address):
        return urllib.parse.urlsplit(address).path.endswith(ICON_FILES + ('/favicon.ico',))
    page.on('requestfailed', lambda request: is_icon(request.url) and wrong.append('failed: ' + request.url))
    page.on('response', lambda answer: is_icon(answer.url) and answer.status >= 400
            and wrong.append('%d: %s' % (answer.status, answer.url)))
    named = re.compile('|'.join(map(re.escape, ICON_FILES + ('favicon.ico',))) + r'|Content.Security.Policy|img-src',
                       re.I)
    page.on('console', lambda message: message.type in ('error', 'warning') and named.search(message.text)
            and wrong.append(message.text))
    page.goto(url)
    icons = page.evaluate('''async () => {
        const links = [...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')];
        const icons = await Promise.all(links.map(async link => {
          const image = new Image();
          image.src = link.href;
          const decoded = await image.decode().then(() => true, () => false);
          return [link.rel, link.getAttribute('href'), link.getAttribute('sizes'),
                  decoded ? image.naturalWidth : 0, decoded ? image.naturalHeight : 0];
        }));
        await new Promise(resolve => setTimeout(resolve, 300));  // a blocked image is reported a moment later
        return icons;
    }''')
    wrong += ['blocked by img-src: ' + address for address in page.evaluate('window.__blockedImages')]
    page.close()
    return icons, wrong


def has_tab_icons(found):
    """Whether `found`, what tab_icons() saw, is LeanBrowse's icons, each loaded and decoded at its size, with
    nothing wrong; with what was seen, for a message, if not."""
    icons, wrong = found
    is_right = icons == ICONS and not wrong
    return is_right, '' if is_right else ': %s %s' % (icons, wrong[:3])


# ---------------------------------------------------------------- LeanBrowse's own tools

def run_tool(name, *arguments):
    """Run a file of tools/ to its end."""
    command = [sys.executable, os.path.join(TOOLS, name), *arguments]
    return subprocess.run(command, capture_output=True, text=True, timeout=120)


def copy_scripts(out, key):
    """The files that tools/cache.py wrote for one project: loaded into a page, they stand in for data/."""
    return [os.path.join(out, 'index.js'), os.path.join(out, key + '.js')]


@contextlib.contextmanager
def serving(project, *options, home=ROOT):
    """Run tools/serve.py on `project` for a while: (address, port, token). `options`: more arguments, also more
    projects. `home`: which copy of LeanBrowse."""
    script = os.path.join(home, 'tools', 'serve.py')
    command = [sys.executable, script, project, '--port', '0', '--no-browser', *options]
    process = subprocess.Popen(command, stdout=subprocess.PIPE, text=True)
    try:
        for line in process.stdout:
            found = re.search(r'Open (http://127\.0\.0\.1:(\d+)/\?token=(\S+))', line)
            if found:
                break
        else:
            raise RuntimeError('serve.py printed no address')
        yield found.group(1), int(found.group(2)), found.group(3)
    finally:
        process.terminate()


# ---------------------------------------------------------------- small projects

def write_tree(folder, files):
    """Write `files`, a dict from path to text, into `folder`."""
    for path, text in files.items():
        full = os.path.join(folder, *path.split('/'))
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, 'w', encoding='utf-8') as f:
            f.write(text)


def read_text(*path):
    with open(os.path.join(*path), encoding='utf-8') as f:
        return f.read()


# A small Verso Blueprint project, which must be refused although one of its files uses LeanArchitect: Verso's own
# @[blueprint] attribute looks the same. Written for these checks, not copied from Verso's template.
VERSO_SAMPLE = {
    'Sample/Ours.lean': 'import Architect\n@[blueprint (statement := /-- s -/)]\ntheorem ours : True := trivial\n',
    'lakefile.lean': '''import Lake
open Lake DSL

require VersoBlueprint from git "https://github.com/leanprover/verso-blueprint"@"v4.36.0"

package Sample

@[default_target]
lean_lib Sample
''',
    'Sample/Chapter.lean': '''import VersoManual
import VersoBlueprint

open Verso.Genre Manual Informal

#doc (Manual) "A sample" =>

:::definition "def:one"
The number $`1`.
:::
''',
    'Sample/Code.lean': '''import VersoBlueprint

/-- One equals itself. -/
@[blueprint "thm:one" (uses := ["def:one"])]
theorem one_eq : 1 = 1 := rfl
''',
}
