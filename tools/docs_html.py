"""docs.html: the Markdown documents of docs/ as one page, beside LeanBrowse in its download (tools/release.py) and on
its website (tools/demo_website.py). This is the one script that makes it, for both.

docs/*.md stay the only source: the page is made from them each time, and is never kept. It reads only what the
documents use, as GitHub shows it: headings, paragraphs, lists, tables, fenced code, quotes and GitHub's alerts
(> [!NOTE] …), horizontal rules, emphasis with *, inline code, links, backslash escapes, maths ($…$ and ```math,
typeset in the browser by js/docs.js) and the few HTML elements in HTML below. Another element, or an attribute not
listed there, written as a tag with its values in double quotes, stops it with an error rather than showing it
wrongly; so do a code block left open, a heading underlined with === or ---, and a ```mermaid block, which nothing
here draws: draw such a diagram as an image in docs/images/, as docs/algorithms.md does. An HTML comment, or a tag
whose values are not in double quotes, is shown as text, escaped.

Links: to another document they become anchors in the page, #<document>/<heading>, with GitHub's names for headings;
links out of docs/ go to the repository on GitHub, or, in a download, to the file beside docs.html; images stay
beside the page, in docs/images/.

The page's frame is docs-page.html, with a plain bar at the top that leads back to LeanBrowse; on the website, the
website's own bar and foot (site.html) take its place. point_to_docs() then points the page's links to the Markdown
at docs.html instead, in a copy of LeanBrowse: a browser shows Markdown as text.

The documents are LeanBrowse's own, not a project's, but their text is escaped all the same.
"""
import html
import json
import os
import re
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # LeanBrowse's folder
TEMPLATE = 'docs-page.html'                                           # the frame of docs.html, in ROOT
FILES = ['css/docs.css', 'js/docs.js', 'docs/images',               # what docs.html needs beside it, with the
         'css/favicon.svg', 'css/favicon-32.png', 'css/apple-touch-icon.png']   # icon it shares with index.html
# The page's links to a document, such as Getting started: href="docs/….md#…" in HTML, href: 'docs/….md#…' in a
# script. Only links: a comment that names a document is left as it is.
DOC_LINK = re.compile(r'''(href(?:=|:\s*)(["']))docs/([\w-]+\.md)(?:#([\w-]+))?(?=\2)''')

# The HTML elements the documents may hold, with the attributes each may have
HTML = {'picture': (), 'source': ('media', 'srcset'), 'img': ('src', 'alt', 'width'), 'sub': (),
        'details': (), 'summary': (), 'table': (), 'tr': (), 'th': (), 'td': ('width',)}
ALERTS = {'NOTE': 'Note', 'TIP': 'Tip', 'IMPORTANT': 'Important', 'WARNING': 'Warning', 'CAUTION': 'Caution'}

FENCE = re.compile(r'^(`{3,}|~{3,})\s*([\w-]*)\s*$')
HEADING = re.compile(r'^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$')
ITEM = re.compile(r'^(?:([-*])|(\d+)\.)\s+(.*)$')
RULE = re.compile(r'^(?:-{3,}|\*{3,}|_{3,})\s*$')
UNDERLINE = re.compile(r'^(?:=+|-+)\s*$')
TABLE_RULE = re.compile(r'^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$')
# A block of HTML: a line that starts with one of these elements, or that is one tag alone (as CommonMark says)
HTML_BLOCK = re.compile(r'^</?(?:details|summary|table|tr|th|td|source)[\s>/]|^</?[a-z]+(?:\s[^<>]*)?>\s*$')
# What the file name of a document may be: it goes into ids and links, and DOC_LINK finds no other
DOCUMENT_NAME = re.compile(r'[\w-]+\.md', re.ASCII)
MOST_NESTED = 20                                   # quotes and lists inside one another; the documents have 2
TAG = re.compile(r'<(/?)([a-zA-Z][\w-]*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*/?>')
ATTRIBUTE = re.compile(r'([\w-]+)(?:="([^"]*)")?')
INLINE = re.compile(r'''
    (?P<code>(?P<ticks>`+)(?P<code_text>.+?)(?<!`)(?P=ticks)(?!`))
  | (?P<math>\$(?P<tex>[^\s$](?:[^$\n]*?[^\s$\\])?)\$(?![\w$]))
  | (?P<link>\[(?P<link_text>(?:[^\[\]]|\[[^\[\]]*\])+)\]\((?P<url>(?:[^()\s]|\([^()\s]*\))+)\))
  | (?P<tag><(/?)[a-zA-Z][\w-]*(?:\s+[\w-]+(?:="[^"]*")?)*\s*/?>)
  | (?P<escape>\\(?P<escaped>[!"\#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~]))
''', re.X | re.S)
STRONG = re.compile(r'\*\*(?=\S)(.+?)(?<=\S)\*\*', re.S)
EMPHASIS = re.compile(r'(?<![*\w])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![*\w])', re.S)


