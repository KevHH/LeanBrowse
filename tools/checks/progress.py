"""Checks how far results are, and what the start panel says about a project, on small projects made here.

The first has a result in each state of progress (js/graph.js, progressOf), for the progress colours, the counts on
a closed box, axioms, names with maths and the project's macros, the notes on the start panel and the warning about
arrows from the text, the details panel, and the amber ring that a neighbour not yet finished keeps on the map. Some
of its fields are faked, to reach states that it cannot reach on its own. Four more hold long lists, in the details
panel and in the search, two results that use each other, for what the details panel says one rests on, lists
folded after the first few, and a link to a chapter in a title in Read.
"""
import os
import re
import tempfile

from checks.common import (ask, check, long_messages, messages_are_short, no_errors, open_folder, open_page,
                           screenshot, write_tree)

PROJECT = {
    'Progress.lean': 'import Progress.Basic\n',
    'Progress/Basic.lean': r'''import Architect

@[blueprint "base" (title := "The base $b_0 = \\sqrt{1}$")]
def base : Nat := 1

@[blueprint "done"]
theorem done_ : base = 1 := rfl

@[blueprint "gap" (title := "A gap")]
theorem gap : base + 0 = 1 := sorry

@[blueprint "above"]
theorem above : base = 1 := by
  have := gap
  rfl

@[blueprint "stuck"]
theorem stuck : base + 1 = 2 := by
  have := gap
  sorry

@[blueprint "assumed" (latexEnv := "axiom")]
axiom assumed_ : base = 1

@[blueprint "onAxiom"]
theorem onAxiom : base = 1 := assumed_

@[blueprint "hiddenGap"]
lemma hiddenGap : base = 1 := sorry

@[blueprint "onHidden"]
theorem onHidden : base = 1 := hiddenGap

axiom untaggedChoice : base = 1

@[blueprint "onUntagged"]
theorem onUntagged : base = 1 := untaggedChoice

theorem helperGap : base = 1 := sorry

@[blueprint "ownAndHelper"]
theorem ownAndHelper : base + 0 = 1 := by
  have := helperGap
  sorry

-- leanbrowse: main = yes
@[blueprint "central"]
def central : Nat := base
''',
    # the outline places one result; the others go to a chapter of their own, at the end
    'blueprint/src/content.tex': '\\chapter{Placed}\n\\inputleannode{done}\n',
    # a title with maths, for the top bar, and a macro, for the typesetter
    'blueprint/src/web.tex': '\\title{Progress of $b_0$}\n\\newcommand{\\half}{\\frac12}\n',
}

PROGRESS = {
    'base': 'finished', 'done': 'finished', 'gap': 'ready', 'above': 'resting', 'stuck': 'unfinished',
    'assumed': 'assumed', 'onAxiom': 'resting', 'hiddenGap': 'ready', 'onHidden': 'resting',
    'onUntagged': 'resting', 'ownAndHelper': 'ready', 'central': 'finished',
}
# What “Main results” shows: the theorems, and the definition with the hint main = yes. Not the definition
# that has only a title (base), nor the lemma or the axiom.
MAIN = {'done', 'gap', 'above', 'stuck', 'onAxiom', 'onHidden', 'onUntagged', 'ownAndHelper', 'central'}
WORDS = ['blocked', 'ready to prove', 'finished, rests on gaps', 'fully finished', 'assumed, not proved']


