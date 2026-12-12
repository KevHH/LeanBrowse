"""Checks the page itself, one subject at a time, mostly on the small projects kept with LeanBrowse.

page_checks() at the end lists the subjects in the order they run, and which run in Chromium only: most of those
that open folders. selection_and_title() opens folders in every browser, which all open them through the file input.
"""
import json
import os
import re
import shutil
import tempfile

from checks.common import (DISK_URL, EXAMPLE, FIXTURES, ROOT, VERSO_SAMPLE, ask, check, choose_folder, focus_shows,
                           has_tab_icons, is_logo_link, logo_links, long_messages, messages_are_short, new_page,
                           no_errors, open_folder, open_page, opens_in_new_tab, read_text, screenshot, serving,
                           set_folder, tab_icons, wait_until, watch, write_tree)
from checks.large_project import walk
from checks.progress import progress_checks

# In a download that tools/release.py packaged, docs.html is beside index.html and the page's links to the documents
# lead there. In LeanBrowse's own folder they lead to the Markdown, which GitHub shows.
IN_A_DOWNLOAD = os.path.exists(os.path.join(ROOT, 'docs.html'))


def doc_link(document, heading=''):
    """The page's link to `document` of docs/, such as getting-started.md, at `heading` if one is given."""
    if IN_A_DOWNLOAD:
        return 'docs.html#' + document[:-len('.md')] + ('/' + heading if heading else '')
    return 'docs/' + document + ('#' + heading if heading else '')


def leads_somewhere(link):
    """Whether a link of the page to a document leads somewhere: in a download, to a part that docs.html has."""
    if IN_A_DOWNLOAD:
        return link.startswith('docs.html#') and 'id="%s"' % link.split('#')[1] in read_text(ROOT, 'docs.html')
    return os.path.isfile(os.path.join(ROOT, *link.split('#')[0].split('/')))


def large_projects(browser, url, projects, shots):
    """Walk through each entry of the list of copies, LEANBROWSE_INDEX, that has a main result to walk to, in light
    and dark: the ones that were. The menu lists an id once; an id listed twice here is walked twice, both times as
    the copy that opens."""
    walked = []
    for project in projects:
        if walk(browser, url, project, 'light', shots) and walk(browser, url, project, 'dark', shots):
            walked.append(project)
    if not walked:
        print('(no cached project has a main result to walk to: '
              'the scripted walk through a large project was skipped; try --samples)')
    return walked


def folder_beside(project):
    """A cached project's folder, if it lies beside LeanBrowse: the list of copies does not say where it is."""
    return os.path.join(os.path.dirname(ROOT), project['folder'])


def large_folder(browser, url, project, shots):
    """Read a large project straight from disk, through the plain file input that every browser has."""
    print('open folder · ' + project['folder'])
    folder = folder_beside(project)
    copy_page, _ = open_page(browser, url + '#' + project['id'] + '/map')
    cached = ask(copy_page, 'snapshot')
    copy_page.close()

    page, errors = open_page(browser, url)
    open_folder(page, folder)
    opened = ask(page, 'snapshot')
    advice = '' if cached == opened else ' (the cached copy may be out of date: re-run tools/cache.py)'
    check(cached == opened, 'reads “%s” in the browser: %d results, the same as its cached copy%s'
          % (project['folder'], len(json.loads(opened)['nodes']), advice))
    no_errors(errors)
    if not os.path.exists(os.path.join(folder, '.lake', 'build')):
        notice = ask(page, 'text', '.welcome details.libnote')
        is_choice = page.locator('.welcome details.libnote [data-act="online-index"]').count() > 0
        check(is_choice and 'internet' in notice and 'may differ' in notice,
              'with no build, a notice offers the online index as an explicit choice and says what it costs')
    screenshot(page, shots, 'open-folder')
    page.close()


# ---------------------------------------------------------------- folders, opened one after another in one page (Chromium only)

def folders(browser, url):
    print('folders opened one after another · tools/fixtures/core-build, then small projects')
    page, errors = open_page(browser, url)
    open_folder(page, os.path.join(FIXTURES, 'core-build'))
    messages_are_short(long_messages(page), 'on the start panel of a project with a build')
    library_names(page)
    library_list(page)
    with tempfile.TemporaryDirectory() as tmp:
        refused_folders(page, tmp)
        recursion_marks(page, tmp)
        code_links(page, tmp)
        library_parts(page, tmp)
        library_list_from_index(page, tmp)
    no_errors(errors)
    page.close()


def library_names(page):
    """Names from Lean's own library, as the project's build files give them."""
    check(ask(page, 'openProject')['librarySource'] == 'build', "the folder's build files are found and used")
    ask(page, 'select', 'Demo.uses_dot', True)
    page.wait_for_timeout(700)
    marked = page.locator('#detail pre.lean a.lx')
    check(marked.all_text_contents() == ['Nat', 'symm'],
          'library names are marked in the Lean source, including the symm in h.symm')

    marked.last.hover()
    page.wait_for_timeout(250)
    tip = page.inner_text('#tip')
    check(all(part in tip for part in ('Eq.symm', 'Lean core', 'Init.Prelude', 'build')),
          'hovering one names the declaration, its library and module, and says it comes from the build')
    check('Click the name' in tip and 'newest Mathlib' in tip,
          'the tip says to click the name, and that the online docs are for the newest Mathlib')
    link = ask(page, 'lastLibraryLink')
    check(link['href'].endswith('/Init/Prelude.html#Eq.symm')
          and link['target'] == '_blank' and link['cursor'] == 'pointer',
          "the name is a real link to that declaration's documentation page, opening in a new tab")


def library_list(page):
    """The start panel lists the library names in the results' code: a fold for each library, then for each
    module, then each name with the results that use it. A fold is filled when it opens."""
    ask(page, 'select', None)
    heading = ask(page, 'text', '.libnames h3')
    folds = page.locator('.libnames > details > summary').all_text_contents()
    check(heading == 'Library names in its results’ code 10 from 4 modules · Lean core 10'
          and 'As this project’s Lean build recorded them.' in ask(page, 'text', '.libnames')
          and folds == ['Lean core 10 names in 4 modules'] and not page.locator('.libnames details details').count(),
          'the start panel counts the library names in the results’ code, by library, and says that the build '
          'recorded them; its folds are empty until opened (%s | %s)' % (heading, ', '.join(folds)))
    if not folds:
        return
    page.click('.libnames > details > summary')
    page.wait_for_selector('.libnames details details')          # filled on its toggle event, just after
    modules = page.locator('.libnames > details > div > details > summary').all_text_contents()
    page.locator('.libnames summary', has_text='Init.Prelude').click()
    page.wait_for_selector('.libnames li')
    names = page.locator('.libnames li > a.lx').all_text_contents()
    users = page.locator('.libnames li summary').all_text_contents()
    check(modules == ['Init.Data.List.Basic 1 name', 'Init.Data.List.Lemmas 1 name', 'Init.Data.Nat.Basic 1 name',
                      'Init.Prelude 7 names']
          and names == ['Eq.symm', 'List', 'List.length', 'List.map', 'Nat', 'Nat.succ', 'rfl']
          and users == ['used by 1 result', 'used by 2 results', 'used by 1 result', 'used by 1 result',
                        'used by 6 results', 'used by 1 result', 'used by 1 result'],
          'opening the library shows its modules, and opening a module its names, each with how many results use it '
          '(%s | %s)' % (', '.join(modules), ', '.join(names)))

    nat = page.locator('.libnames li').nth(4)
    link = nat.locator('a.lx').get_attribute('href') or ''
    nat.locator('a.lx').hover()
    page.wait_for_timeout(250)
    tip = page.inner_text('#tip')
    was_empty = not nat.locator('.lk').count()
    nat.locator('summary').click()
    nat.locator('.lk').first.wait_for()
    chips = nat.locator('.lk > span').all_text_contents()
    check(link.endswith('/Init/Prelude.html#Nat') and 'Init.Prelude' in tip and 'build' in tip and was_empty
          and chips == ['double', 'double_eq', 'swap_add', 'uses_dot', 'len_map', 'astral'],
          'a name there links to its documentation and has the tip it has in the code; “used by 6 results” '
          'opens to those results, in the order of the blueprint (%s)' % ', '.join(chips))
    nat.locator('.lk', has_text='swap_add').click()
    chosen = page.evaluate('() => LeanBrowse.state.graph.nodes[LeanBrowse.state.selected].id')
    check(chosen == 'Demo.swap_add', 'and clicking one of them chooses it (%s)' % chosen)
    ask(page, 'select', None)


