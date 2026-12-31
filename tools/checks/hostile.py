"""Opens a hostile project and checks that none of its text becomes markup or runs. It is opened as a folder through
the file input, as the copy of it that the browser keeps, as a cached copy, and, in Chromium only, through
tools/serve.py. The same is checked of copies that another page wrote into the browser's storage.

Every browser also shows the list of library names, the lines about Safari and Lake's traces, and how the page says
where to build, with a lakefile at the top and in formal/, in a folder whose name holds markup. The checks of how the
tools read a folder run in Chromium only.

A project's files can come from anyone: a cloned repository, a student's work. This builds a small LeanArchitect
project with X in every piece of text that reaches the page, goes through every view, and fails if any of it
became markup or ran, or if the Content-Security-Policy is not in force. It also checks that tools/cache.py and
tools/serve.py read only what they should: nothing a symbolic link leads to unless it is a file of the project that
they would read anyway (or, with --linked-build, a .lake folder that is a link), nothing in .git or in .lake but its
build, and no file the settings name unless it is an ordinary file of the project; and that tools/cache.py enters no
junction, reads no file swapped for a link or a named pipe after it listed it, and reads no more than its limits.

Keep it passing: a new view, or a new piece of text shown, belongs in hostile_project() and the Tour below.
The start panel's list of library names needs a build or the online index: library_list() gives it both.
"""
import http.client
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import time
import types
import urllib.parse
from unittest.mock import patch

import cache
import serve
from checks.common import (EXAMPLE, POLICY, POLICY_OF, ROOT, TOOLS, ask, check, copy_scripts, long_messages,
                           messages_are_short, new_page, no_errors, open_folder, open_page, read_text, run_tool,
                           serving, sooner, wait_until, watch, write_tree)

# Markup if it is ever written into the page unescaped: in an attribute, in either kind of quotes, or
# between tags. It holds none of what ends the text it sits in: -/ » { } , % \ $ or a line break.
X = '"\'><i data-pwn=1></i><img src=x onerror=window.__pwned=(window.__pwned||0)+1>'
X_IN_QUOTES = X.replace('"', '\\"')               # as a Lean string literal
# KaTeX quotes a broken formula in an attribute, where a link put into the finished HTML becomes markup.
IN_FORMULA = r'$}\href{https://x.org data-pwn=1 style=position:fixed;inset:0; }{y}$ and $}\ref{lab-b}$'
# A name or a title stands in a box, a chip, a search item, a link or the header of a card in Read: a link in it would
# be clicked instead, and an item of a list in it would pass for one that the search found.
LINKS = (r'\href{https://x.org/phish}{Main theorem: click to select} \url{https://x.org/u} \ref{lab-b} $x$ '
         r'\begin{itemize}\item one\end{itemize}')
ODD_FILE = os.name != 'nt'                        # a file name holding X's characters; Windows refuses them

LEAN = r'''import Architect
import «X».«X»

namespace «X»

/-- X -/
@[blueprint "X_IN_QUOTES" (title := "X_IN_QUOTES") (statement := /-- X, see \ref{lab-b}. -/) (proof := /-- X -/) (latexEnv := "X_IN_QUOTES")]
theorem «X» : True := trivial

-- leanbrowse: cluster = X
@[blueprint "lab-b" (statement := /-- uses \ref{X} -/) (latexEnv := "constructor")]
lemma «Y» : True := «X»

-- leanbrowse: supporting = X
@[blueprint "lab-c" (spans := "x") (__proto__ := "y") (statement := /-- s \begin{verbatim}X\end{verbatim} \begin{tikzcd}X\end{tikzcd}\footnote{X} \textsc{X} -/)]
theorem «Z» : True := «Y»

@[my_attr "X_IN_QUOTES", blueprint "lab-d" (statement := /-- d -/) (title := /-- LINKS -/)]
partial def «P» : Nat → Nat := fun n => «P» n

-- leanbrowse: size = X
@[blueprint "lab-e" (title := /-- IN_FORMULA -/) (statement := /-- e, see \ref{lab-b}. IN_FORMULA -/) (proof := /-- IN_FORMULA -/)]
def e : Nat := 1

theorem «X_unfinished» : True := sorry

@[blueprint "lab-f" (statement := /-- $\pwn \pwnlink$ $\grow$ -/)]
theorem f : True := «X_unfinished»

end «X»

attribute [blueprint "lab-ext" (statement := /-- X -/)] Nat.succ
'''
# the title with a line break, which the top bar and the project menu show as a space (texTitle in js/text.js)
WEB_TEX = r'''\title{X\\X}\author{X}\github{javascript:window.__pwned=1//}
\newcommand{\pwn}{X}\newcommand{\pwnlink}{\href{javascript:window.__pwned=1}{X}}
''' + (
    # 7 KB of macros that stand for 2 MB of formula, over which KaTeX would take 25 minutes
    '\\newcommand{\\grow}{%s}\\newcommand{\\wide}{%s}\n' % ('\\wide' * 998, 'x' * 2000))
# What `lake build :blueprint` would write for lab-f, with X in every line but \label and the proof's \begin and \end
COMPILED = r'''\begin{X}[X]
\uses{X,lab-b}
\label{lab-f}
\lean{X}
% at X
X
\end{X}
\begin{proof}
\uses{X,lab-e}
\end{proof}
'''
CONTENT_TEX = r'''\chapter{X}\label{chap:x}
IN_FORMULA

X, see \ref{X}, \cref{lab-b}, \ref{chap:x}, \ref{nowhere X}, \href{javascript:window.__pwned=1}{X} and \url{javascript:window.__pwned=1}.
\section{X LINKS}
\inputleanmodule{Hostile.A}
'''
# What Lake writes beside the module it built, and beside its compiled blueprint: X, paths of the disk it was built on
# and its environment wherever there is no fingerprint, and inputs that only look like fingerprints. Only the
# fingerprints may be kept (js/config.js, withTraceHashes).
ON_DISK = ['TRACE-PATH-ON-DISK', 'TRACE-SECRET-ENV', 'HUGE-TRACE']
TRACE = '''{"synthetic": false, "schemaVersion": "2025-09-10", "outputs": {"o": ["X.olean"], "i": "X"},
 "log": [{"message": ".> LEAN_PATH=/home/TRACE-PATH-ON-DISK/.lake TOKEN=TRACE-SECRET-ENV lean Hostile/A.lean X",
  "level": "X"}],
 "inputs": [["/home/TRACE-PATH-ON-DISK/Hostile/A.lean", "X"], ["X", "%(other)s"],
  ["/home/TRACE-PATH-ON-DISK/Hostile/A.lean", "%(source)s"]],
 "depHash": "%(depHash)s"}'''
BLUEPRINT_TRACE = '''{"log": [{"message": ".> ELAN_HOME=/home/TRACE-PATH-ON-DISK TOKEN=TRACE-SECRET-ENV X Hostile.A"}],
 "inputs": [["/home/TRACE-PATH-ON-DISK/extract_blueprint", "%(other)s"], ["X", "%(other)s"],
  ["Hostile.A", "%(depHash)s"]], "depHash": "%(other)s"}'''
# A trace nested 100,000 deep, past what Python's json module parses: neither reader parses a trace, both search it
# (TRACE_INPUT and DEP_HASH in tools/cache.py and js/config.js), so its fingerprints are kept. And one too large to
# read at all, which leaves none.
DEEP_TRACE = '[' * 100000 + '{"depHash": "d1d1d1d1d1d1d1d1", "log": "X", ' \
                             '"inputs": [["Hostile/B.lean", "b1b1b1b1b1b1b1b1"]]'
HUGE_TRACE = '{"depHash": "0123456789abcdef", "log": "HUGE-TRACE %s"}'
# And one of a form that is not known, which leaves none either
ODD_TRACE = '{"schemaVersion": "X", "depHash": "0123456789abcdef", "log": "HUGE-TRACE"}'


SETTINGS = {
    'docs': {'base': 'javascript:window.__pwned=1//'},
    '__proto__': {'view': {'theme': 'dark'}},
    'view': {'colorBy': 'kind', 'constructor': X},
}


def hostile_project(folder):
    """Write the project into `folder`: how many results the page should draw."""
    def with_x(text):
        return (text.replace('X_IN_QUOTES', X_IN_QUOTES).replace('X', X).replace('IN_FORMULA', IN_FORMULA)
                .replace('LINKS', LINKS))
    write_tree(folder, {
        'lakefile.toml': 'name = "hostile"\n',
        # read as a branch at a commit: the start panel says “This project uses Mathlib X at "'><i d”
        'lake-manifest.json': json.dumps({'packages': [{'name': 'mathlib', 'inputRev': X, 'rev': X}]}),
        'leanbrowse.json': json.dumps(SETTINGS),
        'blueprint/src/web.tex': with_x(WEB_TEX),
        'blueprint/src/content.tex': with_x(CONTENT_TEX),
        'Hostile/A.lean': with_x(LEAN),
    })
    results = 7                                   # six declarations and one library declaration
    if ODD_FILE:
        path = 'Hostile/Q%s.lean' % X.split('<img')[0].replace('/', '')
        lean = 'import Architect\n@[blueprint (statement := /-- q -/)]\ntheorem q : True := trivial\n'
        write_tree(folder, {path: lean})
        results += 1
    hashes = {'source': cache.lake_hash(with_x(LEAN)), 'depHash': 'd0d0d0d0d0d0d0d0', 'other': 'e0e0e0e0e0e0e0e0'}
    write_tree(folder, {
        '.lake/build/blueprint/module/Hostile/A.artifacts/lab-f.tex': with_x(COMPILED),
        '.lake/build/blueprint/module/Hostile/A.tex.trace': with_x(BLUEPRINT_TRACE) % hashes,
        '.lake/build/lib/lean/Hostile/A.trace': with_x(TRACE) % hashes,
        '.lake/build/lib/lean/Hostile/B.trace': with_x(DEEP_TRACE),
        '.lake/build/lib/lean/Hostile/Huge.trace': HUGE_TRACE % ('x' * cache.TRACE_LIMIT),
        '.lake/build/lib/lean/Hostile/Odd.trace': with_x(ODD_TRACE),
    })
    # the Lean file newer than the compiled blueprint: only the traces say that it is up to date, and it is used
    later = time.time() + 60
    os.utime(os.path.join(folder, 'Hostile', 'A.lean'), (later, later))
    return results


