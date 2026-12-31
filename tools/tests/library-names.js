/* LeanBrowse tests: library names, from the build first and from a name index only on request; whether a build is
 * current; the versions of packages (js/parser.js; js/parser/build.js and mentions.js; js/config.js).
 * The helpers are in tools/tests.js. */
'use strict';

// tools/fixtures/core-build: sources, the .ilean files Lean wrote, and Lake's traces
const built = () => FIX('core-build').files;

/** The library names marked in a result's code, each as 'text = name @ module'. */
function marksOf(p, id) {
  const node = p.nodes.find(n => n.id === id);
  const out = [];
  for (let i = 0; i < node.x.length; i += 3) {
    const [offset, length, lib] = node.x.slice(i, i + 3);
    out.push(node.code.slice(offset, offset + length) + ' = ' + p.libs[lib].n + ' @ ' + p.libs[lib].m);
  }
  return out;
}

test('build files give exact library names, including dot notation and non-ASCII columns', () => {
  const p = P.parseProject(built());
  assert.equal(p.lib.source, 'build');
  assert.equal(p.lib.builtModules, 1); assert.deepEqual(p.lib.staleModules, []);
  assert.deepEqual(marksOf(p, 'Demo.swap_add'), ['Nat = Nat @ Init.Prelude', 'Nat.add_comm = Nat.add_comm @ Init.Data.Nat.Basic']);
  assert.deepEqual(marksOf(p, 'Demo.uses_dot'), ['Nat = Nat @ Init.Prelude', 'symm = Eq.symm @ Init.Prelude'], '`h.symm` is resolved through the type of h');
  assert.ok(marksOf(p, 'Demo.len_map').includes('map = List.map @ Init.Prelude'), 'a name reached through `open List`');
  assert.ok(marksOf(p, 'astral').includes('Nat.succ = Nat.succ @ Init.Prelude'), 'columns after a character outside the basic plane');
  assert.ok(p.libs.every(e => !e.m.startsWith('Core')), 'names defined in the project itself are not library names');
  assert.deepEqual(marksOf(p, 'Demo.double_eq'), ['Nat = Nat @ Init.Prelude'], 'project names such as double are left to the project links');
});

test('a file edited after its build is flagged, and positions that no longer match are dropped', () => {
  const files = built().map(f => f.path === 'Core/Basic.lean' ? { ...f, text: f.text.replace('namespace Demo', '-- three\n-- new\n-- lines\nnamespace Demo') } : f);
  const p = P.parseProject(files);
  assert.equal(p.lib.source, 'build');
  assert.deepEqual(p.lib.staleModules, ['Core.Basic']);
  assert.equal(p.lib.uses, 0, 'every recorded position now points at different text');
});

test('a build of Lean 4.37, whose .ilean files are of version 6, gives the same names as one of version 5', () => {
  const from6 = built().filter(f => !f.path.startsWith('.lake/')).concat(FIX('core-build-v6').files
    .filter(f => f.path.startsWith('.lake/')));
  const versions = [built(), from6].map(files => JSON.parse(files.find(f => f.path.endsWith('Core/Basic.ilean')).text).version);
  assert.deepEqual(versions, [5, 6]);
  const [p5, p6] = [built(), from6].map(files => P.parseProject(files));
  assert.ok(p6.libs.length === 10 && p6.lib.uses === 21 && !p6.lib.staleModules.length && !p6.warnings.length);
  // the order of the libraries is that of the file, so names are compared as they show
  for (const { id } of p5.nodes) assert.deepEqual(marksOf(p6, id), marksOf(p5, id), id);
});

test('a build in a form that is not known counts as none, a warning names its version, and an online index can be used', () => {
  const lean = '@[blueprint]\ndef two : Nat := 2\n';
  const key5 = '{"c":{"m":"Init.Prelude","n":"Nat"}}', key6 = [0, 'Init.Prelude', 'Nat'];
  const uses = { usages: [[1, 10, 1, 13, 'two']] };
  const extIndex = new Map([['Nat', { m: 'Init.Prelude', k: 'type', u: 'Nat' }]]);
  const read = ilean => P.parseProject([{ path: 'M.lean', text: lean },
    { path: '.lake/build/lib/lean/M.ilean', text: JSON.stringify(ilean) }], { extIndex, extIndexInfo: { indexDate: 'd' } });
  for (const known of [{ references: { [key5]: uses } }, { version: 5, references: { [key5]: uses } },
    { version: 6, references: [key6, uses] }, { version: 6, references: [[1, 'M', '_uniq.3'], uses, key6, uses, 7, null] }]) {
    const p = read(known);
    assert.deepEqual([p.lib.source, p.lib.uses, p.lib.unreadModules, p.warnings], ['build', 1, 0, []], show(known));
  }
  for (const [version, ilean] of [['7', { version: 7, references: [key6, uses] }], ['6', { version: 6, references: [key6] }],
    ['6', { version: 6, references: { [key5]: uses } }], ['5', { version: 5, references: [key6, uses] }],
    ['not given', { references: 'x' }], ['not given', { version: { a: HOSTILE } }]]) {
    const p = read(ilean);
    assert.deepEqual([p.lib.source, p.lib.builtModules, p.lib.unreadModules], ['index', 0, 1], show(ilean));
    assert.ok(p.warnings.length === 1 && p.warnings[0].text.includes('.ilean version ' + version + ')'), show(p.warnings));
  }
});

