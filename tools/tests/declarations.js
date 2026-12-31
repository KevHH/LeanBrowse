/* LeanBrowse tests: what is read from a tagged declaration: its tag, its name, its kind; and whether a project is
 * LeanArchitect's (js/parser.js; js/parser/lean-text.js, lean-file.js, annotations.js and results.js; js/config.js;
 * an axiom's progress in js/graph.js). The helpers are in tools/tests.js. */
'use strict';

test('blueprint attribute: label, fields, closing bracket on its own line, other attributes', () => {
  const p = P.parseProject([lean('A.lean', `
namespace Foo
/-- Doc string. -/
@[simp, blueprint "foo:bar"
  (latexEnv := "lemma")
  (title := /-- A title -/)
  (statement := /-- If $x \\le y$ then (a) holds. -/)
  (proof := /-- Trivial, see \\ref{x}. -/)
]
private lemma bar (x : Nat) : x = x := by
  rfl
end Foo
`)]);
  assert.equal(p.nodes.length, 1);
  const n = p.nodes[0];
  assert.equal(n.id, 'foo:bar');
  assert.equal(n.name, 'Foo.bar');
  assert.equal(n.kind, 'lemma');
  assert.equal(n.title, 'A title');
  assert.equal(n.statement, 'If $x \\le y$ then (a) holds.');
  assert.equal(n.doc, 'Doc string.');
  assert.deepEqual(n.attrs, ['simp']);
  assert.ok(n.isPrivate);
  assert.match(n.code, /^private lemma bar/);
  assert.match(n.code, /rfl$/);
});

test('default labels: public is the Lean name, private is _private.<Module>.0.<Name>', () => {
  const p = P.parseProject([lean('Lib/M.lean', `
namespace N
@[blueprint (statement := /-- s -/)]
def a : Nat := 1
@[blueprint (statement := /-- s -/)]
private theorem b : a = 1 := rfl
end N
`)]);
  assert.deepEqual(names(p), ['N.a', '_private.Lib.M.0.N.b']);
  assert.deepEqual(uses(p, '_private.Lib.M.0.N.b'), ['N.a']);
});

test('modifiers on a line of their own keep the tag and docstring above them', () => {
  const p = P.parseProject([lean('Lib/M.lean', `/-- Doc of a. -/
@[blueprint "x" (statement := /-- s -/)]
noncomputable
def a : Nat := 1
@[blueprint (statement := /-- s -/)]
private
theorem b : True := trivial
`)]);
  assert.deepEqual(names(p), ['x', '_private.Lib.M.0.b']);
  assert.deepEqual([p.nodes[0].doc, p.nodes[1].isPrivate], ['Doc of a.', true]);
});

test('comments and strings do not create declarations or dependencies', () => {
  const p = P.parseProject([lean('A.lean', `
@[blueprint (statement := /-- s -/)]
def helper : Nat := 1
/- def ghost : Nat := helper -/
@[blueprint (statement := /-- mentions helper only in prose -/)]
def other : String := "helper" -- helper
`)]);
  assert.deepEqual(names(p), ['helper', 'other']);
  assert.deepEqual(uses(p, 'other'), []);
});

test('a section with modifiers opens a scope, so its end does not close the namespace around it', () => {
  const p = P.parseProject([lean('A.lean', `module
public import Mathlib
namespace Outer
@[expose] public section
@[blueprint (statement := /-- s -/)]
def one : Nat := 1
end
noncomputable section
@[blueprint (statement := /-- s -/)]
def two : Nat := 2
end
public meta section
end
@[blueprint (statement := /-- s -/)]
def three : Nat := 3
end Outer
`)]);
  assert.deepEqual(p.nodes.map(n => n.name), ['Outer.one', 'Outer.two', 'Outer.three']);
});