class Tour:
    """Goes through every view of the hostile project, looking for markup after each step. `without_lake`: it was
    opened through Safari's file input, which leaves .lake out (see SAFARI_LINE)."""

    def __init__(self, page, how_opened, can_edit=False, without_lake=False):
        self.page = page
        self.how_opened = how_opened
        self.can_edit = can_edit
        self.without_lake = without_lake
        self.results = ask(page, 'openProject')['results']
        self.steps = 0
        self.found = {}                           # what was found → the step that showed it first

    def step(self, name):
        wait_until(self.page, 'isIdle')
        markup = ask(self.page, 'foreignMarkup')
        if markup['ran']:
            markup['found'].append('a script ran %d time(s)' % markup['ran'])
        for what in markup['found']:
            self.found.setdefault(what, name)
        self.steps += 1

    def run(self, expected_results):
        fields = ask(self.page, 'hostileFields')
        self.start_panel(fields, expected_results)
        self.settings_and_map()
        self.details()
        self.source_windows(fields['label'])
        # the details panel cuts the Lean source where the reader found names: one of them holds X
        ask(self.page, 'select', 'lab-b')
        check(any('data-pwn' in text for text, _ in ask(self.page, 'codeLinks')),
              '%s: in the Lean source, the name of a needed result is a link, at the place the reader found it'
              % self.how_opened)
        ask(self.page, 'select', fields['label'])
        details = ask(self.page, 'text', '#detail-body')
        self.focus_and_read()
        self.search()
        if self.can_edit:
            self.edit()
        where = ''.join('\n         %s, first at: %s' % found for found in list(self.found.items())[:8])
        check(not self.found and 'data-pwn' in details,
              '%s: nothing from the files became markup or ran, in %d steps through every view; '
              'the text is shown as text%s' % (self.how_opened, self.steps, where))

    def start_panel(self, fields, expected_results):
        ask(self.page, 'select', None)
        kinds = (fields['kind'], fields['secondKind'])
        check(self.results == expected_results and kinds == ('theorem', 'lemma') and fields['github'] is None,
              '%s: the hostile project opens (%d results); a latexEnv that is not a name, or is a name every '
              'JavaScript object has (constructor), is ignored, and so is a repository link that is not a web '
              'address' % (self.how_opened, self.results))
        _, *safari = says_safari(self.page)
        if self.without_lake:
            check(fields['compiled'] != 'used' and all(safari),
                  '%s, in WebKit: Safari’s file input leaves .lake out, so the compiled blueprint is not read, and '
                  'the warning about arrows from the text says so, in the start panel and over Map and Focus'
                  % self.how_opened)
        else:
            named = 'no part for 1 Lean file with results: Hostile/Q"\'><i data-pwn' in start_panel_texts(self.page)[0]
            check((fields['compiled'], named) == (('partial', True) if ODD_FILE else ('used', False)) and not any(safari),
                  '%s: the compiled blueprint is used, older than the Lean file, as Lake’s traces say, and with X in '
                  'them; the start panel names the one file that has no part in it, with X in its name; nothing is said '
                  'of Safari' % self.how_opened)
        panel = ask(self.page, 'text', '#detail-body')
        check(fields['warnings'].count('latexEnv') == 2 and 'size must be' in fields['warnings']
              and '“docs” can be set only in leanbrowse.config.js' in panel and '__proto__' in panel
              and 'This project uses Mathlib %s at %s.' % (X, X[:7]) in panel,
              '%s: the start panel lists the two latexEnv values, the bad hint and the bad settings, and '
              'names the version of Mathlib' % self.how_opened)
        self.step('start panel, map folded')

    def settings_and_map(self):
        self.page.click('#settings-btn')
        self.step('Settings, with the legend of kinds')
        self.page.keyboard.press('Escape')
        self.page.dispatch_event('[data-level="2"]', 'click')
        self.step('+ Supporting')
        ask(self.page, 'openEveryBox')
        self.step('map, everything open')

    def details(self):
        self.page.evaluate(sooner(320))          # the delay of the hover card, in js/app/details.js
        for i in range(self.results):
            ask(self.page, 'select', i, True)
            self.step('details of result %d' % i)
            self.page.mouse.move(0, 0)           # over a chip in the details panel, it could take the card away
            self.page.dispatch_event('#map .nd[data-n="%d"]' % i, 'mouseover')
            self.page.wait_for_selector('#hover', timeout=5000)
            self.step('hover card of result %d' % i)
            self.page.dispatch_event('#map .nd[data-n="%d"]' % i, 'mouseout')
            if self.can_edit:
                self.page.click('[data-act="edit"]')
                self.step('editor of result %d' % i)
                self.page.click('[data-act="cancel-edit"]')

    def source_windows(self, hostile):
        """Each piece of Lean source in the large window that its button in the details panel opens. The hostile
        result's name, place and code show there as text."""
        opened = []
        for i in range(self.results):
            ask(self.page, 'select', i)
            buttons = self.page.locator('#detail [data-expand]')
            for k in range(buttons.count()):
                buttons.nth(k).click()
                self.step('the Lean source of result %d in a large window' % i)
                opened.append(self.page.evaluate('''(k) => {
                  const box = document.querySelector('#source-box'), code = box.querySelector('pre.lean');
                  return [box.open, LeanBrowse.state.graph.nodes[LeanBrowse.state.selected].id,
                          box.querySelector('#source-title').textContent + ' ' + box.querySelector('.src').textContent,
                          code.textContent === document.querySelectorAll('#detail pre.lean')[k].textContent];
                }''', k))
                self.page.keyboard.press('Escape')
        own = [title for _, label, title, _ in opened if label == hostile]
        check(len(opened) >= self.results and all(is_open and same for is_open, _, _, same in opened)
              and own and 'data-pwn' in own[0],
              '%s: the button under the Lean source opens it in a large window, for each of the %d results; the '
              'hostile name shows there as text (%s)' % (self.how_opened, len(opened), own[:1]))

    def focus_and_read(self):
        for i in range(self.results):
            ask(self.page, 'focusOn', i)
            self.step('Focus on result %d' % i)
        self.page.keyboard.press('3')
        for i in range(self.results):
            ask(self.page, 'select', i, True)
            self.step('Read, at result %d' % i)
        parts = self.page.locator('#outline .orow')
        for i in range(parts.count()):
            parts.nth(i).dispatch_event('click')
            self.step('Read, part %d of the outline' % i)
        self.page.keyboard.press('4')
        self.step('To check')
        listed = ask(self.page, 'text', '#check-body')
        check('Hostile/A.lean' in listed and listed.count('data-pwn') > 3 and self.page.is_visible('#check-body .nd'),
              '%s: To check lists the hostile names of results and of an imported module as text' % self.how_opened)
        self.page.click('.untagged button')
        self.step('the Lean source of an untagged declaration')
        shown = self.page.evaluate("""() => ['.untagged', '#source-title', '#source-box pre'].map(part => document.querySelector(part).textContent)""")
        self.page.keyboard.press('Escape')
        check(all('data-pwn' in text for text in shown) and '_unfinished' in shown[1] and 'has sorry' in shown[0],
              '%s: and an untagged declaration, whose Lean source opens in the large window (%s)' % (self.how_opened, shown[1]))

    def search(self):
        self.page.keyboard.press('1')
        for words in ('', 'pwn', 'img', 'x', 'lab', 'q'):
            # not /: for a moment after Escape the hidden search box keeps the focus, and the page takes a / then as
            # typing in it, so the search does not open; Control+K opens it wherever the focus is
            self.page.keyboard.press('Control+k')
            self.page.fill('#palette input', words)
            self.step('search for “%s”' % words)
            self.page.keyboard.press('Escape')
        ask(self.page, 'select', 0)
        self.page.click('[data-act="path"]')
        self.page.fill('#palette input', 'e')
        self.step('Path to…')
        self.page.keyboard.press('Escape')

    def edit(self):
        """Stage X as a hint, review it, write it, and read the project again."""
        ask(self.page, 'select', 'lab-e')
        self.page.click('[data-act="edit"]')
        self.page.fill('[data-h="supporting"]', X)
        self.page.click('[data-act="stage"]')
        self.step('a staged change')
        self.page.click('[data-act="review"]')
        self.step('the review of it')
        self.page.click('[data-act="apply"]')
        wait_until(self.page, 'hasApplied')
        ask(self.page, 'select', 'lab-e')
        self.step('the project read again after Apply')


def policy_holds(page, how_opened):
    """Last on a page: the browser logs the handler it blocked as an error."""
    handler = ask(page, 'tryInlineHandler')
    check(not handler['ran'] and handler['violated'] and page.evaluate(POLICY_OF) == POLICY,
          '%s: the Content-Security-Policy is as POLICY in common.py says, and in force: an inline handler put into the '
          'page does not run (%s)'
          % (how_opened, ', '.join(sorted(set(handler['violated'])))))


# ---------------------------------------------------------------- library names, with X in them