def progress_checks(browser, url, shots):
    print('progress, axioms, names with maths, long lists · small projects')
    page, errors = open_page(browser, url)
    ask(page, 'forgetChoices')
    ask(page, 'watchMacros')
    with tempfile.TemporaryDirectory() as tmp:
        folder = os.path.join(tmp, 'Progress')
        write_tree(folder, PROJECT)
        open_folder(page, folder)
    macros = ask(page, 'macrosUsed') or {}
    check(any('half' in name for name in macros), "the page hands the project's LaTeX macros to the typesetter (%s)"
          % sorted(macros))
    closed_box(page)
    long = set()                                 # the blocks of the page's own messages that are too long
    start_panel(page, long)
    progress_colours(page, shots)
    side_panel(page, long)
    messages_are_short(long, 'on the start panel, with a compiled blueprint used, out of date by the dates or by '
                       'Lake’s traces, for some files or not at all, over Map and Focus, and in the details panel '
                       'of results not finished')
    neighbour_rings(page)
    axiom_kind(page)
    names_with_maths(page)
    no_errors(errors)
    page.close()
    long_lists(browser, url)
    rests_on_a_cycle(browser, url)
    folded_lists(browser, url)
    link_in_a_title(browser, url)


def closed_box(page):
    summary = ask(page, 'text', '#map .grp:not(.open) .gm .unfinished')
    check(summary == '4 not finished', 'a closed box says how many of its results are not finished (%s)' % summary)
    boxes = page.evaluate('''() => [...document.querySelectorAll('#map .grp:not(.open)')].map(box => {
        const graph = LeanBrowse.state.graph;
        return { text: box.querySelector('.gm').textContent,
                 labels: [...graph.nodesIn(box.dataset.g)].map(i => graph.nodes[i].id) };
      })''')
    # what “Main results” shows, with every box open; then all results again
    page.click('#top [data-level="0"]')
    ask(page, 'openEveryBox')
    page.wait_for_timeout(600)
    shown = set(ask(page, 'resultBoxes'))
    page.click('#top [data-level="1"]')
    page.wait_for_timeout(400)
    said = [re.search(r'(\d+) main', box['text']) for box in boxes]
    counted = [int(match.group(1)) if match else 0 for match in said]
    check(boxes and shown == MAIN and counted == [len(shown & set(box['labels'])) for box in boxes],
          'a closed box counts its main results as “Main results” shows them: a definition with the hint '
          'main = yes counts, one with only a title does not (%s)' % ' | '.join(box['text'] for box in boxes))


# mark the link from above to gap as not in the compiled blueprint (FLAGS.UNCONFIRMED), or not
UNCONFIRM = '''() => { const { project, graph } = LeanBrowse.state, at = label => graph.idIndex.get(label);
  project.edges.find(([a, b]) => a === at('above') && b === at('gap'))[2] %s; }'''


