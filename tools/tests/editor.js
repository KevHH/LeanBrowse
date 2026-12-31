/* LeanBrowse tests: the editor: changes become new file text that the reader reads back as entered (js/edit.js,
 * and js/parser.js). The helpers are in tools/tests.js. */
'use strict';

test('the editor knows where each editable piece of text is: tag fields, post-hoc tags, shared labels, hints', () => {
  const a = '-- leanbrowse: size = large\n/-- Doc. -/\n@[simp, blueprint "lem:a"\n  (statement := /-- A 𝒮 statement. -/)\n  (title := "A title")]\ntheorem a : True := trivial\n' +
    '@[blueprint "lem:s" (statement := /-- first -/)]\ntheorem s1 : True := trivial\n@[blueprint "lem:s" (proof := /-- second -/)]\ntheorem s2 : True := trivial\n';
  const b = 'import A\ndef c : Nat := 1\nattribute [blueprint "def:c" (statement := /-- Post hoc. -/)] c\n';
  const files = [lean('A.lean', a), lean('B.lean', b)], text = f => files.find(x => x.path === f).text;
  const p = P.parseProject(files), node = id => p.nodes.find(n => n.id === id);
  const at = r => text(r.file).slice(r.span[0], r.span[1]);
  const A = node('lem:a').edit;
  assert.equal(at(A.fields.statement), ' A 𝒮 statement. ', 'inside /-- … -/, offsets count UTF-16 units as the page does');
  assert.equal(at(A.fields.title), 'A title');
  assert.equal(text('A.lean').slice(...A.tag.span), 'blueprint "lem:a"\n  (statement := /-- A 𝒮 statement. -/)\n  (title := "A title")');
  assert.deepEqual(A.hints.spans.map(s => text('A.lean').slice(...s)), ['-- leanbrowse: size = large']);
  assert.deepEqual(A.hints.own, { size: 'large' });
  assert.equal(text('A.lean').slice(A.hints.insertAt).split('\n')[0], '/-- Doc. -/', 'a new hint line goes above the doc comment');
  const S = node('lem:s').edit;
  assert.equal(at(S.fields.statement), ' first ');
  assert.equal(at(S.fields.proof), ' second ', 'a shared label: the proof field is the second declaration’s');
  const C = node('def:c').edit;
  assert.equal(C.fields.statement.file, 'B.lean', 'a post-hoc tag is edited on its attribute line');
  assert.equal(at(C.fields.statement), ' Post hoc. ');
});

test('the editor knows an instance without a name by its namespace and header, not by its line', () => {
  const instance = (type, body) => `@[blueprint]\ninstance : Inhabited ${type} := ${body}\n`;
  const keys = text => P.parseProject([lean('A.lean', text)]).nodes.map(node => node.edit.key);
  const foo = instance('Foo', '⟨.a⟩'), bar = instance('Bar', '⟨.a⟩');
  assert.deepEqual(keys('-- a line\n' + bar + instance('Foo', '⟨.b⟩')), keys(bar + foo), 'whatever its line and its body');
  const others = [foo, bar, 'namespace N\n' + foo + 'end N\n', foo.replace('instance', 'instance (priority := low)'),
    foo.replace('Inhabited Foo', 'InhabitedFoo'), instance('(Has "a b")', '⟨.a⟩'), instance('(Has "a  b")', '⟨.a⟩')].map(text => keys(text)[0]);
  assert.equal(new Set(others.concat(keys(foo + foo))).size, 9, 'its class, its namespace, its priority, the spaces in a string, and its number');
  const spaced = foo.replace('instance : Inhabited Foo', 'instance  :\n    Inhabited ( Foo )');
  assert.deepEqual(keys(foo + spaced.replace('( Foo )', '  Foo')), keys(foo + foo), 'other spaces make no other header');
  const [labelled] = keys(foo.replace('@[blueprint]', '@[blueprint "i"]'));
  assert.equal(labelled, keys('\n' + bar.replace('@[blueprint]', '@[blueprint "i"]'))[0], 'a label stays');
  const same = keys(foo + others.map((key, k) => `@[blueprint ${JSON.stringify(key)}]\ndef d${k} : Nat := 1\n`).join(''));
  assert.equal(new Set(same).size, same.length, 'and no label is taken for one');
});

const E = window.LBEdit;

const editFixture = () => [
  lean('A.lean', '-- leanbrowse: size = large\n/-- Doc. -/\n@[blueprint "lem:a"\n  (statement := /-- Old 𝒮 statement. -/)\n  (title := "Old")]\ntheorem a : True := trivial\n' +
    '@[blueprint "lem:b" (statement := /-- B. -/)]\ntheorem b : True := trivial  -- leanbrowse: cluster = Old\n' +
    '@[blueprint "lem:c" (statement := /-- C. -/)]\ntheorem c : True := by\n  /-- From a doc comment. -/\n  trivial\n'),
];

