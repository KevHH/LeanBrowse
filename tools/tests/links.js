/* LeanBrowse tests: which result uses which (js/parser.js; js/parser/lean-text.js, annotations.js, mentions.js,
 * results.js and links.js; js/graph.js). The helpers are in tools/tests.js. */
'use strict';

test('of a large library, only the files that a result can lead to are read, and the links are the same', () => {
  const library = Array.from({ length: 300 }, (_, i) => lean(`Lib/M${i}.lean`,
    (i ? `import Lib.M${i - 1}\n` : '') + `theorem step${i} : True := ${i ? 'step' + (i - 1) : 'base'}\n`));
  const files = tail => [
    lean('Base.lean', 'import Architect\n@[blueprint "base"]\ntheorem base : True := trivial\n'),
    lean('Lib/M0.lean', 'import Base\ntheorem step0 : True := base\n'), ...library.slice(1),
    lean('Top.lean', 'import Architect\nimport Lib.M4\n@[blueprint "top"]\ntheorem top : True := step4\n' + tail),
  ];
  const p = P.parseProject(files(''));
  assert.deepEqual(uses(p, 'top'), ['base'], 'through five results without a tag, in five files');
  assert.equal(p.stats.leanFiles, 302);
  assert.equal(p.stats.declarations, 7, 'Base, Lib.M0 to Lib.M4 and Top are read');
  const late = P.parseProject([...files('attribute [blueprint "third"] step3\n'),
    lean('Hint.lean', 'import Lib.M9\n-- leanbrowse: chapter = Late\n')]);
  assert.deepEqual([uses(late, 'top'), uses(late, 'third')], [['third'], ['base']], 'a tag given later counts too');
  assert.equal(late.stats.declarations, 12, 'and what a file with a hint imports is read');
});

test('names resolve through namespaces, open, and only to declarations Lean could see', () => {
  const p = P.parseProject([
    lean('A.lean', `
namespace X
@[blueprint (statement := /-- s -/)]
def base : Nat := 1
end X
@[blueprint (statement := /-- s -/)]
def late : Nat := 2
`),
    lean('B.lean', `
import A
open X
@[blueprint (statement := /-- s -/)]
theorem viaOpen : base = 1 := rfl
@[blueprint (statement := /-- s -/)]
theorem early : True := by
  have := laterOne
  trivial
@[blueprint (statement := /-- s -/)]
theorem laterOne : True := trivial
`),
    lean('C.lean', `
@[blueprint (statement := /-- s -/)]
theorem noImport : X.base = 1 := rfl
`),
  ]);
  assert.deepEqual(uses(p, 'viaOpen'), ['X.base']);
  assert.deepEqual(uses(p, 'early'), [], 'a later declaration in the same file is not a dependency');
  assert.deepEqual(uses(p, 'noImport'), [], 'a module that is not imported is not visible');
});

test('a protected declaration is found only by a name with a part of its namespace, as in Lean', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint] theorem comm : 2 = 2 := rfl
namespace N.M
@[blueprint] protected theorem comm : 1 = 1 := comm
@[blueprint] theorem short : 2 = 2 := comm
@[blueprint] theorem dotted : 1 = 1 := M.comm
end N.M
open N.M
@[blueprint] theorem opened : 2 = 2 := comm
`)]);
  assert.deepEqual(['N.M.comm', 'N.M.short', 'N.M.dotted', 'opened'].map(name => uses(p, name)),
    [['comm'], ['comm'], ['N.M.comm'], ['comm']]);
  assert.ok(!p.nodes[1].recursive, 'nor does it use itself by its short name');
});

test('`_root_.b` is the b at the root, and an attribute command takes a name with spaces in guillemets', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint] def b := 1
def «tag me now» : Nat := 1
attribute [blueprint "now"] «tag me now»
namespace N
@[blueprint] def b := 2
def h := _root_.b
@[blueprint] def r := h
@[blueprint] def s := «tag me now»
end N
`)]);
  assert.deepEqual([uses(p, 'N.r'), uses(p, 'N.s')], [['b'], ['now']]);
  assert.ok(!p.nodes.some(node => node.external), 'no result of a library is made up');
});

test('a private declaration is found in its own file, however many files have one of the same name', () => {
  const files = Array.from({ length: 60 }, (_, k) =>
    lean(`M${k}.lean`, `private def h := ${k}\n@[blueprint] def r${k} := h\n@[blueprint] private def tagged := ${k}\n@[blueprint] def s${k} := tagged\n`));
  const p = P.parseProject(files);
  assert.deepEqual(p.nodes.filter(n => /^r/.test(n.name) && n.usesUntagged !== 1).map(n => n.name), []);
  assert.equal(p.edges.length, 60);
});

test('`open scoped` opens no names, as in Lean, on a line of its own or before `in`', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint] theorem N.bar : 1 = 1 := rfl
@[blueprint] theorem bar : 2 = 2 := rfl
open scoped N in
@[blueprint] theorem before : 2 = 2 := bar
open scoped N
@[blueprint] theorem after : 2 = 2 := bar
open N
@[blueprint] theorem opened : 1 = 1 := bar
`)]);
  assert.deepEqual(['before', 'after', 'opened'].map(name => uses(p, name)), [['bar'], ['bar'], ['N.bar']]);
});

test('`open N (a)` is read as `open N`, in the order of the commands, and also finds a protected N.a by its short name', () => {
  const p = P.parseProject([lean('A.lean', `namespace N