def library_parts(page, tmp):
    """Mathlib's names are folded by its parts, the second part of a module's name; another library's by
    library. The library with the most names comes first, and in Mathlib the part with the most. One file of
    results is not built, and the list says that names can be missing."""
    folder = os.path.join(tmp, 'Parts')
    lean = ('import Architect\n@[blueprint "a"]\ntheorem a : alpha beta gamma := delta\n'
            '@[blueprint "b"]\ntheorem b : alpha := epsilon\n')
    uses = {
        ('Mathlib.Order.Basic', 'alpha'): [[2, 12, 2, 17], [4, 12, 4, 17]],
        ('Mathlib.Order.Lattice', 'beta'): [[2, 18, 2, 22]],
        ('Mathlib.Topology.Basic', 'gamma'): [[2, 23, 2, 28]],
        ('BrownianMotion.Gaussian', 'delta'): [[2, 32, 2, 37]],
        ('Std.Data.Basic', 'epsilon'): [[4, 21, 4, 28]],
    }
    references = {json.dumps({'c': {'m': module, 'n': name}}): {'usages': usages}
                  for (module, name), usages in uses.items()}
    unbuilt = 'import Architect\n@[blueprint "c"]\ntheorem c : True := trivial\n'
    write_tree(folder, {'Parts.lean': lean, 'Unbuilt.lean': unbuilt})
    write_tree(folder, {'.lake/build/lib/lean/Parts.ilean': json.dumps({'references': references})})   # newer
    open_folder(page, folder)
    heading = ask(page, 'text', '.libnames h3')
    note = ask(page, 'text', '.libnames p')
    folds = page.locator('.libnames > details > summary').all_text_contents()
    alpha = []
    if folds:
        page.locator('.libnames summary', has_text='Mathlib.Order').click()
        page.locator('.libnames summary', has_text='Mathlib.Order.Basic').click()
        page.wait_for_selector('.libnames li')
        alpha = [page.inner_text('.libnames li a.lx'), page.inner_text('.libnames li summary')]
    expected = 'Library names in its results’ code 5 from 5 modules · Mathlib 3 · BrownianMotion 1 · Lean core 1'
    check(heading == expected
          and folds == ['Mathlib.Order 2 names in 2 modules', 'Mathlib.Topology 1 name in 1 module',
                        'BrownianMotion 1 name in 1 module', 'Lean core 1 name in 1 module']
          and alpha == ['alpha', 'used by 2 results']
          and note.endswith('; names in files that are not built, or have changed since, can be missing.'),
          'Mathlib’s names are folded by its parts, such as Mathlib.Order, other libraries’ by library; with a '
          'file not built, the list says that names can be missing (%s | %s)' % (heading, ', '.join(folds)))


def library_list_from_index(page, tmp):
    """Without a build there is no list, until the online index is used; then the list says that its names were
    matched by name. A two-name stand-in replaces the 6 MB download."""
    folder = os.path.join(tmp, 'Unbuilt')
    lean = ('import Architect\n@[blueprint "a"]\ntheorem a : Real.pi = Real.pi := rfl\n'
            '@[blueprint "b"]\ntheorem b : Nat.succ 0 = 1 := rfl\n')
    write_tree(folder, {'Unbuilt.lean': lean})
    stand_in = json.dumps({'declarations': {
        'Real.pi': {'docLink': './Mathlib/Analysis/Real/Pi.html#Real.pi', 'kind': 'def'},
        'Nat.succ': {'docLink': './Init/Prelude.html#Nat.succ', 'kind': 'ctor'},
    }}, separators=(',', ':'))
    page.route('**/declaration-data.bmp', lambda route: route.fulfill(
        body=stand_in, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}))
    open_folder(page, folder)
    without = page.locator('.libnames').count()
    page.click('.welcome details.libnote summary')
    page.click('.welcome [data-act="online-index"]')
    wait_until(page, 'hasLibraryNames', 'index')
    heading = ask(page, 'text', '.libnames h3')
    note = ask(page, 'text', '.libnames p')
    folds = page.locator('.libnames > details > summary').all_text_contents()
    expected = 'Library names in its results’ code 2 from 2 modules · Lean core 1 · Mathlib 1'
    check(not without and heading == expected
          and note.startswith('Matched by name against the online Mathlib docs of ')
          and note.endswith(': some names are missed and some can be wrong.')
          and folds == ['Lean core 1 name in 1 module', 'Mathlib.Analysis 1 name in 1 module'],
          'without a build the start panel lists no library names; with the online index it lists them, and says '
          'that they were matched by name, so some are missed and some can be wrong (%s | %s)' % (heading, note))
    page.unroute('**/declaration-data.bmp')


def refused_folders(page, tmp):
    """A project LeanBrowse does not draw is refused: the project that was open stays, and so does the message."""
    def refusal(name, files):
        folder = os.path.join(tmp, name)
        write_tree(folder, files)
        choose_folder(page, folder)
        page.wait_for_selector('#toast:has-text("%s")' % name, state='attached', timeout=10000)
        return ask(page, 'text', '#toast'), ask(page, 'openProject')['folder']

    message, still_open = refusal('Untagged', {'A.lean': 'import Architect\ntheorem t : 1 = 1 := rfl\n'})
    check('was not opened: no @[blueprint] tags in its 1 Lean file' in message and 'LeanArchitect' in message
          and still_open == 'core-build',
          'a folder with no @[blueprint] tag is not opened: the page says so, and keeps the project it has')
    links = page.locator('#toast a')
    link = links.get_attribute('href') if links.count() else ''
    check(link == doc_link('getting-started.md', '3-prepare-a-project') and leads_somewhere(link)
          and links.inner_text().endswith(', 3. Prepare a project')
          and '\n## 3. Prepare a project\n' in read_text(ROOT, 'docs', 'getting-started.md'),
          'the message says what to do next, with a link to the steps that prepare a project, named as there')
    page.wait_for_timeout(3600)                              # other messages are gone by now
    is_there = page.is_visible('#toast')
    page.click('#toast button')
    check(is_there and not page.is_visible('#toast'), 'that message stays until it is closed')
    message, still_open = refusal('NoArchitect', {'A.lean': '-- import Architect\n@[blueprint]\ntheorem t : True := trivial\n'})
    check('none of its Lean files imports Architect' in message and still_open == 'core-build',
          'a project that does not import Architect is not opened: the page says why, and keeps the project it has')
    message, still_open = refusal('VersoSample', VERSO_SAMPLE)
    check('it uses Verso Blueprint (Sample/Chapter.lean)' in message and still_open == 'core-build',
          'nor is a Verso Blueprint project, even if it uses LeanArchitect too')
    unreadable_file(page, os.path.join(tmp, 'VersoSample'))
    reader_failure(page, tmp)


def reader_failure(page, tmp):
    """A project's files can hold anything: what the reader fails on ends in a message, not a busy page."""
    folder = os.path.join(tmp, 'HugeUses')
    lean = 'import Architect\n@[blueprint "a" (statement := /-- a -/)]\ntheorem a : True := trivial\n'
    write_tree(folder, {'A.lean': lean})
    uses = ','.join('x%d' % i for i in range(200000))
    artifact = '\\begin{theorem}\n\\uses{%s}\n\\label{a}\n\\lean{a}\n\\leanok\na\n\\end{theorem}\n' % uses
    write_tree(folder, {                          # after A.lean, so that they are newer and read
        '.lake/build/blueprint/module/A.artifacts/a.tex': artifact,
        '.lake/build/blueprint/module/B.artifacts/a.tex': artifact,
    })
    open_folder(page, folder)
    check(ask(page, 'openProject')['results'] == 1,
          'a label in two files of the compiled blueprint, each with 200,000 uses, is read')

    page.evaluate('() => { window.readProjectAsItWas = LeanBrowseParser.parseProject; '
                  'LeanBrowseParser.parseProject = () => { '
                  'throw new RangeError("Maximum call stack size exceeded"); }; }')
    choose_folder(page, folder)
    page.wait_for_selector('#toast:has-text("could not be read")', state='attached', timeout=10000)
    message = ask(page, 'text', '#toast')
    page.evaluate('() => { LeanBrowseParser.parseProject = window.readProjectAsItWas; }')
    check('“HugeUses” could not be read' in message and 'Maximum call stack' in message
          and ask(page, 'isIdle') and ask(page, 'openProject')['folder'] == 'HugeUses',
          'when the reader fails, the page says so, is not busy, and keeps the project it has')
    page.click('#toast button')


def unreadable_file(page, folder):
    file = os.path.join(folder, 'Sample', 'Code.lean')
    os.chmod(file, 0)
    if os.access(file, os.R_OK):
        print('(this user may read every file, so the check on unreadable files was skipped)')
    else:
        choose_folder(page, folder)
        page.wait_for_selector('#toast:has-text("Sample/Code.lean could not be read")', timeout=10000)
        check(ask(page, 'isIdle'), 'a file that cannot be read is named in a message, and the page can be used')
    os.chmod(file, 0o600)


def is_red(colour):
    """Whether 'rgb(r, g, b)' is clearly red."""
    red, green, blue = [int(part) for part in colour[colour.index('(') + 1:colour.index(')')].split(',')[:3]]
    return red > green + 60 and red > blue + 40


def recursion_marks(page, tmp):
    """A partial result is marked red on its box, and by a pill in the side panel whose tip says why, in light and in
    dark; plain recursion has a mark on its box that is not red."""
    folder = os.path.join(tmp, 'Loops')
    write_tree(folder, {'A.lean': '''import Architect
@[blueprint]
partial def loop (n : Nat) : Nat := loop (n + 1)
@[blueprint]
def half : Nat → Nat
  | 0 => 0
  | n + 2 => half n + 1
  | _ => 0
'''})
    open_folder(page, folder)
    ask(page, 'openEveryBox')
    ask(page, 'select', 'loop')
    page.wait_for_timeout(500)

    def is_right(marks):
        boxes, pills = marks['boxes'], marks['pills']
        return (sorted(box['risky'] for box in boxes) == [False, True]
                and all(is_red(box['colour']) == box['risky'] for box in boxes)
                and len(pills) == 1 and pills[0]['text'] == 'partial'
                and is_red(pills[0]['colour']) and 'terminates' in pills[0]['tip'])
    looks = []
    for scheme in ('light', 'dark'):
        page.emulate_media(color_scheme=scheme)
        page.wait_for_timeout(200)
        looks.append(ask(page, 'recursionMarks'))
    page.emulate_media(color_scheme='light')
    check(all(is_right(marks) for marks in looks),
          'a partial result is marked red on its box and in the side panel, in light and in dark; '
          'plain recursion is not marked red')