def text_of(source):
    """What a heading's Markdown says, without its marks: what GitHub makes its name from."""
    source = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', source)
    return re.sub(r'`|\*|<[^>]+>', '', source)


def slug(heading):
    """GitHub's name for a heading, as a link to it gives it: words in lower case joined by -."""
    return re.sub(r'[^\w\- ]', '', text_of(heading).strip().lower()).replace(' ', '-')


def escape(text):
    return html.escape(text, quote=False)


class Document:
    """One Markdown document of the folder `folder`, to be shown with the id `key`. `keys`: file name → id, for
    every document. Converting it fills `headings`: (level, id, text)."""

    def __init__(self, folder, name, key, keys, repository):
        self.folder, self.name, self.key, self.keys, self.repository = folder, name, key, keys, repository
        self.headings, self.used = [], {}
        self.depth = 0                                    # of the quote or the list that is being read

    def html(self):
        return self.blocks(read_document(self.folder, self.name).splitlines())

    # ------------------------------------------------------------ blocks

    def blocks(self, lines):
        self.depth += 1
        if self.depth > MOST_NESTED:
            raise ValueError('%s: quotes or lists more than %d deep' % (self.name, MOST_NESTED))
        out, i = [], 0
        while i < len(lines):
            line = lines[i]
            if not line.strip():
                i += 1
            elif FENCE.match(line):
                i = self.fenced(lines, i, out)
            elif HEADING.match(line):
                level, text = HEADING.match(line).groups()
                out.append(self.heading(len(level), text))
                i += 1
            elif RULE.match(line):
                out.append('<hr>')
                i += 1
            elif line.startswith('>'):
                j = i
                while j < len(lines) and lines[j].startswith('>'):
                    j += 1
                out.append(self.quote([re.sub(r'^> ?', '', quoted) for quoted in lines[i:j]]))
                i = j
            elif '|' in line and i + 1 < len(lines) and TABLE_RULE.match(lines[i + 1]):
                j = i + 2
                while j < len(lines) and lines[j].strip().startswith('|'):
                    j += 1
                out.append(self.table(lines[i], lines[i + 1], lines[i + 2:j]))
                i = j
            elif ITEM.match(line):
                i = self.list(lines, i, out)
            elif HTML_BLOCK.match(line):
                j = i
                while j < len(lines) and lines[j].strip():
                    j += 1
                out.append(self.raw('\n'.join(lines[i:j])))
                i = j
            else:
                j = i + 1
                while j < len(lines) and lines[j].strip() and not self.starts_block(lines[j]):
                    if UNDERLINE.match(lines[j]):
                        raise ValueError('%s: a heading underlined with = or -: write it with # instead: %r'
                                         % (self.name, lines[i]))
                    j += 1
                out.append('<p>%s</p>' % self.inline('\n'.join(lines[i:j])))
                i = j
        self.depth -= 1
        return '\n'.join(out)

    @staticmethod
    def starts_block(line):
        return bool(FENCE.match(line) or HEADING.match(line) or line.startswith('>') or ITEM.match(line)
                    or HTML_BLOCK.match(line))

    def fenced(self, lines, i, out):
        fence, language = FENCE.match(lines[i]).groups()
        j = i + 1
        while j < len(lines) and not (lines[j].strip().startswith(fence) and set(lines[j].strip()) == {fence[0]}):
            j += 1
        if j == len(lines):
            raise ValueError('%s: a code block that is not closed, at line %d' % (self.name, i + 1))
        code = '\n'.join(lines[i + 1:j])
        if language == 'math':
            out.append('<div class="math display">%s</div>' % escape(code))
        elif language == 'mermaid':
            raise ValueError('%s: nothing here draws a ```mermaid diagram: draw it as an image in docs/images/, '
                             'as docs/algorithms.md does' % self.name)
        else:
            label = ' data-lang="%s"' % language if language else ''
            out.append('<pre><code%s>%s</code></pre>' % (label, escape(code)))
        return j + 1

    def heading(self, level, source):
        name = first = slug(source)
        while name in self.used:                         # GitHub numbers a repeated heading: name, name-1, name-2
            self.used[first] += 1
            name = '%s-%d' % (first, self.used[first])
        self.used[name] = 0
        key = '%s/%s' % (self.key, name)
        self.headings.append((level, key, text_of(source).strip()))
        return '<h%d id="%s">%s</h%d>' % (level, html.escape(key), self.inline(source), level)

    def quote(self, lines):
        alert = re.match(r'^\[!(\w+)\]\s*$', lines[0]) if lines else None
        if alert and alert.group(1) in ALERTS:
            kind = alert.group(1)
            return ('<div class="alert %s"><p class="alert-title">%s</p>%s</div>'
                    % (kind.lower(), ALERTS[kind], self.blocks(lines[1:])))
        return '<blockquote>%s</blockquote>' % self.blocks(lines)

    def table(self, head, rule, rows):
        def cells(line):
            line = line.strip()
            line = line[1:] if line.startswith('|') else line
            line = line[:-1] if line.endswith('|') and not line.endswith('\\|') else line
            return [cell.strip().replace('\\|', '|') for cell in re.split(r'(?<!\\)\|', line)]
        aligns = []
        for cell in cells(rule):
            right, left = cell.endswith(':'), cell.startswith(':')
            aligns.append(' class="center"' if left and right else ' class="right"' if right else '')

        def row(line, tag):
            values = cells(line) + [''] * (len(aligns) - len(cells(line)))
            return '<tr>%s</tr>' % ''.join('<%s%s>%s</%s>' % (tag, align, self.inline(value), tag)
                                           for value, align in zip(values, aligns))
        body = ''.join(row(line, 'td') for line in rows)
        return ('<div class="table"><table><thead>%s</thead><tbody>%s</tbody></table></div>'
                % (row(head, 'th'), body))

    def list(self, lines, i, out):
        """A list from line i: its items, each with the lines indented under it, such as a table, as blocks."""
        ordered = ITEM.match(lines[i]).group(2)
        items, indent = [], 0                             # items: [text, [indented lines]]

        def next_line(j):                                 # the next line that is not blank, or ''
            while j < len(lines) and not lines[j].strip():
                j += 1
            return lines[j] if j < len(lines) else ''
        while i < len(lines):
            line, item = lines[i], ITEM.match(lines[i])
            if item and bool(item.group(2)) == bool(ordered):
                items.append([item.group(3), []])
                indent = item.start(3)
            elif line.strip() and line.startswith(' ' * indent):
                items[-1][1].append(line[indent:])
            elif not line.strip():
                after = next_line(i)
                if after.startswith(' ' * indent) and after.strip():
                    items[-1][1].append('')
                elif not (ITEM.match(after) and bool(ITEM.match(after).group(2)) == bool(ordered)):
                    break
            elif item or self.starts_block(line) or items[-1][1]:
                break
            else:
                items[-1][0] += '\n' + line.strip()          # a line that goes on with the item before
            i += 1
        start = ' start="%s"' % ordered if ordered and ordered != '1' else ''
        tag = 'ol' if ordered else 'ul'
        out.append('<%s%s>%s</%s>' % (tag, start, ''.join(
            '<li>%s%s</li>' % (self.inline(text), '\n' + self.blocks(under) if under else '') for text, under in items),
            tag))
        return i

    def raw(self, text):
        """A block of HTML, with each element checked against HTML and the addresses in it made to work here."""
        out, at = [], 0
        for tag in TAG.finditer(text):
            out.append(escape(html.unescape(text[at:tag.start()])))
            out.append(self.tag(tag.group(0)))
            at = tag.end()
        out.append(escape(html.unescape(text[at:])))
        return ''.join(out)

    def tag(self, source):
        closing, name, attributes = TAG.match(source).groups()
        name = name.lower()
        if name not in HTML:
            raise ValueError('%s: the element <%s> is not one that docs.html shows: add it to HTML in '
                             'tools/docs_html.py, with care' % (self.name, name))
        if closing:
            return '</%s>' % name
        kept = []
        for attribute, value in ATTRIBUTE.findall(attributes):
            if attribute not in HTML[name]:
                raise ValueError('%s: <%s %s> is not shown in docs.html' % (self.name, name, attribute))
            value = html.unescape(value)
            if attribute in ('src', 'srcset'):
                value = self.address(value)
            kept.append(' %s="%s"' % (attribute, html.escape(value)))
        return '<%s%s>' % (name, ''.join(kept))

    # ------------------------------------------------------------ inline

    def inline(self, source):
        """A paragraph's Markdown as HTML. Code, maths, links and tags are set aside first, then emphasis is read
        from what is left, so that **bold** can hold `code`."""
        pieces, text, at = [], [], 0
        for found in INLINE.finditer(source):
            text.append(escape(source[at:found.start()]))
            if found.group('code'):
                code = found.group('code_text').replace('\n', ' ')
                if code.startswith(' ') and code.endswith(' ') and code.strip():
                    code = code[1:-1]
                piece = '<code>%s</code>' % escape(code)
            elif found.group('math'):
                piece = '<span class="math">%s</span>' % escape(found.group('tex'))
            elif found.group('link'):
                piece = '<a href="%s">%s</a>' % (html.escape(self.address(found.group('url'))),
                                                 self.inline(found.group('link_text')))
            elif found.group('tag'):
                piece = self.tag(found.group('tag'))
            else:
                piece = escape(found.group('escaped'))
            text.append('\0%d\0' % len(pieces))
            pieces.append(piece)
            at = found.end()
        text.append(escape(source[at:]))
        marked = EMPHASIS.sub(r'<em>\1</em>', STRONG.sub(r'<strong>\1</strong>', ''.join(text)))
        return re.sub(r'\0(\d+)\0', lambda m: pieces[int(m.group(1))], marked)

    def address(self, url):
        """Where a link of the document leads from docs.html: see the start of this file."""
        if re.match(r'(?:https?|mailto):', url):
            return url
        path, _, fragment = url.partition('#')
        if not path:
            return '#%s/%s' % (self.key, fragment) if fragment else '#' + self.key
        target = os.path.normpath(os.path.join(self.folder, urllib.parse.unquote(path)))
        inside = os.path.relpath(target, self.folder).replace(os.sep, '/')
        if inside in self.keys:
            return '#%s/%s' % (self.keys[inside], fragment) if fragment else '#' + self.keys[inside]
        if inside.startswith('images/'):
            return 'docs/' + inside
        in_repository = os.path.relpath(target, os.path.dirname(self.folder)).replace(os.sep, '/')
        if in_repository.split('/')[0] == '..':          # nothing of this computer's is looked up, not even whether it is
            raise ValueError('%s: the link %s leads out of the repository' % (self.name, url))
        if self.repository is None:                      # a download: the file sits beside docs.html
            return in_repository + ('#' + fragment if fragment else '')
        kind = 'tree' if os.path.isdir(target) else 'blob'
        return '%s/%s/main/%s%s' % (self.repository, kind, in_repository, '#' + fragment if fragment else '')