def hostile_build(folder, version=5):
    """Put an .ilean file into the hostile project's .lake/build, as if Lean had built it, that names X.True and
    X.Nat, in modules named with X, wherever the code says True and Nat: the build says where a name is used, and
    its spelling there need only end the name. In the form of `version` of the file: see js/parser/build.js."""
    lines = read_text(folder, 'Hostile', 'A.lean').split('\n')

    def used(word):
        return [[n, found.start(), n, found.end()]
                for n, line in enumerate(lines) for found in re.finditer(r'\b%s\b' % word, line)]
    references = {
        # a module that would lead out of the docs site's folder, and start a query and a fragment, and that holds half
        # a character, which no address can
        json.dumps({'c': {'m': 'Mathlib.%%2e%%2e.%%2e%%2e.%%2e%%2e.%s.Basic?q#f\ud800' % X, 'n': X + '.True'}}):
            {'usages': used('True')},
        json.dumps({'c': {'m': X + '.Lib', 'n': X + '.Nat'}}): {'usages': used('Nat')},
    }
    # current because A.trace holds A.lean's fingerprint; by the dates it is older, as A.lean is dated ahead
    if version == 6:
        names = [json.loads(name)['c'] for name in references]
        references = [part for name, uses in zip(names, references.values()) for part in ([0, name['m'], name['n']], uses)]
    write_tree(folder, {'.lake/build/lib/lean/Hostile/A.ilean': json.dumps({'version': version, 'references': references})})


# The online index, as the docs site would give it, with X in the names (in the hostile project's namespace X), the
# modules and the kinds. A kind ends at a double quote.
HOSTILE_INDEX = json.dumps({'declarations': {
    X + '.True': {'docLink': './Mathlib/../../%s/Basic.html#True' % X, 'kind': X.replace('"', '')},
    X + '.Nat': {'docLink': './%s/Lib.html#Nat' % X, 'kind': X.replace('"', '')},
}}, separators=(',', ':'))


def library_list(browser, url, tmp):
    """The start panel's list of the library names in the results' code, with every fold open and every name
    hovered: from a hostile build, opened as a folder and as a cached copy (in WebKit, of the two, only the cached
    copy has the build: Safari's file input leaves .lake out), then from a hostile online index."""
    built = os.path.join(tmp, 'hostile-built')
    hostile_project(built)
    hostile_build(built)
    page, errors = open_page(browser, url, console=True)
    open_folder(page, built)
    if is_safari(browser):
        _, *safari = says_safari(page)
        check(ask(page, 'openProject')['librarySource'] != 'build' and all(safari),
              'the list of library names on the start panel, from a build: in WebKit, Safari’s file input leaves '
              '.lake out, so there is no build to list, and the warning about arrows from the text says so')
    else:
        library_list_is_inert(page, 'build')
    no_errors(errors)
    page.close()

    # cache.py reads the build parts of .lake itself, so a cached copy carries the build in every browser; here in the
    # form of Lean 4.37
    hostile_build(built, 6)
    out = os.path.join(tmp, 'hostile-built-out')
    run_tool('cache.py', built, '--id', 'hostile-built', '--out', out)
    page, errors = open_page(browser, url + '#hostile-built', console=True, scripts=copy_scripts(out, 'hostile-built'))
    wait_until(page, 'isShowing', 'hostile-built')
    library_list_is_inert(page, 'build', 'cached copy: ')
    no_errors(errors)
    page.close()

    page, errors = open_page(browser, url, console=True)
    page.route('**/declaration-data.bmp', lambda route: route.fulfill(
        body=HOSTILE_INDEX, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}))
    open_folder(page, os.path.join(tmp, 'hostile'))
    page.click('.welcome details.libnote summary')
    page.click('.welcome [data-act="online-index"]')
    wait_until(page, 'hasLibraryNames', 'index')
    library_list_is_inert(page, 'index')
    no_errors(errors)
    page.close()


def library_list_is_inert(page, source, how_opened=''):
    """Open every fold of the list and look for markup, then hover each name in it, and look again after each.
    `how_opened` goes before the check, as 'cached copy: '."""
    ask(page, 'select', None)
    folds = ask(page, 'openLibraryFolds')
    found = set(ask(page, 'foreignMarkup')['found'])
    names = page.locator('.libnames a.lx')
    for k in range(names.count()):
        names.nth(k).dispatch_event('mouseover')
        found.update(ask(page, 'foreignMarkup')['found'])
    if ask(page, 'foreignMarkup')['ran']:
        found.add('a script ran')
    text = ask(page, 'text', '.libnames')
    # as the browser would follow them, and whether each stays in the docs site's folder, without a query
    base = page.evaluate('() => LeanBrowse.state.config.docs.base')
    links = page.evaluate('''() => [...document.querySelectorAll('.libnames a.lx')].map(a => a.href).filter(Boolean)''')
    out = [link for link in links if not link.startswith(base) or '?' in link or link.count('#') > 1]
    # in the index, the page of X.True leads out of the folder, and that of X.Nat does not
    check(len(links) == 1 and not out, how_opened + 'of the two hostile names from the %s, one has a page on '
          'the docs site, and its link stays in the site’s folder, whatever its module is called%s'
          % (source, ' (%s)' % out if out else ''))
    shown = all(name in text for name in (X + '.True', X + '.Nat')) and 'Mathlib.' in text
    how = {'build': 'a build with markup in its names and modules',
           'index': 'the online index with markup in its names, modules and kinds'}[source]
    check(ask(page, 'openProject')['librarySource'] == source and folds == 6 and names.count() == 2 and shown
          and not found,
          how_opened + 'the list of library names on the start panel, from %s: with its %d folds open and its names '
          'hovered, nothing became markup or ran, and the names show as text%s'
          % (how, folds, ' (found: %s)' % ', '.join(sorted(found)) if found else ''))


# ---------------------------------------------------------------- warnings that name what a project's files say

LIBRARY = X.replace('"', '')                      # as TOML may hold it: no quote


def hostile_warnings(browser, url, tmp):
    """Three warnings on the start panel hold text of the project's: the version of a build that LeanBrowse does not
    know, the label of a result that is private in a `module` file, and a library that keeps its files elsewhere
    (srcDir). As a cached copy, which carries the build in every browser; tools/cache.py prints the third too."""
    folder, out = os.path.join(tmp, 'hostile-warnings'), os.path.join(tmp, 'hostile-warnings-out')
    write_tree(folder, {
        'lakefile.toml': '[[lean_lib]]\nname = "%s\x1b[31m"\nsrcDir = "src"\n' % LIBRARY,
        'src/Lib/A.lean': 'module\nimport Architect\n@[blueprint]\ntheorem «%s» : True := trivial\n' % X,
        'src/Lib/B.lean': 'import Lib.A\n',
        '.lake/build/lib/lean/src/Lib/A.ilean': json.dumps({'version': X, 'references': []}),
    })
    said = run_tool('cache.py', folder, '--id', 'hostile-warnings', '--out', out)
    page, errors = open_page(browser, url + '#hostile-warnings', console=True,
                             scripts=copy_scripts(out, 'hostile-warnings'))
    wait_until(page, 'isShowing', 'hostile-warnings')
    markup, text = ask(page, 'foreignMarkup'), ask(page, 'text', '#detail-body')
    shown = ['.ilean version ' + X[:20], '_private.src.Lib.A.0.' + X, 'the library “' + LIBRARY,
             'keeps its Lean files in “src”']
    missing = [words for words in shown if words not in text]
    check(not markup['found'] and not markup['ran'] and not missing,
          'warnings about an unknown build, a private label and a srcDir show the project’s words as text (%s)'
          % ('; '.join(missing + sorted(markup['found'])) or 'three warnings'))
    check(LIBRARY + '\\x1b[31m” keeps its Lean files in “src”' in said.stdout and '\x1b' not in said.stdout,
          'tools/cache.py names that library too, with control characters written as escapes')
    no_errors(errors)
    page.close()


# ---------------------------------------------------------------- Safari, which leaves .lake out

# Safari's file input leaves out every file and folder whose name starts with a dot, and so .lake, where Lake keeps the
# build; WebKit is Safari's engine. The page then says so (js/app/details.js, index.html), in words that start so.
SAFARI_LINE = 'Safari does not hand over the .lake folder, where Lake keeps the build'
# The warning about arrows from the text, in the start panel, over Map and Focus, and in “About the links”. In
# Safari through its file input, for a project that Lake builds, it is Safari's own: the build cannot be read there,
# so it offers neither to build nor to read the project again. Elsewhere it is the general one, word for word. Where
# the page says to run lake build :blueprint, it says where: the folder of the lakefile, which it names when that is a
# subfolder, as Lake runs only there. See run_lake_build().
FROM_TEXT = 'The arrows are read from the source text, not from the compiled blueprint. '
MISSING = ('Uses that Lean fills in silently, such as instances, can be missing, and so can uses through a library. '
           'A few arrows can be wrong.')
USE_THE_BUILD = 'To use the build, open the project with tools/serve.py, or in Chrome, Edge or Firefox.'
SAFARI_ARROWS = ('Safari does not hand over the .lake folder, where Lake keeps the build, so the arrows are read '
                 'from the text even if the project is built.')
WARNING = {True: FROM_TEXT + SAFARI_ARROWS + ' ' + MISSING + ' ' + USE_THE_BUILD + ' More about arrows',
           False: FROM_TEXT + 'This project has no blueprint compiled by LeanArchitect. So LeanBrowse inferred the '
                  'links from the text of the Lean files, and from Lean’s build if one was found. ' + MISSING +
                  ' %s More about arrows'}
# the notices over Map and Focus, paragraph by paragraph
NOTICE = {True: [SAFARI_ARROWS, MISSING, USE_THE_BUILD],
          False: ['This project has no up-to-date blueprint compiled by LeanArchitect, so its arrows, or some of '
                  'them, are inferred from the text of its Lean files, and from Lean’s build if one was found.',
                  MISSING, 'The start panel (the house button at the top right) says how to draw Lean’s own graph.']}
LINK_SOURCE = {
    True: 'Dependencies are read from the Lean source text, not from the compiled blueprint: Safari does not hand '
          'over the .lake folder (see the warning above).',
    False: 'Dependencies are read from the Lean source text, and from Lean’s build if one was found, not from the '
           'compiled blueprint (see the warning above).'}