test('post-hoc tags: attribute [blueprint …] names, resolved like any name from where the line stands', () => {
  const files = [
    lean('Lib/Defs.lean', `namespace Foo
/-- The base, as its docstring says. -/
def base : Nat := 1
theorem base_eq : base = 1 := rfl
theorem base_pos : 0 < base := by decide
theorem lonely : True := trivial
end Foo
`),
    lean('Lib/Blueprint.lean', `import Lib.Defs
open Foo
attribute [blueprint "def:base" (title := "Base") (statement := /-- The base. -/)] base
attribute [simp, blueprint
  (statement := /-- Two at once. -/)] Foo.base_eq
  base_pos
attribute [simp] lonely
-- attribute [blueprint] lonely
attribute [local blueprint] lonely
`),
    lean('Lib/Elsewhere.lean', `attribute [blueprint] Foo.lonely
`),
  ];
  const p = P.parseProject(files);
  assert.equal(p.stats.mode, 'annotated');
  assert.deepEqual(names(p), ['def:base', 'Foo.base_eq', 'Foo.base_pos', 'Foo.lonely'], 'comments and local attributes do not tag');
  assert.deepEqual([p.nodes[3].kind, p.nodes[3].module], ['external', 'Lib.Elsewhere'], 'a file that cannot see the project’s Foo.lonely means a library declaration of that name');
  const base = p.nodes[0];
  assert.deepEqual([base.name, base.title, base.statement, base.doc, base.module], ['Foo.base', 'Base', 'The base.', 'The base, as its docstring says.', 'Lib.Defs']);
  assert.equal(p.nodes[2].statement, 'Two at once.');
  assert.deepEqual(uses(p, 'Foo.base_eq'), ['def:base']);
  const q = P.parseProject(files.concat([lean('blueprint/src/content.tex', String.raw`\chapter{Tagged elsewhere}
\inputleanmodule{Lib.Blueprint}
`)]));
  assert.deepEqual(q.tree.children.map(c => c.title), ['Tagged elsewhere', 'Not placed in the blueprint'], '\\inputleanmodule of the file with the attribute lines places what they tag; the tag in Lib/Elsewhere is not placed');
  assert.equal(q.tree.children[0].nodes.length, 3);
});

test('declarations that share a label are one result, with every source and every link', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint (statement := /-- base -/)]
theorem base : True := trivial
@[blueprint (statement := /-- other -/)]
theorem other : True := trivial
@[blueprint "thm:pair" (title := "Pair")]
theorem pair_one : True := by
  have := base
  sorry
/-- The second part. -/
@[blueprint "thm:pair" (title := "Not this") (statement := /-- The pair. -/) (proof := /-- By the two parts. -/)]
theorem pair_two : True := by
  have := other
  trivial
@[blueprint (statement := /-- uses -/)]
theorem user : True := by
  have := pair_two
  trivial
`)]);
  assert.deepEqual(names(p), ['base', 'other', 'thm:pair', 'user']);
  const n = p.nodes[2];
  assert.deepEqual([n.name, n.title, n.statement, n.proof], ['pair_one', 'Pair', 'The pair.', 'By the two parts.'], 'the first declaration speaks first; what it leaves out comes from the next that gives it');
  assert.ok(n.hasSorry, 'not finished while any part has sorry');
  assert.deepEqual(n.parts.map(x => [x.name, x.line, x.doc]), [['pair_two', 11, 'The second part.']]);
  assert.match(n.parts[0].code, /^theorem pair_two[\s\S]*trivial$/);
  assert.deepEqual(uses(p, 'thm:pair'), ['base', 'other'], 'links from every part');
  assert.deepEqual(uses(p, 'user'), ['thm:pair'], 'a link to any part is a link to the result');
});

test('proof text written as docstrings in the tactic block is the proof, when the tag gives none', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint "a" (statement := /-- a -/)]
theorem a (n : Nat) : n + 0 = n := by
  /-- By induction on $n$. -/
  induction n with
  | zero =>
    /-- The base case is immediate. -/
    rfl
  | succ k ih => simp
@[blueprint "b" (statement := /-- b -/) (proof := /-- Given. -/)]
theorem b : True := by
  /-- Not this. -/
  trivial
@[blueprint "c" (statement := /-- c -/)]
def c : Nat :=
  /-- A docstring inside a definition, which has no proof. -/
  1
`)]);
  assert.deepEqual(p.nodes.map(n => n.proof), ['By induction on $n$.\n\nThe base case is immediate.', 'Given.', '']);
});

test('environments beyond the usual five keep their own name', () => {
  const p = P.parseProject([lean('A.lean', ['sublemma', 'remark', 'assumption'].map(e => `@[blueprint (statement := /-- s -/) (latexEnv := "${e}")]\ntheorem t_${e} : True := trivial\n`).join(''))]);
  assert.deepEqual(p.nodes.map(n => n.kind), ['sublemma', 'remark', 'assumption']);
});

