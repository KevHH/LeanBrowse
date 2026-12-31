/* LeanBrowse tests: chapters, sections, numbers and prose (js/parser.js; js/parser/latex.js and outline.js;
 * js/config.js; js/graph.js). The helpers are in tools/tests.js. */
'use strict';

test('content.tex gives the outline, numbering and module placement', () => {
  const files = [
    lean('blueprint/src/web.tex', '\\newtheorem{theorem}{Theorem}[chapter]\n\\title{My project}\\author{Me}\\github{https://example.org/r}'),
    lean('blueprint/src/content.tex', `% comment
\\chapter{One}\\label{chap:one}
Intro prose with 50\\% of $x$.

\\section{First}
\\inputleanmodule{Lib.«01_A»}
\\section{Second}
\\inputleanmodule{Lib.B}
\\inputleanmodule{Lib.C}
\\chapter{Two}
\\section{Empty}
Only words.
`),
    lean('Lib/01_A.lean', '@[blueprint (statement := /-- s -/)]\ndef a : Nat := 1\n@[blueprint (statement := /-- s -/)]\ndef a2 : Nat := 1\n'),
    lean('Lib/B.lean', '/-! # Module B title\n-/\n@[blueprint (statement := /-- s -/)]\ndef b : Nat := 1\n'),
    lean('Lib/C.lean', '@[blueprint (statement := /-- s -/)]\ndef c : Nat := 1\n'),
    lean('Lib/Stray.lean', '@[blueprint (statement := /-- s -/)]\ndef stray : Nat := 1\n'),
  ];
  const p = P.parseProject(files);
  assert.equal(p.meta.title, 'My project');
  const [one, two, unplaced] = p.tree.children;
  assert.equal(one.title, 'One'); assert.equal(one.label, 'chap:one'); assert.equal(one.number, '1');
  assert.equal(one.body[0].tex, 'Intro prose with 50\\% of $x$.');
  const [first, second] = one.children;
  assert.equal(first.number, '1.1'); assert.equal(first.module, 'Lib.01_A'); assert.equal(first.nodes.length, 2);
  assert.deepEqual(second.children.map(c => c.title), ['Module B title', 'C']);
  assert.deepEqual(p.nodes.map(n => n.number), ['1.1', '1.2', '1.3', '1.4', '3.1']);
  assert.equal(two.title, 'Two'); assert.equal(two.children[0].nodes.length, 0);
  assert.equal(unplaced.title, 'Not placed in the blueprint');
});

test('\\inputleannode places one result where it stands, by its label or by its Lean name', () => {
  const tagged = (label, name) => '@[blueprint' + (label ? ' "' + label + '"' : '') + ' (statement := /-- ' + name + ' -/)]\ntheorem ' + name + ' : True := trivial\n';
  const p = P.parseProject([
    lean('M/A.lean', tagged('lem:one', 'one') + tagged(null, 'two') + tagged('lem:three', 'three') + tagged('lem:four', 'four')),
    lean('M/B.lean', tagged('lem:five', 'five') + tagged('lem:six', 'six')),
    lean('blueprint/src/content.tex', String.raw`\chapter{Ch}
First words.
\inputleannode{lem:three}
Between the two.
\inputleannode{two}
\inputleannode{lem:nowhere}
\inputleannode{lem:five}
\section{Rest}
\paragraph{A \emph{small} heading.}
\inputleanmodule{M.A}
`)]);
  const ch = p.tree.children[0], sec = ch.children[0], id = i => p.nodes[i].id;
  assert.equal(p.stats.mode, 'leanarchitect');
  assert.deepEqual(ch.nodes.map(id), ['lem:three', 'two', 'lem:five']);
  assert.deepEqual(ch.body.map(b => b.type), ['prose', 'nodes', 'prose', 'nodes', 'group'], 'results keep their place between paragraphs');
  assert.deepEqual(sec.body[0], { type: 'heading', tex: String.raw`A \emph{small} heading.` }, '\\paragraph is a heading within the text');
  assert.deepEqual(sec.nodes.map(id), ['lem:one', 'lem:four'], 'a module brings in only the results not placed yet');
  assert.deepEqual(Object.fromEntries(p.nodes.map(n => [n.id, n.number])), { 'lem:one': '1.4', 'two': '1.2', 'lem:three': '1.1', 'lem:four': '1.5', 'lem:five': '1.3', 'lem:six': '2.1' });
  const g = G.build(p), order = p.nodes.map((n, i) => i).sort((a, b) => g.rank[a] - g.rank[b]).map(id);
  assert.deepEqual(order.slice(0, 5), ['lem:three', 'two', 'lem:five', 'lem:one', 'lem:four'], 'reading order is document order');
  const rest = p.tree.children.find(c => c.title === 'Not placed in the blueprint');
  const all = g => g.nodes.concat(...g.children.map(all));
  assert.deepEqual(rest && all(rest).map(id), ['lem:six'], 'what no command places is listed apart');
});

