"""Checks the copies of opened folders that the browser keeps (js/app/kept.js), with small projects made here: that they
stay in the project menu after a reload and in a new tab, that a button there removes them, and that nothing breaks when
a copy is gone, late or replaced in another tab, or cannot be kept. hostile.py has the copies that another page wrote,
and same_reading.py checks that a site of one project does not touch the storage.
"""
import contextlib
import os
import re
import tempfile

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

from checks.common import (CHECKS, EXAMPLE, ask, cancel_opening, check, no_errors, open_folder, serving, wait_until,
                           watch, write_tree)

CLEAR = '#project-menu [data-act="clear-kept"]'
IS_GONE = 'This browser has no copy of that folder now. Choose “Open a folder…” again.'
# Everything in the storage, as text: what the menu lists, and the files
STORED = """() => new Promise(resolve => {
  const opening = indexedDB.open('leanbrowse-folders');
  opening.onupgradeneeded = () => opening.transaction.abort();       // there is none, and the check makes none
  opening.onerror = () => resolve([[], []]);
  opening.onsuccess = () => {
    const database = opening.result, work = database.transaction(['menu', 'files']);
    const found = ['menu', 'files'].map(table => work.objectStore(table).getAll());
    work.oncomplete = () => { database.close(); resolve(found.map(request => request.result)); };
  };
})"""


def lean_project(folder, package, *labels):
    """Write a small project with these results. `package`: the name in its lakefile."""
    write_tree(folder, {
        'lakefile.toml': 'name = "%s"\n' % package,
        'A.lean': 'import Architect\n' + ''.join('@[blueprint "%s" (statement := /-- S. -/)]\ntheorem t%d : True := '
                                                 'trivial\n' % (label, k) for k, label in enumerate(labels))})
    return folder


@contextlib.contextmanager
def one_browser(browser):
    """tab(url, script) opens a tab of one browser, whose storage all its tabs share. At the end, no tab had a script
    error or a promise that failed without anyone looking."""
    context, errors = browser.new_context(viewport={'width': 1440, 'height': 900}), []

    def tab(url, script=''):
        page = context.new_page()
        page.add_init_script(path=os.path.join(CHECKS, 'in_page.js'))
        page.add_init_script("window.unhandled = []; addEventListener('unhandledrejection', event => "
                             'window.unhandled.push(String(event.reason)));' + script)
        found = watch(page)
        page.on('close', lambda: errors.extend(found))
        page.goto(url)
        wait_until(page, 'isReady')
        return page
    yield tab
    for page in context.pages:
        errors.extend(page.evaluate('window.unhandled'))
        page.close()
    context.close()
    no_errors(errors)


def shows(page, label):
    """Whether the page comes to show the project that has a result with that label."""
    try:
        page.wait_for_function('label => LBCheck.isReady() && LeanBrowse.state.graph.idIndex.has(label)', arg=label,
                               timeout=8000)
        return True
    except Exception:
        return False


def opened(page, folder, label):
    """Open a folder, wait until the page has kept its copy, or could not, and return the folder's address, or '' if
    the page does not show it."""
    open_folder(page, folder)
    is_shown = shows(page, label)
    with contextlib.suppress(PlaywrightTimeoutError):            # some checks hold the copy back
        page.wait_for_function('''() => LeanBrowse.kept.some(copy => copy.id === LeanBrowse.state.id
            && copy.at >= LeanBrowse.state.source.at) || document.querySelector('#toast').textContent.includes(
            'could not keep')''', timeout=500)
    return page.evaluate('location.hash') if is_shown else ''


def menu(page):
    """The opened folders in the project menu, {address: what it says}, once another tab's changes are in it."""
    page.click('#project > button')
    page.wait_for_timeout(400)
    listed = {'#' + key: text for key, text in ask(page, 'projectMenu') if key.startswith('local')}
    ask(page, 'hide', '#project-menu')
    return listed


def choose(page, address):
    cancel_opening(page)
    page.click('#project > button')
    page.click('#project-menu [data-project="%s"]' % address[1:], timeout=5000)


def said(page):
    return ask(page, 'text', '#toast:not([hidden]) span')