@[blueprint] protected theorem comm : 1 = 1 := rfl
@[blueprint] protected theorem late : 1 = 1 := rfl
@[blueprint] theorem «key fact» : True := by sorry
@[blueprint] inductive Color where | red | blue
@[blueprint] theorem A.x : True := trivial
end N
@[blueprint] theorem M.A.x : True := trivial
@[blueprint] protected theorem M.comm : 2 = 2 := rfl
open N (comm late) in
@[blueprint] theorem before : 1 = 1 := comm
section
open N (comm late)
open M
@[blueprint] theorem after : 1 = 1 := comm
attribute [blueprint "tagged"] late
end
section
open N («key fact» Color.red A.x)
open M
@[blueprint] theorem quoted : True := «key fact»
@[blueprint] def constructor := Color.red
@[blueprint] theorem first : True := A.x
end
section
@[blueprint] protected theorem M.N.late : 2 = 2 := rfl
open M.N
open N (late)
@[blueprint] theorem other : 1 = 1 := late
end
open N
@[blueprint] theorem whole : 1 = 1 := comm
`)]);
  assert.deepEqual(['before', 'after', 'quoted', 'constructor', 'first', 'whole', 'other'].map(name => uses(p, name)),
    [['N.comm'], ['N.comm'], ['N.key fact'], ['N.Color'], ['N.A.x'], [], ['N.late']]);
  assert.ok(!p.nodes.some(node => node.external), 'an attribute command finds such a name too');
});

test('module system: public, meta and all imports count as imports', () => {
  const base = lean('Lib/Base.lean', `module
@[blueprint (statement := /-- s -/)]
public def base : Nat := 1
`);
  const user = (path, line) => lean(path, `module
${line}
@[blueprint (statement := /-- s -/)]
public theorem ${path.slice(4, -5)} : base = 1 := rfl
`);
  const p = P.parseProject([base,
    user('Lib/Pub.lean', 'public import Lib.Base'), user('Lib/Meta.lean', 'meta import Lib.Base'),
    user('Lib/PubMeta.lean', 'public meta import Lib.Base'), user('Lib/All.lean', 'import all Lib.Base'),
    user('Lib/Priv.lean', 'private import Lib.Base'), user('Lib/Plain.lean', 'import Lib.Base'),
    user('Lib/None.lean', '-- public import Lib.Base')]);
  for (const name of ['Pub', 'Meta', 'PubMeta', 'All', 'Priv', 'Plain']) assert.deepEqual(uses(p, name), ['base'], name);
  assert.deepEqual(uses(p, 'None'), [], 'an import in a comment is not an import');
});

test('mutual blocks: links run both ways, at the margin or indented; nothing links to itself', () => {
  const p = P.parseProject([lean('A.lean', `namespace N
mutual
@[blueprint (statement := /-- e -/)]
def even : Nat → Bool
  | 0 => true
  | n+1 => odd n
@[blueprint (statement := /-- o -/)]
def odd : Nat → Bool
  | 0 => false
  | n+1 => even n
end
mutual
  /-- A tree. -/
  @[blueprint (statement := /-- t -/)]
  inductive Tree
    | node : Forest → Tree
  @[blueprint (statement := /-- f -/)]
  inductive Forest
    | nil : Forest
    | cons : Tree → Forest → Forest
end
@[blueprint (statement := /-- p -/)]
partial def loop (n : Nat) : Nat := loop (n + 1)
@[blueprint (statement := /-- u -/)]
unsafe def spin (n : Nat) : Nat := spin n
@[blueprint (statement := /-- a -/)]
def after : Bool := even 2
end N
`)]);
  assert.deepEqual(names(p), ['N.even', 'N.odd', 'N.Tree', 'N.Forest', 'N.loop', 'N.spin', 'N.after'], 'the end of a mutual block does not close the namespace');
  assert.deepEqual([uses(p, 'N.even'), uses(p, 'N.odd'), uses(p, 'N.Tree'), uses(p, 'N.Forest')], [['N.odd'], ['N.even'], ['N.Forest'], ['N.Tree']]);
  assert.deepEqual([uses(p, 'N.loop'), uses(p, 'N.spin'), uses(p, 'N.after')], [[], [], ['N.even']]);
  assert.equal(p.nodes[2].doc, 'A tree.', 'an indented docstring inside a mutual block belongs to its declaration');
  assert.ok(p.nodes[0].mutual && p.nodes[0].mutual === p.nodes[1].mutual && p.nodes[2].mutual !== p.nodes[0].mutual && !p.nodes[4].mutual, 'results record which mutual block they are in');
});

test('`open … in` before a doc comment still applies to the declaration after it', () => {
  const p = P.parseProject([lean('A.lean', 'namespace N.M\n@[blueprint]\ntheorem target : True := trivial\nend N.M\nopen N.M in\n/-- Doc. -/\n@[blueprint]\ntheorem user : True := target\n')]);
  assert.deepEqual(uses(p, 'user'), ['N.M.target']);
  assert.equal(p.nodes.find(n => n.id === 'user').doc, 'Doc.', 'and the doc comment is still the declaration’s');
});

test('a result whose own code uses itself is marked recursive; a type that names itself is not', () => {
  const t = (decl) => '@[blueprint (statement := /-- s -/)]\n' + decl + '\n';
  const p = P.parseProject([lean('A.lean', `namespace N