# ---------------------------------------------------------------- the page

def key_of(name):
    """The id of the document in the file `name` of docs/: its name without .md, and 'overview' for README.md."""
    return 'overview' if name == 'README.md' else re.sub(r'\.md$', '', name).lower()


def documents(folder):
    """The documents of `folder`, in the order of the links in its README.md, the index, and named as there; any
    other comes after, named by its title: [(file name, id, name)]."""
    names = sorted(name for name in os.listdir(folder) if name.endswith('.md'))
    for name in names:
        if not DOCUMENT_NAME.fullmatch(name):
            raise ValueError('the name of the document %r may hold only letters a to z, digits, - and _' % name)
    found = [('README.md', key_of('README.md'), 'Overview')]
    for label, name in re.findall(r'\[([^\]]+)\]\(([\w-]+\.md)(?:#[^)]*)?\)', read_document(folder, 'README.md')):
        if name in names and name not in [listed for listed, _, _ in found]:
            found.append((name, key_of(name), label))
    for name in names:
        if name not in [listed for listed, _, _ in found]:
            title = re.search(r'^#\s+(.*)$', read_document(folder, name), re.M)
            found.append((name, key_of(name), text_of(title.group(1)) if title else name))
    return found


def read_document(folder, name):
    """The text of the file `name` of `folder`, a plain file there. A symbolic link could lead to any file of the
    computer that makes the page, and docs.html would show it: ValueError instead, as for a NUL, which marks the place
    of a piece in Document.inline()."""
    path = os.path.join(folder, name)
    if os.path.islink(path) or os.path.realpath(path) != os.path.join(os.path.realpath(folder), name):
        raise ValueError('%s is a symbolic link, or leads out of %s: docs.html is made only from plain files'
                         % (name, folder))
    with open(path, encoding='utf-8') as f:
        text = f.read()
    if '\0' in text:
        raise ValueError('%s holds a NUL character' % name)
    return text