def folders_stay(browser, url, tmp):
    """Two projects in folders called lean, and a third."""
    one = lean_project(os.path.join(tmp, 'one', 'lean'), 'alpha', 'one-a')
    two = lean_project(os.path.join(tmp, 'two', 'lean'), 'beta', 'two-a')
    other = lean_project(os.path.join(tmp, 'Other'), 'gamma', 'other-a')
    with one_browser(browser) as tab:
        page = tab(url)
        addresses = [opened(page, one, 'one-a'), opened(page, two, 'two-a'), opened(page, other, 'other-a')]
        listed = menu(page)
        check(list(listed) == addresses[::-1] and len(listed) == 3
              and all('copy kept in this browser, read ' in text for text in listed.values())
              and 'lean (alpha)' in listed[addresses[0]] and 'lean (beta)' in listed[addresses[1]],
              'three folders opened one after another, two of them called lean, are all in the menu, the last first: it '
              'names the Lake package, and says that a copy is kept and when it was read (%s)' % listed)
        check(all(re.fullmatch(r'#local\.[0-9a-f]{16}', address) for address in addresses),
              'each has an address of its own, which gives neither its name nor its title (%s)' % addresses)

        def goes(way, label):
            page.evaluate('way => way && history[way]()', way)
            return shows(page, label)
        moves = [goes('back', 'two-a'), goes('back', 'one-a'), goes('forward', 'two-a')]
        page.reload()
        moves += [goes('', 'two-a'), goes('back', 'one-a'), goes('forward', 'two-a'), goes('forward', 'other-a')]
        check(all(moves), 'Back, Forward and a reload each lead to the right folder (%s)' % moves)

        lean_project(one, 'alpha', 'one-a', 'one-b')             # its files change
        again = opened(page, one, 'one-b')
        page.close()
        page = tab(url)                                           # the page is closed, and opened another time
        listed = menu(page)
        if again in listed:
            choose(page, again)
        check(len(listed) == 3 and again == addresses[0] and shows(page, 'one-b'),
              'a folder opened again replaces its copy; in a new page the menu has all three, and opens the new copy '
              '(%s, %s)' % (again, listed))

        stored = page.evaluate(STORED) if listed else [[], []]
        fields = ({field for copy in stored[1] for field in copy},
                  {field for copy in stored[1] for file in copy['files'] for field in file})
        check(fields == ({'id', 'name', 'own', 'files', 'lakeLeftOut', 'at'}, {'path', 'text', 'mtime'}),
              'a copy holds the text of the files that are read, and nothing that was made of them (%s)' % (fields,))

        # only what the menu lists is read at the start, not the text of the files
        page = tab(url, """window.tables = []; const real = IDBDatabase.prototype.transaction;
            IDBDatabase.prototype.transaction = function (names, ...rest) {
              tables.push(...[names].flat()); return real.call(this, names, ...rest); };""")
        listed = menu(page)
        tables = page.evaluate('tables')
        check(len(listed) == 3 and set(tables) == {'menu'},
              'to fill the menu, the page does not read the files of the copies (%s)' % tables)