test('modification times decide only when the text gives too little to go on', () => {
  const lean = '/-- d -/\n@[blueprint]\ndef two : Nat := 2\n';
  const ilean = JSON.stringify({ version: '5', module: 'M', references: { '{"c":{"m":"Init.Prelude","n":"Nat"}}': { usages: [[2, 10, 2, 13, 'two']] } } });
  const mk = (srcTime, buildTime) => P.parseProject([{ path: 'M.lean', text: lean, mtime: srcTime }, { path: '.lake/build/lib/lean/M.ilean', text: ilean, mtime: buildTime }]);
  assert.deepEqual(mk(1, 2).lib.staleModules, []);
  assert.deepEqual(mk(2, 1).lib.staleModules, ['M']);
  assert.equal(mk(1, 2).lib.uses, 1);
});

test('a build beside a lakefile in a subfolder is read, and one at the top folder is not', () => {
  const src = '@[blueprint]\ndef two : Nat := 2\n';
  const refs = JSON.stringify({ references: { '{"c":{"m":"Init.Prelude","n":"Nat"}}': { usages: [[1, 10, 1, 13, 'two']] } } });
  const p = P.parseProject([
    { path: 'lean/lakefile.toml', text: 'name = "m"\n' },
    { path: 'lean/M.lean', text: src, mtime: 1 },
    { path: 'lean/.lake/build/lib/lean/M.ilean', text: refs, mtime: 2 },
  ]);
  assert.equal(p.lib.source, 'build');
  assert.deepEqual(marksOf(p, 'two'), ['Nat = Nat @ Init.Prelude']);
  const q = P.parseProject([{ path: 'lean/lakefile.toml', text: 'name = "m"\n' }, { path: 'lean/M.lean', text: src, mtime: 1 }, { path: '.lake/build/lib/lean/M.ilean', text: refs, mtime: 2 }]);
  assert.equal(q.lib.source, 'none', 'the Lean code starts in lean/, so .lake at the top is not its build');
  assert.equal(C.lakeRoot(['lakefile.lean', 'lean/lakefile.toml']), '', 'the shallowest lakefile wins');
});

test('names from the project\'s own modules are never library names, even when a file name needs guillemets', () => {
  const refs = { '{"c":{"m":"Lib.«01_Defs»","n":"base"}}': { usages: [[2, 16, 2, 20, 'two']] }, '{"c":{"m":"Init.Prelude","n":"Nat"}}': { usages: [[2, 10, 2, 13, 'two']] } };
  const p = P.parseProject([
    { path: 'Lib/01_Defs.lean', text: 'def base : Nat := 1\n' },
    { path: 'Lib/02_Use.lean', text: 'import Lib.«01_Defs»\n@[blueprint]\ndef two : Nat := base + base\n' },
    { path: '.lake/build/lib/lean/Lib/02_Use.ilean', text: JSON.stringify({ references: refs }) },
  ]);
  assert.deepEqual(marksOf(p, 'two'), ['Nat = Nat @ Init.Prelude']);
  assert.ok(p.libs.every(e => !e.m.startsWith('Lib')));
});