def code_links(page, tmp):
    """In the Lean source, a name is a link where the reader resolved it to a result that this one needs."""
    folder = os.path.join(tmp, 'Names')
    write_tree(folder, {'A.lean': '''import Architect
namespace Inputs
@[blueprint]
def a₁ : Nat := 1
end Inputs
@[blueprint]
def a₁ : Nat := 2
@[blueprint]
structure S where
  n : Nat
@[blueprint]
theorem S.pos (s : S) : 0 < s.n + 1 := Nat.succ_pos _
@[blueprint]
theorem t (s : S) : Inputs.a₁ + 1 = a₁ ∧ 0 < s.n + 1 := ⟨rfl, s.pos⟩
'''})
    open_folder(page, folder)
    ask(page, 'select', 't')
    links = ask(page, 'codeLinks')
    check(links == [['S', 'S'], ['Inputs.a₁', 'Inputs.a₁'], ['a₁', 'a₁'], ['pos', 'S.pos']],
          'in the Lean source, the names of needed results link to the results the reader found there: '
          'a₁ to the a₁ at the root, not to Inputs.a₁, and of s.pos only pos (%s)' % links)


# ---------------------------------------------------------------- display hints, Settings and the side panels (Chromium only)

def example_project(browser, url, shots):
    print('display hints, arrows, settings, panels · examples/first-project')
    page, errors = open_page(browser, url)
    forget_choices(page)
    open_folder(page, EXAMPLE)
    page.click('[data-depth="all"]')
    page.wait_for_timeout(900)
    display_hints(page)
    author_only_arrows(page)
    screenshot(page, shots, 'hints')
    colours_and_theme(page, shots)
    side_panels(page)
    simplified_links(page)
    no_errors(errors)
    page.close()


def forget_choices(page):
    """Start as a new user: with nothing chosen in Settings before."""
    ask(page, 'forgetChoices')
    page.reload()
    wait_until(page, 'isReady')


def display_hints(page):
    effects = ask(page, 'hintEffects')
    check(effects['clusterTitle'] == 'Helper lemmas' and effects['clusterCount'] == '2',
          'a “cluster” hint draws a box of its own holding the two helper lemmas')
    check(effects['largeHeight'] > effects['normalHeight'] * 1.3,
          'a “size = large” hint draws the result bigger (%dpx against %dpx)'
          % (effects['largeHeight'], effects['normalHeight']))
    check(ask(page, 'openProject')['warnings'] == 0,
          'no problem is reported in the Lean files of this project, so no hint is misunderstood')


def author_only_arrows(page):
    """In the example, only the prose says that “Addition is commutative” uses zero_add."""
    page.locator('#map .nd[data-n]', has_text='Addition is commutative').click()
    arrows = ask(page, 'arrowsOfSelected')
    page.keyboard.press('Escape')
    check(arrows == ['dotted hollow', 'solid filled', 'solid filled', 'solid filled'],
          'an arrow that only the author wrote is dotted with a hollow head, and drawn under the real ones (%s)'
          % ', '.join(arrows))


def simplified_links(page):
    """With “Simplify links” on, the map hides the links that longer chains imply, and the counts on them. A chosen
    result still shows all of its own links, implied ones included."""
    def chosen_arrows():
        page.locator('#map .nd[data-n]', has_text='Addition is commutative').click()
        arrows = len(ask(page, 'arrowsOfSelected'))
        page.keyboard.press('Escape')
        return arrows
    before, chosen_before = ask(page, 'arrowsOnMap'), chosen_arrows()
    page.click('header [data-act="reduce"]')
    simplified, chosen = ask(page, 'arrowsOnMap'), chosen_arrows()
    in_focus = focus_links(page, 'Addition is commutative')
    page.click('header [data-act="reduce"]')
    check(before['hidden'] == 0 and before['hiddenCounts'] == 0 and simplified['hidden'] > 0
          and simplified['hiddenCounts'] > 0 and simplified['all'] == before['all'] and chosen == chosen_before > 0,
          '“Simplify links” hides %d of %d arrows, the implied ones, and %d of the counts on them; a chosen result '
          'still shows all its %d links' % (simplified['hidden'], simplified['all'], simplified['hiddenCounts'], chosen))
    check(in_focus['own'] > 0 and in_focus['ownShown'] == in_focus['own'] and in_focus['othersHidden'] > 0,
          'in Focus too, “Simplify links” keeps all %d links of the chosen result, implied ones included, and hides '
          'the other implied links (%d)' % (in_focus['own'], in_focus['othersHidden']))
    tip = page.get_attribute('header [data-act="reduce"]', 'title')
    check('if A needs B and B needs C, the link from C to A is hidden' in tip,
          'the tip of “Simplify links” gives the implied link the direction arrows have: from what is needed to what '
          'uses it')


def focus_links(page, name):
    """The result `name` in Focus: how many arrows touch it, how many of those are shown, and how many other arrows
    are hidden. Then back to the map, with nothing chosen."""
    page.locator('#map .nd[data-n]', has_text=name).click()
    page.click('#views [data-view="focus"]')
    page.wait_for_function("() => document.querySelectorAll('#focus .edges g path').length > 0")   # not the arrowheads
    seen = page.evaluate('''() => {
      const centre = 'n' + window.LeanBrowse.state.selected;
      const arrows = [...document.querySelectorAll('#focus .edges g path')];
      const isOwn = arrow => arrow.dataset.s === centre || arrow.dataset.t === centre;
      const isShown = arrow => getComputedStyle(arrow).display !== 'none';
      const own = arrows.filter(isOwn);
      return { own: own.length, ownShown: own.filter(isShown).length,
               othersHidden: arrows.filter(arrow => !isOwn(arrow) && !isShown(arrow)).length };
    }''')
    page.click('#views [data-view="map"]')
    page.keyboard.press('Escape')
    return seen


def colours_and_theme(page, shots):
    def colours():
        return ask(page, 'boxColour', 'zero_add'), ask(page, 'boxColour', 'add')      # a lemma, a definition
    before = colours()
    page.click('#settings-btn')
    page.click('[data-pref="colorBy"] [data-v="kind"]')
    page.wait_for_timeout(500)
    after = colours()
    check(before[0] == before[1] and after[0] != after[1] and page.locator('#set-legend .nd').count() >= 3,
          'Settings → colour by kind of result: a lemma and a definition now differ, '
          'and a legend says which is which')
    screenshot(page, shots, 'settings')
    rows = page.evaluate('''() => [...document.querySelectorAll('#settings .set > .seg')].map(seg => {
        const buttons = [...seg.children].reduce((sum, b) => sum + b.getBoundingClientRect().width, 0);
        return [seg.dataset.pref || '?', Math.round(seg.getBoundingClientRect().width), Math.round(buttons)];
    })''')
    check(rows and all(width <= buttons + 4 for _, width, buttons in rows),
          'in Settings, a row of choices (Theme) is as wide as its choices, with no empty end (%s)' % rows)

    page.click('[data-pref="theme"] [data-v="dark"]')
    look = ask(page, 'look')
    check(look['dark'] and look['saved'] == '{"colorBy":"kind","theme":"dark"}',
          'the theme switches at once, and the two choices, and nothing else, are saved in the browser')
    page.click('[data-act="reset"]')
    page.keyboard.press('Escape')
    page.wait_for_timeout(400)
    look = ask(page, 'look')
    check(not look['settingsOpen'] and not look['byKind'] and not look['dark'] and look['saved'] is None,
          'Reset puts the chapter colours and the theme back, and forgets the saved choices')


def side_panels(page):
    def width(selector):
        return ask(page, 'size', selector)['width']
    with_panels = width('#stage')
    page.click('#top [data-panel="side"]')
    page.keyboard.press(']')
    page.wait_for_timeout(200)
    without_panels = width('#stage')
    check(without_panels == 1440 and with_panels < without_panels and not width('#side') and not width('#detail'),
          'both side panels can be hidden, leaving the whole window to the map (%dpx → %dpx)'
          % (with_panels, without_panels))
    page.keyboard.press('[')
    page.click('#top [data-panel="detail"]')
    page.wait_for_timeout(200)
    check(width('#stage') == with_panels, 'and shown again')


# ---------------------------------------------------------------- in every browser

def phone(browser, url, project, shots):
    """A phone-sized window, on the project the page opens first."""
    print('%s · 390 × 800 window · %s' % (browser.browser_type.name, project['title']))
    page, errors = open_page(browser, url + '#' + project['id'] + '/map',
                             viewport={'width': 390, 'height': 800}, has_touch=True)
    page.wait_for_timeout(400)
    top_height = ask(page, 'size', '#top')['height']
    check(ask(page, 'fitsTheWidth') and top_height <= 100, 'the top bar fits the width (%dpx tall)' % top_height)
    narrower = []
    for width in (360, 320):                 # narrower phones, or wider letters, as DejaVu Sans's on Linux
        page.set_viewport_size({'width': width, 'height': 800})
        page.wait_for_timeout(200)
        narrower.append(ask(page, 'size', '#top')['height'])
    page.set_viewport_size({'width': 390, 'height': 800})
    page.wait_for_timeout(200)
    check(max(narrower) <= 100, 'at 360 and 320 px wide too, the buttons of the top bar keep to one line above the '
                                'view tabs (%s px tall)' % ' and '.join(map(str, narrower)))
    check(not ask(page, 'size', '#side')['width'] and not ask(page, 'size', '#detail')['height']
          and ask(page, 'size', '#map')['height'] > 600, 'both panels start closed, so the map has the screen')

    ask(page, 'selectMainResult')
    page.wait_for_timeout(900)
    sheet = ask(page, 'detailSheet')
    check(sheet['height'] > 200 and sheet['top'] > 350 and sheet['resultBottom'] < sheet['top'],
          'picking a result opens its details as a sheet at the bottom, with the result still visible above it')
    page.click('#top [data-panel="side"]')
    page.wait_for_timeout(200)
    page.click('#outline .orow')
    page.wait_for_timeout(600)
    check(not ask(page, 'size', '#side')['width'],
          'the contents drawer closes once a chapter is picked in it')
    page.click('#settings-btn')
    check(ask(page, 'settingsFit') and ask(page, 'fitsTheWidth'),
          'Settings fits the screen and holds the “how much to draw” controls')
    screenshot(page, shots, 'phone')
    no_errors(errors)
    page.close()