def clearing(browser, url, tmp):
    one = lean_project(os.path.join(tmp, 'Clear-1'), 'one', 'clear-a')
    two = lean_project(os.path.join(tmp, 'Clear-2'), 'two', 'clear-b')
    with one_browser(browser) as tab:
        page = tab(url)
        page.click('#project > button')
        before = page.locator(CLEAR).count()
        ask(page, 'hide', '#project-menu')
        first, second = opened(page, one, 'clear-a'), opened(page, two, 'clear-b')
        page.click('#project > button')
        there = page.locator(CLEAR).count()
        if not there:
            return check(False, 'the project menu has a button that removes the kept copies')
        button = ask(page, 'text', CLEAR)
        page.click(CLEAR)
        page.wait_for_timeout(500)
        message, listed, stored = said(page), menu(page), page.evaluate(STORED)
        ask(page, 'select', 'clear-b')
        check(before == 0 and 'Remove all opened folders from this browser' in button and stored == [[], []]
              and not page.locator(CLEAR).count() and 'are removed from this browser' in message,
              'the menu’s last button removes every copy from the storage, says so, and goes (%r)' % message)
        check(list(listed) == [second] and 'opened in this tab' in listed[second] and shows(page, 'clear-b')
              and '“Clear-2” stays open until you reload' in message and page.locator('#detail .d-kind').count(),
              'the folder on the screen stays whole, and in the menu as opened in this tab; the others go (%s)' % listed)
        page.evaluate('address => { location.hash = address; }', first)
        page.wait_for_timeout(500)
        check(said(page) == IS_GONE and shows(page, 'clear-b'),
              'the address of a folder that was removed says so, and what is open stays (%r)' % said(page))
        for address in (second, '#local'):
            page.goto('about:blank')
            page.goto(url + address)
            wait_until(page, 'isReady')
            page.wait_for_timeout(400)
            shown = page.evaluate('LeanBrowse.state.id')
            check(said(page) == IS_GONE and shown == ask(page, 'cachedProjects')[0]['id'] and not menu(page),
                  'a page that starts at %s, whose copy has gone, opens the first project instead, and says why (%s, %r)'
                  % ('such an address' if address == second else '#local, of an earlier version', shown, said(page)))


def several_tabs(browser, url, tmp):
    folder = lean_project(os.path.join(tmp, 'Tabs'), 'tabs', 'tabs-a')
    another = lean_project(os.path.join(tmp, 'Tabs-2'), 'tabs2', 'tabs-c')
    with one_browser(browser) as tab:
        page, other = tab(url), tab(url)
        first = other.evaluate('LeanBrowse.state.id')
        address = opened(page, folder, 'tabs-a')
        choose(page, '#' + first)
        wait_until(page, 'isShowing', first)
        lean_project(folder, 'tabs', 'tabs-a', 'tabs-b')
        opened(other, folder, 'tabs-b')
        page.click('#project > button')
        page.wait_for_timeout(400)
        page.click('#project-menu [data-project="%s"]' % address[1:])
        check(shows(page, 'tabs-b'), 'a copy that another tab has replaced opens as it is now, not as this tab read it')

        kept = opened(other, another, 'tabs-c')
        listed = menu(page)
        check(set(listed) == {address, kept}, 'the menu has a folder that another tab opened (%s)' % listed)
        # removed there while this tab's menu still shows it
        other.click('#project > button')
        if other.locator(CLEAR).count():
            other.click(CLEAR)
        other.wait_for_timeout(400)
        page.evaluate('id => LeanBrowse.openProject(id)', kept[1:])
        page.wait_for_timeout(500)
        message, listed = said(page), menu(page)
        check(message == IS_GONE and shows(page, 'tabs-b') and list(listed) == [address]
              and 'opened in this tab' in listed[address],
              'a copy that another tab has removed does not open: the page says so, takes it out of the menu, and shows '
              'what it showed (%r, %s)' % (message, listed))


def late_tab(browser, url, tmp):
    """A tab that read a folder before another did, and is slower, does not put its older copy over the newer one. Nor
    does a time to come, which another page may have written, keep a folder from being kept."""
    folder = lean_project(os.path.join(tmp, 'Late'), 'late', 'late-a')
    with one_browser(browser) as tab:
        page, other = tab(url), tab(url)
        page.evaluate('''() => { const keep = LeanBrowse.keepCopy; window.held = new Promise(go => { window.release = go; });
            if (keep) LeanBrowse.keepCopy = async (...all) => { await held; return keep(...all); }; }''')
        address = opened(page, folder, 'late-a')
        lean_project(folder, 'late', 'late-a', 'late-b')
        opened(other, folder, 'late-b')
        page.evaluate('release()')
        page.wait_for_timeout(500)
        kept = str(other.evaluate(STORED))
        check('late-b' in kept and len(menu(page)) == 1, 'a tab that read a folder earlier, and is slower to keep it, does '
              'not put its copy over the later one of another tab')
        other.evaluate('''id => new Promise(resolve => { const opening = indexedDB.open('leanbrowse-folders');
            opening.onsuccess = () => { const database = opening.result, work = database.transaction('menu', 'readwrite');
              work.objectStore('menu').put({ id, title: 'x', folder: 'x', at: 8e15 });
              work.oncomplete = () => { database.close(); resolve(); }; }; })''', address[1:])
        lean_project(folder, 'late', 'late-c')
        opened(other, folder, 'late-c')
        check('late-c' in str(other.evaluate(STORED)), 'nor does an entry with a time to come, which another page may have '
              'written, stop a folder from being kept')