` + t('partial def loop (n : Nat) : Nat := loop (n + 1)') + t('unsafe def spin (n : Nat) : Nat := spin n') + t(`def half : Nat → Nat
  | 0 => 0
  | n + 2 => half n + 1
  | _ => 0`) + t(`theorem le_self' : ∀ n : Nat, n ≤ n
  | 0 => Nat.le_refl 0
  | n + 1 => Nat.succ_le_succ (le_self' n)`) + t(`inductive Tree
  | leaf : Tree
  | node : Tree → Tree → Tree`) + t('def plain (looped : Nat) : Nat := looped') + `end N
`)]);
  assert.deepEqual(p.nodes.map(n => [n.short, !!n.recursive]), [['loop', true], ['spin', true], ['half', true], ["le_self'", true], ['Tree', false], ['plain', false]]);
  assert.deepEqual(p.edges, [], 'and still no link from a result to itself');
  assert.deepEqual(p.nodes.map(n => n.unchecked || null), ['partial', 'unsafe', null, null, null, null], 'partial and unsafe results are marked as not checked by Lean');
});

test('the untagged declarations to check: those that results lead to and that are not proved, in the order of the files', () => {
  const { untagged, nodes } = P.parseProject([lean('A.lean', `
axiom choice : True
private def one : Nat := 1
def unused : Nat := 1
theorem known : one = 1 := rfl
partial def even : Nat → Nat := fun n => even one
@[blueprint] theorem t : even 0 = 1 := by have := known; exact choice
`), lean('B.lean', `import A
/-- its doc -/
@[simp] lemma late : True := by admit
@[blueprint] theorem u : True := late
`)]);
  assert.deepEqual(untagged.map(d => [d.name, d.leanKind, d.file, d.line, d.hasSorry, d.isPrivate, d.unchecked]), [
    ['choice', 'axiom', 'A.lean', 2, false, false, undefined], ['one', 'def', 'A.lean', 3, false, true, undefined],
    ['even', 'def', 'A.lean', 6, false, false, 'partial'], ['late', 'lemma', 'B.lean', 3, true, false, undefined]]);
  const late = untagged[3];
  assert.deepEqual([late.doc, late.attrs, late.code.trim(), late.x, late.resultNames],
    ['its doc', ['simp'], 'lemma late : True := by admit', [], []], 'with what the page needs to show the code');
  assert.deepEqual(nodes.map(node => node.usesUntagged), [3, 1], 'and each result says how many it names itself');
});

test('a result is proved if all its declarations are theorems or lemmas, and it is finished', () => {
  const p = P.parseProject([lean('A.lean', `
@[blueprint] theorem a : True := trivial
@[blueprint] lemma b : True := sorry
@[blueprint] def c : Nat := 1
@[blueprint (latexEnv := "theorem")] instance d : Inhabited Nat := ⟨1⟩
@[blueprint "e"] theorem e1 : True := trivial
@[blueprint "e"] def e2 : Nat := 1
@[blueprint] axiom f : True
theorem gap : True := sorry
@[blueprint] theorem g : True := gap
`)]);
  assert.deepEqual(p.nodes.filter(node => node.isProved).map(node => node.id), ['a']);
  assert.deepEqual(p.nodes.find(node => node.id === 'e').parts.map(part => [part.name, part.leanKind]), [['e2', 'def']]);
});

test('links through untagged helpers in a mutual block reach what any of them uses', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint (statement := /-- t -/)]
theorem target : True := trivial
mutual
def h1 : Nat → Bool
  | 0 => true
  | n+1 => h2 n
def h2 : Nat → Bool
  | 0 => (fun _ => false) target
  | n+1 => h1 n
end
@[blueprint (statement := /-- one -/)]
def viaOne : Bool := h1 3
@[blueprint (statement := /-- two -/)]
def viaTwo : Bool := h2 3
`)]);
  assert.deepEqual([uses(p, 'viaOne'), uses(p, 'viaTwo')], [['target'], ['target']]);
});

test('a cycle (files that import each other) makes no link into it look implied', () => {
  const t = (name, body) => '@[blueprint (statement := /-- s -/)]\ntheorem ' + name + ' : True := by\n  ' + body + '\n';
  const p = P.parseProject([
    lean('A.lean', 'import B\n' + t('a1', 'have := b1\n  trivial')),
    lean('B.lean', 'import A\n' + t('b1', 'have := a1\n  trivial')),
    lean('C.lean', 'import A\nimport B\n' + t('x', 'trivial') + t('y', 'have := x\n  trivial') + t('c', 'have := a1\n  have := b1\n  have := x\n  have := y\n  trivial')),
  ]);
  assert.deepEqual([uses(p, 'a1'), uses(p, 'b1')], [['b1'], ['a1']]);
  const g = G.build(p), v = g.view(2), at = id => g.idIndex.get(id), out = id => v.out[at(id)].map(i => p.nodes[i].id).sort();
  assert.deepEqual(out('c'), ['a1', 'b1', 'x', 'y'], 'no link is ever left out');
  assert.deepEqual([...v.implied[at('c')]].map(i => p.nodes[i].id), ['x'], 'through y');
  assert.deepEqual(out('a1'), ['b1']);
  assert.deepEqual(g.readingOrder(v, at('c')).map(i => p.nodes[i].id), ['a1', 'b1', 'x', 'y', 'c'], 'inside a cycle, reading order decides');
});