test('an axiom is an axiom, whatever its latexEnv says: assumed, never proved, and not unfinished', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint (statement := /-- s -/)]
axiom choice : True
@[blueprint (statement := /-- s -/) (latexEnv := "theorem")]
axiom other : True
`)]);
  assert.deepEqual(p.nodes.map(n => [n.kind, n.leanKind, n.hasSorry]), [['axiom', 'axiom', false], ['axiom', 'axiom', false]]);
  assert.deepEqual(G.build(p).progress, ['assumed', 'assumed'], 'the map shows both as assumed');
});

test('Lean code in a subfolder: module names count from the folder that holds the lakefile', () => {
  const files = [
    { path: 'lean/lakefile.toml', text: 'name = "clique"\n' },
    { path: 'scripts/docgen/lakefile.toml', text: 'name = "docgen"\n' },
    lean('lean/Clique/B.lean', '@[blueprint "b" (statement := /-- b -/)]\ntheorem b : True := trivial\n'),
    lean('lean/Clique/A.lean', 'import Clique.B\n@[blueprint "a" (statement := /-- a -/)]\ntheorem a : True := by\n  have := b\n  trivial\n'),
    lean('blueprint/src/content.tex', String.raw`\chapter{Clique}
\inputleanmodule{Clique.A}
\inputleanmodule{Clique.B}
`)];
  const p = P.parseProject(files);
  assert.deepEqual(p.nodes.map(n => n.module).sort(), ['Clique.A', 'Clique.B']);
  assert.deepEqual(uses(p, 'a'), ['b'], 'the import is understood, so the link between the files is drawn');
  assert.deepEqual(p.tree.children.map(c => c.title), ['Clique'], 'and the blueprint beside the Lean folder places both');
  const want = C.reader(C.DEFAULTS).want;
  assert.deepEqual(['lean/lakefile.toml', 'lakefile.toml', 'lean/lake-manifest.json', 'lean/README.md'].map(want), [true, true, true, false]);
});

test('a folder with no @[blueprint] tag draws nothing: LeanBrowse reads LeanArchitect projects only', () => {
  const p = P.parseProject([lean('Lib/A.lean', '/-- Doc. -/\ndef a : Nat := 1\ntheorem t : a = 1 := rfl\n')]);
  assert.equal(p.nodes.length, 0);
  assert.equal(p.stats.leanFiles, 1, 'the file was found, so the page can say that it has no tag');
  assert.equal(p.stats.declarations, 0, 'and nothing in it is read, as no result can lead there');
});

test('a project is LeanArchitect’s if a file imports Architect: Verso Blueprint has the same tag', () => {
  const tagged = '@[blueprint (statement := /-- s -/)] theorem a : True := trivial\n';
  const imports = head => P.parseProject([lean('A.lean', head + tagged)]).stats.importsArchitect;
  for (const head of ['import Architect\n', 'import Mathlib import Architect\n', 'import\n  Architect\n', 'module\npublic import Architect\n', 'import all Architect.Attribute\n',
    '/- Copyright -/ import Architect\n']) assert.equal(imports(head), true, head);
  for (const head of ['', 'import Mathlib\n', 'import Architecture\n', 'import VersoBlueprint\n', 'import Foo.Architect\n',
    '-- import Architect\n', '/- import Architect -/\n', '/- a /- nested -/ import Architect -/\n', 'def s := "import Architect"\n'])
    assert.equal(imports(head), false, head);
});

test('a Verso Blueprint project is told by its import, even if it uses LeanArchitect too', () => {
  const verso = head => P.parseProject([lean('A.lean', 'import Architect\n' + head), lean('B.lean', 'theorem b : True := trivial\n')]).stats.versoFile;
  for (const head of ['import VersoBlueprint\n', 'public import VersoBlueprint.Commands.Graph\n']) assert.equal(verso(head), 'A.lean', head);
  for (const head of ['', '-- import VersoBlueprint\n', '/-\nimport VersoBlueprint\n-/\n', 'import VersoBlueprintExtras\n']) assert.equal(verso(head), null, head);
});

test('tagged files that cannot see Architect are named in one warning', () => {
  const tagged = '@[blueprint (statement := /-- s -/)]\ntheorem a : True := trivial\n';
  const warnings = (...files) => P.parseProject(files.map(([path, text]) => lean(path, text))).warnings.map(w => w.path + ':' + w.line + ' ' + w.text);
  const base = ['Lib/Base.lean', '/- Copyright\n-/ import Mathlib import Architect\n'], middle = ['Lib/Middle.lean', 'import Lib.Base\n'];
  assert.deepEqual(warnings(base, middle, ['Lib/Use.lean', 'import Lib.Middle\n' + tagged]), [], 'seen through other files');
  const [one, ...none] = warnings(base, ['Draft.lean', '\n' + tagged], ['Lib/Plain.lean', 'theorem b : True := trivial\n'], ['Lib/Tag.lean', 'import Lib.Plain\nattribute [blueprint (statement := /-- s -/)] b\n']);
  assert.match(one, /^Draft\.lean:3 .*2 files/);
  assert.deepEqual(none, []);
  assert.match(warnings(base, ['Draft.lean', tagged])[0], /^Draft\.lean:2 /);
  assert.deepEqual(warnings(['A.lean', tagged]), [], 'no warning if no file imports it: then the project is not opened at all');
});

test('declarations may be indented, as inside a namespace', () => {
  const p = P.parseProject([lean('A.lean', `import Architect