def online_index(browser, url):
    """The opt-in online Mathlib index, on a cached copy. A two-name stand-in replaces the 6 MB download."""
    print('online index · the bundled example')
    stand_in = {'declarations': {
        'Nat.succ': {'docLink': './Init/Prelude.html#Nat.succ', 'kind': 'ctor'},
        'Unused.name': {'docLink': './Mathlib/X.html#Unused.name', 'kind': 'def'},
    }}
    downloads = []

    def answer(route):
        downloads.append(route.request.url)
        route.fulfill(json=stand_in, headers={'Access-Control-Allow-Origin': '*'})
    page = new_page(browser)
    errors = watch(page)
    page.route('**/declaration-data.bmp', answer)
    page.goto(url + '#first-project/map')
    wait_until(page, 'isReady')
    check(not downloads and ask(page, 'openProject')['librarySource'] == 'none',
          'nothing is downloaded until it is asked for')
    long = long_messages(page)

    page.click('.welcome details.libnote summary')
    page.click('.welcome [data-act="online-index"]')
    wait_until(page, 'hasLibraryNames', 'index')
    notice = ask(page, 'text', '.welcome .libnote')
    check(len(downloads) == 1 and ask(page, 'openProject')['id'] == 'first-project'
          and 'matched by name, not checked' in notice,
          "the notice's link fetches the index once, the project stays the same cached copy, "
          'and a note says the names are not checked')
    long.update(long_messages(page))
    # as in a project that uses Mathlib, whose version the note gives beside the date of the index
    page.evaluate('() => { LeanBrowse.state.project.meta.packages = [{ name: "mathlib", rev: "master at 1a2b3c4" }]; '
                  'LeanBrowse.renderDetails(); }')
    long.update(long_messages(page))
    messages_are_short(long, 'on the example’s start panel, before and after the online index, with a Mathlib '
                       'version')
    no_errors(errors)
    page.close()


def project_menu(browser, url):
    """One entry for each id, and a last entry that opens a folder."""
    print('project menu · the same id twice')
    copies = [
        {'id': 'first-project', 'title': 'Example project', 'folder': 'elsewhere',
         'file': 'examples/cached/first-project.js', 'cached': '2026-01-01'},
    ]
    page = new_page(browser)
    errors = watch(page)
    page.add_init_script('window.LEANBROWSE_INDEX = ' + json.dumps(copies))
    page.goto(url + '#first-project/map')
    wait_until(page, 'isReady')
    page.click('#project > button')
    entries = ask(page, 'projectMenu')
    ids = [key for key, _ in entries]
    check(ids.count('first-project') == 1, 'an id cached in two places is listed once (%d entries)' % len(entries))
    check(entries and entries[-1][0] == '@folder' and 'Read a LeanArchitect project' in entries[-1][1],
          'its last entry opens a folder, and says that it must be a LeanArchitect project')
    no_errors(errors)
    page.close()


def logo_link(browser, url):
    """The logo in the top bar is a link to the LeanBrowse website, at the address that CITATION.cff gives as url:
    index.html has no build step to read it, so this keeps the two from drifting apart. The link opens a new tab,
    which knows neither this page, which may hold an opened folder, nor its address, which through tools/serve.py
    holds a token. It has a name for screen readers and a tooltip, and keyboard focus shows on it. The name beside it
    stays text."""
    print('the logo · a link to the LeanBrowse website')
    found = re.search(r'^url:\s*"?([^"\s]+)', read_text(ROOT, 'CITATION.cff'), re.M)
    address = found.group(1) if found else '(CITATION.cff gives no url)'
    page, errors = open_page(browser, url)
    links = logo_links(page)
    name = page.evaluate('''() => { const brand = document.querySelector('#top .brand');
        return [brand.querySelectorAll('a').length,
                [...brand.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.data).join('')
                .trim()]; }''')
    is_right = len(links) == 1 and is_logo_link(links[0], address) and name == [1, 'LeanBrowse']
    check(is_right, 'the logo in the top bar is a link to %s, the url of CITATION.cff, in a new tab, with rel noopener '
                    'noreferrer, named “LeanBrowse website” for screen readers and in its tooltip; the name beside it '
                    'stays text' % address + ('' if is_right else ': %s %s' % (links, name)))
    focus = focus_shows(page, '#project > button', '#top .brand a')
    check(focus[0], 'keyboard focus reaches the logo, just before the project’s name, and shows on it'
          + ('' if focus[0] else ': %s' % focus[1]))
    opened = opens_in_new_tab(page, '#top .brand a')
    is_right = opened == [address, False, [None], True]
    check(is_right, 'clicking the logo opens the LeanBrowse website in a new tab, which knows neither this page nor '
                    'its address (no opener, no Referer), and this page stays where it was'
          + ('' if is_right else ': %s' % opened))
    no_errors(errors)
    page.close()


def tab_icon(browser, url):
    """The page declares LeanBrowse's icon for the browser's tab: the logo drawn as an SVG, with PNGs at 32 px, for a
    browser without SVG icons, and at 180 px, for a phone's home screen. Each loads and decodes under the page's own
    policy, whose img-src Firefox applies to the tab's icon: opened from disk and through tools/serve.py, in every
    browser, and at --url if it is given."""
    print('the icon of the browser’s tab')
    with serving(EXAMPLE) as (served, _, _):
        for how, address in [('opened from disk', DISK_URL), ('through tools/serve.py', served)] + (
                [('at ' + url, url)] if url != DISK_URL else []):
            is_right, seen = has_tab_icons(tab_icons(browser, address))
            check(is_right, 'the page, %s, declares LeanBrowse’s icon for the tab, an SVG with PNGs at 32 and 180 '
                            'px, and each loads and decodes under the page’s own policy%s' % (how, seen))


# a title too long for the top bar at any width, as cliquefree's is
LONG_TITLE = 'Weighted independent sets in clique-free graphs: an existence theorem and its formalisation blueprint'
# how many px of such a name the top bar showed, at these widths, when an “Open a folder…” button stood beside it
SHOWN_BESIDE_A_BUTTON = {360: 57, 390: 87, 1000: 151, 1440: 151}


def project_pill(browser, url):
    """The top bar has one control for the project, and no separate Open button: the project's name in a pill,
    whose menu switches to another project or opens a folder. The menu's last entry, “Open a folder…”, is reached
    with Tab (Option+Tab in Safari) and taken with Enter, and opens a folder in this browser (a key press counts as
    the user's own, as Safari's file input asks). The pill shows at least 40 px more of a long name than the name
    beside the button did, and the top bar is no higher."""
    print('the project’s pill · a long name, and “Open a folder…” from its menu, with the keyboard')
    with tempfile.TemporaryDirectory() as tmp:
        folder = os.path.join(tmp, 'long-title')
        shutil.copytree(EXAMPLE, folder)
        web = read_text(folder, 'blueprint', 'src', 'web.tex')
        write_tree(folder, {'blueprint/src/web.tex': web.replace('\\title{Example project}',
                                                                 '\\title{%s}' % LONG_TITLE)})
        page, errors = open_page(browser, url)
        pill = page.locator('#project > button')
        title = (pill.get_attribute('title') or '').lower()
        alone = page.evaluate('''() => [...document.querySelectorAll('#top button')].filter(button =>
          !button.closest('#project') && button.getClientRects().length && /open/i.test(button.textContent)).length''')
        check(alone == 0 and 'switch project' in title and 'open a folder' in title,
              'the top bar has no button of its own to open a folder: the project’s pill, whose tooltip says it '
              'does both (%d other)' % alone)
        pill.focus()
        page.keyboard.press('Enter')
        # Safari's Tab skips buttons, as Safari does unless asked otherwise; its Option+Tab reaches them
        page.keyboard.press('Tab')
        key = 'Tab' if page.evaluate("!!document.activeElement.closest('#project-menu')") else 'Alt+Tab'
        pill.focus()
        reached = False
        for _ in range(12):
            page.keyboard.press(key)
            if page.evaluate('document.activeElement.matches(\'[data-project="@folder"]\')'):
                reached = True
                break
        if reached:
            with page.expect_file_chooser() as chooser:
                page.keyboard.press('Enter')
            set_folder(chooser.value, folder)
            wait_until(page, 'isShowingFolder', 'long-title', timeout=60000)
        shown = ask(page, 'openProject')['folder'] if reached else None
        name = ' '.join(page.text_content('#project-name').split())
        check(reached and shown == 'long-title' and name == LONG_TITLE,
              'the menu’s “Open a folder…” is reached with %s and opens a folder with Enter, whose title the pill '
              'shows (%s)' % ('Option+Tab' if key == 'Alt+Tab' else 'Tab', shown))
        widths = {}
        for width in sorted(SHOWN_BESIDE_A_BUTTON):
            page.set_viewport_size({'width': width, 'height': 800})
            page.wait_for_timeout(250)
            widths[width] = (page.evaluate("document.querySelector('#project-name').clientWidth"),
                             ask(page, 'size', '#top')['height'])
        check(reached and all(name >= SHOWN_BESIDE_A_BUTTON[width] + 40 and height <= (100 if width < 560 else 60)
                              for width, (name, height) in widths.items()),
              'the pill shows at least 40 px more of a long name than the name beside the button did, and the top '
              'bar is no higher: %s' % ', '.join('%d px wide, %d px of the name, %d px high' % (width, name, height)
                                                 for width, (name, height) in widths.items()))
        no_errors(errors)
        page.close()