def fill(frame, values, name):
    """`frame`, the text of the file `name`, with each {{key}} replaced by values[key], HTML. All are replaced in one
    pass, so that a {{key}} in a value stays text. An error if `values` has no such key."""
    def value_of(place):
        if place.group(1) not in values:
            raise ValueError('%s holds %s, which nothing fills in' % (name, place.group(0)))
        return values[place.group(1)]
    return re.sub(r'\{\{(\w+)\}\}', value_of, frame)


def page(folder, repository, about, app, site=None):
    """docs.html: every document of `folder`, with a list of them beside, in the frame of docs-page.html.
    `repository`: the address on GitHub that links out of `folder` go to; None in a download, where those files sit
    beside docs.html. `about`: what CITATION.cff says, from citation(). `app`: where LeanBrowse's page is, from
    docs.html: '' in a download, 'demo/' on the website. `site`: on the website, its front page (site.html, filled
    in), whose bar at the top and foot then take the place of the plain bar."""
    found = documents(folder)
    keys = {name: key for name, key, _ in found}
    articles, entries = [], []
    for name, key, label in found:
        document = Document(folder, name, key, keys, repository)
        articles.append('<article class="doc" id="%s" data-title="%s">\n%s\n</article>'
                        % (key, html.escape(label), document.html()))
        parts = ''.join('<li><a href="#%s">%s</a></li>' % (html.escape(heading), escape(text))
                        for level, heading, text in document.headings if level == 2)
        entries.append('<li data-doc="%s"><a href="#%s">%s</a>%s</li>'
                       % (key, key, escape(label), '<ul>%s</ul>' % parts if parts else ''))
    main = ('<main class="docs">\n<nav class="doc-list" aria-label="Documents"><ul>%s</ul></nav>\n'
            '<div class="doc-body">\n%s\n</div>\n</main>' % (''.join(entries), '\n'.join(articles)))

    values = {'app': app, 'title': about['title'], 'version': about['version'],
              'repository': about['repository-code'], 'url': about['url']}
    frame = fill(read_document(ROOT, TEMPLATE), {key: html.escape(value) for key, value in values.items()}, TEMPLATE)
    if site is not None:
        frame = with_website(frame, site)
    return replace_once(frame, re.compile(r'<main></main>'), lambda _: main)