const editRound = (id, changes) => {
  const files = editFixture(), map = new Map(files.map(f => [f.path, f.text]));
  const p = P.parseProject(files), out = E.apply(map, E.regions(p.nodes.find(n => n.id === id), changes, map));
  const again = P.parseProject(files.map(f => ({ path: f.path, text: out.has(f.path) ? out.get(f.path) : f.text })));
  return { node: again.nodes.find(n => n.id === id), text: out.get('A.lean'), again };
};

test('editor: fields are rewritten in place, and a missing field is added to the tag; the reader reads back what was entered', () => {
  const r = editRound('lem:a', { statement: 'New $x$ with 𝒮.', title: 'A "quoted" title', proof: 'By induction.' });
  assert.equal(r.node.statement, 'New $x$ with 𝒮.');
  assert.equal(r.node.title, 'A "quoted" title');
  assert.equal(r.node.proof, 'By induction.');
  assert.ok(r.text.includes('(title := "A \\"quoted\\" title")\n  (proof := /-- By induction. -/)]'), 'added on a line of its own, indented like the tag');
  const b = editRound('lem:b', { proof: 'One line.' });
  assert.ok(b.text.includes('@[blueprint "lem:b" (statement := /-- B. -/) (proof := /-- One line. -/)]'), 'a one-line tag stays on one line');
  assert.equal(b.node.proof, 'One line.');
});

test('editor: hints are rewritten in one comment of the result’s own, added above it, or removed', () => {
  assert.deepEqual(E.ownHints(P.parseProject(editFixture()).nodes.find(n => n.id === 'lem:a')), { size: 'large' });
  const a = editRound('lem:a', { hints: { size: 'small', cluster: 'Group, one' } });
  assert.equal(a.node.size, 'small');
  assert.ok(a.text.startsWith('-- leanbrowse: cluster = {Group, one}, size = small\n/-- Doc. -/'));
  assert.ok(a.again.tree.children[0].children.some(c => c.kind === 'cluster' && c.title === 'Group, one'));
  const none = editRound('lem:a', { hints: {} });
  assert.ok(none.text.startsWith('/-- Doc. -/'), 'the line goes when no hint is left');
  assert.equal(none.node.size, undefined);
  const trailing = editRound('lem:b', { hints: {} });
  assert.ok(trailing.text.includes('theorem b : True := trivial\n'), 'a comment after code goes with the spaces before it');
  const c = editRound('lem:c', { hints: { main: 'yes' } });
  assert.ok(c.text.includes('trivial  -- leanbrowse: cluster = Old\n-- leanbrowse: main = yes\n@[blueprint "lem:c"'), 'a new hint line goes above the declaration');
  assert.equal(c.node.main, true);
});