# Under “Open a folder…”, in the project's menu and on the start screen (OPEN_NOTE in js/app.js, and index.html); and
# what the page says while the browser lists the files of a folder (WAITING in js/app/open.js). Each has a link, in
# bold, to the part of the user guide on tools/serve.py, and the note a second one, to the same part, on tools/cache.py.
OPEN_NOTE = ('Nothing is uploaded · a built project may take ~30 s · Faster: tools/serve.py · '
             'Keep it in the menu: tools/cache.py')
WAITING = ('Waiting for the browser to list the folder’s files… A built project can take ~30 s. '
           'Faster: tools/serve.py')


def faster_link(note):
    """Whether a note's first link, as in_page.js noteShown() gives it, is the one to tools/serve.py: in bold, to the
    part of the user guide on it, which opens in a new tab. On disk, that part is the heading “See your changes” of the
    Markdown, and names tools/serve.py; in a download, it is a part of docs.html."""
    link = doc_link('user-guide.md', 'see-your-changes')
    if IN_A_DOWNLOAD:
        there = leads_somewhere(link)
    else:
        guide = read_text(ROOT, 'docs', 'user-guide.md')
        there = 'tools/serve.py' in guide.partition('\n## See your changes\n')[2].split('\n## ')[0]
    return bool(note and note['link'] and note['link'][:3] == [link, '_blank', 'noopener'] and note['link'][3] >= 600
                and there)


def open_note(browser, url):
    """Under both “Open a folder…” controls, the start screen's button and the last entry of the project's menu, a
    short note says that nothing is uploaded, that listing a built project takes time, that tools/serve.py is
    faster, and that tools/cache.py keeps a project in the menu. On a phone 390 px wide and on a screen 1440 px wide,
    it takes at most three lines and reaches past nothing. Its two links, “Faster: tools/serve.py” and “Keep it in
    the menu: tools/cache.py”, are each in bold, on one line, and lead to the user guide's “See your changes”."""
    print('the note under “Open a folder…” · %s' % browser.browser_type.name)
    page = new_page(browser, viewport={'width': 390, 'height': 800})
    errors = watch(page)
    page.add_init_script("Object.defineProperty(window, 'LEANBROWSE_INDEX', { get: () => undefined, set: () => {} })")
    page.goto(url)
    page.wait_for_selector('#empty:not([hidden])')
    notes = {}
    for width in (390, 1440):
        page.set_viewport_size({'width': width, 'height': 800})
        page.wait_for_timeout(200)
        notes['the start screen', width] = ask(page, 'noteShown', '#empty-open + .open-note')
        page.click('#project > button')                                   # opens the menu
        notes['the project’s menu', width] = ask(page, 'noteShown', '[data-project="@folder"] + .open-note')
        page.click('#project > button')                                   # and closes it
    link = doc_link('user-guide.md', 'see-your-changes')
    if IN_A_DOWNLOAD:
        there = leads_somewhere(link)
    else:
        guide = read_text(ROOT, 'docs', 'user-guide.md')
        there = 'tools/cache.py' in guide.partition('\n## See your changes\n')[2].split('\n## ')[0]
    for (where, width), note in notes.items():
        check(note and note['shown'] and note['text'] == OPEN_NOTE and note['lines'] <= 3 and not note['overflows']
              and faster_link(note) and note['linkBoxes'] == 1,
              'right under “Open a folder…” on %s, %d px wide, the note “%s” takes %s lines and reaches past '
              'nothing; its “Faster: tools/serve.py” is in bold, on one line, and leads to the user guide’s part on '
              'tools/serve.py (%s)' % (where, width, OPEN_NOTE, note and note['lines'],
                                       note and (note['text'][:40], note['link'], note['linkBoxes'])))
        cache = [one for one in (note and note['links'] or []) if 'tools/cache.py' in one[0]]
        check(len(cache) == 1 and cache[0][1:4] == [link, '_blank', 'noopener'] and cache[0][4] >= 600
              and cache[0][5] == 1 and there,
              'there, its “Keep it in the menu: tools/cache.py” is in bold, on one line, and leads to the same part '
              'of the user guide, which names tools/cache.py (%s)' % cache)
    told = page.evaluate("document.querySelector('#empty').textContent.split('Nothing is uploaded').length - 1")
    check(told == 1, 'the start screen says “Nothing is uploaded” once, in its note (%d times)' % told)
    no_errors(errors)
    page.close()


def waiting_message(browser, url):
    """While the file input is open, until the browser hands over the files or it is closed without choosing, a
    message says that the page waits for the browser to list them, and that tools/serve.py is faster. Playwright
    cannot close the input without choosing: the cancel event, which the browser fires then, is sent to the input
    here. A cached copy and tools/serve.py show no such message."""
    print('the message while the browser lists the files of a folder · %s' % browser.browser_type.name)

    def shown():
        """The message at the bottom of the page, as noteShown() gives it, or None while there is none."""
        return ask(page, 'noteShown', '#toast:not([hidden]) span')

    def opening():
        """Open “Open a folder…” from the project's menu: the file input, and what the page says then."""
        page.click('#project > button')
        with page.expect_file_chooser() as chooser:
            page.click('[data-project="@folder"]')
        return chooser.value, shown()

    page, errors = open_page(browser, url)
    said = {'a cached copy opened': shown()}
    _, said['the file input open'] = opening()
    page.dispatch_event('#folder-input', 'cancel')
    page.wait_for_timeout(300)
    said['closed without choosing'] = shown()
    still = ask(page, 'openProject')['id'] != 'local' and ask(page, 'isIdle')
    chooser, said['the file input open again'] = opening()
    set_folder(chooser, EXAMPLE)
    wait_until(page, 'isShowingFolder', os.path.basename(EXAMPLE), timeout=60000)
    said['a folder chosen and read'] = shown()
    no_errors(errors)
    page.close()
    with serving(EXAMPLE) as (address, _, _):
        page = new_page(browser)
        errors = watch(page)
        page.goto(address)
        wait_until(page, 'isShowing', 'served')
        said['served by tools/serve.py'] = shown()
        no_errors(errors)
        page.close()

    is_waiting = {where: bool(note and note['text'].startswith('Waiting')) for where, note in said.items()}
    open_ones = [said['the file input open'], said['the file input open again']]
    check(all(note and note['shown'] and note['text'] == WAITING and faster_link(note) and note['linkBoxes'] == 1
              for note in open_ones),
          'while the file input is open, the page says “%s”, with “Faster: tools/serve.py” in bold and on one line, '
          'which leads to the user guide’s part on tools/serve.py (%s)'
          % (WAITING, [note and (note['text'][:40], note['linkBoxes']) for note in open_ones]))
    check(not is_waiting['closed without choosing'] and still,
          'closed without choosing (its cancel event), the message goes, and the project open before stays')
    check(not is_waiting['a folder chosen and read'] and (said['a folder chosen and read'] or {}).get('text', '')
          .startswith('Read 2 Lean files'),
          'once a folder is chosen, the message goes, and the page says what it read (%s)'
          % (said['a folder chosen and read'] or {}).get('text'))
    check(not is_waiting['a cached copy opened'] and not is_waiting['served by tools/serve.py'],
          'a cached copy and tools/serve.py show no such message')


# ---------------------------------------------------------------- in Chromium only

def online_index_race(browser, url):
    """The index downloaded for one project is not used for another opened during the download."""
    print('online index · another project opened during the download')
    stand_in = {'declarations': {'Nat.succ': {'docLink': './Init/Prelude.html#Nat.succ', 'kind': 'ctor'}}}
    with tempfile.TemporaryDirectory() as tmp:
        other = os.path.join(tmp, 'Other')
        shutil.copytree(EXAMPLE, other)
        page, errors = open_page(browser, url)
        held = []
        page.route('**/declaration-data.bmp', lambda route: held.append(route))   # the download waits
        wait_until(page, 'isReady')
        page.click('.welcome details.libnote summary')
        page.click('.welcome [data-act="online-index"]')
        open_folder(page, other)
        for _ in range(50):
            if held:
                break
            page.wait_for_timeout(100)
        if held:
            held[0].fulfill(json=stand_in, headers={'Access-Control-Allow-Origin': '*'})
            page.wait_for_timeout(1500)
        shown = ask(page, 'openProject')
        check(held and shown['id'] == 'local' and shown['librarySource'] == 'none',
              'an index downloaded for one project is not used for another opened during the download')
        no_errors(errors)
        page.close()


# ---------------------------------------------------------------- moving between projects and views (Chromium only)

# a supporting result, hidden at first, on the way between two others
HIDDEN_STEP = '''import Architect
@[blueprint]
def start : Nat := 1
-- leanbrowse: supporting = a step
@[blueprint]
theorem step : start = 1 := rfl
@[blueprint]
theorem finish : start = 1 := step
'''


def first_project(browser, url):
    """With nothing to open, the page asks for a folder, and nothing else in it does any harm."""
    print('moving between projects and views')
    page = new_page(browser)
    errors = watch(page)
    page.add_init_script("Object.defineProperty(window, 'LEANBROWSE_INDEX', { get: () => undefined, set: () => {} })")
    page.goto(url)
    page.wait_for_selector('#empty:not([hidden])')
    for key in ('/', '1', '3', 'Escape'):
        page.keyboard.press(key)
    page.click('#help')
    page.click('#views [data-view="read"]')
    link = doc_link('getting-started.md')
    check(page.is_visible('#project > button') and page.is_visible('#empty a[href="%s"]' % link)
          and leads_somewhere(link),
          'the start screen has a link to Getting started, and the top bar the project’s pill, whose menu opens a '
          'folder')
    page.click('#project > button')
    with page.expect_file_chooser() as chooser:
        page.click('[data-project="@folder"]')
    set_folder(chooser.value, EXAMPLE)
    wait_until(page, 'isShowingFolder', os.path.basename(EXAMPLE), timeout=60000)
    check(not page.is_visible('#empty') and page.is_visible('#map .grp'),
          'the first folder that is opened, from that menu, takes the place of the start screen')
    page.click('#help')
    check(page.is_visible('#detail .welcome a[href="%s"]' % link) and leads_somewhere(link),
          'the start panel (house button) has a link to Getting started')
    no_errors(errors)
    page.close()