def with_website(frame, site):
    """The frame of docs.html with the bar at the top and the foot of the website's front page, `site`; the links of
    the bar to the front page's sections lead there, Documentation is marked as the page shown, and the search box of
    the frame's own bar goes into the website's, before its links."""
    head = only(site, re.compile(r'<header class="site-head">.*?</header>', re.S))
    foot = only(site, re.compile(r'<footer class="site-foot">.*?</footer>', re.S))
    search = only(frame, re.compile(r'<div class="doc-search".*?</div>', re.S))
    head = re.sub(r'href="#', 'href="index.html#', head)               # the site's sections, from this page
    head = replace_once(head, re.compile(r'<a href="docs\.html"'), '<a href="docs.html" aria-current="page"')
    head = replace_once(head, re.compile(r'(?=<nav class="site-nav")'), lambda _: search + '\n    ')
    frame = replace_once(frame, re.compile(r'<header class="site-head">.*?</header>', re.S), lambda _: head)
    return replace_once(frame, re.compile(r'(?<=</main>)'), lambda _: '\n\n' + foot)


def only(text, pattern):
    """The one match of `pattern` in `text`; an error if there is none, or more than one."""
    found = [match.group(0) for match in pattern.finditer(text)]
    if len(found) != 1:
        raise ValueError('docs.html: expected one %s, found %d' % (pattern.pattern, len(found)))
    return found[0]