test('editor: text that would break the file, and proof text from doc comments, are refused', () => {
  const files = editFixture(), map = new Map(files.map(f => [f.path, f.text])), p = P.parseProject(files), n = id => p.nodes.find(x => x.id === id);
  const why = (id, ch) => { try { E.regions(n(id), ch, map); return null; } catch (e) { return e.message; } };
  assert.match(why('lem:a', { statement: 'ends -/ here' }), /-\//);
  assert.match(why('lem:a', { title: 'a ] b' }), /title/);
  assert.match(why('lem:a', { statement: 'two\nlines' }), /one line/);
  assert.match(why('lem:c', { proof: 'new' }), /doc comments inside the proof/);
  assert.match(why('lem:a', { hints: { size: 'enormous' } }), /size/);
  assert.match(why('lem:a', { hints: { cluster: 'a{b' } }), /\{/);
  assert.match(why('lem:a', { hints: { cluster: 'two\nlines' } }), /one line/);
  let msg = null; try { E.apply(map, [{ file: 'A.lean', start: 3, end: 9, text: 'x' }, { file: 'A.lean', start: 5, end: 6, text: 'y' }]); } catch (e) { msg = e.message; }
  assert.match(msg || '', /same text/);
});

test('editor: a docstring is rewritten in place, or added right above the declaration, after a new hint line', () => {
  const a = editRound('lem:a', { doc: 'A new docstring.' });
  assert.equal(a.node.doc, 'A new docstring.');
  const c = editRound('lem:c', { doc: 'Now documented.', hints: { main: 'yes' } });
  assert.ok(c.text.includes('-- leanbrowse: main = yes\n/-- Now documented. -/\n@[blueprint "lem:c"'));
  assert.equal(c.node.doc, 'Now documented.');
  assert.equal(c.node.main, true);
});

test('editor: a tag shared by several results is changed once; a library declaration has no hints or docstring here', () => {
  const text = 'def a : Nat := 1\ndef b : Nat := 2\nattribute [blueprint (statement := /-- shared -/)] a b\nattribute [blueprint "ext" (statement := /-- e -/)] Nat.succ\n';
  const map = new Map([['A.lean', text]]), p = P.parseProject([lean('A.lean', text)]), n = id => p.nodes.find(x => x.id === id);
  const R = (id, ch) => E.regions(n(id), ch, map, id);
  const out = regs => { try { return [...E.apply(map, regs).values()][0]; } catch (e) { return 'refused: ' + e.message; } };
  assert.equal(out([...R('a', { statement: 'one' }), ...R('b', { statement: 'one' })]), text.replace('shared', 'one'), 'the same change asked for by both is made once');
  assert.equal(out([...R('a', { title: 'T' }), ...R('b', { title: 'T' })]), text.replace('shared -/)', 'shared -/) (title := "T")'), 'a missing field is added once, not twice');
  assert.match(out([...R('a', { title: 'A' }), ...R('b', { title: 'B' })]), /^refused: a and b share one tag, so they share its title/);
  assert.match(out([...R('a', { statement: 'one' }), ...R('b', { statement: 'two' })]), /share its statement/);
  const both = out([...R('a', { statement: 'one', hints: { size: 'large' } }), ...R('b', { hints: { cluster: 'B' } })]);
  assert.ok(both.includes('-- leanbrowse: size = large\ndef a') && both.includes('-- leanbrowse: cluster = B\ndef b') && both.includes('/-- one -/'), 'hints go above each declaration');
  assert.equal(E.ownDeclaration(n('ext')), false);
  for (const ch of [{ hints: { size: 'large' } }, { doc: 'D' }]) { let msg = null; try { R('ext', ch); } catch (e) { msg = e.message; } assert.match(msg || '', /library declaration/, JSON.stringify(ch) + ' (refused: no declaration in the project to hold it)'); }
  assert.equal(out(R('ext', { statement: 'From Mathlib.' })), text.replace('/-- e -/', '/-- From Mathlib. -/'), 'its tag can still be edited');
});

test('editor: the review shows each changed block of lines', () => {
  assert.deepEqual(E.diff('a\nb\nc\nd', 'a\nB\nc\nd\ne'), [{ line: 2, old: ['b'], new: ['B'] }, { line: 5, old: [], new: ['e'] }]);
});

test('editor: a new docstring or hint goes after `open … in`, and an indented declaration keeps its indentation', () => {
  const edited = (text, changes) => {
    const map = new Map([['A.lean', text]]);
    return [...E.apply(map, E.regions(P.parseProject([lean('A.lean', text)]).nodes[0], changes, map)).values()][0];
  };
  const result = '@[blueprint (statement := /-- s -/)]\ntheorem x : True := trivial\n';
  assert.equal(edited('open Nat in\nset_option autoImplicit false in\n' + result, { doc: 'D' }), 'open Nat in\nset_option autoImplicit false in\n/-- D -/\n' + result);
  assert.equal(edited('open Nat in\n' + result, { hints: { size: 'large' } }), 'open Nat in\n-- leanbrowse: size = large\n' + result);
  assert.equal(edited('namespace N\n  @[blueprint]\n  theorem x : True := trivial\nend N\n', { hints: { size: 'large' } }),
    'namespace N\n-- leanbrowse: size = large\n  @[blueprint]\n  theorem x : True := trivial\nend N\n');
});

test('editor: a string in quotes is shown as the reader reads it, \\n, \\t and \\\' too, and written back unchanged in meaning', () => {
  const inFile = String.raw`One\nand \'two\'\t\"three\" \\ \x41`;
  const source = `import Architect\n@[blueprint "a" (statement := "${inFile}")]\ntheorem a : True := trivial\n`;
  const read = text => P.parseProject([lean('A.lean', text)]).nodes[0];
  assert.equal(E.unquote(inFile), read(source).statement);
  const files = new Map([['A.lean', source]]);
  const changed = E.apply(files, E.regions(read(source), { statement: E.unquote(inFile) + ' four' }, files)).get('A.lean');
  assert.equal(read(changed).statement, read(source).statement + ' four');
  assert.ok(changed.includes(String.raw`"One\nand 'two'`), 'on one line, as it was');
});
