"""Checks of the documents, README.md, CONTRIBUTING.md and docs/*.md, read as Markdown only. They need no browser, and
run in a download and in the public repository too, which hold the same documents.

No wall of text: no paragraph is longer than LONGEST characters, unless LONG_ON_PURPOSE names it. A longer paragraph
is split into shorter ones, or into a list. Only what a reader sees is counted: a link by its text, not its address,
and not the marks of Markdown. Lists, tables, code blocks, headings and blocks of HTML are not counted, so that no
list or table has to be split oddly; a long item or cell is broken up by hand. Paragraphs are found as
tools/docs_html.py finds them, which a small sample, READER_SAMPLE, checks first.

Users get the download: README.md's “Try it” and the first step of docs/getting-started.md link to the releases on
GitHub, at the address that CITATION.cff gives, and name the ZIP that tools/release.py makes, LeanBrowse-v…, not
GitHub's “Source code”; no document says “Download ZIP”; none but CONTRIBUTING.md may say “git clone”, and its
“Set up” says to fork the repository first. The links are read, never followed: the latest release's address answers
only once a release is published.

LeanArchitect links to its repository, LEANARCHITECT, where it is first named: in each document, in each ## section of
LONG_GUIDES, and in PAGE_MENTIONS, on the front page of the website and on the page's start screen, whose link opens a
new tab and sends no referrer. A mention in code, in a heading or in the text of a longer link, such as [LeanArchitect
features](…), does not count, nor does one in a table row that CROWDED names: the next one has the link. The pages are
read as HTML, without a browser; one that is not there, as site.html in a download and in the public repository, is
passed over.

AGENT_PAGE sends an agent through the setup of SETUP_GUIDE, and repeats some of its code, which must not drift from
it. Each lake command in the code of AGENT_PAGE is in the code of SETUP_GUIDE too, as a line of a code block or as
inline code. Each lakefile snippet there, a code block with a `require`, is one of SETUP_GUIDE's code blocks, whole.
"""
import html.parser
import os
import re

from checks.common import ROOT, check, read_text

LONGEST = 450                                       # characters a reader sees in one paragraph
# Paragraphs that read better whole, though longer: (document, the paragraph's first words): why
LONG_ON_PURPOSE = {
    ('docs/for-your-agent.md', 'If you can run commands in the project, ask the person first.'):
        'written for an AI agent, which reads it whole',
    ('docs/for-your-agent.md', 'A reference in a statement or a proof is drawn as a dependency.'):
        'written for an AI agent, which reads it whole',
}
# Where users are told how to get LeanBrowse: (document, its heading)
GETTING_IT = [('README.md', '## Try it'), ('docs/getting-started.md', '## 1. Open the example')]
LEANARCHITECT = 'https://github.com/hanwenzhu/LeanArchitect'
# The long guides, in which the first mention of LeanArchitect in each ## section is a link too
LONG_GUIDES = ['docs/user-guide.md', 'docs/getting-started.md', 'docs/limitations.md', 'docs/reference.md']
# Table rows in which a link to LeanArchitect would crowd its cell: (document, the row's first words): why
CROWDED = {
    ('docs/README.md', '| add LeanArchitect to a project'): 'beside the link to Getting started',
    ('docs/limitations.md', '| "… was not opened: none of its Lean files imports Architect"'):
        'its cell links “add LeanArchitect” already',
}
# Where the pages name LeanArchitect: (page, the elements around the words, from the outside in, as tag.class or
# tag#id, what that is, what the link needs besides its address)
PAGE_MENTIONS = [
    ('site.html', ['section.hero', 'p.eyebrow'], 'the eyebrow above the title', {}),
    ('site.html', ['section#demo'], 'the demo’s text', {}),
    ('site.html', ['section#leanarchitect'], 'the section for a project without it', {}),
    # through tools/serve.py, the page's address holds a token, which no other site may be sent
    ('index.html', ['div#empty'], 'the start screen', {'target': '_blank', 'rel': 'noopener noreferrer'}),
]
# The page for an AI agent, and the guide whose setup it repeats
AGENT_PAGE, SETUP_GUIDE = 'docs/for-your-agent.md', 'docs/getting-started.md'
# Where a list ends, as tools/docs_html.py reads it: (Markdown, the paragraphs that it shows outside the list). A wall
# of text read as part of a list would not be counted.
READER_SAMPLE = ('''- an item
```text
code

more code, after a blank line
```
A paragraph after the code block, which ended the list.

- an item

 A paragraph indented by one space, less than the item's text.

1. an ordered item

  A paragraph indented by two spaces, less than the item's text.

- an item

  > A quote under the item, which is part of it.
''', [(7, 'A paragraph after the code block, which ended the list.'),
      (11, "A paragraph indented by one space, less than the item's text."),
      (15, "A paragraph indented by two spaces, less than the item's text.")])

