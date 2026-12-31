/* LeanBrowse tests: project text as HTML (js/text.js, js/glossary.js), and the project's macros (readMacros in
 * js/parser/latex.js, and through js/parser.js). The helpers are in tools/tests.js. */
'use strict';

test('\\url and \\href in blueprint prose become links; an address may hold $\\sim$ or \\_', () => {
  const html = window.LBText.tex(String.raw`See \url{https://www.cl.cam.ac.uk/$\sim$jrh13/papers/mikefest.html}, \href{https://example.org/a\_b}{the \emph{paper}} and \url{javascript:alert(1)}.`);
  const box = document.createElement('div'); box.innerHTML = html;
  assert.deepEqual([...box.querySelectorAll('a')].map(a => [a.getAttribute('href'), a.innerHTML]),
    [['https://www.cl.cam.ac.uk/~jrh13/papers/mikefest.html', 'https://www.cl.cam.ac.uk/~jrh13/papers/mikefest.html'], ['https://example.org/a_b', 'the <em>paper</em>']]);
  assert.ok(box.textContent.includes('\\url{javascript:alert(1)}'), 'an address that is not a web or mail address is not made a link');
});

test('a % in the address of a link is no comment; one after the \\\\ of a line break is', () => {
  const statement = String.raw`See \href{https://a.org/Foo%27s_lemma}{this} and \url{https://a.org/b%20c}, 5\% of it.% not this
Next \\% nor this
line.`;
  const [node] = P.parseProject([lean('A.lean', `@[blueprint (statement := /-- ${statement} -/)]\ntheorem a : True := trivial\n`)]).nodes;
  assert.equal(node.statement, String.raw`See \href{https://a.org/Foo%27s_lemma}{this} and \url{https://a.org/b%20c}, 5\% of it.
Next \\
line.`);
  assert.match(window.LBText.tex(node.statement), /href="https:\/\/a\.org\/Foo%27s_lemma"/);
});

test('security: a name or a title has maths, but no link: it stands in a box, a chip, a search item or a link', () => {
  const box = document.createElement('div');
  box.innerHTML = window.LBText.texTitle(String.raw`\href{https://x.org/phish}{Click \emph{here}} \url{https://x.org/u} \ref{a} $x^2$`);
  assert.equal(box.querySelectorAll('a').length, 0);
  assert.ok(box.querySelector('.katex') && box.querySelector('em'), 'maths and emphasis stay');
  assert.match(box.textContent, /^Click here https:\/\/x\.org\/u\sa /);
});

test('security: a name or a title is one line: a list in it makes no list, whose items the search would take for its own', () => {
  const html = window.LBText.texTitle(String.raw`Main \begin{itemize}\item one\item two\end{itemize}\begin{enumerate}\item three\end{enumerate} \\ end \href{https://x.org}{\begin{itemize}\item four\end{itemize}}`);
  assert.equal(html.replace(/\s+/g, ' '), 'Main one two three end four ');
});

test('a space may stand before a brace of \\href and \\url, as TeX allows', () => {
  assert.equal(window.LBText.tex('\\href {https://x.org/a} {b} \\url {https://y.org}'), window.LBText.tex('\\href{https://x.org/a}{b} \\url{https://y.org}'));
});

test('security: the text of a \\href holds no link of its own, which would lead elsewhere than the link around it', () => {
  const html = window.LBText.tex(String.raw`\href{https://a.org}{See \href{https://b.org}{here} and \ref{x}}`, () => '<a class="ref">x</a>');
  assert.equal(html.replace(/\s/g, ' '), '<a href="https://a.org" target="_blank" rel="noopener">See here and x</a>');
});

test('security: a formula asks for no box larger than 10 em, so a short one cannot cover the page', () => {
  const html = window.LBText.tex(String.raw`$\rule{500em}{500em}$ $\hspace{500em}$ $\raisebox{500em}{x}$`);
  // without the MathML for screen readers, which is not drawn
  const sizes = [...html.replace(/<math[\s\S]*?<\/math>/g, '').matchAll(/(\d+(?:\.\d+)?)em/g)].map(size => +size[1]);
  assert.ok(html.includes('class="katex"') && Math.max(...sizes) < 20, 'the largest size is ' + Math.max(...sizes) + ' em');
});