def paths_and_views(browser, url):
    page, errors = open_page(browser, url + '#first-project/read')
    page.click('#views [data-view="map"]')
    page.wait_for_timeout(500)
    map_top, box_top = [page.locator(s).first.bounding_box()['y'] for s in ('#map', '#map .grp')]
    check(box_top >= map_top + 50, 'a map first shown after Read draws its boxes below its buttons')

    with tempfile.TemporaryDirectory() as tmp:
        folder = os.path.join(tmp, 'HiddenStep')
        write_tree(folder, {'A.lean': HIDDEN_STEP})
        open_folder(page, folder)
    ask(page, 'select', 'finish')
    page.click('[data-act="path"]')
    page.keyboard.type('step')
    page.keyboard.press('Enter')
    page.wait_for_timeout(500)
    check('Every chain' in ask(page, 'text', '#focus-msg') and page.locator('#focus .nd').count() == 2,
          'Path to… finds the chain to a supporting result, which the map does not show yet')

    page.click('#project > button')
    page.click('[data-project="first-project"]')
    wait_until(page, 'isShowing', 'first-project')
    page.click('#views [data-view="focus"]')
    ask(page, 'select', 'MyNat.add_comm')
    page.wait_for_timeout(500)
    check(page.locator('#focus .nd').count() > 1 and page.is_visible('#focus-depths'),
          'after that, Focus in another project shows neighbourhoods again')
    no_errors(errors)
    page.close()


# a result that 300 others use, each used by one more: more than Focus draws beyond the direct neighbours
STAR = 'import Architect\n@[blueprint "hub"]\ntheorem hub : True := trivial\n' + ''.join(
    '@[blueprint "u%d"]\ntheorem u%d : True := hub\n@[blueprint "v%d"]\ntheorem v%d : True := u%d\n'
    % (k, k, k, k, k) for k in range(300))


def crowded_focus(browser, url):
    """Focus never leaves out a direct neighbour (up to 1,000), and leaves out a ring further away only whole."""
    print('Focus around a result that 300 others use · a small project')
    page, errors = open_page(browser, url)
    with tempfile.TemporaryDirectory() as tmp:
        folder = os.path.join(tmp, 'Star')
        write_tree(folder, {'Star.lean': STAR})
        open_folder(page, folder)
    ask(page, 'select', 'hub')
    page.click('[data-act=focus]')
    shown, message = focus_drawing(page)
    check(shown == 301 and message.startswith('301 results shown.'),
          'Focus shows every result that uses the chosen one, all 300 (%d boxes: %s)' % (shown, message))
    page.click('#used-depth button[data-d="2"]')
    shown, message = focus_drawing(page)
    check(shown == 301 and message.startswith('Showing the nearest 301 of 601 results.'),
          'with two steps of users, the 300 that are two steps away do not fit, and are all left out, as '
          'the line above Focus says (%d boxes: %s)' % (shown, message))
    no_errors(errors)
    page.close()


def focus_drawing(page):
    """How many boxes Focus draws, once it has drawn them, and the line above it."""
    wait_until(page, 'isReady')
    page.wait_for_timeout(500)
    return page.locator('#focus .nd').count(), ask(page, 'text', '#focus-msg')


# ---------------------------------------------------------------- settings files (Chromium only)

def settings_files(browser, url):
    """A project's own leanbrowse.json: over leanbrowse.config.js, and under what is clicked in the page."""
    print('settings files · tools/fixtures/configured')
    page, errors = open_page(browser, url + '#first-project/map')     # it has no settings file of its own
    forget_choices(page)
    look = ask(page, 'look')
    check(look['view'] == 'map' and look['level'] == 1 and not look['byKind'] and look['palette'] == 'classic',
          'a project with no settings file of its own opens with the settings of leanbrowse.config.js')

    own_settings(page)
    clicked_settings(page)
    changed_settings(page)
    no_errors(errors)
    page.close()


def own_settings(page):
    open_folder(page, os.path.join(FIXTURES, 'configured'))
    page.wait_for_selector('#read-body .rc', timeout=30000)
    look = ask(page, 'look')
    check(look['view'] == 'read' and look['level'] == 2 and look['byKind'] and look['palette'] == 'distinct'
          and look['saved'] is None,
          'a folder with a leanbrowse.json opens as that file says: Read view, supporting results shown, '
          'coloured by kind, Distinct palette')
    read = ask(page, 'readerStats')
    check(read['results'] == 3 and read['groups'][0] == 'Configured' and read['supporting'] == 1,
          'the outline and the supporting list come from the paths it names, and the folder it skips is left out')


def clicked_settings(page):
    page.click('#settings-btn')
    page.click('[data-pref="palette"] [data-v="vivid"]')
    page.keyboard.press('Escape')
    page.wait_for_timeout(300)
    look = ask(page, 'look')
    check(look['palette'] == 'vivid' and look['byKind'] and look['saved'] == '{"palette":"vivid"}',
          'a choice clicked in Settings wins over the file, and only that choice is saved')

    page.click('#project > button')
    page.click('[data-project="first-project"]')
    wait_until(page, 'isShowing', 'first-project')
    page.wait_for_timeout(600)
    look = ask(page, 'look')
    check(look['level'] == 1 and not look['byKind'] and look['palette'] == 'vivid',
          'switching to another project drops the first project’s settings and keeps the clicked choice')


def changed_settings(page):
    ask(page, 'changeSharedSettings', {'view': {'theme': 'dark', 'palette': 'neon'}})
    page.click('#settings-btn')
    page.click('[data-act="reset"]')
    page.keyboard.press('Escape')
    page.wait_for_timeout(600)
    page.keyboard.press('Escape')
    page.wait_for_timeout(200)
    problem = ask(page, 'text', '#detail .welcome')          # the first warning there can be about the arrows
    check(ask(page, 'look')['dark'] and 'view.palette' in problem and 'classic, vivid, distinct, grey' in problem,
          'a changed leanbrowse.config.js takes effect, and a setting with a mistake is listed on the start panel')


# ---------------------------------------------------------------- in every browser: a chosen result, a title, long notes, straight lines

def selection_and_title(browser, url):
    """Three things that the reader sees at once, in every browser, with the motion a browser has by default."""
    print('a chosen result, a title on two lines, and names beside long notes')
    page, errors = open_page(browser, url)
    selection_fades(page)
    with tempfile.TemporaryDirectory() as tmp:
        title_on_one_line(page, tmp)
        names_beside_notes(page, tmp)
    no_errors(errors)
    page.close()


def selection_fades(page):
    """Choosing a result fades the others on the map, but not the result and its neighbours. The boxes appear with
    an animation, which must not hold them at full strength once it has ended."""
    page.click('[data-depth="all"]')                    # every result on the map
    page.locator('#map .nd[data-n]', has_text='zero_add').click()      # succ_add is no neighbour of it
    page.wait_for_function("() => !document.getAnimations().some(a => a.animationName === 'pop' && "
                           "a.playState === 'running')")
    seen = page.evaluate('''() => {
      const boxes = [...document.querySelectorAll('#map .nd[data-n]')];
      const opacity = box => Math.round(+getComputedStyle(box).opacity * 100) / 100;
      const near = box => box.matches('.sel, .rel-needs, .rel-used');
      return { near: boxes.filter(near).map(opacity), others: boxes.filter(box => !near(box)).map(opacity) };
    }''')
    page.keyboard.press('Escape')
    check(len(seen['near']) > 1 and set(seen['near']) == {1} and seen['others'] and set(seen['others']) == {0.42},
          'a chosen result and its neighbours stay at full strength on the map, and the others fade to 0.42 '
          '(%s)' % seen)


def title_on_one_line(page, tmp):
    """A title with a line break (\\\\ in web.tex) keeps the top bar one line high: there it is one line, cut short if
    need be. The start panel's heading, which has room, keeps the break."""
    bar = "document.querySelector('#top').getBoundingClientRect().height"
    before = page.evaluate(bar)
    folder = os.path.join(tmp, 'Two lines')
    write_tree(folder, {
        'A.lean': 'import Architect\n@[blueprint "a" (statement := /-- a -/)]\ntheorem a : True := trivial\n',
        'blueprint/src/web.tex': '\\title{A title on two lines\\\\ in its web.tex}\n'})
    open_folder(page, folder)
    ask(page, 'select', None)
    after = page.evaluate(bar)
    name = page.evaluate("[document.querySelector('#project-name').textContent.replace(/\\s+/g, ' '), "
                         "!!document.querySelector('#project-name br')]")
    heading = page.evaluate("!!document.querySelector('#detail-body h2 br')")
    check(after == before and name == ['A title on two lines in its web.tex', False] and heading,
          'a title with a line break leaves the top bar one line high (%.0f px, as before %.0f px): it is one line '
          'there, and keeps its break in the start panel (%s)' % (after, before, name))


# A result that needs another only by its tag: the link's note is long, “statement + proof · given in the tag · not
# found in the code”
BY_THE_TAG = {'A.lean': """import Architect
namespace Squeeze
@[blueprint "def-graph-potential" (title := /-- Graph potential -/) (statement := /-- A definition. -/)]
def graphPotential : Nat := 0
@[blueprint "lem-user" (title := /-- User -/) (statement := /-- Needs it only by the tag. -/)
  (uses := [graphPotential]) (proofUses := [graphPotential])]
theorem user : True := trivial
end Squeeze
"""}