FENCE = re.compile(r'^\s*(`{3,}|~{3,})')
HEADING = re.compile(r'^\s*#{1,6}\s')
RULE = re.compile(r'^\s*(?:-{3,}|\*{3,}|_{3,})\s*$')
ITEM = re.compile(r'^\s*(?:[-*]|\d+\.)\s+')
# a block of HTML, which goes on to the next blank line, as tools/docs_html.py reads it
HTML_BLOCK = re.compile(r'^</?(?:details|summary|table|tr|th|td|source)[\s>/]|^</?[a-z]+(?:\s[^<>]*)?>\s*$')
ALERT = re.compile(r'^\[!\w+\]\s*$')                 # the first line of an alert, > [!NOTE]
LINK = re.compile(r'!?\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)')
CODE_BLOCK = re.compile(r'^ {0,3}```[\w-]*\n(.*?)^ {0,3}```', re.M | re.S)
CODE_SPAN = re.compile(r'`([^`\n]+)`')


def document_checks():
    print('the documents · README.md, CONTRIBUTING.md, docs/*.md, and LeanArchitect on index.html and site.html')
    docs = sorted(name for name in os.listdir(os.path.join(ROOT, 'docs')) if name.endswith('.md'))
    names = ['README.md', 'CONTRIBUTING.md'] + ['docs/' + name for name in docs]
    texts = {name: read_text(ROOT, *name.split('/')) for name in names}
    sample, wanted = READER_SAMPLE
    check(paragraphs(sample) == wanted, 'the paragraphs are found as tools/docs_html.py finds them: after a code '
                                        'block that ends a list, and where a line is less indented than an item’s '
                                        'text; not in a quote under an item')
    no_wall_of_text(texts)
    users_get_the_download(texts)
    leanarchitect_linked(texts)
    agent_setup_agrees(texts)


def no_wall_of_text(texts):
    long, kept = [], set()
    for name, text in texts.items():
        for number, paragraph in paragraphs(text):
            exception = [start for document, start in LONG_ON_PURPOSE
                         if document == name and paragraph.startswith(start)]
            kept.update((name, start) for start in exception)
            if len(paragraph) > LONGEST and not exception:
                long.append('%s:%d, %d characters: “%s…”' % (name, number, len(paragraph), paragraph[:60]))
    check(not long, 'no paragraph of the %d documents is longer than %d characters, but those of LONG_ON_PURPOSE: '
                    'split a longer one into shorter paragraphs, or into a list' % (len(texts), LONGEST)
          + ('. %d are longer: %s' % (len(long), '; '.join(long)) if long else ''))
    stale = sorted(set(LONG_ON_PURPOSE) - kept)
    check(not stale, 'each paragraph of LONG_ON_PURPOSE is still in its document'
          + (': not %s' % stale if stale else ''))


def paragraphs(text):
    """The paragraphs of a Markdown text, also those in a quote or an alert, but not those in a list, with what a
    reader sees of each: [(the number of its first line, its text)]."""
    return [(number, shown(source)) for number, source in paragraph_sources(text.splitlines(), 1)]