def start_panel(page, long):
    """`long`: the set that long_messages() adds to, in each state."""
    starts = page.locator('.welcome h3:has-text("Good places to start") + .links a').all_text_contents()
    check(starts and 'done_' in starts[0], 'good places to start: what the outline places comes first (%s)'
          % ', '.join(starts))

    check('such as instances, can be missing' in ask(page, 'text', '.welcome'),
          'without the compiled blueprint, the start panel says that links Lean fills in itself can be missing')
    long.update(long_messages(page))
    from_text_warning(page, 'none')
    page.evaluate(UNCONFIRM % '|= 256')
    ask(page, 'fakeStats', {'guessedEdges': 3, 'compiledBlueprint': 'used', 'latexOnly': 40})
    notes = ask(page, 'text', '.welcome')
    check('3 links are guesses' in notes and 'checked against the blueprint that LeanArchitect compiled' in notes
          and '1 link is not in that blueprint: it says “not in Lean’s own graph”' in notes
          and '40 statements are written only in LaTeX' in notes and 'can be missing' not in notes,
          'the start panel says how many links are guesses, that they were checked against the compiled blueprint '
          '(which has the instances), how many are not in that blueprint, and how many statements are not drawn')
    long.update(long_messages(page))
    ask(page, 'fakeStats', {'guessedEdges': 1})
    check('1 link is a guess, matched by spelling only: it says “likely”.' in ask(page, 'text', '.welcome'),
          'and of a single guess, that it says “likely”')
    from_text_warning(page, 'used')
    page.evaluate(UNCONFIRM % '&= ~256')
    ask(page, 'fakeStats', {'compiledBlueprint': 'stale', 'compiledStale': {'modules': ['A', 'B'], 'byDates': True}})
    notes = ask(page, 'text', '.welcome')
    check('out of date, and not used: some Lean files are newer' in notes
          and 'Delete the folder .lake/build/blueprint. In the project’s folder, run: lake build :blueprint Then '
              'open the folder again.' in ' '.join(notes.split()),
          'and when that blueprint is out of date by the dates of its files, what makes Lake write it all again')
    long.update(long_messages(page))
    from_text_warning(page, 'stale')
    ask(page, 'fakeStats', {'compiledStale': {'modules': ['A', 'B'], 'byDates': False}})
    notes = ask(page, 'text', '.welcome')
    check('out of date, and not used: some Lean files have changed since' in notes
          and 'wrong. In the project’s folder, run: lake build :blueprint Then' in ' '.join(notes.split())
          and 'Delete the folder' not in notes,
          'when Lake’s traces tell which files changed, the start panel says to build it again, without deleting it')
    long.update(long_messages(page))
    ask(page, 'fakeStats', {'compiledBlueprint': 'partial', 'compiledStale': {'modules': ['A'], 'byDates': False}})
    notes = ask(page, 'text', '.welcome')
    check('Some arrows are read from the source text' in notes
          and 'out of date, and not used, for 1 Lean file: it has changed since, or imports one that has.' in notes
          and 'So LeanBrowse inferred the links of their results' in notes
          and 'checked against the blueprint that LeanArchitect compiled (lake build :blueprint), where it is up to '
              'date' in notes,
          'when it is out of date for some files only, the start panel says for how many, and that the other links '
          'were checked against it')
    long.update(long_messages(page))
    from_text_warning(page, 'partial')
    ask(page, 'fakeStats', {'guessedEdges': 0, 'compiledBlueprint': 'none', 'latexOnly': 0,
                            'compiledStale': {'modules': [], 'byDates': False}})


def from_text_warning(page, compiled):
    """Whether the arrows are Lean's own is said over Map and Focus, and at the top of the start panel."""
    over_views = []
    for view in ('focus', 'map'):
        page.click('#views [data-view="%s"]' % view)
        over_views.append(page.is_visible('.tools[data-for="%s"] .from-text' % view))
    welcome = ask(page, 'text', '.welcome')
    at = welcome.find('read from the source text, not from the compiled blueprint')
    is_warned = compiled != 'used'
    check(over_views == [is_warned, is_warned] and (-1 < at < welcome.find('How to explore')) == is_warned,
          'with a compiled blueprint that is %s, the warning that the arrows come from the text is %s over Map and '
          'Focus and at the top of the start panel' % (compiled, 'shown' if is_warned else 'not shown'))
    if not is_warned:
        return
    ask(page, 'selectMainResult')
    chosen = page.evaluate('() => LeanBrowse.state.selected')
    page.click('.tools[data-for="map"] .from-text summary')
    still_chosen = page.evaluate('() => LeanBrowse.state.selected')
    check(page.is_visible('.tools[data-for="map"] .from-text p') and chosen is not None and still_chosen == chosen,
          'clicking the warning over the map opens a few words more, and keeps the chosen result')
    page.click('.tools[data-for="map"] .from-text summary')            # closed again
    page.evaluate('() => LeanBrowse.select(null)')                     # the start panel, for the checks after this


def contrast(rgb_a, rgb_b):
    """WCAG contrast of two colours written 'rgb(r, g, b)'."""
    def luminance(rgb):
        parts = [int(part) / 255 for part in rgb[rgb.index('(') + 1:rgb.index(')')].split(',')[:3]]
        r, g, b = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in parts]
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    high, low = sorted([luminance(rgb_a), luminance(rgb_b)], reverse=True)
    return (high + 0.05) / (low + 0.05)