def slow_storage(browser, url, tmp):
    """The project chosen last opens, however late the storage answers."""
    folders = [lean_project(os.path.join(tmp, 'Slow-%d' % k), 'slow%d' % k, 'slow-%d' % k) for k in (1, 2)]
    with one_browser(browser) as tab:
        page = tab(url)
        first = page.evaluate('LeanBrowse.state.id')
        addresses = [opened(page, folder, 'slow-%d' % (k + 1)) for k, folder in enumerate(folders)]
        # each answer of the storage about a copy's files waits for release()
        page = tab(url, """window.waiting = []; window.release = () => waiting.splice(0).forEach(go => go());
            addEventListener('DOMContentLoaded', () => { const read = LeanBrowse.readCopy;
              if (read) LeanBrowse.readCopy = async id => { const copy = await read(id);
                await new Promise(go => waiting.push(go)); return copy; }; });""")
        choose(page, addresses[0])
        page.wait_for_function('() => waiting.length === 1')
        waits = ask(page, 'text', '#loading:not([hidden]) p')
        choose(page, addresses[1])
        page.wait_for_function('() => waiting.length === 2')
        choose(page, '#' + first)
        wait_until(page, 'isShowing', first)
        page.evaluate('release()')
        page.wait_for_timeout(800)
        shown = page.evaluate('[LeanBrowse.state.id, location.hash.split("/")[0]]')
        check(waits.startswith('Reading the copy') and shown == [first, '#' + first] and ask(page, 'isIdle'),
              'a copy that comes late from the storage does not take the place of the project chosen after it (%s)' % shown)
        choose(page, addresses[0])
        choose(page, addresses[1])
        page.wait_for_function('() => waiting.length === 2')
        page.evaluate('waiting.reverse(); release()')
        check(shows(page, 'slow-2') and page.evaluate('location.hash') == addresses[1],
              'of two copies chosen one after the other, the last opens')


NO_STORAGE = {
    'without storage': "Object.defineProperty(window, 'indexedDB', { get: () => undefined });",
    'with storage that is refused':
        "Object.defineProperty(window, 'indexedDB', { get: () => { throw new DOMException('no', 'SecurityError'); } });",
    'with storage that is full': """const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (copy) {
          const request = put.call(this, copy);
          if (this.name === 'menu') this.transaction.abort();
          return request; };""",
}


def cannot_be_kept(browser, url, tmp):
    """A private window can refuse the storage, and it can be full."""
    one = lean_project(os.path.join(tmp, 'Unkept-1'), 'one', 'unkept-a')
    two = lean_project(os.path.join(tmp, 'Unkept-2'), 'two', 'unkept-b')
    for how, script in NO_STORAGE.items():
        with one_browser(browser) as tab:
            page = tab(url, script)
            address = opened(page, one, 'unkept-a')
            message = said(page)
            opened(page, two, 'unkept-b')
            listed = menu(page)
            page.evaluate('history.back()')
            check('Read 1 Lean file' in message and 'could not keep a copy' in message and len(listed) == 2
                  and all('opened in this tab' in text for text in listed.values()) and shows(page, 'unkept-a')
                  and page.evaluate('location.hash') == address,
                  '%s, folders open and stay in the menu as long as the page does, and the page says that it could not keep '
                  'them (%r, %s)' % (how, message[-90:], list(listed.values())))