def paragraph_sources(lines, first):
    """The paragraphs of `lines`, as Markdown, the first being line number `first`. Blocks begin and end where
    tools/docs_html.py has them: a list goes on through lines indented to its items' text, and through lines that go
    on with an item's text; after a blank line, or at a line that starts a block, a line less indented ends it."""
    found, current, fence, in_html, blank = [], None, None, False, True
    item_column, under = None, False             # the column of the list's items' text; whether one has lines under it
    i = 0
    while i < len(lines):
        line, number = lines[i], first + i
        i += 1
        if fence:                                # in a code block, up to its closing fence
            closing = line.strip()
            fence = None if closing.startswith(fence) and set(closing) == {fence[0]} else fence
            continue
        if not line.strip():
            current, in_html, blank = None, False, True
            continue
        after_blank, blank = blank, False
        if in_html:
            continue
        if item_column is not None:              # in a list, which is not counted
            indent = len(line) - len(line.lstrip())
            if ITEM.match(line) and indent < item_column:
                item_column, under = ITEM.match(line).end(), False           # the next item
                continue
            if indent >= item_column:            # under the item, as a quote or code block can be
                under = True
                fence = FENCE.match(line).group(1) if FENCE.match(line) else None
                continue
            if not (after_blank or under or starts_block(line)):
                continue                         # it goes on with the item's text
            item_column = None                   # the list ends here
        if FENCE.match(line):
            current, fence = None, FENCE.match(line).group(1)
        elif line.startswith('>'):               # a quote, or an alert such as > [!NOTE]: read as a text of its own
            end = i
            while end < len(lines) and lines[end].startswith('>'):
                end += 1
            found += paragraph_sources([re.sub(r'^> ?', '', quoted) for quoted in lines[i - 1:end]], number)
            current, i = None, end
        elif ITEM.match(line):
            current, item_column, under = None, ITEM.match(line).end(), False
        elif HTML_BLOCK.match(line):
            current, in_html = None, True
        elif HEADING.match(line) or RULE.match(line) or line.lstrip().startswith('|') or ALERT.match(line):
            current = None
        elif current:
            current[1] += ' ' + line.strip()
        else:
            current = [number, line.strip()]
            found.append(current)
    return found


def starts_block(line):
    """Whether a line starts a block of its own, as tools/docs_html.py reads it."""
    return bool(FENCE.match(line) or HEADING.match(line) or line.startswith('>') or ITEM.match(line)
                or HTML_BLOCK.match(line))


def shown(source):
    """What a reader sees of a paragraph's Markdown: links by their text, without tags, escapes and marks."""
    text = LINK.sub(r'\1', source)
    text = re.sub(r'<[^<>]+>', '', text)
    text = re.sub(r'\\(.)', r'\1', text)
    return ' '.join(re.sub(r'`|\*\*|(?<!\w)\*|\*(?!\w)', '', text).split())


def section(text, heading):
    """The text under `heading`, a line of the document, up to the next heading of the same level or higher."""
    level = len(heading.split()[0])
    lines = text.splitlines()
    start = lines.index(heading) + 1 if heading in lines else len(lines)
    end = next((i for i in range(start, len(lines))
                if re.match(r'^#{1,%d}\s' % level, lines[i])), len(lines))
    return '\n'.join(lines[start:end])