namespace N
  /-- Doc of a. -/
  @[simp, blueprint (statement := /-- a -/)]
  theorem a : True := trivial

  namespace M
    open Foo in
    @[blueprint "lbl:b" (statement := /-- b -/) (uses := [a])]
    private theorem b : True := by
      open Classical in
      have h := a
      trivial
  end M

  section
    @[blueprint (statement := /-- c -/)] noncomputable def c : Nat :=
      let private_ := 1
      private_
  end
  theorem untagged : c = c := rfl
end N
@[blueprint (statement := /-- d -/)]
theorem d : N.c = N.c := N.untagged
`)]);
  assert.deepEqual(names(p), ['N.a', 'lbl:b', 'N.c', 'd']);
  assert.equal(p.nodes[0].doc, 'Doc of a.');
  assert.deepEqual(p.nodes[0].attrs, ['simp']);
  assert.ok(p.nodes[1].isPrivate && p.nodes[1].name === 'N.M.b');
  assert.deepEqual([uses(p, 'lbl:b'), uses(p, 'd')], [['N.a'], ['N.c']]);
});

test('indented fields, constructors and proof lines do not cut a declaration short', () => {
  const p = P.parseProject([lean('A.lean', `import Architect
@[blueprint (statement := /-- s -/)]
structure S where
  /-- The first field. -/
  @[simp] one : Nat
  private two : Nat
  /-- The last field. -/
  protected three : Nat
@[blueprint (statement := /-- t -/)]
inductive T where
  /-- A leaf. -/
  | leaf
  /-- A node. -/
  | node (l r : T)
@[blueprint (statement := /-- u -/)]
theorem u : 1 = 1 := by
  set_option maxRecDepth 100 in
  open Nat in
  #check 1
  rfl
`)]);
  assert.deepEqual(names(p), ['S', 'T', 'u']);
  assert.ok(p.nodes[0].code.endsWith('three : Nat') && p.nodes[1].code.endsWith('(l r : T)') && p.nodes[2].code.endsWith('rfl'));
});

test('security: a latexEnv that is not an environment name, or is named like a built-in property (constructor, toString), is ignored and reported; other plain names are kept', () => {
  const tag = (name, env) => `@[blueprint (statement := /-- s -/) (latexEnv := "${env.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}")]\ntheorem ${name} : True := trivial\n`;
  const p = P.parseProject([lean('A.lean', tag('a', HOSTILE) + tag('b', 'constructor') + tag('c', 'toString') + tag('d', 'theorem*') + tag('e', 'conjecture') + tag('f', 'my env'))]);
  assert.deepEqual(p.nodes.map(n => n.kind), ['theorem', 'theorem', 'theorem', 'theorem*', 'conjecture', 'theorem'], 'the kind falls back to what the Lean declaration says');
  assert.deepEqual(p.warnings.map(w => w.line), [2, 4, 6, 12], 'at the line of each declaration');
  assert.match(p.warnings[0].text, /^latexEnv “"'><i data-pwn=1><\/i><img src=x onerror…” is not the name of a LaTeX environment/);
});

test('security: a tag field named like the reader\'s own record or a built-in property is ignored, not fatal', () => {
  const p = P.parseProject([lean('A.lean', '@[blueprint "a" (spans := "x") (constructor := "y") (__proto__ := "z") (statement := /-- s -/)]\ntheorem a : True := trivial\n')]);
  assert.deepEqual(p.nodes.map(n => [n.id, n.statement]), [['a', 's']]);
  assert.ok(p.nodes[0].edit.fields.statement, 'the other fields are still read, with their places in the file');
});

test('a name in guillemets is one token: a quote, -- or /- inside it starts no string or comment', () => {
  const p = P.parseProject([lean('A.lean', 'namespace «say "hi"»\n@[blueprint "a" (statement := /-- a -/)]\ntheorem «x--y» : True := trivial\n@[blueprint "b" (statement := /-- b -/)]\ntheorem «it\'s /-» : True := «x--y»\nend «say "hi"»\n')]);
  assert.deepEqual(p.nodes.map(n => n.name), ['say "hi".x--y', 'say "hi".it\'s /-'], 'the names Lean gives them, without the guillemets');
  assert.deepEqual(uses(p, 'b'), ['a']);
});

test('a label that is also the Lean name of another result belongs to the result that has it', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint "lem:x"]
theorem foo : True := trivial
@[blueprint "foo"]
theorem bar : True := trivial
@[blueprint (statement := /-- By \\ref{foo} and \\ref{baz}. -/)]
theorem t : True := trivial
@[blueprint "lem:y"]
theorem baz : True := trivial
`)]);
  assert.deepEqual(p.nodes.map(n => [n.id, n.name]), [['lem:x', 'foo'], ['foo', 'bar'], ['t', 't'], ['lem:y', 'baz']]);
  assert.deepEqual(uses(p, 't'), ['foo'], 'a Lean name stands for its result only where it is no label; baz comes later');
});