test('uses and proofUses: names and labels add links, and nothing takes a link from the code away', () => {
  const t = (head, name, body) => '@[blueprint' + head + ']\ntheorem ' + name + ' : True := by\n  ' + body + '\n';
  const p = P.parseProject([
    lean('Lib/A.lean', `namespace Q
@[blueprint (statement := /-- a -/)]
theorem a : True := trivial
@[blueprint "lbl:b" (statement := /-- b -/)]
theorem b : True := trivial
@[blueprint (statement := /-- c -/)]
theorem c : True := trivial
theorem helper : True := c
end Q
open Q
` + t(' (statement := /-- d -/) (uses := [a, "lbl:b", helper]) (proofUses := [-c, Q.nowhere])', 'd', 'have := c\n  sorry')
  + t(' (statement := /-- e -/) (proofUses := [-"lbl:b"])', 'e', 'have := b\n  have := a\n  trivial')
  + `@[blueprint (statement := /-- f -/) (uses := [-a]) (proofUses := [c])]
def f : Prop := Q.a = Q.a
theorem g : True := Q.a
`),
    lean('Lib/B.lean', `import Lib.A
namespace Q
attribute [blueprint (statement := /-- g -/) (uses := [b])] g
end Q
`)]);
  assert.deepEqual(uses(p, 'd'), ['Q.a', 'Q.c', 'lbl:b'], 'given names and labels are added; an untagged name is dropped; -c, used in the code, stays');
  const flag = (a, b) => p.edges.find(e => p.nodes[e[0]].id === a && p.nodes[e[1]].id === b)[2];
  assert.equal(flag('d', 'Q.a') & (P.FLAGS.STATEMENT | P.FLAGS.GIVEN), P.FLAGS.STATEMENT | P.FLAGS.GIVEN, 'a given link is marked as given, in the statement');
  assert.deepEqual(uses(p, 'e'), ['Q.a', 'lbl:b'], 'nor does -"label" take one away');
  assert.deepEqual(uses(p, 'f'), ['Q.a'], 'a definition has no proof, so its proofUses is ignored');
  assert.equal(flag('d', 'Q.a') & P.FLAGS.AUTHOR, P.FLAGS.AUTHOR, 'only the author says so');
  assert.equal(flag('d', 'Q.c') & P.FLAGS.AUTHOR, 0, 'the code shows it');
  assert.equal(flag('g', 'lbl:b') & P.FLAGS.AUTHOR, P.FLAGS.AUTHOR);
  assert.deepEqual(uses(p, 'g'), ['Q.a', 'lbl:b'], 'a post-hoc tag resolves names where it stands');
});

test('uses: a minus sign may stand before any entry, after a comma and spaces too, as in LeanArchitect', () => {
  assert.deepEqual(P.readUsesField('[a, -b]'), [{ name: 'a', isExcluded: false }, { name: 'b', isExcluded: true }]);
  assert.deepEqual(P.readUsesField('[a, -"x"]'), [{ name: 'a', isExcluded: false }, { label: 'x', isExcluded: true }]);
  assert.deepEqual(P.readUsesField('[- c,-d]'), [{ name: 'c', isExcluded: true }, { name: 'd', isExcluded: true }]);
  const p = P.parseProject([lean('A.lean', '@[blueprint "x"]\ntheorem b : True := trivial\n@[blueprint]\ntheorem a : True := trivial\n' +
    '@[blueprint (uses := [a, -"x"])]\ntheorem t : True := trivial\n')]);
  assert.deepEqual(uses(p, 't'), ['a'], 'a label with a minus sign adds no link');
});

test('dot notation: binder types, structure parents, result types', () => {
  const p = P.parseProject([lean('A.lean', `
@[blueprint (statement := /-- s -/)]
structure Base where
  x : Nat
@[blueprint (statement := /-- s -/)]
structure Child extends Base where
  y : Nat
@[blueprint (statement := /-- s -/)]
theorem Base.pos (h : Base) : 0 ≤ h.x := Nat.zero_le _
@[blueprint (statement := /-- s -/)]
theorem Child.also (h : Child) : True := trivial
@[blueprint (statement := /-- s -/)]
theorem mkChild : Child := sorry
@[blueprint (statement := /-- s -/)]
theorem useField (c : Child) : 0 ≤ c.x := c.pos
@[blueprint (statement := /-- s -/)]
theorem useResult : True := mkChild.also
`)]);
  assert.deepEqual(uses(p, 'useField'), ['Base.pos', 'Child']);
  assert.deepEqual(uses(p, 'useResult'), ['Child.also', 'mkChild']);
  assert.ok(p.nodes.find(n => n.id === 'mkChild').hasSorry);
});

test('h.toFoo is the parent structure Foo, unless a declaration toFoo of the project fits, as in QECLean', () => {
  const p = P.parseProject([lean('A.lean', `
@[blueprint]
structure Base where
  n : Nat
@[blueprint]
theorem Base.pos (b : Base) : 0 < b.n + 1 := Nat.succ_pos _
@[blueprint]
structure Child extends Base where
  m : Nat
@[blueprint]
structure Presentation where
  k : Nat
@[blueprint]
def Presentation.toCode (p : Presentation) : Base := ⟨p.k⟩
@[blueprint]
def presentation : Presentation := ⟨1⟩
@[blueprint]
theorem parent (c : Child) : 0 < c.n + 1 := c.toBase.pos
@[blueprint]
theorem known (p : Presentation) : 0 < p.k + 1 := p.toCode.pos
@[blueprint]
theorem guessed : 0 < 2 := (presentation).toCode.pos
@[blueprint]
theorem typeAfterGuess (F : Nat) (p : F.Presentation) : 0 < 2 := p.toCode.pos
`)]);
  assert.deepEqual(uses(p, 'parent'), ['Base.pos', 'Child'], 'no declaration is called toBase: c.toBase is a Base');
  assert.deepEqual(uses(p, 'known'), ['Base.pos', 'Presentation', 'Presentation.toCode'],
    'p.toCode is Presentation.toCode, whose value is a Base');
  assert.deepEqual(uses(p, 'guessed'), ['Presentation.toCode', 'presentation'],
    'the type of (presentation) is not read, so the only toCode is likely meant');
  assert.deepEqual(uses(p, 'typeAfterGuess'), ['Base.pos', 'Presentation.toCode'],
    'F.Presentation is no declaration, so toCode is a guess; .pos belongs to the type of its value, as in QECLean');
  const flags = (a, b) => p.edges.find(e => p.nodes[e[0]].id === a && p.nodes[e[1]].id === b)[2];
  assert.deepEqual([flags('known', 'Presentation.toCode'), flags('guessed', 'Presentation.toCode')].map(f => !!(f & P.FLAGS.GUESS)),
    [false, true]);
});