def users_get_the_download(texts):
    found = re.search(r'^repository-code:\s*"?([^"\s]+)', read_text(ROOT, 'CITATION.cff'), re.M)
    releases = found.group(1).rstrip('/') + '/releases'
    missing = [name for name, heading in GETTING_IT
               if not any(address == releases or address.startswith(releases + '/')
                          for _, address in LINK.findall(section(texts[name], heading)))]
    where = ' and '.join('%s (%s)' % (name, heading.lstrip('# ')) for name, heading in GETTING_IT)
    check(not missing, '%s link to the releases, %s, to get LeanBrowse' % (where, releases)
          + (': not %s' % ', '.join(missing) if missing else ''))
    wrong = [name for name, heading in GETTING_IT
             if 'LeanBrowse-v' not in section(texts[name], heading) or to_source_code(section(texts[name], heading))]
    check(not wrong, '%s name the ZIP that tools/release.py makes, LeanBrowse-v…, and send no one to GitHub’s '
                     '“Source code”' % where + (': not %s' % ', '.join(wrong) if wrong else ''))
    sources = ['%s:%d' % (name, number) for name, text in texts.items()
               for number, line in enumerate(text.splitlines(), 1)
               if 'download zip' in line.lower() or ('git clone' in line and name != 'CONTRIBUTING.md')]
    check(not sources, 'no document tells users to get the sources: none says “Download ZIP”, and none but '
                       'CONTRIBUTING.md may say “git clone”' + (': %s' % ', '.join(sources) if sources else ''))
    check('fork' in section(texts['CONTRIBUTING.md'], '## Set up').lower(),
          'CONTRIBUTING.md (Set up) tells contributors to fork the repository')


def to_source_code(text):
    """Whether `text` names GitHub's “Source code” other than as what not to take: each mention must have “not”
    earlier in its clause, as in (not "Source code") or not GitHub's “Source code”."""
    return any(not re.search(r'\bnot\b', re.split(r'[.;()]', text[:mention.start()])[-1], re.I)
               for mention in re.finditer(r'Source code', text, re.I))


def leanarchitect_linked(texts):
    unlinked, places = [], 0
    for name, text in texts.items():
        found = [(number, heading, address) for number, heading, address, line in mentions(text)
                 if address or not any(document == name and line.startswith(start) for document, start in CROWDED)]
        groups = [(name, found)]
        if name in LONG_GUIDES:
            headings = sorted({heading for _, heading, _ in found if heading}, key=text.index)
            groups += [('%s (%s)' % (name, heading.lstrip('# ')), [one for one in found if one[1] == heading])
                       for heading in headings]
        for where, (number, _, address) in [(where, group[0]) for where, group in groups if group]:
            places += 1
            if address != LEANARCHITECT:
                unlinked.append('%s:%d' % (where, number))
    stale = [start for name, start in CROWDED
             if not any(line.startswith(start) for line in texts.get(name, '').splitlines())]
    check(not unlinked and not stale,
          'in each of the %d documents, and in each ## section of %s, the first mention of LeanArchitect outside '
          'code, headings, longer links and the rows of CROWDED links to %s (%d places), and each row of CROWDED '
          'is still there' % (len(texts), ', '.join(LONG_GUIDES), LEANARCHITECT, places)
          + (': not %s' % ', '.join(unlinked) if unlinked else '') + ('; gone: %s' % stale if stale else ''))
    pages = [mention for mention in PAGE_MENTIONS if os.path.exists(os.path.join(ROOT, mention[0]))]
    wrong = []
    for page, around, what, needs in pages:
        reader = PageMentions()
        reader.feed(read_text(ROOT, page))
        first = next((one for one in reader.found if inside(one['around'], around)), None)
        if not (first is not None and first.get('href') == LEANARCHITECT
                and all(set((first.get(key) or '').split()) == set(value.split()) for key, value in needs.items())):
            wrong.append('%s (%s): %s' % (page, what, 'no mention' if first is None
                                          else 'not a link' if 'href' not in first
                                          else ', '.join('%s %s' % (key, first.get(key)) for key in ['href', *needs])))
    check(not wrong, 'on %s, the first mention of LeanArchitect links to %s%s'
          % (', '.join('%s (%s)' % (page, what) for page, _, what, _ in pages), LEANARCHITECT,
             '; on the start screen, in a new tab, with rel noopener noreferrer')
          + (': not %s' % '; '.join(wrong) if wrong else ''))