# Each link with a note in the lists of the details panel: [whether the note is under the name, how far the note's
# left edge is inside the border's rounded end at the note's height (px), the link's padding, its border-radius, the
# space between the name and the note (px)]. The radius drawn is at most half the link's height.
LINK_SHAPES = '''() => [...document.querySelectorAll('#detail .links > a.lk')].map(link => {
  const box = link.getBoundingClientRect(), style = getComputedStyle(link);
  const name = link.querySelector(':scope > span').getBoundingClientRect();
  const note = link.querySelector('small').getBoundingClientRect();
  const r = Math.min(parseFloat(style.borderTopLeftRadius), box.height / 2);
  const curve = y => {                        // how far in from the link's left edge the border is, y px down
    const dy = Math.max(0, r - y, y - (box.height - r));
    return r - Math.sqrt(Math.max(0, r * r - dy * dy));
  };
  const inside = note.left - box.left - Math.max(curve(note.top - box.top), curve(note.bottom - box.top));
  const padding = ['Top', 'Right', 'Bottom', 'Left'].map(side => style['padding' + side]).join(' ');
  return [note.top >= name.bottom, +inside.toFixed(1), padding, style.borderTopLeftRadius,
          +(note.left - name.right).toFixed(1)];
})'''


def names_beside_notes(page, tmp):
    """In the lists of the details panel, a long note beside a name does not squeeze the name to nothing: in a narrow
    panel the note goes under it. Each name shows at least six characters, or all of itself, and no link is wider
    than the panel. A note under a name keeps clear of the link's rounded end, and a link on one line is as it was."""
    write_tree(os.path.join(tmp, 'By the tag'), BY_THE_TAG)
    open_folder(page, os.path.join(tmp, 'By the tag'))
    page.set_viewport_size({'width': 1100, 'height': 760})          # the details panel is 360 px wide
    ask(page, 'select', 'lem-user')
    seen = page.evaluate('''() => [...document.querySelectorAll('#detail .links > a.lk')].map(link => {
      const name = link.querySelector(':scope > span');
      return [name.textContent, name.clientWidth, name.scrollWidth, link.scrollWidth - link.clientWidth];
    })''')
    under = page.evaluate(LINK_SHAPES)              # Graph potential, with its long note
    ask(page, 'select', 'def-graph-potential')
    beside = page.evaluate(LINK_SHAPES)             # User, with “Theorem 2”
    page.set_viewport_size({'width': 1440, 'height': 900})
    squeezed = [entry for entry in seen if entry[1] < min(entry[2], 48) or entry[3] > 1]
    check(seen and not squeezed,
          'in a narrow details panel, a long note beside a name leaves the name readable, and the link inside the '
          'panel (%s)' % (squeezed or seen))
    check(len(under) == 1 and under[0][0] and under[0][1] >= 3 and len(beside) == 1 and not beside[0][0]
          and beside[0][2:4] == ['2px 9px 2px 3px', '999px'] and abs(beside[0][4] - 6) < 0.5,
          'a note under a name is at least 3 px inside the rounded end of the link, and a link on one line keeps '
          'its padding, its round ends and its note 6 px after the name (%s; %s)' % (under, beside))


# Every drawing as if its links across layers needed more points than js/layout.js gives them (MOST_POINTS), as only
# a crafted project needs: tools/tests/security.js checks that layout() says so; this, that the page shows it
ALL_STRAIGHT = """window.LBLayout = Object.defineProperty({}, 'layout', { configurable: true, enumerable: true,
  get() { return this.forced; },
  set(real) { this.forced = (...given) => Object.assign(real(...given), { straight: true }); } });"""


def straight_links_said(browser, url):
    """When js/layout.js draws long links straight, the page says so: over the map for its top level, in the title bar
    of an open group, and in Focus. Normally it says nothing of the kind."""
    print('links drawn straight')
    seen = {}
    for forced in (False, True):
        page = new_page(browser)
        errors = watch(page)
        if forced:
            page.add_init_script(ALL_STRAIGHT)
        page.goto(url)
        wait_until(page, 'isReady')
        page.click('[data-depth="all"]')
        page.wait_for_timeout(600)
        on_map = page.evaluate('''() => {
          const shows = element => !!element && !element.closest('[hidden]') && element.getClientRects().length > 0;
          return [shows(document.querySelector('#map-straight')),
                  [...document.querySelectorAll('#map .grp.open > .gh .gn')].some(shows)];
        }''')
        page.locator('#map .nd[data-n]', has_text='zero_add').click()
        page.click('#views [data-view="focus"]')
        in_focus = page.evaluate("document.querySelector('#focus-msg').textContent.includes('Too many long lines')")
        seen[forced] = on_map + [in_focus]
        no_errors(errors)
        page.close()
    check(seen[True] == [True, True, True] and seen[False] == [False, False, False],
          'links drawn straight are said to be, over the top level of the map, on an open group and in Focus, '
          'and nothing is said otherwise (%s)' % seen)


# ---------------------------------------------------------------- in every browser: the warning over Map and Focus

# What the toolbar at the top left of each view holds beside the warning that the arrows come from the text: the
# labels and the buttons, then the warning's own line, which a click opens
BESIDE_WARNING = {
    'map': '.tools.tl[data-for="map"] > :is(.lab, .seg, #flow), .tools.tl[data-for="map"] > .from-text > summary',
    'focus': '#focus-depths > *, .tools.tl[data-for="focus"] > .from-text > summary',
}
# the window's width, whether Contents and the details panel are shown: the warning beside the buttons or under them
WARNING_LAYOUTS = [(1440, True, True), (1440, False, True), (1440, False, False), (1440, True, False),
                   (390, False, False)]


def overlap(a, b):
    """Whether two boxes [left, top, right, bottom] share more than a hairline."""
    return min(a[2], b[2]) - max(a[0], b[0]) > 0.5 and min(a[3], b[3]) - max(a[1], b[1]) > 0.5


def warning_opens_in_place(browser, url):
    """The warning over Map and Focus that the arrows come from the source text opens a few words more under its
    line, and moves nothing in the toolbar: not the buttons beside it, nor its own line, which a wider opened text
    could push under the buttons. The bundled example has no compiled blueprint, so it shows the warning."""
    print('%s · opening the warning over Map and Focus' % browser.browser_type.name)
    page, errors = open_page(browser, url + '#first-project/map')
    long = long_messages(page)                  # the warning, and the start panel beside it
    moved, covered, off_centre = [], [], []
    for width, side, detail in WARNING_LAYOUTS:
        layout = '%d px, %s' % (width, ' and '.join(name for name, shown in (('Contents', side), ('details', detail))
                                                     if shown) or 'no panel')
        page.set_viewport_size({'width': width, 'height': 900})
        page.wait_for_timeout(300)                         # a narrow window closes the panels, a moment later
        for panel, shown in (('side', side), ('detail', detail)):
            if bool(ask(page, 'size', '#' + panel)['width']) != shown:
                page.click('#top [data-panel="%s"]' % panel)
        page.wait_for_timeout(300)
        for view in ('map', 'focus'):
            page.click('#views [data-view="%s"]' % view)
            warning = '.tools.tl[data-for="%s"] .from-text' % view
            closed = ask(page, 'boxes', BESIDE_WARNING[view])
            page.click(warning + ' summary')
            opened = ask(page, 'boxes', BESIDE_WARNING[view])
            text = ask(page, 'boxes', warning + ' > div:not([hidden])')
            page.click(warning + ' summary')
            closed_again = ask(page, 'boxes', BESIDE_WARNING[view])
            shift = max(abs(a - b) for after in (opened, closed_again)
                        for box, box_after in zip(closed, after) for a, b in zip(box, box_after))
            if shift > 0.5:
                moved.append('%s at %s: %.1f px' % (view, layout, shift))
            summary = opened[-1]
            if not (len(text) == 1 and text[0][1] >= summary[3] - 0.5 and 0 <= text[0][0] and text[0][2] <= width
                    and not any(overlap(text[0], box) for box in opened)):
                covered.append('%s at %s: %s' % (view, layout, [[round(n) for n in box] for box in text]))
            label, buttons = closed[0], closed[1]          # “Open to”, hidden under 820 px, or “What it needs”
            if label[2] > label[0] and abs((label[1] + label[3]) / 2 - (buttons[1] + buttons[3]) / 2) > 1:
                off_centre.append('%s at %s: the label is off centre' % (view, layout))
    check(not moved,
          'opening and closing the warning over Map and Focus moves nothing in its toolbar, its own line included, '
          'at 1440 px with each side panel shown or hidden, and at 390 px (moved: %s)'
          % ('; '.join(moved) or 'nothing'))
    check(not covered and not off_centre,
          'the opened text lies under the warning’s line, inside the window, and covers no button of the toolbar; '
          'the first label stays centred against its buttons (%s)' % ('; '.join(covered + off_centre) or 'so it is'))
    messages_are_short(long, 'over Map and Focus, and on the start panel of the example')
    no_errors(errors)
    page.close()


# ---------------------------------------------------------------- in every browser: the Lean source in a large window

# A result whose proof is longer than the details panel shows, and which names the result it needs; and a second
# declaration with the same label, so that the panel shows two pieces of code
LONG_SOURCE = {'Long.lean': 'import Architect\n'
               '@[blueprint "base" (statement := /-- The base. -/)]\ntheorem base : True := trivial\n'
               '@[blueprint "long" (statement := /-- A long proof. -/)]\ntheorem long_proof : True := by\n'
               + ''.join('  have h%d : True := base\n' % k for k in range(40)) + '  exact base\n'
               '@[blueprint "long"]\ntheorem long_proof_too : True := base\n'}