test('the reader notes where each name of a result stands in the code, and which result it means', () => {
  const p = P.parseProject([lean('A.lean', `namespace Inputs
@[blueprint]
def a₁ : Nat := 1
end Inputs
@[blueprint]
def a₁ : Nat := 2
@[blueprint]
structure S where
  n : Nat
@[blueprint]
theorem S.pos (s : S) : 0 < s.n + 1 := Nat.succ_pos _
@[blueprint]
def «odd name» : Nat := 3
theorem helper : True := trivial
@[blueprint]
theorem t (s : S) : Inputs.a₁ + 1 = a₁ ∧ «odd name» = 3 := ⟨rfl, s.pos, S.pos s, helper⟩
@[blueprint "pair"]
theorem p1 : a₁ = 2 := rfl
@[blueprint "pair"]
theorem p2 : Inputs.a₁ = 1 := rfl
`)]);
  const node = id => p.nodes.find(n => n.id === id);
  assert.deepEqual(resultNamesIn(p, node('t')),
    ['S → S', 'Inputs.a₁ → Inputs.a₁', 'a₁ → a₁', '«odd name» → odd name', 'pos → S.pos', 'S.pos → S.pos'],
    'a₁ is the one at the root, not Inputs.a₁; of s.pos only pos; helper is no result');
  assert.deepEqual([resultNamesIn(p, node('pair')), resultNamesIn(p, node('pair').parts[0])],
    [['a₁ → a₁'], ['Inputs.a₁ → Inputs.a₁']], 'each declaration of a result has its own');
});

test('statement and proof uses are told apart; prose citations become edges', () => {
  const F = P.FLAGS;
  const p = P.parseProject([lean('A.lean', `
@[blueprint (statement := /-- s -/)]
def D : Prop := True
@[blueprint (statement := /-- s -/)]
theorem L : True := trivial
@[blueprint "inst" (statement := /-- s -/)]
instance : Inhabited Nat := ⟨0⟩
@[blueprint (statement := /-- s -/) (proof := /-- By \\Cref{L, inst} and \\ref{T}. -/)]
theorem T : D := L
`)]);
  const flag = b => p.edges.find(e => p.nodes[e[0]].id === 'T' && p.nodes[e[1]].id === b)[2];
  assert.equal(flag('D'), F.STATEMENT);
  assert.equal(flag('L'), F.PROOF | F.CITED);
  assert.equal(flag('inst'), F.PROOF | F.CITED | F.AUTHOR, 'an instance never named in code is still found through the citation');
  assert.equal(p.stats.citedTotal, 2);
  assert.equal(p.stats.citedRecovered, 1);
});

test('a citation counts as shown by the code only if the code shows its link, however often it is cited', () => {
  const p = P.parseProject([lean('A.lean', `import Architect
@[blueprint (statement := /-- s -/)]
theorem B : True := trivial
@[blueprint (statement := /-- By \\ref{B}. -/) (proof := /-- Again \\ref{B}. -/)]
theorem C : True := trivial
`)]);
  assert.equal(p.stats.citedTotal, 2, 'cited in the statement and in the proof');
  assert.equal(p.stats.citedRecovered, 0, 'the code of C does not use B: the second citation is not shown by the first');
});

test('dependencies pass through declarations that have no blueprint node', () => {
  const p = P.parseProject([lean('A.lean', `
@[blueprint (statement := /-- s -/)]
def a : Nat := 1
def hidden : Nat := a
@[blueprint (statement := /-- s -/)]
def b : Nat := hidden
`)]);
  assert.deepEqual(names(p), ['a', 'b']);
  assert.deepEqual(uses(p, 'b'), ['a']);
  assert.ok(p.edges[0][2] & P.FLAGS.VIA);
});

test('a private declaration is not seen from other files', () => {
  const p = P.parseProject([
    lean('A.lean', '@[blueprint]\nprivate theorem secret : True := trivial\n@[blueprint]\ntheorem here : True := secret\n'),
    lean('B.lean', 'import A\n@[blueprint]\ntheorem there : True := secret\n'),
  ]);
  assert.deepEqual(uses(p, 'here'), ['_private.A.0.secret']);
  assert.deepEqual(uses(p, 'there'), []);
});

test('of several visible declarations with one name, the last is meant', () => {
  const p = P.parseProject([lean('A.lean', ['first', 'second'].map(label => `@[blueprint "${label}"]\ntheorem twice : True := trivial\n`).join('') + '@[blueprint]\ntheorem user : True := twice\n')]);
  assert.deepEqual(uses(p, 'user'), ['second']);
});