def on_the_served_page(browser, tmp):
    """tools/serve.py serves one project; a folder is opened in its page."""
    folder = lean_project(os.path.join(tmp, 'Beside'), 'beside', 'beside-a')
    with serving(EXAMPLE) as (address, port, token), one_browser(browser) as tab:
        page = tab(address)
        menu(page)
        first = [key for key, _ in ask(page, 'projectMenu')]
        check(first[:1] == ['served'], 'the menu lists the one project that tools/serve.py serves, beside the example, so '
              'that it leads back from there (%s)' % first)
        ask(page, 'hide', '#project-menu')
        opened(page, folder, 'beside-a')
        page.reload()
        stays = shows(page, 'beside-a')
        menu(page)
        listed = [key for key, _ in ask(page, 'projectMenu')]
        if 'served' in listed:
            choose(page, '#served')
        page.wait_for_timeout(500)
        check(stays and page.evaluate('LeanBrowse.state.id') == 'served',
              'in the page of tools/serve.py a reload stays at the opened folder, and the menu leads back to the project '
              'served (%s)' % listed)
        page.goto('about:blank')
        page.goto('http://127.0.0.1:%d/?token=%s#local.0123456789abcdef' % (port, token))
        wait_until(page, 'isReady')
        page.wait_for_timeout(300)
        shown = page.evaluate('LeanBrowse.state.id'), said(page)
        check(shown == ('served', IS_GONE), 'there, an address of a folder that is not kept opens the project served, and '
              'says why (%s, %r)' % shown)


def nothing_can_be_stored(browser):
    """A browser set to refuse all storage, on a page of a web server: every kind of it throws."""
    refused = ''.join("Object.defineProperty(window, '%s', { get: () => { throw new DOMException('no', 'SecurityError'); } });"
                      % kind for kind in ('indexedDB', 'localStorage', 'sessionStorage'))
    with serving(EXAMPLE) as (address, _, _), one_browser(browser) as tab:
        try:
            page = tab(address, refused)
            opened(page, os.path.join(EXAMPLE), 'MyNat.add_comm')
            shown = page.evaluate('LeanBrowse.state.id')
        except Exception as e:
            shown = str(e).splitlines()[0]
        check(shown.startswith('local.'), 'in a browser that refuses all storage, the page of tools/serve.py still opens, and '
              'opens a folder (%s)' % shown)


def online_names_are_not_kept(browser, url, tmp):
    folder = lean_project(os.path.join(tmp, 'Matched'), 'matched', 'matched-a')
    write_tree(folder, {'B.lean': 'import A\n@[blueprint "matched-b" (statement := /-- S. -/)]\ntheorem b : Nat.succ 0 = 1 '
                                  ':= rfl\n'})
    with one_browser(browser) as tab:
        page = tab(url)
        page.route('**/declaration-data.bmp', lambda route: route.fulfill(
            json={'declarations': {'Nat.succ': {'docLink': './Init/Prelude.html#Nat.succ', 'kind': 'ctor'}}},
            headers={'Access-Control-Allow-Origin': '*'}))
        address = opened(page, folder, 'matched-a')
        page.evaluate('LeanBrowse.useOnlineIndex()')
        wait_until(page, 'hasLibraryNames', 'index')
        page.wait_for_timeout(300)
        first = ask(page, 'cachedProjects')[0]['id']
        choose(page, '#' + first)
        wait_until(page, 'isShowing', first)
        choose(page, address)
        wait_until(page, 'isShowing', address[1:])
        stays = ask(page, 'openProject')['librarySource']
        stored = str(page.evaluate(STORED))
        check(stays == 'index' and 'matched-b' in stored and 'Init/Prelude' not in stored,
              'the online list of library names is used until the page is left, and is not in the kept copy (%s)' % stays)


def kept_checks(browser, url):
    print('the copies of opened folders that the browser keeps · %s' % browser.browser_type.name)
    with tempfile.TemporaryDirectory() as tmp:
        folders_stay(browser, url, tmp)
        clearing(browser, url, tmp)
        several_tabs(browser, url, tmp)
        late_tab(browser, url, tmp)
        slow_storage(browser, url, tmp)
        cannot_be_kept(browser, url, tmp)
        on_the_served_page(browser, tmp)
        nothing_can_be_stored(browser)
        online_names_are_not_kept(browser, url, tmp)
