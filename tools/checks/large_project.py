"""Checks what must hold for any blueprint project, and walks through one in the page as a reader would.

The walk opens a box, finds a main result by searching, and follows it through the map, Focus, "Path to…" and
Read. It needs a main result that uses at least two others and is used by at least one. Your own cached projects usually
have one, and so do the folders named with --samples; the bundled example does not.
"""

from checks.common import ask, check, no_errors, open_page, screenshot, wait_until


def walk(browser, url, project, scheme, shots, scripts=()):
    """Walk through one cached project, in light or dark. False when it has no result to walk to."""
    address = url + '#' + project['id'] + '/map'
    page, errors = open_page(browser, address, console=True, scripts=scripts, color_scheme=scheme)
    page.wait_for_timeout(400)
    target = ask(page, 'resultToVisit')
    if not target:
        page.close()
        return False
    results = ask(page, 'openProject')['results']
    print('%s · %s · %s (%d results)' % (browser.browser_type.name, scheme, project['title'], results))

    def take_picture(name):
        screenshot(page, shots, '%s-%s-%s' % (project['id'], scheme, name))

    if scheme == 'light':
        whole_project(page)
    folded_map(page, take_picture)
    if find_by_search(page, target):
        selected_result(page, target)
        take_picture('2-selected')
        focus(page, take_picture)
        path_to(page, take_picture)
        read(page, target, take_picture)
        if scheme == 'light':
            count_labels(page)
    no_errors(errors)
    page.close()
    return True


def whole_project(page):
    """What holds for any large blueprint project, whichever it is."""
    found = ask(page, 'invariants')
    check(found['results'] == found['expectedResults'],
          'one result per tag, a label shared by several declarations counting once (%d tags, %d results expected)'
          % (found['tags'], found['expectedResults']))
    check(found['isComplete'], 'every result is placed and has its Lean source')
    print('  note %d result(s) without statement text (their tag gives none, and LeanArchitect does not fall back '
          'to the docstring)' % found['withoutStatement'])
    check(found['hasUniqueLabels'], 'labels are unique')
    cycle = found['forbiddenCycle']
    check(cycle is None, 'in the links the code shows, cycles occur only inside mutual blocks, or through '
          'declarations that share a label'
          + ('' if cycle is None else ': one passes through ' + cycle))
    check(found['drawnLinks'] == found['links'],
          'the lines on the map stand for as many links as there are (%d of %d)'
          % (found['drawnLinks'], found['links']))
    if found['cited']:
        cited_dependencies(found['cited'], found['citedFound'], found['citedNamedMissed'])
    warnings = ask(page, 'openProject')['warnings']
    print('  note %d problem(s) reported in the Lean files of this project' % warnings)


def cited_dependencies(cited, found, named_but_missed):
    """The dependencies the authors cite: the code scan should find those the code names."""
    named = found + named_but_missed
    check(found >= 0.95 * named,
          'the code scan finds at least 95%% of the dependencies the authors cite where the code names them (%d of %d)'
          % (found, named))
    print('  note of all %d dependencies the authors cite, the code scan finds %d (%d%%); '
          '%d are not named in the citing code' % (cited, found, round(100.0 * found / cited), cited - named))


def folded_map(page, take_picture):
    boxes, results = page.locator('#map .grp'), page.locator('#map .nd')
    folded = boxes.count()
    check(0 < folded <= 40 and results.count() == 0, 'opens folded: %d boxes, no individual results yet' % folded)
    take_picture('1-folded')
    page.click('#map .grp:not(.open)')
    page.wait_for_timeout(700)
    opened = boxes.count() + results.count()
    check(opened > folded, 'clicking a box opens it (%d → %d boxes and results)' % (folded, opened))


def find_by_search(page, target):
    """Jump to the result by typing its short name, or its full name when many share the short one."""
    entry = '#palette li[data-n="%d"]' % target['number']       # its own entry: others may have the same name
    page.keyboard.press('/')
    page.keyboard.type(target['short'])
    page.wait_for_timeout(250)
    if not page.query_selector(entry):
        page.fill('#palette input', target['name'])
        page.wait_for_timeout(250)
    if page.query_selector(entry):
        page.click(entry)
    else:
        page.keyboard.press('Escape')
    wait_until(page, 'isReady')
    page.wait_for_timeout(900)
    selected = ask(page, 'selectedResult')
    is_found = bool(selected) and selected['name'] == target['name']
    check(is_found, 'search finds and selects ' + target['short'])
    return is_found


def selected_result(page, target):
    selected = ask(page, 'selectedResult')
    check(selected['offCentreX'] < 3 and selected['offCentreY'] < 3, 'the selected result is centred on the map')
    check(selected['links'] > 0, 'links of it are drawn (%s)' % selected['links'])
    is_typeset = selected['formulas'] > 0 or not target['hasMaths']
    maths = 'typeset maths, ' if target['hasMaths'] else ''
    check(is_typeset and selected['sources'] == 1 and selected['glossaryHints'] > 0,
          'detail panel shows %sLean source and glossary hints' % maths)
    check(selected['address'].endswith('/map/' + selected['id']), 'the address bar holds a link to this result')


def focus(page, take_picture):
    page.click('[data-act=focus]')
    wait_until(page, 'isReady')
    page.wait_for_timeout(500)
    neighbours = ask(page, 'neighbourCount')
    check(page.locator('#focus .nd.r-self').count() == 1 and page.locator('#focus .nd').count() == 1 + neighbours,
          'Focus shows the result and its %d direct neighbours' % neighbours)
    take_picture('3-focus')


def path_to(page, take_picture):
    """"Path to…": every chain of links between two results."""
    need = ask(page, 'indirectNeed')
    if not need:
        return
    page.click('[data-act=path]')
    page.keyboard.type(need['name'])
    page.wait_for_timeout(250)
    page.click('#palette li[data-n="%d"]' % need['number'])
    wait_until(page, 'isReady')
    page.wait_for_timeout(500)
    check(page.locator('#focus .nd').count() == need['between'] and page.locator('#focus .nd.r-other').count() == 1
          and 'Every chain' in ask(page, 'text', '#focus-msg'),
          'Path to… shows the %d results on the chains between two results' % need['between'])
    take_picture('3b-path')
    page.click('[data-act=unpath]')
    page.wait_for_timeout(400)


def read(page, target, take_picture):
    page.click('[data-act=read]')
    page.wait_for_timeout(600)
    position = ask(page, 'readPosition')
    check(bool(position) and position['visible'] and (position['formulas'] > 0 or not target['hasMaths']),
          'Read scrolls to the result' + (' and typesets it' if target['hasMaths'] else ''))
    take_picture('4-read')
    page.go_back()
    page.wait_for_timeout(500)
    check(ask(page, 'openProject')['view'] == 'focus', 'the Back button returns to the previous view')


def count_labels(page):
    """With every box open, none of the counts on the arrows covers another, for each Flow."""
    page.click('#views button[data-view="map"]')
    wait_until(page, 'isIdle')
    found = []
    for flow in ('AUTO', 'RIGHT', 'DOWN'):
        ask(page, 'drawEverything', flow)
        wait_until(page, 'isIdle', timeout=120000)
        page.wait_for_timeout(150)
        found.append(ask(page, 'countLabels'))
    check(not any(drawing['overlapping'] for drawing in found),
          'with everything open, no count label covers another, whatever the Flow (%s labels)'
          % '/'.join(str(drawing['labels']) for drawing in found))