test('\\input and \\include are followed from the folder LaTeX runs in; missing files, such as a generated one in .lake, are skipped', () => {
  const p = P.parseProject([
    lean('M/A.lean', '@[blueprint "lem:one" (statement := /-- one -/)]\ntheorem one : True := trivial\n' +
      '@[blueprint "lem:two" (statement := /-- two -/)]\ntheorem two : True := trivial\n'),
    lean('blueprint/src/web.tex', String.raw`\title{T}\begin{document}\input{content}\end{document}`),
    lean('blueprint/src/content.tex', String.raw`\input{../../.lake/build/blueprint/library/M}
\input{chapters/one}
\include{chapters/two}
\include{missing}
`),
    lean('blueprint/src/chapters/one.tex', String.raw`\chapter{One}
\inputleannode{lem:one}
`),
    lean('blueprint/src/chapters/two.tex', String.raw`\chapter{Two}
\inputleannode{lem:two}
`)]);
  assert.deepEqual(p.tree.children.map(c => c.title), ['One', 'Two']);
  assert.deepEqual(p.nodes.map(n => n.number), ['1.1', '2.1']);
});

test('\\input reaches only the blueprint’s .tex files: no Lean file, and nothing in .lake', () => {
  const compiled = '.lake/build/blueprint/module/A.artifacts/a.tex';
  const p = P.parseProject([
    lean('A.lean', '-- \\chapter{From Lean}\n@[blueprint] theorem a : True := trivial\n'),
    lean(compiled, '\\begin{theorem}\n\\label{a}\n\\leanok\n\\chapter{Compiled}\n\\end{theorem}\n'),
    lean('blueprint/src/part.one.tex', '\\chapter{Part}\n\\inputleanmodule{A}\n'),
    lean('blueprint/src/content.tex', ['../../A.lean', '../../' + compiled, 'part.one'].map(name => `\\input{${name}}\n`).join('')),
  ]);
  assert.deepEqual(p.tree.children.map(child => child.title), ['Part']);
});

test('with no content file, the outline is found by following the \\input lines of web.tex', () => {
  const p = P.parseProject([
    lean('M/A.lean', '@[blueprint "lem:one" (statement := /-- one -/)]\ntheorem one : True := trivial\n'),
    lean('blueprint/src/web.tex', String.raw`\documentclass{report}
\input{blueprint}
\end{document}
`),
    lean('blueprint/src/blueprint.tex', String.raw`\title{Found}
\newtheorem{theorem}{Theorem}[section]
\begin{document}
\maketitle
\chapter{Only}
Some prose.
\inputleanmodule{M.A}
`)]);
  assert.equal(p.stats.mode, 'leanarchitect');
  assert.equal(p.meta.title, 'Found');
  assert.equal(p.meta.numberWithin, 'section');
  assert.deepEqual(p.tree.children.map(c => c.title), ['Only']);
  assert.deepEqual(p.tree.body.filter(b => b.type === 'prose'), [], 'layout commands such as \\maketitle are not prose');
  const want = C.reader(C.DEFAULTS).want;
  assert.deepEqual(['blueprint/src/blueprint.tex', 'blueprint/src/macros/common.tex', 'blueprint/src/blueprint.sty', 'docs/notes.tex', 'web.tex'].map(want), [true, true, false, false, false], 'the reader keeps the .tex files beside web.tex and content.tex and in folders below them, and no others');
});

test('blueprint_comment prose stands among a module’s results in source order', () => {
  const p = P.parseProject([
    lean('M/A.lean', `@[blueprint "one" (statement := /-- one -/)]
theorem one : True := trivial
blueprint_comment /--
Between the first and the second.
-/
@[blueprint "two" (statement := /-- two -/)]
theorem two : True := trivial
@[blueprint "three" (statement := /-- three -/)]
theorem three : True := trivial
blueprint_comment /-- At the end. -/
`),
    lean('blueprint/src/content.tex', String.raw`\chapter{Ch}
\inputleanmodule{M.A}
`)]);
  const ch = p.tree.children[0];
  assert.deepEqual(ch.body.map(b => b.type === 'prose' ? b.tex : b.list.map(i => p.nodes[i].id).join(' ')), ['one', 'Between the first and the second.', 'two three', 'At the end.']);
  assert.ok(!p.nodes[0].code.includes('blueprint_comment'), 'the comment is not part of the result above it');
  assert.deepEqual(names(p), ['one', 'two', 'three']);
});