def progress_colours(page, shots):
    page.click('#settings-btn')
    page.click('[data-pref="colorBy"] [data-v="progress"]')
    looks, palettes = {}, page.evaluate("window.LeanBrowseConfig.CHOICES['view.palette']")
    for theme in ('light', 'dark'):
        page.click('[data-pref="theme"] [data-v="%s"]' % theme)
        for palette in palettes:
            page.click('[data-pref="palette"] [data-v="%s"]' % palette)
            looks[theme, palette] = ask(page, 'progressLegend')
    screenshot(page, shots, 'progress-settings')
    page.click('[data-act="reset"]')
    page.click('[data-pref="colorBy"] [data-v="progress"]')
    page.keyboard.press('Escape')

    light = looks['light', 'classic']
    check([row['word'] for row in light['rows']] == WORDS, 'Settings → colour shows progress: the legend names '
          'every state in words: ' + ', '.join(row['word'] for row in light['rows']))
    kinds = page.evaluate("[...document.querySelectorAll('.welcome .legend:not(.progress) .nd')]"
                          ".map(box => box.style.getPropertyValue('--c'))")
    check(kinds and set(kinds) == {'var(--faint)'},
          'and the legend of kinds on the start panel is grey, for any colour there would look like a state')
    colours = {theme: [row['colour'] for row in looks[theme, 'classic']['rows']] for theme in ('light', 'dark')}
    differ = sorted({palette for theme in colours for palette in palettes
                     if [row['colour'] for row in looks[theme, palette]['rows']] != colours[theme]})
    check(len(palettes) == 4 and not differ and all(len(set(colours[theme])) == 5 for theme in colours),
          'five colours, the same in every palette (%s)%s'
          % (', '.join(palettes), '; not in %s' % ', '.join(differ) if differ else ''))
    worst = min(contrast(row['colour'], looks[theme, 'classic']['background'])
                for theme in ('light', 'dark') for row in looks[theme, 'classic']['rows'])
    check(worst >= 3, 'each has 3:1 contrast with the background, in light and dark (at least %.1f:1)' % worst)

    ask(page, 'openEveryBox')
    page.wait_for_timeout(600)
    boxes = ask(page, 'resultBoxes')
    wrong = [label for label, state in PROGRESS.items() if boxes[label]['colour'] != 'var(--progress-%s)' % state]
    check(not wrong, 'each result has the colour of its state: blocked, ready to prove, finished but resting on gaps, '
          'fully finished, assumed%s' % (' (wrong: %s)' % ', '.join(wrong) if wrong else ''))
    screenshot(page, shots, 'progress-map')

    page.click('#top [data-level="0"]')
    page.wait_for_timeout(600)
    boxes = ask(page, 'resultBoxes')
    check('hiddenGap' not in boxes and boxes['onHidden']['colour'] == 'var(--progress-resting)',
          'with fewer details shown, a result still shows the gap in what it rests on')
    page.click('#top [data-level="1"]')
    page.wait_for_timeout(400)