# what the note on library names says in Safari, for a project with no build yet: a lead and an end for
# run_lake_build(). Elsewhere it offers to build and open the project again
BUILD_FIRST = ('If the project has no build yet, ', 'A build is exact, and works offline.')
COMMAND = 'lake build :blueprint'


def where_to_run(folder, lead=''):
    """Where the page says to run lake build :blueprint (runLakeBuild in js/app/details.js), after `lead` or as a
    sentence of its own, for a project whose lakefile is in `folder`, such as 'formal/' (js/config.js, lakeRoot), or
    '' at the top."""
    where = 'go to %s, the folder of the lakefile, and run:' % folder if folder else 'in the project’s folder, run:'
    return lead + where if lead else where[0].upper() + where[1:]


def run_lake_build(folder, then, lead=''):
    """All of it, as text: where, the command, which has a line of its own, and `then`, such as 'Then choose
    “Open a folder…” again.'"""
    return '%s %s %s' % (where_to_run(folder, lead), COMMAND, then)


def is_safari(browser):
    return browser.browser_type.name == 'webkit'


def start_panel_texts(page):
    """The start panel's warning that the arrows are from the text, its note on library names, and its note “About
    the links”; '' for none."""
    ask(page, 'select', None)
    return page.evaluate('''() => {
      const texts = selector => [...document.querySelectorAll(selector)]
        .map(e => e.textContent.replace(/\\s+/g, ' ').trim());
      return [texts('#detail-body .note.warn').find(text => text.includes('read from the source text')) || '',
              texts('#detail-body .libnote')[0] || '',
              texts('#detail-body .note').find(text => text.startsWith('About the links.')) || ''];
    }''')


def arrows_texts(page):
    """What the page says of arrows from the text: (the start panel's warning, the paragraphs shown in the notices
    over Map and over Focus, None for one not shown, and the sentence of “About the links” on where links come
    from)."""
    warning, _, links = start_panel_texts(page)
    notices = page.evaluate('''() => [...document.querySelectorAll('.from-text')].map(notice => notice.hidden ? null :
      [...notice.querySelectorAll(':scope > div:not([hidden]) p')]
        .map(p => p.textContent.replace(/\\s+/g, ' ').trim()))''')
    source = re.search(r'Dependencies are read .*?\(see the warning above\)\.', links)
    return warning, notices, source.group(0) if source else ''


def says_safari(page):
    """(whether the start panel warns that the arrows are from the text, whether that warning adds SAFARI_LINE,
    whether the notice over Map adds it, whether that over Focus does)."""
    warning, _, _ = start_panel_texts(page)
    notices = page.evaluate('''line => [...document.querySelectorAll('.from-text')].map(notice => !notice.hidden &&
      [...notice.querySelectorAll(':scope > div:not([hidden]) p')]
        .some(p => p.textContent.replace(/\\s+/g, ' ').includes(line)))''', SAFARI_LINE)
    return (bool(warning), SAFARI_LINE in warning, *notices)


def library_note_says_safari(page, folder):
    """(whether the start panel's note on library names adds SAFARI_LINE, whether it then says to build first if
    there is no build, whether it offers to build and open the project again, which does not help in Safari), for a
    project whose lakefile is in `folder`."""
    _, note, _ = start_panel_texts(page)
    lead, end = BUILD_FIRST
    return (SAFARI_LINE in note, run_lake_build(folder, end, lead) in note,
            '%s %s Then ' % (where_to_run(folder), COMMAND) in note)


def safari_line_only_when_due(browser, url, tmp):
    """The line about Safari is added only where Safari's file input left .lake out: in WebKit, through “Open a
    folder…”, for a project that Lake builds. These projects have no build, so that the warning about arrows from
    the text shows whichever way they are opened, with the line or without it, and so does the start panel's note
    on library names, which there says the line instead of offering to build and open the project again. The
    project that Lake builds has its lakefile in formal/, which the page names wherever it says to build, however
    the project was opened; for one with its lakefile at the top, it says to build in the project's folder."""
    by_lake, no_lakefile = os.path.join(tmp, 'by-lake'), os.path.join(tmp, 'no-lakefile')
    top_lake = os.path.join(tmp, 'top-lake')
    # by_lake has its lakefile in a subfolder
    write_tree(by_lake, {'formal/lakefile.lean': 'import Lake\n', 'formal/A.lean': PLAIN_LEAN})
    write_tree(no_lakefile, {'A.lean': PLAIN_LEAN})
    write_tree(top_lake, {'lakefile.lean': 'import Lake\n', 'A.lean': PLAIN_LEAN})
    said = []      # (how it was opened, whether the line is due, the folder of its lakefile, what the page says)
    long = set()   # the blocks of the page's own messages that are too long

    def says(page, folder):
        texts = arrows_texts(page), library_note_says_safari(page, folder)      # on the start panel
        long.update(long_messages(page))
        return texts

    page, errors = open_page(browser, url, console=True)
    page.route('**/declaration-data.bmp', lambda route: route.fulfill(
        body=HOSTILE_INDEX, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}))
    open_folder(page, by_lake)
    said.append(('through the file input', is_safari(browser), 'formal/', says(page, 'formal/')))
    # with the online index instead of a build, the note on library names says how to get exact results
    page.click('.welcome details.libnote summary')
    page.click('.welcome [data-act="online-index"]')
    page.wait_for_function('() => /matched by name, not checked/.test(document.querySelector(".libnote").textContent)')
    note = ' '.join(ask(page, 'text', '#detail-body .libnote').split())
    long.update(long_messages(page))
    with_index = (SAFARI_LINE in note,
                  run_lake_build('formal/', 'Then choose “Open a folder…” again.', 'For exact results, ') in note)
    open_folder(page, no_lakefile)
    said.append(('through the file input, a project without a lakefile', False, '', says(page, '')))
    open_folder(page, top_lake)
    said.append(('through the file input, a project with its lakefile at the top', is_safari(browser), '',
                 says(page, '')))
    no_errors(errors)
    page.close()

    out = os.path.join(tmp, 'by-lake-out')
    run_tool('cache.py', by_lake, '--id', 'by-lake', '--out', out)
    page, errors = open_page(browser, url + '#by-lake', console=True, scripts=copy_scripts(out, 'by-lake'))
    wait_until(page, 'isShowing', 'by-lake')
    said.append(('a cached copy', False, 'formal/', says(page, 'formal/')))
    no_errors(errors)
    page.close()

    with serving(by_lake) as (address, _, _):
        page = new_page(browser)
        errors = watch(page, console=True)
        page.goto(address)
        wait_until(page, 'isShowing', 'served')
        said.append(('served by serve.py', False, 'formal/', says(page, 'formal/')))
        page.close()
    no_errors(errors)

    again = {'a cached copy': 'run tools/cache.py on it again', 'served by serve.py': 'the page reads the project again by itself'}
    places = ('the start panel', 'the notices over Map and Focus', '“About the links”', 'the note on library names')
    for how, due, folder, says in said:
        then = 'Then %s.' % again.get(how, 'choose “Open a folder…” again')
        general = WARNING[False] % run_lake_build(folder, then, 'To draw Lean’s own graph, ')
        wanted = (WARNING[True] if due else general, [NOTICE[due], NOTICE[due]], LINK_SOURCE[due],
                  (due, due, not due))
        got = says[0] + (says[1],)
        differs = ['%s: %s' % (place, str(text)[:150])
                   for place, text, right in zip(places, got, wanted) if text != right]
        where = ('Safari’s own, which says that the build cannot be read there, nor offers to read the project '
                 'again: in the start panel, over Map and Focus, in “About the links”, and in the note on library '
                 'names, which says to build first if there is no build' if due else
                 'the general one, word for word, in the start panel, over Map and Focus and in “About the links”, '
                 'and the note on library names offers to build and read the project again')
        lake = (', naming %s, the folder of the lakefile, where it says to run lake build :blueprint' % folder
                if folder else '')
        check(not differs, 'the warning about arrows from the text, %s: %s%s%s'
              % (how, where, lake, ' (not so in %s)' % '; '.join(differs) if differs else ''))
    due = is_safari(browser)
    check(with_index == (due, not due),
          'Safari’s line about .lake, through the file input, with the online index: the note on library names %s '
          '%s' % ('says it instead of offering to build and open again' if due
                  else 'offers to build in formal/, the folder of the lakefile, and open again', with_index))
    messages_are_short(long, 'on the start panel and over Map and Focus, for these projects opened each way%s, and '
                       'with the online index' % (', in Safari’s words through the file input' if due else ''))


# ---------------------------------------------------------------- where to build: the folder of the lakefile

def lake_folder_as_text(browser, url, tmp):
    """Projects whose lakefile is in a subfolder, formal/ or one whose name holds markup, and one whose lakefile is
    at the top: each place where the page says to run lake build :blueprint says where, naming the subfolder, as
    text, then gives the command on a line of its own. Opened as a folder and as a cached copy."""
    folders = ['formal/', X.split('<img')[0].replace('/', '') + '/', '']
    if not ODD_FILE:
        print('  (a lakefile in a folder whose name holds markup: not checked on Windows, which refuses such names)')
        del folders[1]
    for number, folder in enumerate(folders):
        key = 'lake-%d' % number
        project, out = os.path.join(tmp, key), os.path.join(tmp, key + '-out')
        write_tree(project, {folder + 'lakefile.toml': 'name = "odd"\n', folder + 'A.lean': PLAIN_LEAN})
        run_tool('cache.py', project, '--id', key, '--out', out)

        page, errors = open_page(browser, url, console=True)
        open_folder(page, project)
        lake_folder_named(page, 'Open a folder…', folder, is_safari(browser))
        no_errors(errors)
        page.close()

        page, errors = open_page(browser, url + '#' + key, console=True, scripts=copy_scripts(out, key))
        wait_until(page, 'isShowing', key)
        lake_folder_named(page, 'cached copy', folder, False)
        no_errors(errors)
        page.close()