test('where a module has blueprint_comment prose, its group lists the results in the order of the text', () => {
  const p = P.parseProject([
    lean('Defs.lean', 'theorem x : True := trivial\n'),
    lean('M.lean', 'import Defs\nblueprint_comment /-- Prose. -/\n@[blueprint]\ntheorem y : True := trivial\nattribute [blueprint] x\n'),
    lean('blueprint/src/content.tex', '\\chapter{Ch}\n\\inputleanmodule{M}\n'),
  ]);
  assert.deepEqual(names(p), ['x', 'y']);
  assert.deepEqual(p.tree.children[0].nodes.map(i => p.nodes[i].id), ['y', 'x']);
});

test('a result tagged by an attribute command stands where the command is, with and without blueprint_comment prose', () => {
  const tagged = name => `@[blueprint] theorem ${name} : True := trivial\n`, plain = name => `theorem ${name} : True := trivial\n`;
  const order = (prose, hint) => {
    const p = P.parseProject([lean('Defs.lean', plain('x')),
      lean('M.lean', 'import Defs\n' + prose + plain('own') + hint + tagged('y') + 'attribute [blueprint] own\nattribute [blueprint] x\n' + tagged('z')),
      lean('blueprint/src/content.tex', '\\chapter{Ch}\n\\inputleanmodule{M}\n')]);
    const { rank } = G.build(p);
    return ['x', 'own', 'y', 'z'].map(id => [names(p).indexOf(id)]).map(([i]) => p.nodes[i].number + ' ' + rank[i]).join(', ');
  };
  for (const prose of ['', 'blueprint_comment /-- Prose. -/\n']) {
    for (const hint of ['', '-- leanbrowse: cluster = C\n']) assert.equal(order(prose, hint), '1.3 2, 1.2 1, 1.1 0, 1.4 3', prose + hint);
  }
});

test('security: only a web address is kept as the repository link', () => {
  const web = g => P.parseProject([lean('A.lean', '@[blueprint "a" (statement := /-- s -/)]\ntheorem a : True := trivial\n'), lean('blueprint/src/web.tex', '\\title{T}\\github{' + g + '}')]).meta.github;
  assert.equal(web('https://github.com/me/repo'), 'https://github.com/me/repo');
  for (const bad of ['javascript:alert(1)//', 'data:text/html,x', 'https://x" onmouseover="alert(1)', '//evil.example/x']) assert.equal(web(bad), null, bad);
});

test('numbers: results restart in every outermost heading, and as deep as \\newtheorem says; outside any heading they just count', () => {
  const tagged = name => `@[blueprint]\ntheorem ${name} : True := trivial\n`;
  const numbers = (content, within) => P.parseProject([
    lean('A.lean', tagged('a1') + tagged('a2')), lean('B.lean', tagged('b1') + tagged('b2')),
    lean('blueprint/src/web.tex', String.raw`\newtheorem{theorem}{Theorem}[${within}]`), lean('blueprint/src/content.tex', content),
  ]).nodes.map(n => n.number).join(' ');
  const modules = (first, second) => `${first}\n\\inputleanmodule{A}\n${second}\n\\inputleanmodule{B}\n`;
  assert.equal(numbers(modules('', ''), 'chapter'), '1 2 3 4');
  assert.equal(numbers(modules(String.raw`\section{S}`, String.raw`\section{T}`), 'chapter'), '1.1 1.2 2.1 2.2', 'sections without chapters');
  const deep = modules(String.raw`\chapter{C}\section{S}\subsection{X}`, String.raw`\subsection{Y}`);
  assert.equal(numbers(deep, 'chapter'), '1.1 1.2 1.3 1.4');
  assert.equal(numbers(deep, 'subsection'), '1.1.1.1 1.1.1.2 1.1.2.1 1.1.2.2');
  assert.deepEqual(P.parseProject([lean('A.lean', tagged('a'))]).nodes.map(n => n.number), ['1'], 'a single file without an outline');
});

test('numbers: \\newtheorem{theorem}{Theorem} without a level counts straight through, as LaTeX does; without ' +
  'that line, each chapter starts again', () => {
  const tagged = name => `@[blueprint]\ntheorem ${name} : True := trivial\n`;
  const read = web => P.parseProject([
    lean('A.lean', tagged('a1') + tagged('a2')), lean('B.lean', tagged('b1') + tagged('b2')), lean('blueprint/src/web.tex', web),
    lean('blueprint/src/content.tex', '\\chapter{C}\n\\section{S}\n\\inputleanmodule{A}\n\\chapter{D}\n\\inputleanmodule{B}\n'),
  ]);
  const numbers = p => p.nodes.map(n => n.number).join(' ');
  const straight = read('\\newtheorem{theorem}{Theorem}\n\\newtheorem{lemma}[theorem]{Lemma}\n');
  assert.equal(straight.meta.numberWithin, null);
  assert.equal(numbers(straight), '1 2 3 4', 'not even the outermost headings start again');
  assert.deepEqual(straight.tree.children.map(c => c.number), ['1', '2'], 'the headings keep their numbers');
  const without = read('\\title{No theorem environment}\n');
  assert.equal(without.meta.numberWithin, 'chapter');
  assert.equal(numbers(without), '1.1 1.2 2.1 2.2');
  assert.equal(read('\\newtheorem{theorem}{Theorem} [chapter]\n').meta.numberWithin, 'chapter', 'a space before the level');
});