test('a name is looked for in its own namespaces first, then in the opened ones, then at the root', () => {
  const p = P.parseProject([lean('A.lean', `@[blueprint]
theorem x : True := trivial
@[blueprint]
theorem onlyRoot : True := trivial
namespace Opened
@[blueprint]
theorem x : True := trivial
end Opened
namespace Own
@[blueprint]
theorem x : True := trivial
open Opened in
@[blueprint]
theorem inside : True := x
end Own
@[blueprint]
theorem before : True := x
open Opened
@[blueprint]
theorem after : True := x
@[blueprint]
theorem root : True := onlyRoot
`)]);
  assert.deepEqual(['Own.inside', 'before', 'after', 'root'].map(id => uses(p, id)), [['Own.x'], ['x'], ['Opened.x'], ['onlyRoot']]);
});

test('the longest part of a dotted name that names a declaration is what it means', () => {
  const p = P.parseProject([lean('A.lean', '@[blueprint]\ntheorem foo : True := trivial\n@[blueprint]\ntheorem foo.bar : True := trivial\n@[blueprint]\ntheorem user : True := foo.bar\n')]);
  assert.deepEqual(uses(p, 'user'), ['foo.bar']);
});

test('citing a later result in the prose is no link: it cannot be a dependency', () => {
  const tagged = (name, proof) => `@[blueprint (proof := /-- ${proof} -/)]\ntheorem ${name} : True := trivial\n`;
  const p = P.parseProject([lean('A.lean', tagged('a', String.raw`Used in \ref{c}.`) + tagged('b', String.raw`By \ref{a}.`) + tagged('c', 'Clear.'))]);
  assert.deepEqual(['a', 'b', 'c'].map(id => uses(p, id)), [[], ['a'], []]);
});

test('no link is left out, and one in the code is not implied by one that only the author wrote', () => {
  const t = (name, tag, body) => '@[blueprint (statement := /-- s -/)' + tag + ']\ntheorem ' + name + ' : True := ' + body + '\n';
  // thm uses lemA in its code; the author adds lemB, which uses lemA: that does not make the first link redundant
  const p = P.parseProject([lean('A.lean', t('lemA', '', 'trivial') + t('lemB', '', 'lemA') + t('thm', ' (uses := [lemB])', 'lemA')
    + t('cor', ' (uses := [lemA])', 'thm'))]);
  const g = G.build(p), v = g.view(2), at = id => g.idIndex.get(id), out = id => v.out[at(id)].map(i => p.nodes[i].id).sort();
  assert.deepEqual(out('thm'), ['lemA', 'lemB']);
  assert.deepEqual(out('cor'), ['lemA', 'thm']);
  const implied = id => [...v.implied[at(id)]].map(i => p.nodes[i].id);
  assert.deepEqual([implied('thm'), implied('cor')], [[], ['lemA']], 'one that only the author wrote is implied by links of either kind');
  assert.deepEqual([...v.declared[at('thm')]].map(i => p.nodes[i].id), ['lemB']);
});

test('a link through a hidden result is only the author’s word unless the code leads there', () => {
  const t = (name, tag, body) => '@[blueprint (statement := /-- s -/)' + tag + ']\ntheorem ' + name + ' : True := ' + body + '\n';
  const hidden = (name, tag, body) => '-- leanbrowse: supporting = detail\n' + t(name, tag, body);
  const p = P.parseProject([lean('A.lean', t('base', '', 'trivial') + hidden('h1', '', 'base') + hidden('h2', ' (uses := [base])', 'trivial')
    + t('x', '', 'h1') + t('y', '', 'h2'))]);
  const g = G.build(p), v = g.view(1), at = id => g.idIndex.get(id);
  assert.deepEqual([v.via[at('x')].has(at('base')), v.declared[at('x')].has(at('base'))], [true, false]);
  assert.deepEqual([v.out[at('y')].includes(at('base')), v.declared[at('y')].has(at('base'))], [true, true]);
});

test('an absolute value at the start of a line is part of the statement; a pattern match is not', () => {
  const flags = text => P.parseProject([lean('A.lean', '@[blueprint]\ndef D : Nat := 1\n@[blueprint]\n' + text)]).edges.map(e => e[2]);
  assert.deepEqual(flags('theorem t (x : Int) :\n    |x - D| ≤ 1 := by\n  exact fun h => h\n'), [P.FLAGS.STATEMENT]);
  assert.deepEqual(flags('theorem t : ∀ n : Nat, n = n\n  | 0 | 1 => D\n  | n => rfl\n'), [P.FLAGS.PROOF]);
  assert.deepEqual(flags('theorem t (h : whereabouts = 1) : 1 = whereabouts D := rfl\n'), [P.FLAGS.STATEMENT], 'nor does a word that starts with `where` begin a proof');
});

test('a result called like a property of every JavaScript object is found', () => {
  const p = P.parseProject([lean('A.lean', '@[blueprint]\ndef valueOf : Nat := 1\n@[blueprint]\ntheorem t : valueOf = 1 := rfl\n')]);
  assert.deepEqual(uses(p, 't'), ['valueOf']);
});

test('an instance without a name has links too, from its code and from its tag', () => {
  const p = P.parseProject([lean('A.lean', `namespace N
@[blueprint]
theorem a : True := trivial
@[blueprint]
theorem b : True := trivial
@[blueprint "inst" (uses := [b])]
instance : Inhabited Nat := ⟨by have := a; exact 0⟩
end N
`)]);
  assert.deepEqual(uses(p, 'inst'), ['N.a', 'N.b']);
});