test('notation that stands for a library name is kept when the build is current, dropped when it is not', () => {
  const lean = '@[blueprint]\ntheorem t (x : ℝ) (h : x = x ∧ True) : x = x := h.1\n';
  const refs = { '{"c":{"m":"Mathlib.Data.Real.Basic","n":"Real"}}': { usages: [[1, 15, 1, 16, 't']] }, '{"c":{"m":"Init.Core","n":"And.left"}}': { usages: [[1, 50, 1, 51, 't']] }, '{"c":{"m":"Init.Prelude","n":"True"}}': { usages: [[1, 31, 1, 35, 't']] } };
  const mk = (srcTime, buildTime) => P.parseProject([{ path: 'M.lean', text: lean, mtime: srcTime }, { path: '.lake/build/lib/lean/M.ilean', text: JSON.stringify({ references: refs }), mtime: buildTime }]);
  assert.deepEqual(marksOf(mk(1, 2), 't'), ['ℝ = Real @ Mathlib.Data.Real.Basic', 'True = True @ Init.Prelude', '1 = And.left @ Init.Core']);
  assert.deepEqual(marksOf(mk(2, 1), 't'), ['True = True @ Init.Prelude'], 'only the reference whose spelling can be checked survives');
});

test('a word that stands for a library name, such as rexp for Real.exp, is notation and does not make a file look stale', () => {
  const line = 'theorem t : rexp 0 = rexp 0 ∧ rexp 1 = rexp 1 ∧ True ∧ True ∧ True ∧ True ∧ True := sorry';
  const at = word => [...line.matchAll(new RegExp('\\b' + word + '\\b', 'g'))].map(m => [1, m.index, 1, m.index + word.length, 't']);
  const refs = { '{"c":{"m":"Mathlib.Analysis.SpecialFunctions.Exp","n":"Real.exp"}}': { usages: at('rexp') }, '{"c":{"m":"Init.Prelude","n":"True"}}': { usages: at('True') } };
  const p = P.parseProject([{ path: 'M.lean', text: '@[blueprint]\n' + line + '\n', mtime: 1 }, { path: '.lake/build/lib/lean/M.ilean', text: JSON.stringify({ references: refs }), mtime: 2 }]);
  assert.deepEqual(p.lib.staleModules, [], 'four of nine spellings differ, but always as rexp for Real.exp');
  assert.equal(marksOf(p, 't').filter(m => m === 'rexp = Real.exp @ Mathlib.Analysis.SpecialFunctions.Exp').length, 4);
});

test('a dot-notation guess is dropped where the build records a library name at that spot', () => {
  const src = '@[blueprint]\ntheorem S.integrable : True := trivial\n@[blueprint]\ntheorem user (h : Nat) : True := h.integrable\n';
  const col = src.split('\n')[3].indexOf('integrable');
  const ilean = JSON.stringify({ references: { '{"c":{"m":"Mathlib.Lib","n":"Nat.integrable"}}': { usages: [[3, col, 3, col + 10, 'user']] } } });
  assert.deepEqual(uses(P.parseProject([{ path: 'M.lean', text: src }]), 'user'), ['S.integrable'], 'without a build, the one project name ending in .integrable is guessed');
  const built = P.parseProject([{ path: 'M.lean', text: src, mtime: 1 }, { path: '.lake/build/lib/lean/M.ilean', text: ilean, mtime: 2 }]);
  assert.deepEqual(uses(built, 'user'), [], 'the build says Lean took a library name there');
});

test('with a build, links also come from what Lean resolved: dot notation on an expression, a field inherited through extends', () => {
  const a = '@[blueprint]\nstructure Base where\n  val : Nat\n@[blueprint]\nstructure Top extends Base where\n  more : Nat\n@[blueprint]\ndef Base.price (b : Base) : Nat := b.val\n';
  const b = 'import A\n@[blueprint]\ntheorem uses_price : (Base.mk 1).price = 1 := rfl\n@[blueprint]\ntheorem uses_field (t : Top) : t.val = t.val := rfl\n';
  const lines = b.split('\n'), at = (line, word) => [line, lines[line].indexOf(word), line, lines[line].indexOf(word) + word.length, 'x'];
  const ilean = JSON.stringify({ references: { '{"c":{"m":"A","n":"Base.price"}}': { usages: [at(2, 'price')] }, '{"c":{"m":"A","n":"Base.val"}}': { usages: [at(4, 'val')] } } });
  const src = [lean('A.lean', a), { path: 'B.lean', text: b, mtime: 1 }];
  const text = P.parseProject(src);
  assert.deepEqual([uses(text, 'uses_price'), uses(text, 'uses_field')], [['Base'], ['Top']], 'from the text alone: `.price` on an expression and an inherited field are not followed');
  const built = P.parseProject(src.concat({ path: '.lake/build/lib/lean/B.ilean', text: ilean, mtime: 2 }));
  assert.deepEqual([uses(built, 'uses_price'), uses(built, 'uses_field')], [['Base', 'Base.price'], ['Base', 'Top']]);
  const e = built.edges.find(([s, t]) => built.nodes[s].id === 'uses_price' && built.nodes[t].id === 'Base.price');
  assert.ok(e[2] & P.FLAGS.BUILD && e[2] & P.FLAGS.STATEMENT, 'marked as recorded by the build, in the statement');
});