def lake_folder_named(page, how_opened, folder, in_safari):
    """Bring out each place where the page says to run lake build :blueprint, in each state of the project that has
    one, and check that it says where to run it, naming `folder` as text, then gives the command on a line of its
    own, in a monospace font, which one click selects; that the folder and the command are bold, in a colour of
    their own with a contrast of at least 4.5:1 on their background, in the light theme and in the dark; and that
    nothing became markup or ran. Some states are faked, as in progress.py. `in_safari`: Safari's file input left
    .lake out, and the warning says to open the project another way, as does the note on library names with the
    online index."""
    again = 'Then %s.' % ('run tools/cache.py on it again' if how_opened == 'cached copy' else 'choose “Open a folder…” again')
    index = ' Or use the online Mathlib index.'
    lead, end = BUILD_FIRST if in_safari else ('', again[:-1] + ' (exact, works offline).')
    places, markup, ratios = [], set(), []

    def look(place, selector, lead='', then=again, before='', alone=False):
        """`alone`: the advice opens its paragraph, and nothing comes before where it says to run the command."""
        if selector.startswith('.welcome'):
            ask(page, 'select', None)
        found, wrong = ask(page, 'lakeAdvice', selector, folder), []
        if len(found) != 1:
            wrong.append('%d commands' % len(found))
        for advice in found[:1]:
            where = before + where_to_run(folder, lead)
            if not advice['before'].endswith(where):
                wrong.append('“…%s”' % advice['before'][-len(where):])
            if alone and advice['before'] != where:
                wrong.append('“%s” before the advice' % advice['before'])
            if not advice['after'].startswith(then):
                wrong.append('then “%s”' % advice['after'][:len(then)])
            if not advice['ownLine']:
                wrong.append('the command shares a line')
            if not advice['mono']:
                wrong.append('the command is not in monospace')
            for theme, looks in advice['looks'].items():
                parts = {'the command': looks['command'], 'the folder': looks['folder']} if folder else \
                    {'the command': looks['command']}
                for part, shown in parts.items():
                    if not shown:
                        wrong.append('%s is not before the command' % part)
                        continue
                    weight, colour, ratio = shown
                    ratios.append(ratio)
                    if weight < 700 or colour == looks['words'] or colour != looks['command'][1] or ratio < 4.5:
                        wrong.append('%s, %s: weight %d, colour %s on words %s, contrast %.2f'
                                     % (part, theme, weight, colour, looks['words'], ratio))
            command = page.locator(selector).first.locator('code:text-is("%s")' % COMMAND).first
            command.click()
            chosen = page.evaluate('() => { const chosen = getSelection().toString(); '
                                   'getSelection().removeAllRanges(); return chosen; }')
            if chosen.strip() != COMMAND:
                wrong.append('a click selects “%s”' % chosen)
        places.append((place, wrong))
        found = ask(page, 'foreignMarkup')
        markup.update(found['found'] + (['a script ran'] if found['ran'] else []))

    def fake_library(lib):
        page.evaluate('lib => { Object.assign(LeanBrowse.state.project.lib, lib); LeanBrowse.renderDetails(); }', lib)

    if not in_safari:
        look('the warning about arrows from the text', '.welcome .note.warn', 'To draw Lean’s own graph, ')
    look('the note on library names', '.welcome .libnote', lead, end + index)
    ask(page, 'select', 'a')
    look('a result’s note on library names', '#detail-body .libnote', lead, end + index)
    if not in_safari:
        ask(page, 'fakeStats', {'compiledBlueprint': 'stale', 'compiledStale': {'modules': ['A'], 'byDates': True}})
        look('the warning, out of date by the dates', '.welcome .note.warn',
             before='Delete the folder %s.lake/build/blueprint. ' % folder)
        ask(page, 'fakeStats', {'compiledStale': {'modules': ['A'], 'byDates': False}})
        look('the warning, out of date by Lake’s traces', '.welcome .note.warn', alone=True)
        fake_library({'source': 'index', 'indexDate': '2026-12-01'})
        look('the note on library names, with the online index', '.welcome .libnote', 'For exact results, ')
    fake_library({'source': 'build', 'modules': 1, 'builtModules': 1, 'staleModules': ['A']})
    look('the note on library names, with a build out of date', '.welcome .libnote',
         before='1 file has changed since the last build and may show few or none. ')
    wrong = ['%s: %s' % (place, '; '.join(problems)) for place, problems in places if problems]
    project = {'formal/': 'a lakefile in formal/', '': 'a lakefile at the top'}.get(
        folder, 'a lakefile in a folder whose name holds markup')
    where = ('go to the folder of the lakefile, named as text, and run the command' if folder
             else 'run the command in the project’s folder')
    check(len(places) == (3 if in_safari else 7) and not wrong and not markup,
          '%s, %s: the %d places that say to run lake build :blueprint say to %s, on a line of its own, in '
          'monospace, which one click selects; %s, with a contrast of %.2f or more in the light theme and the '
          'dark; nothing became markup or ran%s%s'
          % (how_opened, project, len(places), where, 'folder and command are bold, in a colour of their own'
             if folder else 'the command is bold, in a colour of its own', min(ratios, default=0),
             ' (not so in: %s)' % ' | '.join(wrong) if wrong else '',
             ' (found: %s)' % ', '.join(sorted(markup)) if markup else ''))


# ---------------------------------------------------------------- as a folder, as a cached copy, through serve.py

def opened_as_folder(browser, url, project, results):
    page, errors = open_page(browser, url, console=True)
    started = time.time()
    open_folder(page, project)
    ask(page, 'select', 'lab-f')
    took = time.time() - started
    check(took < 5, 'Open a folder…: macros that grow to megabytes do not hold the page up: the project opens '
          'and selects the result whose formula uses them in %.1f s' % took)
    Tour(page, 'Open a folder…', without_lake=is_safari(browser)).run(results)
    no_errors(errors)
    # the copy of it that the browser keeps
    page.reload()
    wait_until(page, 'isReady')
    page.click('#project > button')
    entry, markup = ask(page, 'projectMenu')[0], ask(page, 'foreignMarkup')
    check(entry[0] == ask(page, 'openProject')['id'] and 'copy kept in this browser' in entry[1]
          and 'data-pwn' in entry[1] and not markup['found'],
          'kept in the browser: the project menu shows its title as text (%s; %s)' % (entry, markup))
    ask(page, 'hide', '#project-menu')
    Tour(page, 'kept in the browser', without_lake=is_safari(browser)).run(results)
    no_errors(errors)
    policy_holds(page, 'Open a folder…')
    page.close()


# Written into the browser's storage by another page, such as an HTML file beside index.html: `WRITE` takes what the menu
# lists and the copies. The first copy is as LeanBrowse writes it; of each other, one thing is wrong.
WRITE = r'''async ([menu, copies]) => {
  const good = { name: 'n', own: undefined, at: 1e12, lakeLeftOut: false, files: [
    { path: 'A.lean', text: 'import Architect\n@[blueprint "good"] theorem a : True := trivial\n', mtime: 1e12 }] };
  const huge = []; huge.length = 4e9;
  const odd = { huge, loop: null, big: 10n, deep: 'd/'.repeat(100) + 'A.lean' };
  odd.loop = odd;
  const value = given => (typeof given === 'string' && given.startsWith('odd:') ? odd[given.slice(4)] : given);
  const filled = given => Object.fromEntries(Object.entries(given).map(([key, one]) => [key, value(one)]));
  const opening = indexedDB.open('leanbrowse-folders', 1);
  opening.onupgradeneeded = () => {
    for (const table of ['menu', 'files']) opening.result.createObjectStore(table, { keyPath: 'id' });
  };
  await new Promise((resolve, reject) => { opening.onsuccess = resolve; opening.onerror = reject; });
  const work = opening.result.transaction(['menu', 'files'], 'readwrite');
  for (const entry of menu) work.objectStore('menu').put(filled(entry));
  for (const [id, { file, ...change }] of copies) {
    const copy = { ...good, ...filled(change), id };
    if (file) copy.files = [...good.files, filled({ ...good.files[0], path: 'B.lean', ...file })];
    work.objectStore('files').put(copy);
  }
  await new Promise((resolve, reject) => { work.oncomplete = resolve; work.onabort = reject; });
  opening.result.close();
}'''


