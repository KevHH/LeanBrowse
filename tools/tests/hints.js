/* LeanBrowse tests: display hints, `leanbrowse: cluster = …, size = …`, and supporting and main results
 * (js/parser.js; js/parser/annotations.js, lean-file.js, results.js and outline.js; js/graph.js; js/config.js).
 * The helpers are in tools/tests.js. */
'use strict';

const hinted = () => P.parseProject([lean('A.lean', `
@[blueprint (statement := /-- A definition. -/)]
def a : Nat := 1

-- leanbrowse: cluster = Easy facts
section Easy
-- leanbrowse: size = large
@[blueprint (statement := /-- % leanbrowse: size = huge
  First fact about $a$. -/)]
theorem t1 : a = 1 := rfl

@[blueprint (statement := /-- Second, 50\\% done. % an ordinary LaTeX comment
  -/)]
theorem t2 : a = 1 := t1
end Easy

-- leanbrowse: cluster = {Hard, really}, size = huge
@[blueprint (statement := /-- Third. -/)]
theorem t3 : a = 1 := by
  -- leanbrowse: size = small
  exact t2

@[blueprint (statement := /-- Fourth. -/)]
theorem t4 : a = 1 := t3  -- leanbrowse: cluster = Easy facts
`), { path: 'blueprint/src/content.tex', text: '\\chapter{One}\n\\inputleanmodule{A}\n' }]);

test('hints: Lean comments put results into clusters and set sizes; LaTeX comments do nothing', () => {
  const p = hinted(), chapter = p.tree.children[0];
  const clusters = chapter.children.filter(c => c.kind === 'cluster');
  assert.deepEqual(clusters.map(c => [c.title, c.nodes.map(i => p.nodes[i].id)]), [['Easy facts', ['t1', 't2', 't4']], ['Hard, really', ['t3']]]);
  assert.deepEqual(chapter.nodes.map(i => p.nodes[i].id), ['a'], 'results without a cluster stay where they were');
  assert.deepEqual(p.nodes.map(n => n.size), [undefined, 'large', undefined, 'small', undefined], 'the later hint wins; the section passes on its cluster, and the size hint inside it is t1’s own');
  assert.equal(p.stats.clusters, 2);
  assert.deepEqual(p.warnings, []);
});

test('hints change the drawing only: numbering, reading order, statements and links are untouched', () => {
  const p = hinted(), g = G.build(p);
  assert.deepEqual(p.nodes.map(n => n.number), ['1.1', '1.2', '1.3', '1.4', '1.5']);
  assert.deepEqual([...g.rank], [0, 1, 2, 3, 4]);
  assert.deepEqual(g.direct(p.tree.children[0]), [0, 1, 2, 3, 4]);
  assert.equal(p.nodes[1].statement, 'First fact about $a$.', 'a LaTeX comment is not part of the statement');
  assert.equal(p.nodes[2].statement, 'Second, 50\\% done.', 'an escaped percent sign is kept');
  assert.ok(p.tree.children[0].body.every(b => b.type !== 'group'), 'clusters are not headings of the document');
  assert.deepEqual(uses(p, 't3'), ['a', 't2']);
  const cluster = p.tree.children[0].children[0];
  assert.equal(g.depth.get(cluster.id), 2);
  assert.deepEqual(g.groupPath(p.nodes[1].group), [p.tree.id, p.tree.children[0].id, cluster.id]);
});

test('hints with a mistake are reported with file and line, and do nothing', () => {
  const p = P.parseProject([lean('A.lean', `
-- leanbrowse: size = tiny, colour = red
@[blueprint (statement := /-- s -/)]
def a : Nat := 1

-- leanbrowse: size = large
def untagged : Nat := 2
-- leanbrowse: cluster = dangling
`)]);
  assert.equal(p.nodes[0].size, undefined);
  assert.equal(p.stats.clusters, 0);
  assert.deepEqual(p.warnings.map(w => w.path + ':' + w.line), ['A.lean:2', 'A.lean:2', 'A.lean:8', 'A.lean:7']);
  assert.match(p.warnings[0].text, /size must be one of small, normal, large, huge/);
  assert.match(p.warnings[3].text, /not drawn/);
});

test('the example project uses the cluster and size hints', () => {
  const p = P.parseProject(FIX('first-project').files);
  const cluster = p.tree.children[0].children[0].children.find(c => c.kind === 'cluster');
  assert.equal(cluster.title, 'Helper lemmas');
  assert.deepEqual(cluster.nodes.map(i => p.nodes[i].short), ['zero_add', 'succ_add']);
  assert.equal(p.nodes.find(n => n.short === 'add_comm').size, 'large');
  assert.deepEqual(p.nodes.filter(n => n.isPrivate).map(n => n.id), ['lem:succ-add'], 'it has one private result');
  assert.match(p.nodes.find(n => n.short === 'add_comm').proof, /\\cref\{lem:succ-add\}/, 'cited by its label');
  assert.deepEqual(p.warnings, []);
});