def mentions(text):
    """The mentions of LeanArchitect in a Markdown text that a link can go on, in order: [(the number of its line, the
    ## heading it is under or None, the address it links to or None, its line)]. Not those in code, in headings, or in
    a longer link's text or address."""
    found, fence, heading = [], None, None
    for number, line in enumerate(text.splitlines(), 1):
        if fence:                                # in a code block, up to its closing fence
            closing = line.strip()
            fence = None if closing.startswith(fence) and set(closing) == {fence[0]} else fence
        elif FENCE.match(line):
            fence = FENCE.match(line).group(1)
        elif HEADING.match(line):
            level = len(line.split()[0])
            heading = line.strip() if level == 2 else heading if level > 2 else None
        else:
            plain, at = re.sub(r'(`+).*?\1', '', line), 0                     # without code
            for link in list(LINK.finditer(plain)) + [None]:
                between = plain[at:link.start() if link else len(plain)]
                found += [(number, heading, None, line)] * between.count('LeanArchitect')
                if link and link.group(1) == 'LeanArchitect':
                    found.append((number, heading, link.group(2), line))
                at = link.end() if link else at
    return found


class PageMentions(html.parser.HTMLParser):
    """The mentions of LeanArchitect in an HTML page's text, outside code and headings, in order, in `found`: each a
    link's attributes, or {} if it is not in a link, with 'around': the elements it is in, from the outside in, each
    as the set of its tag, tag.class and tag#id. Not one in a longer link's text."""
    VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'}
    PASSED_OVER = {'code', 'kbd', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'}

    def __init__(self):
        super().__init__()
        self.open, self.found, self.link = [], [], None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        names = {tag} | {tag + '.' + name for name in (attrs.get('class') or '').split()}
        names |= {tag + '#' + attrs['id']} if attrs.get('id') else set()
        if tag == 'a':
            self.link = dict(attrs, around=[names for _, names in self.open], text='')
        if tag not in self.VOID:
            self.open.append((tag, names))

    def handle_endtag(self, tag):
        if any(name == tag for name, _ in self.open):
            while self.open.pop()[0] != tag:
                pass
        if tag == 'a' and self.link is not None:
            if self.link['text'].strip() == 'LeanArchitect':
                self.found.append(self.link)
            self.link = None

    def handle_data(self, data):
        if self.link is not None:
            self.link['text'] += data
        elif not any(name in self.PASSED_OVER for name, _ in self.open):
            self.found += [{'around': [names for _, names in self.open]}] * data.count('LeanArchitect')


def inside(around, elements):
    """Whether `around`, as PageMentions gives it, holds `elements`, from the outside in, as tag.class or tag#id."""
    rest = iter(around)
    return all(any(element in names for names in rest) for element in elements)


def agent_setup_agrees(texts):
    agent_blocks, agent_spans = code_of(texts[AGENT_PAGE])
    guide_blocks, guide_spans = code_of(texts[SETUP_GUIDE])
    guide_code = {line.strip() for block in guide_blocks for line in block.splitlines()} | set(guide_spans)
    commands = {line.strip() for line in agent_spans + [line for block in agent_blocks for line in block.splitlines()]
                if re.match(r'\s*lake\s', line)}
    missing = sorted(command for command in commands if command not in guide_code)
    snippets = [block for block in agent_blocks if re.search(r'^\s*(?:\[\[require\]\]|require\s)', block, re.M)]
    differ = [block.splitlines()[0] for block in snippets if block not in guide_blocks]
    check(not missing and not differ,
          '%s repeats only what %s says of the setup: its %d lake commands, and its %d lakefile snippets, are there '
          'too' % (AGENT_PAGE, SETUP_GUIDE, len(commands), len(snippets))
          + (': not %s' % '; '.join(missing + differ) if missing or differ else ''))


def code_of(text):
    """The code of a Markdown text: ([the text of each code block], [each inline code outside them])."""
    return CODE_BLOCK.findall(text), CODE_SPAN.findall(CODE_BLOCK.sub('', text))