test('security: a formula that would reach far out of its line by a negative size is shown as its source', () => {
  const drawn = source => window.LBText.tex('$' + source + '$').includes('class="katex"');
  for (const source of ['\\raisebox{-900em}{x}', '\\kern-500em x', '\\begin{matrix}a&b\\\\[-900em]c&d\\end{matrix}',
    '\\kern-1em'.repeat(30) + ' x', '\\!'.repeat(200) + ' x',
    '\\kern-1' + '0'.repeat(21) + 'em x']) 
    assert.equal(window.LBText.tex('$' + source + '$'), '<code>' + window.LBText.esc(source) + '</code>');
  for (const source of ['\\sum_{i=1}^n \\frac{a}{b}', '\\huge x', '\\sqrt{\\tfrac{a}{b}}',
    '\\kern-1em x', '\\kern-0.8em'.repeat(25) + ' x', '\\!'.repeat(20) + 'x', 'W_{i}+'.repeat(300) + 'x', 'V_i^2+'.repeat(300) + 'x',
    '\\begin{matrix}' + 'a\\\\'.repeat(100) + '\\end{matrix}']) assert.ok(drawn(source), source);
});

test('security: esc() is safe in text and in attributes in either kind of quotes; prose keeps its LaTeX quotes and accents', () => {
  assert.equal(window.LBText.esc(`<a href="x" title='y'>&`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;');
  const box = document.createElement('div');
  box.innerHTML = window.LBText.tex(String.raw`M\"obius, caf\'e, ` + "``quoted'' and it's " + HOSTILE);
  assert.equal(box.textContent, 'Möbius, café, “quoted” and it\'s ' + HOSTILE);
  assert.equal(box.querySelectorAll('*').length, 0, 'markup in prose stays text');
});

test('accents: \\c, \\v and \\H are letters, so only a space or a brace makes them accents; \\cite and \\vspace are not', () => {
  const box = document.createElement('div');
  box.innerHTML = window.LBText.tex(String.raw`K\"opf, \'{E}cole, Fran\c{c}ois, Ga\v s, Erd\H{o}s, \cite{Foo} \Huge \vspace{1em} \centering \cdots`);
  assert.equal(box.textContent, String.raw`Köpf, École, François, Gaš, Erdős, [Foo] \Huge \vspace{1em} \centering \cdots`);
});

test('names that every JavaScript object has, such as toString, have no explanation', () => {
  assert.equal(window.LBText.lean('toString valueOf __proto__'), 'toString valueOf __proto__');
});

test('Lean code: marked names link to results or library pages, also as part of a dotted name; of two that overlap, the first counts', () => {
  const box = document.createElement('div');
  const odd = '«' + HOSTILE + '»';
  const source = 'theorem t : s.pos ∧ ℝ = Foo.le_refl ∧ ' + odd;
  const at = word => source.indexOf(word);
  box.innerHTML = window.LBText.lean(source, [at('pos'), 3, 7, at('Foo'), 11, 9, at(odd), odd.length, 8],
    [at('ℝ'), 1, 0, at('le_refl'), 7, 1]);
  assert.deepEqual([...box.querySelectorAll('a')].map(a => [a.className, a.textContent, a.dataset.n || a.dataset.x]),
    [['ld', 'pos', '7'], ['lx', 'ℝ', '0'], ['ld', 'Foo.le_refl', '9'], ['ld', odd, '8']]);
  assert.equal(box.textContent, source);
  assert.equal(box.querySelectorAll('i, img').length, 0, 'security: a name in guillemets stays text');
});

test('security: a link, a reference or a mark inside a formula cannot become an attribute', () => {
  const pieces = [String.raw`\href{https://x data-pwn=1 style=position:fixed;inset:0; }{y}`, String.raw`\url{https://x data-pwn=1 }`, String.raw`\ref{x data-pwn=1 }`,
    '\u00010\u0002', '\u00030\u0004', '<i data-pwn=1>', '" data-pwn=1 x="'];
  const ref = label => '<a class="ref" data-n="1">' + window.LBText.esc(label) + '</a>';
  const wrappings = ['$}§$', '$$}§$$', '$§', '\\[}§\\]', '\\(}§\\)', '\\begin{align}}§\\end{align}', '\\href{https://y}{§}', '\\href{https://y §}{z}', '\\emph{§}', '\\ref{§}', '\\url{§}'];
  const box = document.createElement('div');
  for (const outer of wrappings) for (const inner of wrappings) for (const piece of pieces) for (const other of pieces) {
    const source = other + ' ' + outer.replace('§', () => inner.replace('§', () => piece));
    box.innerHTML = window.LBText.tex(source, ref);
    const odd = [...box.querySelectorAll('*')].find(element => element.hasAttribute('data-pwn') || element.localName === 'i' && !element.className ||
      [...element.attributes].some(({ name }) => !/^(class|style|title|href|target|rel|data-n|aria-hidden|xmlns|encoding|width|height|viewbox|preserveaspectratio|d|mathvariant|mathcolor|stretchy|display|fence|separator|lspace|rspace|accent|columnalign|columnspacing|rowspacing|scriptlevel|displaystyle|linethickness)$/i.test(name)));
    if (odd) assert.equal(odd.outerHTML.slice(0, 200), '', source);
  }
});

test('security: thousands of unfinished formulas and links are read in seconds, not hours', () => {
  for (const piece of ['\\[', '\\(', '$$ ', '\\begin{align}', '\\href{', '\\ref{', '$a ', '\\emph{']) {
    const started = performance.now();
    window.LBText.tex(piece.repeat(50000));
    assert.ok(performance.now() - started < 2000, piece + ' took ' + Math.round(performance.now() - started) + ' ms');
  }
});

test('a section sign may stand right before a number', () => {
  assert.equal(window.LBText.tex(String.raw`see \S3.2 and \S 4, not \Sigma`), String.raw`see §3.2 and § 4, not \Sigma`);
});

test('\\cite, \\texorpdfstring and \\label in prose', () => {
  const ref = label => '<a class="ref">' + window.LBText.esc(label) + '</a>';
  assert.equal(window.LBText.tex(String.raw`As in \cite{RV}, \cite[Thm~2.1]{RV, Lurie} and~\citep{X}.`, ref),
    'As in [RV], [RV, Lurie, Thm\u00a02.1] and\u00a0[X].');
  assert.equal(window.LBText.tex(String.raw`\texorpdfstring{\emph{all}}{all} cat\-e\-go\-ries\label{x}`),
    '<em>all</em> categories', 'the second part is for the PDF’s bookmarks; \\- and \\label print nothing');
  assert.equal(window.LBText.tex(String.raw`line\\-1, line\\\-2 and a\\\%`), 'line<br>-1, line<br>2 and a<br>%',
    'a line break first: its second backslash starts no command');
  const html = window.LBText.tex(String.raw`\texorpdfstring{$\infty$}{infinity} $x \label{eq}$`);
  assert.ok(!html.includes('infinity') && html.includes('∞') && !html.includes('label'), html);
});

test('verbatim, tikz-cd, eqnarray, \\footnote, \\qed, \\textsc, center and figure', () => {
  const T = window.LBText, box = document.createElement('div');
  assert.equal(T.tex(String.raw`for $s$. \begin{verbatim} This is IK (1.27), $x$ \end{verbatim}`),
    T.tex('for $s$.') + ' <code>This is IK (1.27), $x$</code>', 'verbatim text is shown as it is: no maths in it');
  box.innerHTML = T.tex('\\begin{verbatim}' + HOSTILE + '\\end{verbatim}');
  assert.equal(box.querySelectorAll('*').length, 1, 'security: markup in verbatim text stays text');
  assert.equal(box.textContent, HOSTILE);
  const diagram = String.raw`\begin{tikzcd} A \arrow[r, "$f$"] & B \end{tikzcd}`;
  assert.equal(T.tex(String.raw`maps \begin{center} ` + diagram + String.raw` \end{center}` +
    String.raw` and \begin{figure}[h]\begin{tikzcd}C\end{tikzcd}\end{figure}`),
  'maps  <em>(a diagram, not drawn here)</em>  and <em>(a diagram, not drawn here)</em>',
  'KaTeX draws no diagrams: a note stands in their place, and center and figure print nothing');
  assert.equal(T.tex(String.raw`categories,\footnote{That is, \emph{enriched}.} and (4). \qed \textsc{q.e.d.}`),
    'categories, (That is, <em>enriched</em>.) and (4). ∎ q.e.d.');
  box.innerHTML = T.tex(String.raw`\begin{eqnarray*} a & = & b \\ & > & c \end{eqnarray*}`);
  assert.ok(box.querySelector('.katex-display') && !box.querySelector('.katex-error'), 'eqnarray is typeset');
});

test('the project’s macros: \\newcommand, \\renewcommand, \\providecommand, \\def, \\let, \\DeclareMathOperator', () => {
  const macros = P.readMacros(String.raw`\newcommand{\R}{\mathbb{R}}
\newcommand\ec[1]{{\mathcal{#1}}}  \newcommand*{\pair}[2]{(#1, #2)}
\providecommand{\F}{}\renewcommand{\F}{\mathbb{F}} \providecommand{\R}{ignored}
\def\norm#1{\lVert #1\rVert} \let\eps=\varepsilon \let\phi\varphi
\DeclareMathOperator{\Hom}{Hom} \DeclareMathOperator*{\colim}{colim}
\newcommand{\opt}[2][x]{#1 #2} \def\delimited#1.{#1}
\newcommand{\hide}[1]{} \def\second#1#2{#2}`);
  assert.deepEqual(macros, {
    '\\R': '\\mathbb{R}', '\\ec': '{\\mathcal{#1}}', '\\pair': '(#1, #2)', '\\F': '\\mathbb{F}',
    '\\norm': '\\lVert #1\\rVert', '\\eps': '\\varepsilon', '\\phi': '\\varphi',
    '\\Hom': '\\operatorname{Hom}', '\\colim': '\\operatorname*{colim}',
    '\\hide': '\\@secondoftwo{#1}{}', '\\second': '\\@secondoftwo{#1#2}{}#2',
  }, 'one with an optional argument or a delimited parameter is left out: KaTeX cannot take it; one that does ' +
    'not name all its arguments swallows them first');
  const T = window.LBText;
  T.useMacros(macros);
  try {
    const box = document.createElement('div');
    box.innerHTML = T.tex('$a\\hide{SECRET}b\\second{x}{y}$');
    assert.equal(box.querySelector('.katex-html').textContent, 'aby', 'the arguments are taken, as in LaTeX');
  } finally {
    T.useMacros({});
  }
  const p = P.parseProject([
    lean('A.lean', '@[blueprint (statement := /-- $\\R$ -/)]\ntheorem a : True := trivial\n'),
    lean('blueprint/src/web.tex', '\\input{macros/common}\n\\begin{document}\\input{content}\\end{document}'),
    lean('blueprint/src/macros/common.tex', '\\newcommand{\\R}{\\mathbb{R}}'),
    lean('blueprint/src/macros/print.tex', '\\newcommand{\\Q}{\\mathbb{Q}}'),
    lean('blueprint/src/content.tex', '\\chapter{One}\\newcommand{\\Z}{\\mathbb{Z}}'),
  ]);
  assert.deepEqual(p.meta.macros, { '\\R': '\\mathbb{R}', '\\Z': '\\mathbb{Z}' }, 'what web.tex reads, not print.tex');
});

test('security: formulas use the project’s macros, which cannot make links or run on for ever', () => {
  const T = window.LBText;
  const plain = T.tex('$\\cA$');
  T.useMacros({
    '\\cA': '\\mathcal{A}', '\\link': '\\href{javascript:alert(1)}{x}', '\\loop': '\\loop\\loop',
    '\\big': 'x'.repeat(5000), 'noBackslash': 'x', '\\__proto__': 'x', '\\n': 42,
  });
  try {
    assert.ok(!plain.includes('mathcal') && T.tex('$\\cA$').includes('mathcal'), 'the macro is used');
    assert.ok(!/href=|<a /.test(T.tex('$\\link$')), 'trust stays off');
    const started = performance.now();
    assert.ok(T.tex('$\\loop$').includes('<mtext>\\loop</mtext>'), 'a macro that calls itself is left out: ' +
      'KaTeX shows its name as unknown');
    assert.ok(performance.now() - started < 2000);
    assert.ok(T.tex('$\\big$').includes('katex-error'), 'a macro longer than any real one is left out');
  } finally {
    T.useMacros({});
  }
  assert.equal(T.tex('$\\cA$'), plain, 'another project, other macros');
});

test('security: macros that grow to megabytes are left out, and so are formulas that would; it takes milliseconds', () => {
  const T = window.LBText;
  const started = performance.now();
  const formulas = [];
  try {
    // 4 KB of macros that stood for 2 MB of formula: KaTeX took 25 minutes over $\a$
    T.useMacros({ '\\a': '\\b'.repeat(998), '\\b': 'x'.repeat(2000) });
    formulas.push(T.tex('$\\a$ and $\\b$'));
    T.useMacros({ '\\twice': '#1#1', '\\many': '#1'.repeat(999), '\\alias': '\\many', '\\R': '\\mathbb{R}' });
    for (const formula of ['\\twice{'.repeat(30) + 'x' + '}'.repeat(30), '\\many{\\many{\\many{x}}}',
      '\\alias{\\alias{\\alias{x}}}', '\\twice\\many{x}', '\\twice{\\many}{x}', '{'.repeat(1e5) + '}'.repeat(1e5),
      '\\def\\b{' + 'x'.repeat(2000) + '}\\def\\a{' + '\\b'.repeat(100) + '}\\a', 'x'.repeat(1e5)]) {
      formulas.push(T.tex('$' + formula + '$'));
      assert.ok(formulas[formulas.length - 1].startsWith('<code>'), 'shown as its source: ' + formula.slice(0, 40));
    }
    assert.ok(T.tex('$\\twice{\\twice{\\R}}$').includes('katex'), 'a formula that grows a little is typeset');
  } finally {
    T.useMacros({});
  }
  const took = performance.now() - started;
  assert.ok(took < 1000, Math.round(took) + ' ms');
  assert.ok(formulas.every(html => html.length < 300000), 'no megabytes of HTML');
});

test('security: thousands of unclosed macro definitions are read in seconds, not hours', () => {
  const started = performance.now();
  P.readMacros('\\def\\a{'.repeat(100000) + '\\newcommand{\\b}{'.repeat(50000));
  assert.ok(performance.now() - started < 2000, Math.round(performance.now() - started) + ' ms');
});

test('security: a macro longer than 2,000 characters, or never closed, is left out, not cut short', () => {
  const tex = '\\newcommand{\\fits}{' + 'a'.repeat(2000) + '}\\def\\toolong{' + 'b'.repeat(2001) + '}\\newcommand{\\open}{c';
  const macros = P.readMacros(tex);
  assert.deepEqual(Object.keys(macros), ['\\fits'], 'one character too many, or no closing brace: left out');
  assert.equal(macros['\\fits'].length, 2000, 'a macro of exactly 2,000 characters is read whole');
  const p = P.parseProject([
    lean('A.lean', '@[blueprint (statement := /-- $\\toolong$ -/)]\ntheorem a : True := trivial\n'),
    lean('blueprint/src/web.tex', tex),
  ]);
  const T = window.LBText;
  T.useMacros(p.meta.macros);
  try {
    const html = T.tex('$\\toolong$');
    assert.ok(!html.includes('bbbb'), 'not typeset as its first 2,000 characters');
    assert.ok(html.includes('<mtext>\\toolong</mtext>'), 'KaTeX shows its name as unknown');
  } finally {
    T.useMacros({});
  }
});

test('security: Lean code with a string or a comment that never ends is read in milliseconds; it is one to the end', () => {
  const start = performance.now();
  for (const [code, kind] of [['"' + '\\"'.repeat(100000), 'ls'], ['/- '.repeat(100000), 'lc']]) {
    assert.ok(window.LBText.lean('by ' + code).endsWith(`<span class="${kind}">${window.LBText.esc(code)}</span>`), kind);
  }
  assert.ok(performance.now() - start < 2000, 'took ' + Math.round(performance.now() - start) + ' ms');
});

test('Lean code: a string goes on after a \\ at the end of a line', () => {
  const box = document.createElement('div');
  box.innerHTML = window.LBText.lean('def s := "a \\\n  by" ++ t\nby "c"');
  assert.deepEqual([...box.querySelectorAll('.ls, .lkw')].map(part => part.textContent), ['def', '"a \\\n  by"', 'by', '"c"']);
});

test('Lean code: a quotation mark as a character, or in a raw string that ends in a \\, starts no string', () => {
  for (const text of [`'"'`, `'\\"'`, 'r"\\"', 'r#"a "b"#']) {
    const box = document.createElement('div');
    box.innerHTML = window.LBText.lean(`def pair := (${text}, by 1)`);
    assert.deepEqual([...box.querySelectorAll('.ls, .lkw')].map(part => part.textContent), ['def', text, 'by']);
  }
});

test('Lean code has colours: a comment, a text, a number and a keyword; none of them inside another', () => {
  const box = document.createElement('div');
  box.innerHTML = window.LBText.lean('-- by 1\ndef a := "by 2" ++ 3');
  assert.deepEqual([...box.querySelectorAll('.lc, .ls, .ln, .lkw')].map(e => e.className.split(' ')[0] + ' ' + e.textContent),
    ['lc -- by 1', 'lkw def', 'ls "by 2"', 'ln 3']);
});

test('\\cref names the kind of what it refers to; \\ref and \\eqref do not', () => {
  const ref = (label, withKind) => (withKind ? 'Theorem ' : '') + label;
  assert.equal(window.LBText.tex(String.raw`\cref{a}, \ref{a}, \eqref{a}`, ref).replace(/\s/g, ' '), 'Theorem a, a, a');
});