test('supporting details: a hint on the declaration or its section, or a list in the settings; no file is read unless named', () => {
  const files = [lean('Lib/A.lean', `@[blueprint "a" (statement := /-- a -/)]
theorem a : True := trivial
-- leanbrowse: supporting = A routine bound.
@[blueprint "b" (statement := /-- b -/)]
theorem b : True := trivial
-- leanbrowse: supporting = Bookkeeping.
section
@[blueprint "c" (statement := /-- c -/)]
theorem c : True := trivial
end
@[blueprint "d" (statement := /-- d -/)]
theorem d : True := trivial
`), { path: 'scripts/blueprint_presentation.json', text: '{ "collapsed": { "a": "Old convention." } }' }];
  const p = P.parseProject(files);
  assert.deepEqual(p.nodes.map(n => n.supporting), [null, 'A routine bound.', 'Bookkeeping.', null], 'the old file is not read by default');
  const { config } = C.resolve([['leanbrowse.json', { supporting: ['d'] }]]);
  assert.equal(P.parseProject(files, { config }).nodes[3].supporting, 'Listed as supporting in the project’s settings.');
  const old = C.resolve([['leanbrowse.json', { paths: { supporting: 'scripts/blueprint_presentation.json' } }]]).config;
  assert.equal(P.parseProject(files, { config: old }).nodes[0].supporting, 'Old convention.', 'the old file, when the settings name it');
  assert.deepEqual(C.resolve([['leanbrowse.json', { supporting: 'd' }]]).problems, ['leanbrowse.json: “supporting” must be a list of names in quotes']);
});

test('the reason of a supporting detail can hold commas; another hint after it is still a hint', () => {
  const read = hint => {
    const p = P.parseProject([lean('A.lean', `-- leanbrowse: ${hint}\n@[blueprint "a"] theorem a : True := trivial\n`)]);
    return [p.nodes[0].supporting, p.nodes[0].size, p.warnings.length];
  };
  assert.deepEqual(read('supporting = one step, uniformly in x, not used'), ['one step, uniformly in x, not used', undefined, 0]);
  assert.deepEqual(read('supporting = one step, uniformly in x, size = small'), ['one step, uniformly in x', 'small', 0]);
  assert.deepEqual(read('supporting = {one step, size = small}'), ['one step, size = small', undefined, 0]);
  assert.deepEqual(read('size = small, uniformly in x'), [null, 'small', 1], 'only a reason is a sentence');
  assert.deepEqual(read('supporting = one step, sise = small'), ['one step', undefined, 1], 'a misspelt hint is reported');
  assert.deepEqual(read('supporting = for 1,000 steps,  or more, main = no'), ['for 1,000 steps,  or more', undefined, 0], 'as written');
  const began = performance.now();
  assert.equal(P.parseHints('supporting = a' + ', a'.repeat(200000), () => {}).supporting.length, 600001);
  assert.ok(performance.now() - began < 1000, 'many commas take no long time');
});

test('main results are theorems, propositions and corollaries, not results with a title; a main = yes or no hint ' +
  'overrides that, but not for a supporting or private one', () => {
  const p = P.parseProject([lean('Lib/A.lean', `-- leanbrowse: main = yes
@[blueprint "def" (statement := /-- central -/)]
def central : Nat := 1
-- leanbrowse: main = no
@[blueprint "thm" (title := "Titled") (statement := /-- s -/)]
theorem minor : True := trivial
-- leanbrowse: main = yes
@[blueprint "priv" (statement := /-- s -/)]
private theorem hidden : True := trivial
-- leanbrowse: main = maybe
@[blueprint "plain" (statement := /-- s -/)]
theorem plain : True := trivial
@[blueprint "named" (title := "A named lemma") (statement := /-- s -/)]
lemma named : True := trivial
@[blueprint "cor" (latexEnv := "corollary") (statement := /-- s -/)]
theorem cor : True := trivial
@[blueprint "prop" (latexEnv := "proposition") (statement := /-- s -/)]
theorem prop : True := trivial
-- leanbrowse: main = yes
-- leanbrowse: supporting = a step
@[blueprint "sup" (statement := /-- s -/)]
theorem sup : True := trivial
`)]);
  const g = G.build(p);
  assert.deepEqual(p.nodes.map(n => n.kind), ['definition', 'theorem', 'theorem', 'theorem', 'lemma', 'corollary', 'proposition', 'theorem']);
  assert.deepEqual(Array.from(g.tier), [0, 1, 1, 0, 1, 0, 0, 2],
    'a lemma with a title is not main, nor is a private result with main = yes: it is an ordinary one');
  assert.equal(p.warnings.length, 1, 'main takes yes or no');
  const inModule = P.parseProject([lean('Lib/B.lean', `module
@[blueprint "default" (statement := /-- s -/)]
theorem byDefault : True := trivial
@[blueprint "written" (statement := /-- s -/)]
private theorem written : True := trivial
-- leanbrowse: supporting = a step
@[blueprint "step" (statement := /-- s -/)]
private theorem step : True := trivial
`)]);
  assert.deepEqual(Array.from(G.build(inModule).tier), [0, 1, 2],
    'only the written word counts, and a private supporting detail is a supporting detail');
  assert.match(p.warnings[0].text, /main must be yes or no/);
});

test('a hint with an unbalanced brace does nothing, and is reported', () => {
  for (const hint of ['cluster = {Hard, size = large', 'cluster = Hard}, size = large']) {
    const p = P.parseProject([lean('A.lean', `-- leanbrowse: ${hint}\n@[blueprint "a"] theorem a : True := trivial\n`)]);
    assert.equal(p.nodes[0].size, undefined, hint);
    assert.equal(p.stats.clusters, 0, hint);
    assert.ok(p.warnings.length === 1 && p.warnings[0].text.includes('no partner'), show(p.warnings));
  }
});