def side_panel(page, long):
    ask(page, 'select', 'stuck')
    check(ask(page, 'pills')[0] == ['blocked', 'pill progress'],
          'the side panel says in words how far a result is: blocked, for something it needs is not finished')
    backgrounds = set()
    for label in ('stuck', 'gap', 'above', 'done', 'assumed'):
        ask(page, 'select', label)
        pill = "document.querySelector('#detail .pill.progress')"
        backgrounds.add(page.evaluate('getComputedStyle(%s).backgroundColor' % pill))
    check(len(backgrounds) == 5, 'each state of progress has a pill tinted with a colour of its own')
    ask(page, 'select', 'stuck')
    ask(page, 'select', 'ownAndHelper')
    note = ask(page, 'text', '#detail .note.warn')
    check(ask(page, 'pills')[0][0] == 'ready to prove' and 'without a blueprint tag' in note
          and 'helperGap' in note,
          'and names the untagged declarations that leave it unfinished: their sorry counts as its own, so it '
          'is still ready to prove')
    long.update(long_messages(page))
    ask(page, 'fakeField', 'ownAndHelper', 'sorryInCode', False)
    ask(page, 'fakeField', 'ownAndHelper', 'unfinishedBy', [])
    check('compiled blueprint says so' in ask(page, 'text', '#detail .note.warn'),
          'when only the compiled blueprint says it is not finished, the side panel says so')
    long.update(long_messages(page))
    ask(page, 'select', 'onUntagged')
    note = ask(page, 'text', '#detail .note.warn')
    check(ask(page, 'pills')[0][0] == 'finished, rests on gaps' and 'Rests on an assumption' in note
          and 'untaggedChoice' in note,
          'an axiom without a tag that a result uses is a gap it rests on, and the side panel names it')
    long.update(long_messages(page))
    ask(page, 'select', 'assumed')
    check(ask(page, 'pills')[0] == ['assumed, not proved', 'pill progress']
          and ask(page, 'text', '#detail .d-kind').startswith('XAxiom'),
          'an axiom is a kind of its own, with a letter of its own (X: Assumption has A), and a pill that says it '
          'is assumed, not proved')

    ask(page, 'setLinkFlags', 'above', 'gap', 2 | 256)
    page.evaluate('LeanBrowseParser.FLAGS.UNCONFIRMED = LeanBrowseParser.FLAGS.UNCONFIRMED || 256')
    ask(page, 'select', 'above')
    check('not in Lean’s own graph' in ask(page, 'text', '#detail .links'),
          'a link that the compiled blueprint does not have says so')
    ask(page, 'select', None)


def neighbour_rings(page):
    """A neighbour of the chosen result that is not finished keeps its amber ring, outside the colour of the link."""
    ask(page, 'select', 'above')                  # above uses gap, which is not finished
    page.wait_for_timeout(300)
    rings = page.evaluate('''() => {
        const graph = LeanBrowse.state.graph, box = label => document.querySelector(
          '#map .nd[data-n="' + graph.idIndex.get(label) + '"]');
        const shadows = element => getComputedStyle(element).boxShadow.split(/,(?![^(]*\\))/).map(s => s.trim());
        return { gap: shadows(box('gap')), stuck: shadows(box('stuck')) };
      }''')
    amber = rings['stuck'][0].split(')')[0] + ')'                 # stuck is not finished and not a neighbour
    check(len(rings['gap']) == 2 and rings['gap'][1].startswith(amber) and not rings['gap'][0].startswith(amber),
          'a neighbour of the chosen result that is not finished shows both rings: the colour of the link, and '
          'amber outside it (%s)' % rings['gap'])
    ask(page, 'select', None)


def long_lists(browser, url):
    """More than 400 results below one, and more than 30 main results: “Everything it rests on” lists them all,
    and the search, before anything is typed, lists the first 30 main results in the order of the blueprint."""
    chain = ['import Architect\n'] + ['@[blueprint "t%d"]\ntheorem t%d : True := %s\n'
                                      % (k, k, 't%d' % (k - 1) if k else 'trivial') for k in range(402)]
    outline = '\\chapter{Last first}\n' + ''.join('\\inputleannode{t%d}\n' % k for k in range(401, 371, -1))
    page, errors = open_page(browser, url)
    with tempfile.TemporaryDirectory() as tmp:
        folder = os.path.join(tmp, 'Chain')
        write_tree(folder, {'Chain.lean': ''.join(chain), 'blueprint/src/content.tex': outline})
        open_folder(page, folder)
    ask(page, 'select', 't401')
    page.click('#detail details.order summary')
    page.wait_for_selector('#detail [data-order] .lk')       # filled when it opens, on its toggle event
    below = page.evaluate("document.querySelectorAll('#detail [data-order] .lk').length")
    check(below == 401, 'everything a result rests on is listed, all %d of them' % below)
    ask(page, 'select', None)
    page.click('#search-btn')
    listed = page.evaluate("[...document.querySelectorAll('#palette li[data-n]')]"
                           ".map(li => LeanBrowse.state.graph.nodes[+li.dataset.n].id)")
    page.keyboard.press('Escape')
    check(listed == ['t%d' % k for k in range(401, 371, -1)],
          'the search lists the first 30 main results in the order of the blueprint before anything is typed '
          '(%s…)' % ', '.join(listed[:3]))
    no_errors(errors)
    page.close()