test('security: LaTeX files that input themselves or each other many times over are cut short', () => {
  const tagged = lean('A.lean', '@[blueprint]\ntheorem a : True := trivial\n');
  const read = files => P.parseProject([tagged, ...Object.entries(files).map(([name, text]) => lean('blueprint/src/' + name + '.tex', text))]);
  const self = read({ content: '\\chapter{A}' + '\\input{content}'.repeat(9) + '\\inputleanmodule{A}' });
  assert.deepEqual(self.tree.children.map(c => c.title), ['A']);
  const many = { content: '\\chapter{B}\\input{f0}' };
  for (let k = 0; k < 9; k++) many['f' + k] = ('\\input{f' + (k + 1) + '}').repeat(9);
  many.f9 = 'x'.repeat(100);
  const started = performance.now();
  assert.equal(read(many).tree.children[0].title, 'B');
  assert.ok(performance.now() - started < 3000, 'in seconds, not hours');
});

test('\\chapter[short]{long} is a heading', () => {
  const p = P.parseProject([lean('A.lean', '@[blueprint]\ntheorem a : True := trivial\n'), lean('blueprint/src/content.tex', String.raw`\chapter[Short]{Long}\section*[S]{Starred}
\inputleanmodule{A}`)]);
  assert.deepEqual([p.tree.children[0].title, p.tree.children[0].children[0].title, p.nodes[0].number], ['Long', 'Starred', '1.1']);
});

test('statements written in LaTeX only are counted, as the blueprint’s own page counts the results of its graph', () => {
  const content = lean('blueprint/src/content.tex', String.raw`\chapter{One}
\begin{theorem}\label{thm:a} Only in \LaTeX. \end{theorem}
\begin{proof} By hand. \end{proof}
\begin{lemma} One. \end{lemma}
% \begin{lemma} commented out \end{lemma}
\begin{remark} Not in the graph. \end{remark}
\begin{sublemma} Only if the blueprint package says so. \end{sublemma}
\inputleannode{a}
`);
  const code = lean('A.lean', '@[blueprint "a" (statement := /-- a -/)]\ntheorem a : True := trivial\n');
  const web = options => lean('blueprint/src/web.tex', `\\usepackage[${options}]{blueprint}\n\\input{content}`);
  assert.equal(P.parseProject([code, content, web('showmore, dep_graph')]).stats.latexOnly, 2);
  const withSublemmas = web('dep_graph, thms=definition+lemma+proposition+theorem+corollary+sublemma');
  assert.equal(P.parseProject([code, content, withSublemmas]).stats.latexOnly, 3);
  assert.equal(P.parseProject([code]).stats.latexOnly, 0, 'without a blueprint');
});

test('security: an input file that would pass the 5 million characters of inputs is not read at all', () => {
  const tagged = lean('A.lean', '@[blueprint]\ntheorem a : True := trivial\n');
  const titles = files => P.parseProject([tagged, ...Object.entries(files).map(([name, text]) => lean('blueprint/src/' + name + '.tex', text))])
    .tree.children.map(c => c.title);
  // a file that makes a chapter, `length` characters long as JavaScript counts them (𝔼 is two)
  const chapter = (title, length) => {
    const start = '\\chapter{' + title + '}Words.\\newcommand{\\made}{x}';
    return start + '%'.repeat(length - start.length);
  };
  const content = inputs => '\\chapter{A}\\inputleanmodule{A}' + inputs.map(name => '\\input{' + name + '}').join('');
  assert.deepEqual(titles({ content: content(['one']), one: chapter('One', 5e6) }), ['A', 'One'], 'an input that fits exactly is read');
  assert.deepEqual(titles({ content: content(['one']), one: chapter('One', 5e6 + 1) }), ['A'], 'one character more is not read at all');
  assert.deepEqual(titles({ content: content(['one']), one: chapter('𝔼', 5e6 + 1) }), ['A'], '𝔼 counts as two characters, as in cache.py');
  const web = lean('blueprint/src/web.tex', '\\input{one}');
  assert.deepEqual(P.parseProject([tagged, web, lean('blueprint/src/one.tex', chapter('One', 5e6 + 1))]).meta.macros, {}, 'nor are its macros');
  assert.deepEqual(titles({ content: content(['one', 'two', 'three']), one: chapter('One', 3e6), two: chapter('Two', 3e6),
    three: chapter('Three', 2e6) }), ['A', 'One', 'Three'], 'one input left out does not stop a later one that still fits');
});