test('`open … in` and `set_option … in` may stand on the line of the declaration', () => {
  const p = P.parseProject([lean('A.lean', `namespace N
@[blueprint]
theorem one : True := trivial
end N
open N in @[blueprint] theorem two : True := one
set_option maxHeartbeats 400000 in omit [Fintype (Fin 1)] in theorem helper : True := two
variable (f : ∑ i in s, i = 0)
@[blueprint] theorem three : True := helper
namespace M
  open N in /- note -/ @[blueprint] theorem four : True := one
end M
`)]);
  assert.deepEqual(names(p), ['N.one', 'two', 'three', 'M.four']);
  assert.deepEqual([uses(p, 'two'), uses(p, 'three'), uses(p, 'M.four')], [['N.one'], ['two'], ['N.one']]);
});

test('a quote as a character, and a raw string that ends in a backslash, do not start a string', () => {
  const p = P.parseProject([lean('A.lean', String.raw`@[blueprint]
def q : Char := '"'
@[blueprint]
def e (x' : Char) := x' = '\"' ∨ x' = 'a'
@[blueprint]
def path : String := r"C:\"
@[blueprint]
def hashes : String := r#"say "theorem no : True" "#
@[blueprint]
def error := throwError"plain \" -- text"
@[blueprint]
theorem last : path = path := rfl
`)]);
  assert.deepEqual(names(p), ['q', 'e', 'path', 'hashes', 'error', 'last']);
  assert.deepEqual(uses(p, 'last'), ['path']);
});

test('comments and brackets inside a tag do not cut it short', () => {
  const p = P.parseProject([lean('A.lean', `@[simp, -- a note
  blueprint /- its label: -/ "lem (a)" -- and (more
  -- leanbrowse: size = large
  (title := "One)") (statement := /-- s -/ /- why -/) (latexEnv := "lemma")]
theorem a : True := trivial
@[blueprint (uses := ["lem (a)"]) (title := "Two") (proof := /-- p -/)]
theorem b : True := trivial
`)]);
  const [a, b] = p.nodes;
  assert.deepEqual([a.id, a.title, a.statement, a.kind, a.size, a.attrs.join()], ['lem (a)', 'One)', 's', 'lemma', 'large', 'simp']);
  assert.deepEqual([b.id, b.title, b.proof, uses(p, 'b').join()], ['b', 'Two', 'p', 'lem (a)']);
});

test('a tag with two labels or two uses fields is read as LeanArchitect does', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint "first" (latexLabel := "second")]
theorem a : True := trivial
@[blueprint]
theorem b : True := trivial
@[blueprint (uses := [a]) (uses := [b])]
theorem c : True := trivial
`)]);
  assert.deepEqual([names(p), uses(p, 'c')], [['second', 'b', 'c'], ['b', 'second']], 'latexLabel wins, and uses add up');
});

test('blueprint? is read as blueprint is: LeanArchitect only prints what it read besides', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint]
theorem a : True := trivial
@[blueprint? "lbl:b" (statement := /-- s -/) (uses := [a])]
theorem b : True := trivial
@[simp, blueprint ? (title := "C")]
theorem c : True := trivial
theorem d : True := trivial
attribute [blueprint? "lbl:d" (statement := /-- t -/)] d
`)]);
  assert.deepEqual(p.nodes.map(n => [n.id, n.statement, n.title]), [['a', '', null], ['lbl:b', 's', null], ['c', '', 'C'], ['lbl:d', 't', null]]);
  assert.deepEqual(uses(p, 'lbl:b'), ['a']);
});

