/* LeanBrowse tests: what a project's files cannot do to the page, from the security audit of 8 December 2026
 * (js/text.js with KaTeX, js/edit.js, js/parser.js and js/parser/, js/graph.js, js/layout.js, js/config.js).
 * A project can come from anyone. Each test here failed on the code before its fix.
 * The helpers are in tools/tests.js. */
'use strict';

test('security: alignedat refuses more than 100 column pairs (as alignat does, by the same patch), so a short formula cannot ask for millions', () => {
  // KaTeX made one record per column it was asked for: 5,000,000 pairs took a second and 55 MB of HTML
  const huge = window.LBText.tex(String.raw`$\begin{alignedat}{1000}a&b\end{alignedat}$`);
  assert.ok(huge.length < 5000, 'a thousand column pairs give a short error, not ' + huge.length + ' characters');
  let viaMacro = 'typeset';
  try {
    window.katex.renderToString(String.raw`\begin{alignedat}{\many}a\end{alignedat}`,
      { throwOnError: true, macros: { '\\many': '1000' } });
  } catch (e) {
    viaMacro = e.message;
  }
  assert.match(viaMacro, /at most 100/, 'nor when a macro gives the number');
  const fine = window.LBText.tex(String.raw`$\begin{alignedat}{2}a&=b&c&=d\end{alignedat}$`);
  assert.ok(fine.includes('class="katex"') && !fine.includes('katex-error'), 'a usual alignedat is typeset');
});

/** Edit a one-file project: the error message, or { node, text } as the reader reads the file back. */
function editOneFile(source, id, changes) {
  const files = [lean('T.lean', source)], map = new Map([['T.lean', source]]);
  const node = P.parseProject(files).nodes.find(n => n.id === id);
  let out;
  try {
    out = window.LBEdit.apply(map, window.LBEdit.regions(node, changes, map));
  } catch (e) {
    return e.message;
  }
  const text = out.get('T.lean') || source;
  return { node: P.parseProject([lean('T.lean', text)]).nodes.find(n => n.id === id), text };
}