# a and b use each other (b's tag names a by its label, for a comes later), and b uses c; a is in chapter One, b
# and c in chapter Two, so in reading order a comes before b
CYCLE = {
    'Cycle.lean': r'''import Architect

@[blueprint "c"]
theorem c : True := trivial

@[blueprint "b" (uses := ["a"])]
theorem b : True := c

@[blueprint "a"]
theorem a : True := b
''',
    'blueprint/src/content.tex': '\\chapter{One}\n\\inputleannode{a}\n'
                                 '\\chapter{Two}\n\\inputleannode{b}\n\\inputleannode{c}\n',
}


def rests_on_a_cycle(browser, url):
    """A result in a cycle: “Everything it rests on” lists the other result of the cycle and what that uses, each
    after what it uses, but not the result itself, and counts the chapters of the results it lists."""
    page, errors = open_page(browser, url)
    with tempfile.TemporaryDirectory() as tmp:
        folder = os.path.join(tmp, 'Cycle')
        write_tree(folder, CYCLE)
        open_folder(page, folder)
    ask(page, 'select', 'a')
    summary = ask(page, 'text', '#detail details.order summary')
    page.click('#detail details.order summary')
    page.wait_for_selector('#detail [data-order] .lk')       # filled when it opens, on its toggle event
    listed = page.evaluate("[...document.querySelectorAll('#detail [data-order] .lk')]"
                           ".map(chip => LeanBrowse.state.graph.nodes[+chip.dataset.n].id)")
    check(listed == ['c', 'b'] and summary == 'Everything it rests on: 2 results in 1 chapter',
          'for a result that uses one that uses it, “Everything it rests on” lists that one and what it uses, not '
          'the result itself, and counts only their chapters (%s: %s)' % (summary, ', '.join(listed)))
    no_errors(errors)
    page.close()


def folded_lists(browser, url):
    """Thirteen final results, twelve warnings, and a result held up by twelve declarations without a tag: the
    panels show the first few of each and fold the rest into “N more”, so that none is out of reach; the “N more”
    under “Good places to start” is opened."""
    lean = ['import Architect\n']
    for k in range(12):
        lean.append('-- leanbrowse: size = wrong%d\n@[blueprint "f%d"]\ntheorem f%d : True := trivial\n'
                    % (k, k, k))
        lean.append('theorem gap%d : True := sorry\n' % k)
    lean.append('@[blueprint "gaps"]\ntheorem gaps : True := by\n%s  trivial\n'
                % ''.join('  have := gap%d\n' % k for k in range(12)))
    page, errors = open_page(browser, url)
    with tempfile.TemporaryDirectory() as tmp:
        folder = os.path.join(tmp, 'Folded')
        write_tree(folder, {'Folded.lean': ''.join(lean)})
        open_folder(page, folder)

    starts = '.welcome h3:has-text("Good places to start")'
    heading = page.locator(starts).all_text_contents()
    first, rest, more = shown_and_folded(page, starts + ' + .links', 'a')
    if more:
        page.click(starts + ' + .links > details.more summary')
    opens = more and page.locator(starts + ' + .links > details.more a').first.is_visible()
    check(heading and heading[0].startswith('Good places to start 13')
          and (first, rest, more) == (10, 3, ['3 more']) and opens,
          'good places to start: the count, the first 10, and “3 more”, which opens to show the rest '
          '(%d shown, %d folded, %s)' % (first, rest, more))

    warnings = '.welcome .note.warn:has-text("attention in the Lean files")'
    first, rest, more = shown_and_folded(page, warnings, 'li')
    check((first, rest, more) == (8, 4, ['4 more']),
          'the start panel lists the first 8 of 12 warnings, and “4 more” holds the rest '
          '(%d shown, %d folded, %s)' % (first, rest, more))

    ask(page, 'select', 'gaps')
    note = '#detail .note.warn:has-text("Not finished")'
    first, rest, more = shown_and_folded(page, note, 'code')
    named = page.locator(note + ' code').all_text_contents()
    is_complete = sorted(named) == sorted('gap%d' % k for k in range(12))
    check((first, rest, more) == (8, 4, ['4 more']) and is_complete,
          'why a result is not finished: the first 8 of the 12 declarations, and “4 more” holds the rest '
          '(%d shown, %d folded, %s)' % (first, rest, more))
    no_errors(errors)
    page.close()