def copies_from_another_page(browser, url):
    """What another page wrote into the storage where the page keeps opened folders is as untrusted as a project."""
    def key(number):
        return 'local.%016x' % number
    listed = {'id': key(0), 'title': X, 'folder': X, 'at': 1e12}
    entries = [listed, {**listed, 'id': key(1), 'title': LINKS + X}] + [{**listed, **wrong} for wrong in (
        {'id': 'local.' + X}, {'id': 'first-project'}, {'id': '@folder'}, {'id': 7}, {'id': [key(2)]},
        {'id': key(3), 'title': None}, {'id': key(4), 'title': {'a': 1}}, {'id': key(5), 'folder': [X]},
        {'id': key(6), 'at': 1e300}, {'id': key(7), 'at': '1'}, {'id': key(8), 'title': 'x' * 3000000},
        {'id': key(9), 'title': 'odd:loop'}, {'id': key(10), 'at': 'odd:big'})] + [{'id': key(11)}]
    unread = {
        'no files': {'files': None}, 'files that are no list': {'files': {'length': 1}}, 'an empty place': {'files': [None]},
        'a list of 4,000,000,000 empty places': {'files': 'odd:huge'}, 'a path that is no text': {'file': {'path': 5}},
        'a text that is no text': {'file': {'text': {'length': 3}}}, 'a file that is a loop': {'file': {'text': 'odd:loop'}},
        'a time that is no time': {'file': {'mtime': X}}, 'a name that is no text': {'name': {'a': X}},
        'a name of 3 MB': {'name': 'n' * 3000000}, 'settings that are no text': {'own': {'view': {}}},
        'a date that is no date': {'at': 1e300}, 'a big integer': {'at': 'odd:big'}}
    past = {'DEPTH_LIMIT': {'file': {'path': 'odd:deep'}}, 'FILE_LIMIT': {'file': {'text': 'x' * 5000}, 'name': X},
            'TOTAL_LIMIT': {'files': [{'path': '%d.lean' % k, 'text': 'x' * 3000, 'mtime': 1} for k in range(3)]},
            'LEAN_LIMIT': {'files': [{'path': '%d.lean' % k, 'text': '', 'mtime': 1} for k in range(11)]},
            'ENTRY_LIMIT': {'files': [{'path': '%d.tex' % k, 'text': '', 'mtime': 1} for k in range(20)]}}
    copies = [(key(100), {})] + [(key(200 + k), change) for k, change in enumerate([*unread.values(), *past.values()])]

    page, errors = open_page(browser, url, console=True)
    page.add_init_script("window.unhandled = []; addEventListener('unhandledrejection', event => "
                         'window.unhandled.push(String(event.reason)));')
    page.evaluate(WRITE, [entries, copies])
    page.reload()
    wait_until(page, 'isReady')
    page.click('#project > button')
    page.wait_for_timeout(500)
    menu, markup = ask(page, 'projectMenu'), ask(page, 'foreignMarkup')
    ours = [(entry, text) for entry, text in menu if entry.startswith('local')]
    check([entry for entry, _ in ours] == [key(0), key(1)] and all('data-pwn' in text for _, text in ours)
          and len(menu) == len(ours) + len(ask(page, 'cachedProjects')) + 1 and not markup['found'] and not markup['ran'],
          'of what another page wrote into the browser’s storage, the menu lists only entries of the right shape, with '
          'their title and folder as text (%s; %s)' % ([entry for entry, _ in menu], markup))
    ask(page, 'hide', '#project-menu')

    before = page.evaluate('LeanBrowse.state.id')
    page.evaluate('Object.assign(LeanBrowseConfig.LIMITS, { DEPTH_LIMIT: 10, FILE_LIMIT: 4000, TOTAL_LIMIT: 8000, '
                  'LEAN_LIMIT: 10, ENTRY_LIMIT: 15 })')
    wrong = []
    for k, what in enumerate([*unread, *past]):
        page.evaluate("() => { LeanBrowse.hideToast(); }")
        page.evaluate('address => { location.hash = address; }', '#' + key(200 + k))
        try:
            wait_until(page, 'isRefused', timeout=6000)
        except Exception:
            pass
        said = ask(page, 'text', '#toast:not([hidden]) span')
        due = what if what in past else 'could not be read from this browser’s storage'
        if due not in said or page.evaluate('LeanBrowse.state.id') != before or ask(page, 'foreignMarkup')['found']:
            wrong.append('%s (%r)' % (what, said[:80]))
    check(not wrong, 'a kept copy of the wrong shape, or past a limit, is not opened: the page says so, and what is open '
          'stays (%d such copies%s)' % (len(unread) + len(past), '; not so: ' + ', '.join(wrong) if wrong else ''))
    page.evaluate('address => { location.hash = address; }', '#' + key(100))
    opened = True
    try:
        page.wait_for_function("() => LBCheck.isReady() && LeanBrowse.state.graph.idIndex.has('good')", timeout=6000)
    except Exception:
        opened = False
    failed = page.evaluate('window.unhandled')
    check(opened and not failed, 'while one of the right shape opens; no promise failed without anyone looking (%s)' % failed)

    page.click('#project > button')
    page.click('#project-menu [data-act="clear-kept"]')
    page.wait_for_timeout(500)
    page.reload()
    wait_until(page, 'isReady')
    page.click('#project > button')
    page.wait_for_timeout(300)
    left = [entry for entry, _ in ask(page, 'projectMenu') if entry.startswith('local')]
    check(not left and not page.locator('#project-menu [data-act="clear-kept"]').count(),
          'the menu’s button removes what another page wrote too (%s left)' % left)
    no_errors(errors)
    page.close()

    # storage of that name that is not as this page makes it: a later version, and a menu that takes no entry
    for how, version, tables in (('a later version', 7, []), ('tables of another form', 1, [['files', 'id'], ['menu', None]])):
        page, errors = open_page(browser, url, console=True)
        page.evaluate('''([version, tables]) => new Promise((resolve, reject) => {
          LeanBrowse.listKept = () => {};
          const removing = indexedDB.deleteDatabase('leanbrowse-folders');
          removing.onsuccess = () => {
            const opening = indexedDB.open('leanbrowse-folders', version);
            opening.onupgradeneeded = () => { for (const [name, keyPath] of tables) opening.result.createObjectStore(name, { keyPath }); };
            opening.onsuccess = () => { opening.result.close(); resolve(); };
            opening.onerror = reject;
          }; })''', [version, tables])
        page.reload()
        wait_until(page, 'isReady')
        open_folder(page, EXAMPLE)
        page.wait_for_timeout(500)
        said = ask(page, 'text', '#toast:not([hidden]) span')
        left = page.evaluate('''version => new Promise(resolve => {
          const opening = indexedDB.open('leanbrowse-folders', version);
          opening.onsuccess = () => {
            const database = opening.result;
            if (!database.objectStoreNames.contains('files')) return resolve(0);
            const count = database.transaction('files').objectStore('files').count();
            count.onsuccess = () => { database.close(); resolve(count.result); };
          }; })''', version)
        check('could not keep a copy' in said and left == 0
              and ask(page, 'openProject')['folder'] == os.path.basename(EXAMPLE),
              'with storage of that name that is not LeanBrowse’s (%s), a folder opens, the page says that it could not keep it, '
              'and leaves nothing of it there (%r, %d)' % (how, said[-90:], left))
        no_errors(errors)
        page.close()


def opened_from_cache(browser, url, project, results):
    out = os.path.join(os.path.dirname(project), 'out')
    run = run_tool('cache.py', project, '--id', 'hostile', '--out', out)
    problem = ': ' + (run.stderr or run.stdout).strip()[-300:] if run.returncode else ''
    check(not problem, 'cache.py saves the hostile project' + problem)
    if problem:
        return

    no_such_part = '#hostile/read/g:' + urllib.parse.quote(X, safe='')
    page, errors = open_page(browser, url + no_such_part, console=True, scripts=copy_scripts(out, 'hostile'))
    page.click('#project > button')
    check(not ask(page, 'foreignMarkup')['found'] and 'data-pwn' in ask(page, 'text', '#project-menu'),
          'cached copy: the project menu shows its title as text')
    ask(page, 'hide', '#project-menu')
    Tour(page, 'cached copy').run(results)
    no_errors(errors)
    policy_holds(page, 'cached copy')
    page.close()


def opened_from_server(browser, project, results):
    write_tree(project, {'docs.html': X})            # serve.py serves only LeanBrowse's own docs.html, if any
    with serving(project, '--allow-edit') as (address, port, _):
        connection = http.client.HTTPConnection('127.0.0.1', port, timeout=20)
        connection.request('GET', '/index.html')
        answer = connection.getresponse()
        connection.close()
        check(answer.getheader('Content-Security-Policy') == "frame-ancestors 'none'"
              and answer.getheader('Referrer-Policy') == 'no-referrer'
              and answer.getheader('X-Content-Type-Options') == 'nosniff',
              'serve.py: no other site may frame the page, the address with its token is never sent on as a referrer, '
              'and the browser takes each file for what serve.py says it is')
        connection = http.client.HTTPConnection('127.0.0.1', port, timeout=20)
        connection.request('GET', '/docs.html')
        answer = connection.getresponse()
        body = answer.read()
        connection.close()
        is_own = answer.status == 404 or os.path.exists(os.path.join(ROOT, 'docs.html'))
        check(b'data-pwn' not in body and is_own,
              'serve.py never serves a project’s own docs.html: only LeanBrowse’s, in a download (%s)'
              % answer.status)

        page = new_page(browser)
        errors = watch(page, console=True)
        page.goto(address)
        wait_until(page, 'isShowing', 'served')
        Tour(page, 'served by serve.py --allow-edit', can_edit=True).run(results)
        no_errors(errors)
        policy_holds(page, 'served by serve.py')
        page.close()
    # with another folder, its title and its folder's name stand in the project menu
    with serving(project, EXAMPLE) as (address, _, _):
        page = new_page(browser)
        errors = watch(page, console=True)
        page.goto(address)
        wait_until(page, 'isReady')
        page.click('#project > button')
        menu, markup = ask(page, 'projectMenu'), ask(page, 'foreignMarkup')
        check(menu[0][0] == ask(page, 'openProject')['id'] and 'data-pwn' in menu[0][1] and not markup['found']
              and not markup['ran'], 'served with another folder, the project is in the menu, with nothing of its title '
              'or its folder\'s name as markup (%s; %s)' % (menu[0], markup))
        no_errors(errors)
        page.close()


def traces_keep_only_hashes(browser, url, project):
    """Of Lake's traces, the page and a cached copy keep the same fingerprints, and nothing else."""
    out = os.path.join(os.path.dirname(project), 'out-traces')
    run_tool('cache.py', project, '--id', 'traces', '--out', out)
    saved = read_text(out, 'traces.js')
    copy = json.loads(saved[saved.index('] = ') + len('] = '):saved.rindex(';')])
    copied = sorted([f['path'], f['text']] for f in copy['files'] if f['path'].endswith('.trace'))
    page, errors = open_page(browser, url)
    open_folder(page, project)
    read = ask(page, 'tracesRead')
    _, *safari = says_safari(page)
    no_errors(errors)
    page.close()
    only_hashes = all(re.fullmatch(r'((source|depHash) [0-9a-f]{16}\n)+', text) for _, text in copied)
    # Safari's file input leaves .lake out: the page reads no trace, and says why
    page_kept = read == [] and all(safari) if is_safari(browser) else read == copied
    who = 'a cached copy keeps the' if is_safari(browser) else 'the page and a cached copy keep the same'
    in_safari = ('; in WebKit the page reads none, as Safari’s file input leaves .lake out, and the warning says so'
                 if is_safari(browser) else '')
    traces = ', '.join(' '.join(text.split()) for _, text in copied)      # one line: check.py prints one per check
    check(page_kept and [path for path, _ in copied] == ['.lake/build/blueprint/module/Hostile/A.tex.trace',
                                                         '.lake/build/lib/lean/Hostile/A.trace',
                                                         '.lake/build/lib/lean/Hostile/B.trace']
          and only_hashes and not any(mark in saved for mark in ON_DISK) and 'data-pwn' not in json.dumps(copied),
          'of Lake’s traces, %s fingerprints and nothing else: no path or environment of the disk, no markup; '
          'one nested 100,000 deep keeps its own, one too large to read leaves none%s (%s)' % (who, in_safari, traces))