test('where the build records which declaration of the project a name is, the Lean source links that one', () => {
  const src = '@[blueprint]\ndef a : Nat := 1\nnamespace B\n@[blueprint]\ndef a : Nat := 2\nend B\n@[blueprint]\ntheorem t : a = 1 := rfl\n';
  const col = src.split('\n')[7].indexOf(' a ') + 1;
  const ilean = JSON.stringify({ references: { '{"c":{"m":"M","n":"B.a"}}': { usages: [[7, col, 7, col + 1, 't']] } } });
  const text = P.parseProject([{ path: 'M.lean', text: src }]);
  const built = P.parseProject([{ path: 'M.lean', text: src, mtime: 1 }, { path: '.lake/build/lib/lean/M.ilean', text: ilean, mtime: 2 }]);
  const of = p => resultNamesIn(p, p.nodes.find(n => n.id === 't'));
  assert.deepEqual([of(text), of(built)], [['a → a'], ['a → B.a']], 'from the text, a is the one at the root; Lean says B.a');
});

test('the name index is used only when asked for and no build exists', () => {
  const index = '{"declarations":{"Nat.add_comm":{"docLink":"./Init/Data/Nat/Basic.html#Nat.add_comm","kind":"theorem"},"List.map":{"docLink":"./Init/Prelude.html#List.map","kind":"def"},"Eq.symm":{"docLink":"./Init/Prelude.html#Eq.symm","kind":"theorem"},"Unused.name":{"docLink":"./Mathlib/X.html#Unused.name","kind":"def"}}}';
  const sources = built().filter(f => !f.path.startsWith('.lake/'));
  assert.equal(P.parseProject(sources).lib.source, 'none');
  const wanted = new Set(); P.parseProject(sources, { extCollect: wanted });
  assert.ok(wanted.has('Nat.add_comm') && wanted.has('List.map'), 'candidate spellings include names reached through open');
  const extIndex = P.buildExtIndex(index, wanted);
  assert.ok(!extIndex.has('Unused.name'), 'only names the project could mean are kept from the index');
  const p = P.parseProject(sources, { extIndex, extIndexInfo: { indexDate: '2026-11-19' } });
  assert.equal(p.lib.source, 'index'); assert.equal(p.lib.indexDate, '2026-11-19');
  assert.deepEqual(marksOf(p, 'Demo.swap_add'), ['Nat.add_comm = Nat.add_comm @ Init.Data.Nat.Basic']);
  assert.ok(marksOf(p, 'Demo.len_map').includes('map = List.map @ Init.Prelude'));
  assert.deepEqual(marksOf(p, 'Demo.uses_dot'), [], 'h.symm needs the type of h, which only the build knows');
  assert.equal(p.libs.find(e => e.n === 'Nat.add_comm').u, 'Init/Data/Nat/Basic.html#Nat.add_comm');
  const withBuild = P.parseProject(built(), { extIndex });
  assert.equal(withBuild.lib.source, 'build', 'a build always wins over the index');
});