# a result in chapter Two whose title links to chapter One
LINKED_TITLE = {
    'Linked.lean': r'''import Architect

@[blueprint "one"]
theorem one : True := trivial

@[blueprint "two" (title := "Back to \\ref{ch:one}")]
theorem two : True := one
''',
    'blueprint/src/content.tex': '\\chapter{One}\\label{ch:one}\n\\inputleannode{one}\n'
                                 '\\chapter{Two}\n\\inputleannode{two}\n',
}


def link_in_a_title(browser, url):
    """The title of a card in Read can link to a chapter: a click on that link shows the chapter, and a click
    elsewhere on the card's header chooses its result."""
    page, errors = open_page(browser, url)
    with tempfile.TemporaryDirectory() as tmp:
        folder = os.path.join(tmp, 'Linked')
        write_tree(folder, LINKED_TITLE)
        open_folder(page, folder)
    shown = '''() => { const { graph, readGroup, selected } = LeanBrowse.state;
        return [graph.groups.get(readGroup).title, selected == null ? null : graph.nodes[selected].id]; }'''
    page.click('#views [data-view="read"]')
    page.click('#outline .orow:has-text("Two")')
    page.click('#read-body .rc header a[data-g]')
    after_link = page.evaluate(shown)
    page.click('#outline .orow:has-text("Two")')
    page.click('#read-body .rc header code')
    after_header = page.evaluate(shown)
    check(after_link == ['One', None] and after_header == ['Two', 'two'],
          'a link to a chapter in the title of a card in Read shows that chapter, and the rest of the card’s header '
          'chooses its result (%s, then %s)' % (after_link, after_header))
    no_errors(errors)
    page.close()


def shown_and_folded(page, where, item):
    """How many items show in a list, how many “N more” folds away, and what that says."""
    folded = where + ' > details.more'
    hidden = page.locator(folded + ' ' + item).count()
    shown = page.locator(where + ' ' + item).count() - hidden
    return shown, hidden, page.locator(folded + ' > summary').all_text_contents()


def axiom_kind(page):
    page.click('#settings-btn')
    page.click('[data-pref="colorBy"] [data-v="kind"]')
    page.keyboard.press('Escape')
    page.wait_for_timeout(400)
    boxes = ask(page, 'resultBoxes')
    legend = ask(page, 'text', '.welcome .legend')
    check(boxes['assumed']['colour'] not in (boxes['base']['colour'], boxes['done']['colour'])
          and 'Assumed, not proved' in legend and 'proved result' not in legend,
          'coloured by kind, an axiom has a colour unlike a definition’s and a theorem’s; the legend says '
          '“assumed, not proved”, '
          'and does not call a theorem proved')


def names_with_maths(page):
    boxes = ask(page, 'resultBoxes')
    ask(page, 'select', 'done')
    chip = page.locator('#detail .links a.lk', has_text='The base')
    check(boxes['base']['hasMaths'] and '$' not in boxes['base']['text'] and chip.locator('.katex').count() == 1,
          'a title with maths is typeset on its box and in the links of the side panel')
    check(page.locator('#project-name .katex').count() == 1 and '$' not in ask(page, 'text', '#project-name'),
          'and the title of the project with maths is typeset in the top bar')
    ask(page, 'select', None)