test('a dotted name that exists in full at the root comes before one in an opened namespace, after those around it', () => {
  const t = name => `@[blueprint]\ntheorem ${name} : True := trivial\n`;
  const p = P.parseProject([lean('A.lean', t('Foo.bar') + t('A.Foo.bar') + t('Own.Foo.bar') + t('A.Foo.only') + `open A
@[blueprint]
theorem outside : True := Foo.bar
@[blueprint]
theorem opened : True := Foo.only
namespace Own
@[blueprint]
theorem inside : True := Foo.bar
end Own
`)]);
  assert.deepEqual(['outside', 'opened', 'Own.inside'].map(id => uses(p, id)), [['Foo.bar'], ['A.Foo.only'], ['Own.Foo.bar']]);
});

test('a link is a guess only while nothing firmer supports it', () => {
  const S = '@[blueprint]\ntheorem S.integrable : True := trivial\n';
  const isGuess = text => {
    const p = P.parseProject([lean('A.lean', S + text)]);
    return !!(p.edges.find(e => p.nodes[e[0]].id === 't' && e[1] === 0)[2] & P.FLAGS.GUESS);
  };
  const t = proof => isGuess('@[blueprint]\ntheorem t : True := by\n  ' + proof + '\n');
  assert.deepEqual([t('exact h.integrable'), t('exact h.integrable S.integrable'), t('exact S.integrable h.integrable')], [true, false, false], 'the code names it too');
  assert.equal(isGuess('@[blueprint (proofUses := [S.integrable])]\ntheorem t : True := h.integrable\n'), true, 'but the author’s word does not make a guess certain');
  const helpers = 'theorem guess : True := h.integrable\ntheorem Foo.certain : True := S.integrable\n';
  const through = proof => isGuess(helpers + '@[blueprint]\ntheorem t : True := ' + proof + '\n');
  assert.deepEqual([through('guess'), through('Foo.certain'), through('h.certain'), through('guess Foo.certain')], [true, false, true, false], 'through untagged helpers, each step counts');
});

test('a field of an expression whose type is not written is guessed only from six characters on, a number chosen by hand', () => {
  // docs/algorithms.md, “Fixed choices”, gives the measurement behind six: change both together
  const guessed = field => {
    const p = P.parseProject([lean('A.lean', `@[blueprint]\ntheorem S.${field} : True := trivial\n` +
      `@[blueprint]\ntheorem t : True := by\n  exact h.${field}\n`)]);
    const edge = p.edges.find(e => p.nodes[e[0]].id === 't');
    return edge ? (edge[2] & P.FLAGS.GUESS ? 'likely' : 'certain') : 'none';
  };
  assert.deepEqual(['abcde', 'abcdef', 'abc_1', 'abc_12', "abc'd", "abcd'e"].map(guessed),
    ['none', 'likely', 'none', 'likely', 'none', 'likely'], 'five characters are not enough, six are; digits, _ and \' count');
});

test('a citation reaches what the code could reach: no private declaration of another file, but any tagged library declaration', () => {
  const cites = label => `@[blueprint (statement := /-- See \\ref{${label}}. -/)]\ntheorem `;
  const p = P.parseProject([
    lean('A.lean', '@[blueprint "secret"]\nprivate theorem s : True := trivial\n' + cites('secret') + 'here : True := trivial\n'),
    lean('B.lean', 'import A\n' + cites('secret') + 'there : True := trivial\n' + cites('ext') + 'early : True := trivial\n'),
    lean('C.lean', 'attribute [blueprint "ext"] Nat.succ_pos\n'),
  ]);
  assert.deepEqual(['here', 'there', 'early'].map(id => uses(p, id)), [['secret'], [], ['ext']]);
});

test('thousands of declarations, files or results that use one another in a chain do not run out of stack', () => {
  const n = 12000, chain = Array.from({ length: n }, (_, i) => `def a${i + 1} := a${i}\n`).join('');
  const start = '@[blueprint]\ndef a0 := 1\n';
  const p = P.parseProject([lean('A.lean', start + chain + `@[blueprint]\ndef z := a${n}\n`)]);
  assert.deepEqual(uses(p, 'z'), ['a0'], 'through untagged declarations');
  const modules = Array.from({ length: 2500 }, (_, i) => lean('M' + i + '.lean', `import M${i + 1}\n` + (i ? '' : '@[blueprint]\ndef top := a0\n')));
  assert.deepEqual(uses(P.parseProject([...modules, lean('M2500.lean', start)]), 'top'), ['a0'], 'through imports');
  const q = P.parseProject([lean('A.lean', start + chain.replace(/def/g, '@[blueprint]\ndef'))]), g = G.build(q);
  assert.equal(g.readingOrder(g.view(2), n).length, n + 1);
  q.nodes.forEach((node, i) => { if (i % n) node.supporting = 'hidden'; });
  assert.deepEqual(G.build(q).view(1).out[n], [0], 'through hidden results');
});

test('brackets with a type in a statement are no binders, so the names in them count', () => {
  const start = '@[blueprint]\ndef foo : Nat := 1\n@[blueprint]\ndef Good (n : Nat) : Prop := True\n@[blueprint]\ndef T.size (t : Nat) : Nat := 1\n@[blueprint]\ntheorem t';
  const used = statement => uses(P.parseProject([lean('A.lean', start + statement + ' := by simp\n')]), 't').join(' ');
  assert.equal(used(' (n : Nat) : 0 ≤ (foo : Int)'), 'foo');
  assert.equal(used(' : List.TFAE [Good n, ∀ m : Nat, m = m]'), 'Good');
  assert.equal(used(' : {n | Good n ∧ ∀ m : Nat, m = m} = ∅'), 'Good');
  assert.equal(used(' (foo : Nat) {x : T} : foo = x.size'), 'T.size', 'before the colon they are binders');
  assert.equal(used(' : ∀ (foo : Nat) (x : T), foo = x.size'), 'T.size', 'and after ∀');
  assert.equal(used(' : ∃ {x : T}, (foo : Int) = x.size'), 'T.size foo');
  assert.equal(used(' : (∃ x : T, x.size = 1) ∧ {x : T | x.size = 1} = ∅ ∧ ((foo : T) → foo = 1)'), 'T.size', 'nested ones, sets and function types too');
  assert.equal(used(' : ∑ foo ∈ s, (foo : Int) = 1'), '', 'a variable may have no type');
});