test('security: the editor refuses -/ and /- in a title or statement it writes into a Lean comment, a title in /-- … -/ too', () => {
  const source = '@[blueprint "lem:t" (title := /-- A title -/) (statement := /-- S. -/)]\ntheorem t : True := trivial\n' +
    '@[blueprint "lem:s" (title := "Plain")]\ntheorem s : True := trivial\n';
  assert.match(String(editOneFile(source, 'lem:t', { title: 'ends -/ here' })), /-\//, 'a title in a doc comment');
  assert.match(String(editOneFile(source, 'lem:t', { title: 'opens /- here' })), /\/-/, 'nor one that opens a comment');
  assert.match(String(editOneFile(source, 'lem:t', { statement: 'opens /- here' })), /\/-/, 'Lean comments nest');
  assert.match(String(editOneFile(source, 'lem:s', { statement: 'opens /- here' })), /\/-/, 'a field added as a doc comment');
  const plain = editOneFile(source, 'lem:s', { title: 'a -/ b' });
  assert.equal(plain.node && plain.node.title, 'a -/ b', 'in a string, -/ is plain text');
});

test('security: a tag field named tag or label moves nothing; /--/ is not editable; a nested comment is read whole', () => {
  const source = '@[blueprint "lem:x" (tag := "x") (label := "y") (statement := /-- S. -/)]\ntheorem x : True := trivial\n' +
    '@[blueprint "lem:z" (statement := /--/)]\ntheorem z : True := trivial\n' +
    '@[blueprint "lem:n" (statement := /-- a /- b -/ c -/)]\ntheorem n : True := trivial\n';
  const nodes = P.parseProject([lean('T.lean', source)]).nodes, node = id => nodes.find(n => n.id === id);
  assert.ok(node('lem:x'), 'the label is the tag\'s own, not the field\'s');
  const [start, end] = node('lem:x').edit.tag.span;
  assert.ok(source.slice(start, end).startsWith('blueprint "lem:x"'), 'the tag\'s span is the whole tag');
  const added = editOneFile(source, 'lem:x', { proof: 'P.' });
  assert.ok(added.node && added.node.statement === 'S.' && added.node.proof === 'P.', 'a new field goes at the end of the tag');
  assert.match(String(editOneFile(source, 'lem:z', { statement: 'New' })), /Lean source/, '/--/ is left to the Lean source');
  assert.equal(node('lem:n').statement, 'a /- b -/ c');
  const nested = editOneFile(source, 'lem:n', { statement: 'New' });
  assert.ok(nested.node && nested.node.statement === 'New' && nested.text.includes('theorem n : True'), 'and rewritten whole');
  const files = new Map([['T.lean', source]]);
  for (const [start, end] of [[9, 3], [3, source.length + 5]]) {
    let why = 'applied';
    try { window.LBEdit.apply(files, [{ file: 'T.lean', start, end, text: 'x' }]); } catch (e) { why = e.message; }
    assert.match(why, /outside/, 'a region that is not inside the file is refused: ' + start + '…' + end);
  }
});

test('security: a chain of 16,000 results gets its views in seconds; Simplify links gives up past 2,000,000 reachable pairs', () => {
  // working out which links longer chains imply kept, for each result, everything it leads to: n²/2 for a chain
  let text = 'import Architect\n';
  for (let k = 0; k < 16000; k++) text += `@[blueprint "r${k}"${k ? ` (uses := [r${k - 1}${k > 1 ? ', r0' : ''}])` : ''}]\ntheorem r${k} : True := trivial\n`;
  const project = P.parseProject([lean('A.lean', text)]);
  const start = performance.now(), graph = G.build(project);
  const views = [0, 1, 2].map(level => graph.view(level));
  const took = performance.now() - start;
  assert.ok(took < 3000, 'the three views took ' + Math.round(took) + ' ms');
  assert.ok(views[2].implied.every(set => set.size === 0), 'no link counts as implied: none is hidden either way');
  const small = G.build(P.parseProject([lean('B.lean', 'import Architect\n' +
    '@[blueprint "a"]\ntheorem a : True := trivial\n@[blueprint "b" (uses := [a])]\ntheorem b : True := trivial\n' +
    '@[blueprint "c" (uses := [a, b])]\ntheorem c : True := trivial\n')])).view(2);
  assert.equal(small.implied.reduce((sum, set) => sum + set.size, 0), 1, 'a small project still finds its one implied link');
});

test('security: past 2,000,000 reachable pairs among all links, Simplify links hides nothing, not even a solid link that solid links imply', () => {
  // the two reductions, of all links and of the solid ones, each have the cap: either passing it must stop both
  const mk = id => ({ id, name: id, short: id, kind: 'lemma', group: 'g', supporting: null, isPrivate: false, title: null,
    hasSorry: false, sorryInCode: false, unfinishedBy: [], assumes: [] });
  const nodes = [], edges = [];
  for (let k = 0; k < 2100; k++) {                   // a chain that only the author wrote: 2,100²/2 pairs
    nodes.push(mk('c' + k));
    if (k) edges.push([k, k - 1, 128]);
  }
  const t = nodes.length;
  nodes.push(mk('t0'), mk('t1'), mk('t2'));          // a solid triangle: t2 → t0 is implied by t2 → t1 → t0
  edges.push([t + 1, t, 1], [t + 2, t + 1, 1], [t + 2, t, 1]);
  const tree = { id: 'g', title: 'g', kind: 'root', nodes: nodes.map((_, i) => i), children: [], body: [{ type: 'nodes' }] };
  const view = G.build({ nodes, tree, edges }).view(2);
  assert.equal(view.implied.reduce((sum, set) => sum + set.size, 0), 0, 'no link counts as implied');
});

test('security: an unclosed «, \\ref{ or \\usepackage[, repeated tens of thousands of times, is read in under a second', () => {
  // each was searched for its closing character from every place it opened: seconds for 40,000, minutes for a megabyte
  const tagged = statement => 'import Architect\n@[blueprint "lem:a" (statement := /-- ' + statement + ' -/)]\ntheorem a : True := trivial\n';
  const cases = {
    '«': [lean('A.lean', 'import Architect\n@[blueprint "lem:a"]\ntheorem a : True := by\n  exact ' + '«'.repeat(60000) + '\n')],
    '\\ref{': [lean('A.lean', tagged('\\ref{'.repeat(30000)))],
    '\\usepackage[': [lean('A.lean', tagged('x')), lean('blueprint/src/web.tex', '\\usepackage['.repeat(20000))],
  };
  for (const [what, files] of Object.entries(cases)) {
    const start = performance.now();
    P.parseProject(files);
    const took = performance.now() - start;
    assert.ok(took < 1000, what + ' took ' + Math.round(took) + ' ms');
  }
});

test('security: .git and .lake are never walked, and a named path must be a .tex or .json file with no hidden part', () => {
  const { isSkipped } = C.reader(Object.assign({}, C.DEFAULTS, { skipFolders: [] }));
  for (const folder of ['.git', '.lake', '.LAKE', '.Git', '.la\u212ae']) {      // a disk may take .LAKE for .lake
    assert.ok(isSkipped(`a/${folder}/B.lean`), folder + ', whatever skipFolders says');
  }
  assert.ok(!isSkipped('a/lake/.github/B.lean'));
  const { config, problems } = C.resolve([[C.PROJECT_FILE,
    { paths: { content: '.env', web: 'blueprint/.secret/web.tex', supporting: 'keys.pem' } }]]);
  assert.deepEqual(config.paths, C.DEFAULTS.paths, 'such paths are not used');
  assert.equal(problems.length, 3, 'and each is listed as a problem');
  const fine = C.resolve([[C.PROJECT_FILE, { paths: { content: 'notes/outline.tex', supporting: 'support.json' } }]]);
  assert.ok(fine.config.paths.content === 'notes/outline.tex' && !fine.problems.length, 'an ordinary path is used');
});

test('security: only leanbrowse.config.js in the LeanBrowse folder sets where library names link to, not a project', () => {
  const { config, problems } = C.resolve([
    [C.REPO_FILE, { docs: { base: 'https://docs.example.org/' } }],
    [C.PROJECT_FILE, { docs: { base: 'https://elsewhere.example/' } }],
  ]);
  assert.equal(config.docs.base, 'https://docs.example.org/');
  assert.match(problems.join(' '), /leanbrowse\.config\.js/, 'the project\'s setting is listed as a problem');
});

test('security: a named path of 60,000 characters is read at once', () => {
  // its folder was found by /[^/]*$/, which tries every place before the last slash
  const start = performance.now();
  C.reader(Object.assign({}, C.DEFAULTS, { paths: { content: 'a'.repeat(60000) + '/c.tex', web: '', supporting: '' } }));
  const took = performance.now() - start;
  assert.ok(took < 300, 'it took ' + Math.round(took) + ' ms');
});

test('security: 20,000 tagged files that import one file are read in seconds', () => {
  // what a file imports through others was gathered anew for each: n² steps, minutes for these
  const files = Array.from({ length: 20000 }, (_, k) => lean(`M${k}.lean`, `import A\n@[blueprint] theorem t${k} : True := trivial\n`));
  const start = performance.now();
  const p = P.parseProject([lean('A.lean', 'import Architect\n'), ...files]);
  const took = performance.now() - start;
  assert.equal(p.nodes.length, 20000);
  assert.ok(took < 12000, Math.round(took) + ' ms');
});

test('security: a compiled blueprint that gives no result is not "used", nor one without its \\end; 8,000 files of one label are read at once', () => {
  const source = lean('A.lean', 'import Architect\n@[blueprint "a"]\ntheorem a : True := trivial\n');
  const part = (module, text) => ({ path: `.lake/build/blueprint/module/${module}.artifacts/a.tex`, text });
  // files that LeanBrowse cannot read are not evidence: the page must still warn that the arrows come from the text
  const unreadable = P.parseProject([source, part('A', 'not a result\n')]);
  assert.equal(unreadable.stats.compiledBlueprint, 'none', 'nothing readable');
  const cut = P.parseProject([source, part('A', '\\begin{theorem}\n\\uses{}\n\\label{a}\n\\leanok\na\n')]);
  assert.equal(cut.stats.compiledBlueprint, 'stale', 'a file cut short before its \\end');
  // each further file of the same label copied all the uses gathered so far
  const uses = Array.from({ length: 100 }, (_, i) => 'x' + i).join(',');
  const parts = Array.from({ length: 8000 }, (_, k) =>
    part(k ? 'M' + k : 'A', `\\begin{theorem}\n\\uses{${uses}}\n\\label{a}\n\\lean{a}\n\\leanok\na\n\\end{theorem}\n`));
  const start = performance.now();
  const many = P.parseProject([source, ...parts]);
  const took = performance.now() - start;
  assert.ok(many.stats.compiledBlueprint === 'used' && took < 2000, 'used, in ' + Math.round(took) + ' ms');
});

test('security: a build record that points past the end of its line, or not to four places, is dropped; JSON values of the wrong type are left out', () => {
  const key = JSON.stringify({ c: { m: 'Init', n: 'Nat' } });
  const read = usages => P.parseProject([lean('M.lean', '@[blueprint]\ndef two : Nat := 2\n'),
    lean('.lake/build/lib/lean/M.ilean', JSON.stringify({ references: { [key]: { usages } } }))]);
  const marks = p => { const node = p.nodes.find(n => n.id === 'two'); return node.x.length; };
  assert.equal(marks(read([[1, 10, 1, 13, 't']])), 3, 'a good record marks Nat');
  // line 0 has 12 characters: column 23 is Nat in line 1, which the record does not name
  for (const usage of [[0, 23, 0, 26], [1, 13, 1, 10], [1, -1, 1, 13], [1, 10]]) {
    assert.equal(marks(read([usage])), 0, JSON.stringify(usage));
  }
  const odd = { toString: null };
  const p = P.parseProject([
    lean('M.lean', 'import Architect\n@[blueprint "a"]\ntheorem a : True := trivial\n'),
    lean('lake-manifest.json', JSON.stringify({ packages: [{ name: odd, rev: 'abcdef1234' }, { name: 'mathlib', rev: 'abcdef1234' }] })),
    lean('support.json', JSON.stringify({ collapsed: { a: odd } })),
    lean('leanbrowse.json', '{}'),
  ], { config: Object.assign({}, C.DEFAULTS, { paths: Object.assign({}, C.DEFAULTS.paths, { supporting: 'support.json' }) }) });
  assert.ok(p.meta.packages.every(x => typeof x.name === 'string'), 'a package name that is not text is left out');
  assert.ok(!p.nodes[0].supporting || typeof p.nodes[0].supporting === 'string', 'so is a reason that is not text');
});

test('security: a box of 3,000 results that each use the first is laid out in under a second: past 350,000 points, long links are drawn straight', () => {
  // Result k uses result k - 1 and result 0, so the link to result 0 passes every layer before k. The layout gave
  // such a link a point in each layer: 4.5 million for 3,000 results, which took 22 s.
  const crafted = n => {
    const items = Array.from({ length: n }, (_, k) => ({ id: 'n' + k, w: 120, h: 34 }));
    const edges = [];
    for (let k = 1; k < n; k++) {
      edges.push({ s: 'n' + (k - 1), t: 'n' + k, n: 1 });
      if (k > 1) edges.push({ s: 'n0', t: 'n' + k, n: 1 });
    }
    return { items, edges };
  };
  const touches = (p, b) => b.x - 1 <= p.x && p.x <= b.x + b.w + 1 && b.y - 1 <= p.y && p.y <= b.y + b.h + 1;
  const isRightAngled = pts => pts.slice(1).every((q, i) => Math.abs(q.x - pts[i].x) < 0.5 || Math.abs(q.y - pts[i].y) < 0.5);
  const big = crafted(3000);
  const start = performance.now();
  const drawing = window.LBLayout.layout(big.items, big.edges, 'DOWN', true);
  const took = performance.now() - start;
  assert.ok(took < 1000, 'it took ' + Math.round(took) + ' ms');
  assert.ok(drawing.straight, 'the layout says that it drew long links straight');
  const boxes = new Map(big.items.map(item => [item.id, Object.assign({}, item, drawing.pos.get(item.id))]));
  assert.equal(drawing.routes.length, big.edges.length, 'every link is drawn');
  assert.ok(drawing.routes.every(x => touches(x.pts[0], boxes.get(x.s)) && touches(x.pts[x.pts.length - 1], boxes.get(x.t))),
    'each line runs from its own box to its own box');
  // 400 such results need 79,401 points: real drawings need up to 34,679. They are routed as before.
  const real = crafted(400);
  const usual = window.LBLayout.layout(real.items, real.edges, 'DOWN', true);
  assert.ok(!usual.straight && usual.routes.every(x => isRightAngled(x.pts)), 'every line is made of level and upright pieces');
});