def make_traps(tmp):
    """Project folders that try to have other files read, through links or settings, or to hold the reading up, with
    a named pipe, a link to itself or settings nested 100,000 deep. The files they try to have read hold capitals."""
    outside = os.path.join(tmp, 'outside')
    write_tree(outside, {
        'secret.txt': 'A-FILE-OUTSIDE',
        'settings.json': 'SETTINGS-OUTSIDE',
        'build/lib/lean/Secret.ilean': 'A-BUILD-OUTSIDE',
    })
    # a link below the linked .lake: --linked-build follows the .lake link, and no other
    elsewhere = os.path.join(tmp, 'elsewhere')
    write_tree(elsewhere, {'module/Secret.artifacts/s.tex': 'A-BUILD-ELSEWHERE'})
    os.symlink(elsewhere, os.path.join(outside, 'build', 'blueprint'))
    project = os.path.join(tmp, 'links')
    write_tree(project, {
        'A.lean': 'import Architect\n@[blueprint "a" (statement := /-- a -/)]\ntheorem a : True := trivial\n',
        '.git/config': 'THE-LOGIN-IN-GIT',
        '.git/Objects.lean': 'A-FILE-IN-GIT',
        'node_modules/Package.lean': 'A-PACKAGE',
        'leanbrowse.json': '{ "skipFolders": ["node_modules"], "paths": { "content": ".git/config" } }',
    })
    linked_settings, deep_settings = os.path.join(tmp, 'linked-settings'), os.path.join(tmp, 'deep-settings')
    write_tree(linked_settings, {'A.lean': 'import Architect\n'})
    os.symlink(os.path.join(outside, 'settings.json'), os.path.join(linked_settings, 'leanbrowse.json'))
    write_tree(deep_settings, {'A.lean': 'import Architect\n', 'leanbrowse.json': '[' * 100000})
    for name, target in {
        'Outside.lean': os.path.join(outside, 'secret.txt'),
        'Login.lean': os.path.join('.git', 'config'),
        'Package.lean': os.path.join('node_modules', 'Package.lean'),
        '.lake': outside,
        'Broken.lean': 'nowhere.lean',
        'Loop': '.',
    }.items():
        os.symlink(target, os.path.join(project, name))
    os.mkfifo(os.path.join(project, 'Pipe.lean'))
    return project, linked_settings, deep_settings


def only_own_files_are_read(tmp):
    """What cache.py saves and serve.py hands out is only text of the project's own files."""
    read, failed = '', []
    for folder in make_traps(tmp):
        run = run_tool('cache.py', folder, '--id', 'links', '--out', folder + '-out')
        read += read_text(folder + '-out', 'links.js') if run.returncode == 0 else run.stderr
        if run.returncode:
            failed.append('cache.py on %s: %s' % (os.path.basename(folder), (run.stderr or run.stdout).strip()[-120:]))
        try:
            read += json.dumps(serve.read_project(folder))
        except (Exception, SystemExit) as e:          # cache.NotRead is a SystemExit
            failed.append('serve.py on %s: %s' % (os.path.basename(folder), e))
    check('theorem a' in read and not failed,
          'cache.py and serve.py finish reading each folder with a named pipe, a link to itself or odd settings'
          + (': %s' % failed[:2] if failed else ''))
    for what, marks in {
        'a file outside the project through a link': ['A-FILE-OUTSIDE', 'SETTINGS-OUTSIDE'],
        'a build outside the project through a linked .lake': ['A-BUILD-OUTSIDE'],
        'a skipped folder through a link inside the project': ['A-PACKAGE'],
        'the .git folder, which can hold a login, even when the settings name a file there': ['IN-GIT'],
    }.items():
        check(not any(mark in read for mark in marks), 'cache.py and serve.py do not read ' + what)
    project, out = os.path.join(tmp, 'links'), os.path.join(tmp, 'links-trusted')
    run_tool('cache.py', project, '--id', 'links', '--out', out, '--linked-build')
    read = read_text(out, 'links.js')
    check('A-BUILD-OUTSIDE' in read and 'A-FILE-OUTSIDE' not in read and 'IN-GIT' not in read
          and 'A-BUILD-ELSEWHERE' not in read,
          'with --linked-build, the user asks for a linked .lake, and gets that and nothing else: not a build '
          'that a link below it leads to')


PLAIN_LEAN = 'import Architect\n@[blueprint "a" (statement := /-- a -/)]\ntheorem a : True := trivial\n'


def settings_name_only_project_files(tmp):
    """A project's settings name the files to read and the folders to skip: through them, it cannot have a secret
    beside its files read, such as .env, nor anything in .git or .lake but the build."""
    secrets = {'.env': 'SECRET-IN-ENV', 'secret.txt': 'SECRET-IN-TXT', '.hidden/web.tex': 'SECRET-IN-HIDDEN',
               '.git': 'gitdir: SECRET-IN-GIT-FILE', 'keys/.secret.json': 'SECRET-IN-JSON'}
    named = [{'content': 'secret.txt', 'web': '.hidden/web.tex', 'supporting': '.env'},
             {'content': '.git', 'supporting': 'keys/.secret.json'}]
    read, said = '', ''
    for i, paths in enumerate(named):
        project = os.path.join(tmp, 'named-%d' % i)
        write_tree(project, dict(secrets, **{'A.lean': PLAIN_LEAN, 'leanbrowse.json': json.dumps({'paths': paths})}))
        run = run_tool('cache.py', project, '--id', 'named', '--out', project + '-out')
        read += read_text(project + '-out', 'named.js') + json.dumps(serve.read_project(project))
        said += run.stdout
    ignored = ['Ignored setting: leanbrowse.json: “paths.%s” must be the path of a %s file in the project, with no '
               'part starting with a dot' % key for key in (('content', '.tex'), ('web', '.tex'), ('supporting', '.json'))]
    check('theorem a' in read and 'SECRET-IN' not in read and all(line in said for line in ignored),
          'cache.py and serve.py read no file that the settings name unless it is a .tex file (content, web) or a '
          '.json file (supporting) with no part of its path starting with a dot; cache.py lists an ignored '
          'setting for each of content, web and supporting')

    project = os.path.join(tmp, 'skip-nothing')
    write_tree(project, {'A.lean': PLAIN_LEAN, 'leanbrowse.json': '{"skipFolders": []}',
                         '.git/Objects.lean': 'A-FILE-IN-GIT', '.lake/packages/Dep/Dep.lean': 'A-DEPENDENCY',
                         'lean/.lake/packages/Dep/Dep.lean': 'A-DEPENDENCY',
                         '.lake/build/lib/lean/A.ilean': '{"A-BUILD-IS-READ": 1}'})
    run_tool('cache.py', project, '--id', 'skip-nothing', '--out', project + '-out')
    read = read_text(project + '-out', 'skip-nothing.js') + json.dumps(serve.read_project(project))
    check('A-BUILD-IS-READ' in read and 'A-FILE-IN-GIT' not in read and 'A-DEPENDENCY' not in read,
          'with "skipFolders": [], cache.py and serve.py still read nothing in .git, nor in .lake but its build')


def other_case_is_skipped(browser, url, tmp):
    """macOS and Windows take .LAKE and .Git for .lake and .git, and macOS also .lake written with
    the sign of the kelvin for its k. A repository can hold such a folder, so none is entered: not by the page through the file input, nor by
    cache.py and serve.py. The build in .lake is still read, where the file input hands it over."""
    folders = {'case': ['.GIT/Objects.lean', '.LAKE/packages/Dep/Dep.lean', 'lean/.Lake/Dep.lean'],
               'build': ['.LAKE/build/lib/lean/A.ilean'], 'kelvin': ['.la\N{KELVIN SIGN}e/packages/Dep/Dep.lean']}
    for name, hidden in folders.items():
        project, out = os.path.join(tmp, 'skip-' + name), os.path.join(tmp, 'skip-%s-out' % name)
        write_tree(project, dict({path: 'theorem hidden : True := trivial\n' for path in hidden},
                                 **{'A.lean': PLAIN_LEAN, 'leanbrowse.json': '{"skipFolders": []}'}))
        run_tool('cache.py', project, '--id', 'skipped', '--out', out)
        read = {'cache.py': read_text(out, 'skipped.js'), 'serve.py': json.dumps(serve.read_project(project))}
        page, errors = open_page(browser, url)
        open_folder(page, project)
        read['the page'] = page.evaluate('() => JSON.stringify(LeanBrowse.state.source.files)')
        no_errors(errors)
        page.close()
        entered = [who for who, text in read.items() if 'theorem hidden' in text or 'theorem a' not in text]
        check(not entered, 'neither the page nor cache.py nor serve.py enters %s, which some systems take for .git or '
                           '.lake%s' % (', '.join(path.rsplit('/', 1)[0] for path in hidden),
                                        ': not so in %s' % ', '.join(entered) if entered else ''))