test('binders: the binder predicates of Lean’s Init/BinderPredicates.lean, and the signs of Lean and Mathlib that bind', () => {
  const start = '@[blueprint]\ndef foo : Nat := 1\n@[blueprint]\ntheorem t';
  const used = statement => uses(P.parseProject([lean('A.lean', start + statement + ' := by simp\n')]), 't').join(' ');
  const predicates = ['>', '≥', '<', '≤', '≠', '∈', '∉', '⊆', '⊂', '⊇', '⊃'];
  assert.deepEqual(predicates.map(sign => used(` : ∀ foo ${sign} s, foo = foo`)), predicates.map(() => ''),
    'a variable named like a result is not that result');
  const bound = signature => Object.keys(P.binderTypes(signature, {})).join(' ');
  const signs = ['λ x => f x', 'Σ x, β x', "Σ' x : ι, β x", 'Π (x : ι), β x', '⨁ x, β x', '∫⁻ x, f x ∂μ', '⨍ x, f x ∂μ',
    '⨍⁻ x, f x ∂μ', '∮ x, f x'];
  assert.deepEqual(signs.map(term => bound(' : ' + term)), signs.map(() => 'x'));
  assert.equal(bound(' : Σx, fooλ y, f (Πz) λ'), '', 'Σ, Π and λ are letters of a name to the reader: alone they are signs');
});

test('a result has a proof part as in LeanArchitect: a theorem, or a tag with a proof, unless hasProof says otherwise', () => {
  const F = P.FLAGS;
  // E is named in the statement, D in the body: the body is the proof only where there is a proof part
  const flags = text => P.parseProject([lean('A.lean', '@[blueprint]\ndef D : Nat := 1\n@[blueprint]\ndef E : Nat := 2\n' + text)]).edges.map(e => e[2]);
  assert.deepEqual(flags('@[blueprint (proof := /-- By D. -/)]\ndef t (n : Fin E) : Nat := D\n'), [F.STATEMENT, F.PROOF], 'a definition with a proof field has a proof part');
  assert.deepEqual(flags('@[blueprint (hasProof := true)]\ndef t (n : Fin E) : Nat := D\n'), [F.STATEMENT, F.PROOF], 'and so has one with hasProof := true');
  assert.deepEqual(flags('@[blueprint (hasProof := false)]\ntheorem t (h : E = 2) : True := by\n  have := D\n  trivial\n'), [F.STATEMENT, F.STATEMENT], 'a theorem with hasProof := false has none: everything it uses is in its statement');
  assert.deepEqual(flags('@[blueprint (proof := /-- p -/) (hasProof := false)]\ntheorem t (h : E = 2) : True := by\n  have := D\n  trivial\n'), [F.STATEMENT, F.STATEMENT], 'hasProof decides over a proof field');
  assert.deepEqual(flags('@[blueprint]\ntheorem t (h : E = 2) : True := by\n  have := D\n  trivial\n'), [F.STATEMENT, F.PROOF], 'a plain theorem has a proof part');
  assert.deepEqual(flags('@[blueprint]\ndef t (n : Fin E) : Nat := D\n'), [F.STATEMENT, F.STATEMENT], 'a plain definition has none');
});

test('of two files with one module name, the imports of the last count: a file that reaches Architect only by the first is warned of', () => {
  const warned = first => P.parseProject([lean('A.B.lean', first), lean('A/B.lean', 'def b := 1\n'),
    lean('C.lean', 'import A.B\n@[blueprint "c"] theorem c : True := trivial\n')])
    .warnings.filter(({ text }) => text.includes('without importing Architect')).map(({ path }) => path);
  assert.deepEqual(warned('import Architect\n'), ['C.lean']);
  assert.deepEqual(warned('import Architect\n@[blueprint "a"] theorem a : True := trivial\n'), ['C.lean'], 'not the first, which imports it');

  const both = (first, second) => P.parseProject([lean('A.B.lean', first + '@[blueprint "a"] theorem a : True := trivial\n'),
    lean('A/B.lean', second + 'def b := 1\n'), lean('D.lean', 'import Architect\n')]).warnings.map(({ path }) => path);
  assert.deepEqual(both('import D\n', ''), [], 'the first reaches it through D');
  assert.deepEqual(both('', 'import Architect\n'), ['A.B.lean'], 'only the second imports it');
});

test('of two files with one module name, both are read, though only one has a tag', () => {
  // lean/ holds the lakefile, so Main.lean and lean/Main.lean are both the module Main
  const p = P.parseProject([
    lean('Main.lean', 'import Architect\nimport Lib\n@[blueprint "main"] theorem main : True := lib\n'),
    lean('Lib.lean', 'import Architect\n@[blueprint "lib"] theorem lib : True := trivial\n'),
    { path: 'lean/lakefile.toml', text: 'name = "x"\n' },
    lean('lean/Main.lean', 'import Lib\ntheorem other : True := trivial\n'),
    lean('lean/Lib.lean', 'theorem further : True := trivial\n')]);
  assert.deepEqual(uses(p, 'main'), ['lib']);
});