test('a tag on a library declaration draws an external result; links to it are likely unless the build confirms them', () => {
  const uses_ = `import Mathlib
open Nat
@[blueprint (statement := /-- uses it -/)]
theorem caller : True := by
  have := succ_le_of_lt
  trivial
def helper := Nat.lt_irrefl
@[blueprint (statement := /-- via helper -/)]
theorem viaHelper : True := by
  have := helper
  trivial
`;
  const blue = `import Lib.Uses
attribute [blueprint "ext:succ" (title := "Succ lemma") (statement := /-- From Mathlib. -/)] Nat.succ_le_of_lt
namespace Nat
attribute [blueprint] lt_irrefl
end Nat
`;
  const files = [lean('Lib/Uses.lean', uses_), lean('Lib/Blueprint.lean', blue)];
  const flag = (p, a, b) => (p.edges.find(e => p.nodes[e[0]].id === a && p.nodes[e[1]].id === b) || [0, 0, -1])[2];
  // no build, no index: the name as written, and links by name only
  const p = P.parseProject(files);
  assert.deepEqual(names(p), ['caller', 'viaHelper', 'ext:succ', 'lt_irrefl']);
  const x = p.nodes[2];
  assert.deepEqual([x.kind, x.name, x.title, x.statement, x.module, x.line], ['external', 'Nat.succ_le_of_lt', 'Succ lemma', 'From Mathlib.', 'Lib.Blueprint', 2]);
  assert.match(x.code, /^attribute \[blueprint "ext:succ"[^\n]*Nat\.succ_le_of_lt$/);
  assert.deepEqual([x.external.m, x.external.how], [null, 'name']);
  assert.deepEqual(uses(p, 'caller'), ['ext:succ']);
  assert.ok(flag(p, 'caller', 'ext:succ') & P.FLAGS.GUESS, 'matched by name only: likely');
  assert.deepEqual(uses(p, 'viaHelper'), [], 'written lt_irrefl inside namespace Nat, which no name in the project resolves without a build or an index');
  // the opt-in index: the module, and the name resolved in the namespaces open at the tag
  const index = new Map([['Nat.succ_le_of_lt', { m: 'Mathlib.Order.Basic', k: 'theorem', u: 'Mathlib/Order/Basic.html#Nat.succ_le_of_lt' }], ['Nat.lt_irrefl', { m: 'Init.Prelude', k: 'theorem', u: 'Init/Prelude.html#Nat.lt_irrefl' }]]);
  const q = P.parseProject(files, { extIndex: index });
  assert.deepEqual([q.nodes[2].external.m, q.nodes[2].external.how, q.nodes[3].name], ['Mathlib.Order.Basic', 'index', 'Nat.lt_irrefl']);
  assert.deepEqual(uses(q, 'viaHelper'), ['Nat.lt_irrefl'], 'through an untagged helper');
  assert.deepEqual([p, q].map(({ nodes }) => nodes.map(node => node.isProved)), [[true, true, false, false], [true, true, true, true]],
    'the index says that a library declaration is a theorem; without it, nothing does');
  const rooted = P.parseProject([lean('A.lean', `namespace X
attribute [blueprint] _root_.Nat.lt_irrefl _root_.Lib.value
attribute [blueprint] Lib.value
attribute [blueprint "pair"] Nat.succ_le_of_lt Lib.other
end X
`)], { extIndex: new Map([...index, ...Object.entries({ 'X.Lib.value': 'theorem', 'Lib.value': 'def', 'Lib.other': 'def' })
    .map(([name, k]) => [name, { m: 'M', k, u: null }])]) });
  assert.deepEqual(rooted.nodes.map(node => [node.name, node.isProved, (node.parts || []).map(part => part.leanKind).join()]),
    [['Nat.lt_irrefl', true, ''], ['Lib.value', false, ''], ['X.Lib.value', true, ''], ['Nat.succ_le_of_lt', false, 'def']], 'a name after _root_. is looked up as it is, in no namespace');
  assert.ok(flag(q, 'caller', 'ext:succ') & P.FLAGS.GUESS, 'an index match is still a match by name');
  // a build: its records say exactly which declaration each name is, on the attribute line and in callers
  const ilean = (text, name, mod, word, k) => { const lines = text.split('\n'); let at = null, seen = 0;
    lines.forEach((l, i) => { let c = -1; while ((c = l.indexOf(word, c + 1)) >= 0) if (seen++ === (k || 0) && at === null) at = [i, c, i, c + word.length]; });
    return JSON.stringify({ version: 3, module: 'x', references: { [JSON.stringify({ c: { m: mod, n: name } })]: { usages: [at], definition: null } } }); };
  const r = P.parseProject(files.concat([
    lean('.lake/build/lib/lean/Lib/Blueprint.ilean', ilean(blue, 'Nat.lt_irrefl', 'Init.Prelude', 'lt_irrefl')),
    lean('.lake/build/lib/lean/Lib/Uses.ilean', ilean(uses_, 'Nat.lt_irrefl', 'Init.Prelude', 'Nat.lt_irrefl')),
  ]));
  assert.deepEqual([r.nodes[3].name, r.nodes[3].external.m, r.nodes[3].external.how], ['Nat.lt_irrefl', 'Init.Prelude', 'build']);
  assert.deepEqual(uses(r, 'viaHelper'), ['Nat.lt_irrefl']);
  assert.equal(flag(r, 'viaHelper', 'Nat.lt_irrefl') & P.FLAGS.GUESS, 0, 'the build confirms the link');
  const both = 'attribute [blueprint] X.Lib.value _root_.Lib.value\n', references = {};
  for (const [name, start, end] of [['X.Lib.value', 22, 33], ['Lib.value', 34, 50]]) {
    references[JSON.stringify({ c: { m: 'M', n: name } })] = { usages: [[0, start, 0, end]], definition: null };
  }
  const s = P.parseProject([lean('A.lean', both), lean('.lake/build/lib/lean/A.ilean', JSON.stringify({ version: 3, module: 'A', references }))]);
  assert.deepEqual(names(s), ['X.Lib.value', 'Lib.value'], 'after _root_., only the whole name is meant');
});

test('the build notice counts the files that declare results, even when they are tagged elsewhere', () => {
  const p = P.parseProject([
    lean('Lib/Defs.lean', 'theorem base : True := trivial\n'),
    lean('Lib/More.lean', 'theorem more : True := trivial\n'),
    lean('Lib/Blueprint.lean', 'import Lib.Defs\nimport Lib.More\nattribute [blueprint (statement := /-- s -/)] base more\n'),
    lean('.lake/build/lib/lean/Lib/Defs.ilean', JSON.stringify({ version: 3, module: 'Lib.Defs', references: {} })),
  ]);
  assert.deepEqual([p.lib.modules, p.lib.builtModules], [2, 1], 'Lib/Defs.lean and Lib/More.lean declare a result each, and the first is built');
});

test('the build notice counts each file that shares a label, and names the one that changed since its build', () => {
  const file = (path, label) => lean(path, `@[blueprint "${label}"] theorem ${path[0]} : True := trivial\n`);
  const trace = (path, text) => lean('.lake/build/lib/lean/' + path, `source ${P.lakeHash(text)}\n`);
  const lib = label => {
    const [a, b] = [file('A.lean', 'x'), file('B.lean', label)];
    return P.parseProject([a, b, ...['A', 'B'].map(module => lean(`.lake/build/lib/lean/${module}.ilean`,
      JSON.stringify({ version: 5, module, references: {} }))), trace('A.trace', a.text), trace('B.trace', b.text + '-- old')]).lib;
  };
  for (const label of ['y', 'x']) {
    const { modules, builtModules, staleModules } = lib(label);
    assert.deepEqual([modules, builtModules, staleModules], [2, 2, ['B']], label);
  }
});

test('a library name at the root comes before one in an opened namespace', () => {
  const extIndex = new Map(['not_le', 'Filter.not_le', 'Filter.mem_map'].map(n => [n, { m: 'Mathlib', k: 'theorem', u: n }]));
  const p = P.parseProject([lean('A.lean', 'open Filter\n@[blueprint]\ntheorem t : True := not_le mem_map\n')], { extIndex });
  assert.deepEqual(marksOf(p, 't'), ['not_le = not_le @ Mathlib', 'mem_map = Filter.mem_map @ Mathlib']);
});

test('what the build records in a theorem without a body belongs to its statement', () => {
  const ilean = JSON.stringify({ references: { '{"c":{"m":"M","n":"base"}}': { usages: [[3, 12, 3, 16, 't']] } } });
  const p = P.parseProject([
    { path: 'M.lean', text: '@[blueprint]\ndef base : Prop := True\n@[blueprint]\ntheorem t : base\n', mtime: 1 },
    { path: '.lake/build/lib/lean/M.ilean', text: ilean, mtime: 2 },
  ]);
  assert.deepEqual(p.edges, [[1, 0, P.FLAGS.STATEMENT | P.FLAGS.BUILD]]);
});

test('a build is out of date when more than one in five recorded names is spelled differently, whatever the file times say', () => {
  const line = 'theorem t : True ∧ True ∧ True ∧ True ∧ one ∧ two := sorry';
  const at = word => [...line.matchAll(new RegExp('\\b' + word + '\\b', 'g'))].map(m => [1, m.index, 1, m.index + word.length, 't']);
  const stale = (wrong, sourceTime, buildTime) => {
    const references = { '{"c":{"m":"Init","n":"True"}}': { usages: at('True') } };
    for (const word of wrong) references[JSON.stringify({ c: { m: 'Init', n: 'Other.than_' + word } })] = { usages: at(word) };
    return P.parseProject([
      { path: 'M.lean', text: '@[blueprint]\n' + line + '\n', mtime: sourceTime },
      { path: '.lake/build/lib/lean/M.ilean', text: JSON.stringify({ references }), mtime: buildTime },
    ]).lib.staleModules.length > 0;
  };
  assert.equal(stale(['one'], 2, 1), false, 'one of five, in a file newer than its build');
  assert.equal(stale(['one', 'two'], 1, 2), true, 'two of six, in a file older than its build');
});

test('a package\'s version reads as a tag, a short commit, or a branch at a short commit if there is one', () => {
  const versions = packages => P.parseProject([
    lean('A.lean', '@[blueprint]\ntheorem a : True := trivial\n'),
    lean('lake-manifest.json', JSON.stringify({ packages })),
  ]).meta.packages.map(p => p.rev);
  const commit = '527b85abc1b6f08038d22339005d98d5233dc7e8';
  assert.deepEqual(versions([
    { name: 'tag', inputRev: 'v4.35.0', rev: commit },
    { name: 'candidate', inputRev: 'v4.36.0-rc2', rev: commit },
    { name: 'bare tag', inputRev: '2.1', rev: commit },
  ]), ['v4.35.0', 'v4.36.0-rc2', '2.1'], 'a tag names one commit: as it is');
  assert.deepEqual(versions([
    { name: 'pinned', inputRev: commit, rev: commit },
    { name: 'abbreviated', inputRev: '527b85abc', rev: commit },
    { name: 'unasked', rev: commit },
  ]), ['527b85a', '527b85a', '527b85a'], 'a commit: its first 7 characters');
  assert.deepEqual(versions([
    { name: 'branch', inputRev: 'master', rev: commit },
    { name: 'no commit', inputRev: 'main' },
    { name: 'short name', inputRev: 'dev', rev: commit },
  ]), ['master at 527b85a', 'main', 'dev at 527b85a'], 'a branch moves: with the commit it was at, alone without one');
});

test('security: a build file of the wrong shape is read as far as it makes sense, and stops nothing', () => {
  const key = JSON.stringify({ c: { m: 'Init', n: 'Nat' } });
  const good = { [key]: { usages: [[1, 10, 1, 13, 't']] } };
  const read = references => P.parseProject([
    lean('M.lean', '@[blueprint]\ndef two : Nat := 2\n'), lean('.lake/build/lib/lean/M.ilean', JSON.stringify({ references })),
  ]);
  assert.deepEqual(marksOf(read(good), 'two'), ['Nat = Nat @ Init']);
  for (const usages of [5, 'ab', {}, [5], [null], ['x'], [[null, {}, 'a']]]) {
    assert.deepEqual(marksOf(read({ [key]: { usages } }), 'two'), [], JSON.stringify(usages));
  }
  for (const odd of [5, 'ab', { [key]: null }, { [JSON.stringify({ c: { m: 5, n: [] } })]: { usages: [[1, 10, 1, 13]] } }]) {
    assert.deepEqual(marksOf(read(odd), 'two'), [], JSON.stringify(odd));
  }
});

/* ---- Lake's traces ---- */

test('Lake’s hash of a text is the one that Lake 4.31 and 4.35 wrote in their traces: \\r\\n counts as \\n, Unicode as UTF-8', () => {
  const crlf = '-- a file with CRLF line ends\r\ntheorem crlf_one : 1 = 1 := rfl\r\n\r\ntheorem crlf_two : 2 = 2 := rfl\r\n';
  const unicode = '-- Unicode: ∀ ℝ 𝔽 é (e + U+0301: é) 中文 😀\ntheorem uni_αβ : ∀ n : Nat, n = n := fun _ => rfl\n' +
    '/-- 𝓝 𝔼 -/\ndef «𝔽ield» : Nat := 3\n';
  const lone = '-- a lone CR\rin a comment, and CR CR LF\r\r\ntheorem lone_one : 1 = 1 := rfl\n';
  assert.deepEqual([crlf, unicode, lone].map(P.lakeHash), ['f32e2591383ab913', '07ab21f37e7a63a7', 'ca1a3297fa1ef833']);
  assert.equal(P.lakeHash(crlf.replace(/\r\n/g, '\n')), 'f32e2591383ab913', 'the same file with \\n');
  assert.ok(P.lakeHash(lone.replace('\r\r\n', '\n')) !== 'ca1a3297fa1ef833', 'only the \\r right before \\n is dropped');
  assert.deepEqual(['', 'a', '12345678', '123456789'].map(text => P.lakeHash(text).length), [16, 16, 16, 16]);
});

test('with Lake’s trace, a file’s build is current exactly when its text has the hash that Lake noted', () => {
  const edited = (path, change) => built().map(f => (f.path === path ? { ...f, text: change(f.text) } : f));
  assert.deepEqual(P.parseProject(built()).lib.staleModules, []);
  const comment = edited('Core/Basic.lean', text => text.replace('Core-only examples', 'Core-only exAmples'));
  assert.deepEqual(P.parseProject(comment).lib.staleModules, ['Core.Basic'], 'one character, in a comment, that moves no record');
  const crlf = built().map(f => (f.path.endsWith('.lean') ? { ...f, text: f.text.replace(/\n/g, '\r\n') } : f));
  assert.deepEqual(P.parseProject(crlf).lib.staleModules, [], 'Lake reads \\r\\n as \\n');
  const traces = built().filter(f => f.path.endsWith('.trace'));
  assert.ok(traces.length === 2 && traces.every(f => /^source [0-9a-f]{16}\ndepHash [0-9a-f]{16}\n$/.test(f.text)),
    'tools/cache.py keeps only the hashes: ' + show(traces.map(f => f.text)));

  // where the text alone would say otherwise
  const lean = '/-- d -/\n@[blueprint]\ndef two : Nat := 2\n';
  const ilean = JSON.stringify({ references: { '{"c":{"m":"Init.Prelude","n":"Nat"}}': { usages: [[2, 10, 2, 13, 'two']] } } });
  const mk = (srcTime, buildTime, hash) => P.parseProject([
    { path: 'M.lean', text: lean, mtime: srcTime }, { path: '.lake/build/lib/lean/M.ilean', text: ilean, mtime: buildTime },
    { path: '.lake/build/lib/lean/M.trace', text: 'source ' + hash + '\ndepHash 0123456789abcdef\n' },
  ]).lib.staleModules;
  assert.deepEqual(mk(2, 1, P.lakeHash(lean)), [], 'a file newer than its build, with the text that Lake built');
  assert.deepEqual(mk(1, 2, '0123456789abcdef'), ['M'], 'a file older than its build, with another text');
  const line = 'theorem t : True ∧ True ∧ True ∧ True ∧ one ∧ two := sorry';
  const at = word => [...line.matchAll(new RegExp('\\b' + word + '\\b', 'g'))].map(m => [1, m.index, 1, m.index + word.length, 't']);
  const references = { '{"c":{"m":"Init","n":"True"}}': { usages: at('True') } };
  for (const word of ['one', 'two']) references[JSON.stringify({ c: { m: 'Init', n: 'Other.than_' + word } })] = { usages: at(word) };
  const text = '@[blueprint]\n' + line + '\n';
  const spelled = P.parseProject([
    { path: 'M.lean', text }, { path: '.lake/build/lib/lean/M.ilean', text: JSON.stringify({ references }) },
    { path: '.lake/build/lib/lean/M.trace', text: 'source ' + P.lakeHash(text) + '\n' },
  ]);
  assert.deepEqual(spelled.lib.staleModules, [], 'two of six spelled differently, in the text that Lake built');
  const withoutSource = mk(1, 2, 'not a hash');
  assert.deepEqual(withoutSource, [], 'a trace without the hash of the text: the dates and the spelling decide, as with no trace');
});

test('the spelling test reads a name as Lean does: past _root_., brackets around it and its universes', () => {
  const line = 'theorem t : SSet.{v} = SSet.{u, v} ∧ _root_.HomRel = (Real.exp_zero) ∧ Nat = Nat := sorry';
  const usage = (text, from = 0) => {
    const start = line.indexOf(text, from);
    return [1, start, 1, start + text.length, 't'];
  };
  const reference = (module, name, usages) => [JSON.stringify({ c: { m: module, n: name } }), { usages }];
  const references = Object.fromEntries([
    reference('Mathlib.SSet', 'SSet', [usage('SSet.{v}'), usage('SSet.{u, v}')]),
    reference('Mathlib.HomRel', 'HomRel', [usage('_root_.HomRel')]),
    reference('Mathlib.Exp', 'Real.exp_zero', [usage('(Real.exp_zero)')]),
    reference('Init.Prelude', 'Nat', [usage('Nat'), usage('Nat', line.indexOf('Nat') + 3)]),
  ]);
  const p = P.parseProject([
    { path: 'M.lean', text: '@[blueprint]\n' + line + '\n', mtime: 1 },
    { path: '.lake/build/lib/lean/M.ilean', text: JSON.stringify({ references }), mtime: 2 },
  ]);
  assert.deepEqual(p.lib.staleModules, [], 'four of six records would fail the test otherwise');
  assert.deepEqual(marksOf(p, 't'), ['SSet.{v} = SSet @ Mathlib.SSet', 'SSet.{u, v} = SSet @ Mathlib.SSet',
    '_root_.HomRel = HomRel @ Mathlib.HomRel', '(Real.exp_zero) = Real.exp_zero @ Mathlib.Exp', 'Nat = Nat @ Init.Prelude',
    'Nat = Nat @ Init.Prelude']);
});