def input_leaves_links_out(browser, url, tmp):
    """The browser decides what the file input hands over, and none of the three hands over a symbolic link, or
    anything through one, wherever it leads. Chromium also leaves out the folder that a link leads to, if the system
    lists the link first. docs/limitations.md says so: if this fails, a browser has changed."""
    project, outside = os.path.join(tmp, 'input-links'), os.path.join(tmp, 'input-outside')
    write_tree(outside, {'Secret.lean': 'theorem secret : True := trivial\n',
                         'build/lib/lean/A.ilean': '{"references": {}}'})
    write_tree(project, {'A.lean': PLAIN_LEAN, 'Real/B.lean': 'theorem b : True := trivial\n'})
    for name, target in {'Inside.lean': 'A.lean', 'Outside.lean': os.path.join(outside, 'Secret.lean'),
                         'FolderInside': 'Real', 'FolderOutside': outside, '.lake': outside,
                         'Broken.lean': 'nowhere.lean', 'Loop': '.'}.items():
        os.symlink(target, os.path.join(project, name))
    page, errors = open_page(browser, url)
    open_folder(page, project)
    read = page.evaluate('() => LeanBrowse.state.source.files.map(file => file.path)')
    no_errors(errors)
    page.close()
    listed = os.listdir(project)
    is_missed = browser.browser_type.name == 'chromium' and listed.index('FolderInside') < listed.index('Real')
    check(read == (['A.lean'] if is_missed else ['A.lean', 'Real/B.lean']),
          'Open a folder…: the file input leaves out every symbolic link, to a file or a folder, inside the project or '
          'outside, a broken one, a loop, and a linked .lake (read: %s)' % ', '.join(read))


def names_that_objects_have(browser, url):
    """An address can name a copy that is not there by a name that every JavaScript object has: it opens nothing."""
    page, errors = open_page(browser, url)
    before = ask(page, 'openProject')['results']
    page.evaluate("() => { location.hash = '#constructor/map'; }")
    page.wait_for_timeout(300)
    check(page.evaluate("() => document.querySelector('#toast').hidden") and before
          and ask(page, 'openProject')['results'] == before,
          'the address #constructor, a name that every JavaScript object has, is no cached copy: the open project stays, '
          'without a message')
    no_errors(errors)
    page.close()


# Run in a process of its own, which may hang: lists a folder as os.scandir does, then, before cache.py gets to them,
# swaps Pipe.lean for a named pipe and Late.lean for a link to a file outside, as another program could meanwhile.
SWAPPED_AFTER_LISTING = r'''
import json, os, sys
tools, project, outside = sys.argv[1:4]
sys.path.insert(0, tools)
import cache

list_folder = os.scandir


class Listed:
    def __init__(self, folder):
        with list_folder(folder) as entries:
            self.entries = list(entries)           # each entry notes what it is as it is listed
        if os.path.samefile(folder, project):
            os.remove(os.path.join(project, 'Pipe.lean'))
            os.mkfifo(os.path.join(project, 'Pipe.lean'))
            os.remove(os.path.join(project, 'Late.lean'))
            os.symlink(outside, os.path.join(project, 'Late.lean'))

    def __enter__(self):
        return iter(self.entries)

    def __exit__(self, *exception):
        return False


os.scandir = Listed
paths, skip, _, _ = cache.read_settings(project)
print(json.dumps(cache.collect(project, paths, skip)))
'''


def swapped_files_are_refused(tmp):
    """A file swapped for a link or a named pipe after cache.py listed it, and before it opened it, is not read: what is
    opened is checked, not the name."""
    project, outside = os.path.join(tmp, 'swapped'), os.path.join(tmp, 'swapped-secret.txt')
    write_tree(project, {'A.lean': PLAIN_LEAN, 'Pipe.lean': 'theorem p : True := trivial\n',
                         'Late.lean': 'theorem l : True := trivial\n'})
    write_tree(tmp, {'swapped-secret.txt': 'A-FILE-SWAPPED-IN'})
    command = [sys.executable, '-c', SWAPPED_AFTER_LISTING, TOOLS, project, outside]
    try:
        run = subprocess.run(command, capture_output=True, text=True, timeout=30)
        read = run.stdout if run.returncode == 0 else 'failed: ' + run.stderr.strip()[-300:]
    except subprocess.TimeoutExpired:
        read = 'still reading after 30 s: it waits on the named pipe'
    said = ', '.join(f['path'] for f in json.loads(read)) if read.startswith('[') else read
    check('theorem a' in read and 'A-FILE-SWAPPED-IN' not in read and 'Pipe.lean' not in read,
          'cache.py reads neither a file swapped for a link to a file outside, nor one swapped for a named pipe, '
          'after it listed them (read: %s)' % said[-200:])


def junctions_are_not_entered(tmp):
    """On Windows a junction is a folder that leads elsewhere, as a link does, and os.lstat() says so. Here a folder is
    made to look like one to cache.py, so that this is checked on every system. (On Windows, a real one is made with
    `mklink /J`, or _winapi.CreateJunction.)"""
    project = os.path.join(tmp, 'junction')
    write_tree(project, {'A.lean': PLAIN_LEAN, 'Junction/Elsewhere.lean': 'A-FILE-THROUGH-A-JUNCTION'})
    junction = os.path.join(project, 'Junction')
    real_lstat = os.lstat

    def lstat(path, *arguments, **options):
        info = real_lstat(path, *arguments, **options)
        if os.fspath(path) != junction:
            return info
        return types.SimpleNamespace(st_mode=info.st_mode, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT,
                                     st_reparse_tag=0xA0000003)          # IO_REPARSE_TAG_MOUNT_POINT: a junction
    with patch.object(os, 'lstat', lstat):
        paths, skip, _, _ = cache.read_settings(project)
        read = json.dumps(cache.collect(project, paths, skip))
    check('theorem a' in read and 'THROUGH-A-JUNCTION' not in read,
          'cache.py does not enter a folder that is a junction, as on Windows (simulated here)')


def limits_stop_reading(tmp):
    """What one project can make cache.py read is limited: past a limit, it stops, says which, and saves nothing."""
    project, out = os.path.join(tmp, 'deep'), os.path.join(tmp, 'deep-out')
    deep = '/'.join(['d'] * (cache.DEPTH_LIMIT + 1))
    write_tree(project, {'A.lean': PLAIN_LEAN, deep + '/B.lean': 'theorem b : True := trivial\n'})
    run = run_tool('cache.py', project, '--out', out)
    check(run.returncode == 1 and 'DEPTH_LIMIT' in run.stderr and 'Traceback' not in run.stderr
          and not os.path.exists(out),
          'cache.py stops at a folder %d deep: it says so, without a traceback, and saves nothing (%s)'
          % (cache.DEPTH_LIMIT + 1, run.stderr.strip()[-100:]))

    # all five limits, DEPTH_LIMIT again among them, lowered for this small project
    project = os.path.join(tmp, 'many')
    files = {'A.lean': PLAIN_LEAN, 'B.lean': '-- %s\n' % ('b' * 5000), 'deeper/a/b/c/C.lean': '-- c\n'}
    files.update(('Many/M%d.lean' % i, '-- one of many files\n' * 3) for i in range(30))
    write_tree(project, files)
    for limit, lowered in {'ENTRY_LIMIT': 30, 'DEPTH_LIMIT': 3, 'LEAN_LIMIT': 32, 'FILE_LIMIT': 4000,
                           'TOTAL_LIMIT': 6000}.items():
        out = os.path.join(tmp, 'many-out-' + limit)
        try:
            with patch.object(cache, limit, lowered):
                cache.save(project, 'many', out)
            said = 'it was saved'
        except SystemExit as e:
            said = str(e)
        check(said.startswith('Stopped reading') and limit in said and not os.path.exists(out),
              'past %s, cache.py stops, names the limit, and saves nothing (%s)' % (limit, said[-90:]))


def attempt(how_opened, function, *arguments):
    """A hostile project may also stop the reader or a tool: a failure, and the other ways are still tried."""
    try:
        function(*arguments)
    except Exception as e:
        reason = str(e).strip().splitlines()[0][:200]
        check(False, '%s: stopped by the hostile project: %s' % (how_opened, reason))


def hostile_checks(browser, url):
    print('a hostile project: markup in every field the page shows · %s' % browser.browser_type.name)
    with tempfile.TemporaryDirectory() as tmp:
        project = os.path.join(tmp, 'hostile')
        results = hostile_project(project)
        attempt('Open a folder…', opened_as_folder, browser, url, project, results)
        attempt('copies that another page wrote', copies_from_another_page, browser, url)
        attempt('cached copy', opened_from_cache, browser, url, project, results)
        attempt('Lake’s traces', traces_keep_only_hashes, browser, url, project)
        attempt('library names', library_list, browser, url, tmp)
        attempt('warnings with text of the project', hostile_warnings, browser, url, tmp)
        attempt('Safari’s line about .lake', safari_line_only_when_due, browser, url, tmp)
        attempt('the folder of the lakefile', lake_folder_as_text, browser, url, tmp)
        attempt('folders like .git and .lake', other_case_is_skipped, browser, url, tmp)
        if os.name != 'nt':
            attempt('symbolic links through the file input', input_leaves_links_out, browser, url, tmp)
        attempt('a name that objects have', names_that_objects_have, browser, url)
        # once is enough for the tools, which do not depend on the browser, and for the tour through serve.py
        if browser.browser_type.name != 'chromium':
            return
        attempt('served by serve.py', opened_from_server, browser, project, results)
        attempt('settings that name other files', settings_name_only_project_files, tmp)
        attempt('a junction', junctions_are_not_entered, tmp)
        attempt('limits on reading', limits_stop_reading, tmp)
        if os.name == 'nt':
            print('  (symbolic links and named pipes: not checked on Windows)')
        else:
            attempt('symbolic links and named pipes', only_own_files_are_read, tmp)
            attempt('a file swapped after it was listed', swapped_files_are_refused, tmp)