test('each part of a namespace or section name is a scope of its own, as in Lean', () => {
  const t = name => `@[blueprint]\ntheorem ${name} : True := trivial\n`;
  const p = P.parseProject([lean('A.lean', 'namespace A.B\n' + t('one') + 'end B\n' + t('two') + 'end A\n' + t('three') +
    'namespace A\nnamespace «B.C»\n' + t('four') + 'end A.«B.C»\n' + t('five') + 'namespace D\nsection\nsection S\n' + t('six') + 'end S\nend\n' + t('seven') + 'end D\n' + t('eight'))]);
  assert.deepEqual(names(p), ['A.B.one', 'A.two', 'three', 'A.B.C.four', 'five', 'D.six', 'D.seven', 'eight']);
});

test('a command starts with a whole word: a field may be called end’ or section’, and a proof may use instance₂', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint]
def foo : Nat := 1
namespace N
@[blueprint]
structure Seg where
  start : Nat
  end' : Nat
  section' : start = foo
@[blueprint]
theorem a : True := by
  exact
    instance₂ 1
  exact foo
end N
`)]);
  assert.deepEqual([names(p), uses(p, 'N.Seg'), uses(p, 'N.a')], [['foo', 'N.Seg', 'N.a'], ['foo'], ['foo']]);
  assert.ok(p.nodes[2].code.endsWith('exact foo'));
});

test('nothing inside brackets is a command: attributes over several lines, quotations in macros', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint "d",
  instance]
def d : Inhabited Nat := ⟨0⟩
@[blueprint "c", reducible,
class,
export my_c] def c : Nat := if '(' = '[' then 0 else 1
macro "make" n:ident : command => \`(
namespace Ghost
@[blueprint "ghost"]
theorem d : True := trivial
  end $n)
@[blueprint "e" (statement := /-- e -/)]
theorem e : c = c := d
`)]);
  assert.deepEqual([names(p), p.nodes[2].name, uses(p, 'e')], [['d', 'c', 'e'], 'e', ['c', 'd']]);
});

test('what follows an indented declaration is not part of it, however the next command starts', () => {
  const p = P.parseProject([lean('A.lean', `namespace X
  @[blueprint]
  structure A where
    /-- a field -/
    x : Nat
  deriving Repr
  @[blueprint]
  theorem b : True := by
    set_option maxRecDepth 100 in
    #check 1
    trivial
  #print axioms A
  deriving instance Repr for A
  @[blueprint]
  theorem c : True := trivial
  set_option pp.all true
  open A
end X
@[blueprint]
theorem d : True := trivial
  /-- Deeper than the one before, but it is a theorem. -/
  @[blueprint]
  theorem e : True := trivial
`)]);
  assert.deepEqual(names(p), ['X.A', 'X.b', 'X.c', 'd', 'e']);
  assert.deepEqual(p.edges, []);
  assert.deepEqual(p.nodes.map(n => n.code.split('\n').pop().trim()), ['deriving Repr', 'trivial', 'theorem c : True := trivial', 'theorem d : True := trivial', 'theorem e : True := trivial']);
});

test('security: files with thousands of odd lines are read in seconds, not hours', () => {
  const many = (text, n = 20000) => text.repeat(n);
  const odd = {
    'set_option in': many('  set_option a 1 in\n'), 'bars': 'theorem a\n' + many('|\n'), 'open attributes': many('  @[\n'), 'doc comments': many('  /---/\n'),
    'a long name': 'def a := ' + many('a.') + 'a', 'sections': many('section\n') + many('def a := b\n'), 'namespaces': many('namespace A\n') + 'def a := b\n',
    'opened': many('open A\n') + many('def a := b\n'), 'variables': Array.from({ length: 5000 }, (_, i) => `variable (a${i} : b)\n`).join('') + many('def a := b\n', 5000),
    'docs in proofs': many('def a := b\n  /-- x -/\n  c\n'), 'same name': many('def a := a\n'),
  };
  for (const [what, text] of Object.entries(odd)) {
    const started = performance.now();
    P.parseProject([lean('A.lean', text)]);
    assert.ok(performance.now() - started < 2000, what + ' took ' + Math.round(performance.now() - started) + ' ms');
  }
});