def replace_once(text, pattern, new):
    """`text` with the one match of `pattern` replaced by `new`, a text or a function of the match; an error if
    there is none, or more than one."""
    only(text, pattern)
    return pattern.sub(new if callable(new) else lambda _: new, text)


def point_to_docs(app, address):
    """In the copy of LeanBrowse in the folder `app`, point the page's links to docs/*.md at docs.html, which is at
    `address` from the page: '../docs.html' on the website, 'docs.html' in a download. A browser would show the
    Markdown as text. The page in LeanBrowse's own folder keeps its links, which GitHub shows. Returns the addresses
    written, such as docs.html#user-guide/arrows, so that a caller can check that docs.html has each."""
    written = []

    def to_docs(link):
        _, _, name, heading = link.groups()
        written.append('%s#%s%s' % (address, key_of(name), '/' + heading if heading else ''))
        return link.group(1) + written[-1]
    scripts = sorted(os.path.relpath(os.path.join(parent, name), app)
                     for parent, _, names in os.walk(os.path.join(app, 'js')) for name in names if name.endswith('.js'))
    for name in ['index.html'] + scripts:
        text = read_document(app, name)
        changed = DOC_LINK.sub(to_docs, text)
        if changed != text:
            with open(os.path.join(app, name), 'w', encoding='utf-8', newline='\n') as f:
                f.write(changed)
    if not written:
        raise ValueError('the page no longer links to docs/*.md: correct DOC_LINK in tools/docs_html.py')
    return written


def citation():
    """What CITATION.cff says of LeanBrowse: its title, version, abstract, license, repository-code, url (its
    website), and in 'authors' their names. Each key it uses must be on a line of its own, plain or in double quotes,
    so no YAML reader is needed."""
    fields, authors, section = {}, [], None
    for line in read_document(ROOT, 'CITATION.cff').splitlines():
        found = re.match(r'^(\s*(-\s+)?)([\w-]+):\s*(.*?)\s*$', line)
        if not found:
            continue
        start, item, key, value = found.groups()
        if value.startswith('"'):
            value = json.loads(value)                    # a double-quoted text, which YAML writes as JSON does
        if not start:
            section, fields[key] = key, value
        elif section == 'authors':
            if item:
                authors.append({})
            authors[-1][key] = value
    fields['authors'] = ', '.join(' '.join(filter(None, [person.get('given-names'), person.get('family-names')]))
                                  or person.get('name', '') for person in authors)
    missing = [key for key in ('title', 'version', 'abstract', 'license', 'repository-code', 'url', 'authors')
               if not fields.get(key)]
    if missing:
        raise ValueError('CITATION.cff does not say %s' % ', '.join(missing))
    # both become links, and the first is where the pages say that LeanBrowse is downloaded from
    for key, address in [('repository-code', r'https://github\.com/[\w.-]+/[\w.-]+'), ('url', r'https://[^\s"\'<>]+')]:
        if not re.fullmatch(address, fields[key], re.ASCII):
            raise ValueError('CITATION.cff: %s is not an address of the form expected: %r' % (key, fields[key]))
    return fields