# The buttons of the pieces of code in the details panel, and where the first lies, before and after its code
# scrolls: [left, top, right, bottom] of the button, of the code, and of the preview that holds both
PREVIEWS = '''() => {
  const box = element => { const r = element.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
  const buttons = [...document.querySelectorAll('#detail [data-expand]')];
  const codes = [...document.querySelectorAll('#detail pre.lean')];
  if (!buttons.length) return { buttons: 0, codes: codes.length };
  const code = codes[0], preview = buttons[0].parentElement, before = box(buttons[0]);
  code.scrollTop = 200;
  code.scrollLeft = 100;
  const scrolled = code.scrollTop, after = box(buttons[0]);
  code.scrollTop = code.scrollLeft = 0;
  return { buttons: buttons.length, codes: codes.length, holdsCode: preview.contains(code),
           labels: [...new Set(buttons.flatMap(b => [b.getAttribute('aria-label'), b.title]))],
           button: before, code: box(code), preview: box(preview), scrolled,
           moved: before.some((v, k) => Math.abs(v - after[k]) > 0.5) };
}'''

# The large window, if it is open: its size, its heading, and its code beside the panel's
SOURCE_BOX = '''(k) => {
  const dialog = document.querySelector('#source-box');
  if (!dialog || !dialog.open) return null;
  const r = dialog.getBoundingClientRect(), code = dialog.querySelector('pre.lean');
  const head = dialog.querySelector('#source-title').parentElement;
  const preview = document.querySelectorAll('#detail pre.lean')[k];
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: innerWidth, height: innerHeight,
           title: dialog.querySelector('#source-title').textContent, place: head.querySelector('.src').textContent,
           panelPlace: document.querySelector('#detail summary .src').textContent,
           same: code.textContent === preview.textContent, codeHeight: code.clientHeight,
           previewHeight: preview.clientHeight, previewScrolls: preview.scrollHeight > preview.clientHeight,
           background: getComputedStyle(dialog).backgroundColor,
           pageWidth: document.documentElement.scrollWidth, headFits: head.scrollWidth <= head.clientWidth };
}'''

# Whether the card under the mouse shows above everything at its middle, and its text
TIP_ON_TOP = '''() => {
  const tip = document.querySelector('#tip');
  if (tip.hidden) return [false, ''];
  const r = tip.getBoundingClientRect();
  tip.style.pointerEvents = 'auto';
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  tip.style.pointerEvents = '';
  return [!!hit && tip.contains(hit), tip.textContent];
}'''

AFTER_CLOSING = '''() => [document.querySelector('#source-box').open,
  document.activeElement === document.querySelector('#detail [data-expand="0"]'),
  LeanBrowse.state.graph.nodes[LeanBrowse.state.selected].id]'''


def lean_source_window(browser, url, shots):
    """The button at the bottom right of each piece of code in the details panel shows the code in a window as
    large as the page: the same code, taller than the panel's. Esc or × closes it and gives the focus back to the
    button; a result named in the code leads to that result and closes it. On a phone the window fills the screen."""
    print('%s · the Lean source in a large window' % browser.browser_type.name)
    page, errors = open_page(browser, url)
    with tempfile.TemporaryDirectory() as tmp:
        write_tree(os.path.join(tmp, 'Long source'), LONG_SOURCE)
        open_folder(page, os.path.join(tmp, 'Long source'))
        ask(page, 'select', 'long')
        seen = page.evaluate(PREVIEWS)
        if not seen['buttons']:
            check(False, 'each piece of Lean source in the details panel has a button that shows it in a large '
                         'window (%s)' % seen)
            no_errors(errors)
            page.close()
            return
        b, c, p = seen['button'], seen['code'], seen['preview']
        check(seen['buttons'] == seen['codes'] == 2 and seen['holdsCode']
              and seen['labels'] == ['Show the Lean source in a large window'],
              'each piece of Lean source in the details panel, the other declaration with its label too, has a '
              'button “Show the Lean source in a large window” (%s)' % seen)
        check(0 <= p[2] - b[2] <= 12 and 0 <= p[3] - b[3] <= 12 and b[1] >= c[3] - 0.5,
              'the button is at the bottom right of the preview, below the scrolling code, so it hides none of it '
              '(button %s, code %s, preview %s)' % (b, c, p))
        check(seen['scrolled'] > 0 and not seen['moved'],
              'the button stays put when the code scrolls (scrolled %d px)' % seen['scrolled'])

        page.click('#detail [data-expand="0"]')
        box = page.evaluate(SOURCE_BOX, 0)
        if not box:
            check(False, 'the button opens the large window')
            no_errors(errors)
            page.close()
            return
        check(box['same'] and box['previewScrolls'] and box['codeHeight'] > max(460, box['previewHeight']),
              'it opens a window with the whole code: the same text as the panel’s, which scrolls there, and '
              'taller (%d px, the panel’s %d px)' % (box['codeHeight'], box['previewHeight']))
        check(box['width'] - 40 <= box['right'] - box['left'] <= box['width']
              and box['height'] - 40 <= box['bottom'] - box['top'] <= box['height']
              and 'long_proof' in box['title'] and box['place'] == box['panelPlace'] and box['headFits'],
              'the window takes nearly the whole page, and its heading names the declaration and its place '
              '(%s | %s)' % (box['title'], box['place']))
        light = box['background']
        screenshot(page, shots, 'source-window')
        word = page.locator('#source-box .gl').first
        word.hover()
        page.wait_for_timeout(300)
        tip = page.evaluate(TIP_ON_TOP)
        check(tip[0] and word.get_attribute('data-g') in tip[1],
              'in the window, a dotted word explains itself above it when the mouse rests on it (%s)' % tip[1][:60])
        page.keyboard.press('Escape')
        page.wait_for_timeout(100)
        after_esc = page.evaluate(AFTER_CLOSING)
        page.click('#detail [data-expand="0"]')
        page.click('#source-box [aria-label="Close"]')
        page.wait_for_timeout(100)
        after_x = page.evaluate(AFTER_CLOSING)
        check(after_esc == after_x == [False, True, 'long'],
              'Esc closes it, and so does ×, with the focus back on the button and the result still chosen '
              '(%s; %s)' % (after_esc, after_x))

        page.click('#detail [data-expand="1"]')
        other = page.evaluate(SOURCE_BOX, 1) or {}
        page.keyboard.press('Escape')
        check(other.get('same') and 'long_proof_too' in other.get('title', ''),
              'the button of the other declaration with the label shows that one (%s)' % other.get('title'))

        page.evaluate("document.documentElement.dataset.theme = 'dark'")
        page.click('#detail [data-expand="0"]')
        dark = page.evaluate(SOURCE_BOX, 0)['background']
        page.keyboard.press('Escape')
        page.evaluate("document.documentElement.dataset.theme = 'light'")
        darkness = [sum(int(n) for n in colour[4:-1].split(',')[:3]) for colour in (light, dark)]
        check(darkness[0] > 600 and darkness[1] < 150,
              'the window follows the theme: light on a light page, dark on a dark one (%s, %s)' % (light, dark))

        page.click('#detail [data-expand="0"]')
        page.click('#source-box a.ld')
        page.wait_for_timeout(200)
        followed = page.evaluate(AFTER_CLOSING)
        check(not followed[0] and followed[2] == 'base',
              'a result named in its code leads to that result, and closes the window (%s)' % followed)

        page.set_viewport_size({'width': 390, 'height': 800})
        page.wait_for_timeout(300)
        ask(page, 'select', 'long')
        page.wait_for_timeout(300)
        page.click('#detail [data-expand="0"]')
        phone = page.evaluate(SOURCE_BOX, 0)
        screenshot(page, shots, 'source-window-phone')
        page.keyboard.press('Escape')
        check(phone['left'] >= 0 and phone['top'] >= 0 and phone['right'] <= phone['width']
              and phone['bottom'] <= phone['height'] and phone['right'] - phone['left'] >= phone['width'] - 1
              and phone['bottom'] - phone['top'] >= phone['height'] - 1
              and phone['pageWidth'] <= phone['width'] and phone['headFits'] and phone['same'],
              'at 390 px wide, the window fills the screen, its heading fits, and the page does not scroll '
              'sideways (%s)' % {k: phone[k] for k in ('left', 'top', 'right', 'bottom', 'pageWidth')})
    no_errors(errors)
    page.close()


# ---------------------------------------------------------------- in order

def page_checks(browser, url, shots):
    is_chromium = browser.browser_type.name == 'chromium'
    page, _ = open_page(browser, url)
    projects = ask(page, 'cachedProjects')               # your own cached projects first, then the bundled example
    page.close()

    walked = large_projects(browser, url, projects, shots)
    on_disk = [p for p in walked if os.path.isdir(folder_beside(p))]
    if is_chromium:
        if on_disk:
            large_folder(browser, url, on_disk[0], shots)
        folders(browser, url)
        example_project(browser, url, shots)
        progress_checks(browser, url, shots)
        first_project(browser, url)
        paths_and_views(browser, url)
        crowded_focus(browser, url)
    selection_and_title(browser, url)
    straight_links_said(browser, url)
    warning_opens_in_place(browser, url)
    lean_source_window(browser, url, shots)
    phone(browser, url, projects[0], shots)
    online_index(browser, url)
    project_menu(browser, url)
    logo_link(browser, url)
    tab_icon(browser, url)
    project_pill(browser, url)
    open_note(browser, url)
    waiting_message(browser, url)
    if is_chromium:
        settings_files(browser, url)
        online_index_race(browser, url)
