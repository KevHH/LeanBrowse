/* LeanBrowse tests: projects of Lean's module system, whose files start with `module`: what is private there, `import
 * all`, and the labels that follow (js/parser/lean-file.js, mentions.js and results.js); and libraries that keep their
 * files in a folder of their own (js/parser/lakefile.js). The helpers are in tools/tests.js; flagsOf is in compiled.js. */
'use strict';

/** tools/fixtures/module-build, built with Lean 4.37.0. With `withBuild` false, without .lake. */
function moduleFixture(withBuild = true) {
  const { files } = FIX('module-build');
  return withBuild ? files : files.filter(file => !file.path.startsWith('.lake/'));
}
const PRIVATE_ZERO_ADD = '_private.Example.MyNat.0.MyNat.zero_add';

test('in a module file, each declaration is private or public as Lean decides it', () => {
  const files = moduleFixture();
  let compared = 0;
  for (const { path, text } of files.filter(file => file.path.startsWith('Example/'))) {
    const module = path.replace('.lean', '').replace('/', '.');
    const { decls } = JSON.parse(files.find(file => file.path.endsWith('/lib/lean/' + path.replace('.lean', '.ilean'))).text);
    const read = P.readLeanFile(path, module, text).declarations
      .map(({ fullName, isPrivate }) => (isPrivate ? '_private.' + module + '.0.' : '') + fullName);
    assert.deepEqual(read.sort(), Object.keys(decls).sort(), path);
    compared += read.length;
  }
  assert.ok(compared === 35, 'declarations compared: ' + compared);
  const privateIn = header => P.readLeanFile('A.lean', 'A', header + 'theorem t : True := trivial').declarations[0].isPrivate;
  assert.deepEqual(['module\n', '/- c -/ module -- d\n', '', '-- module\n', 'modules\n', 'import module\n'].map(privateIn),
    [true, true, false, false, false, false]);
  const { declarations } = P.readLeanFile('A.lean', 'A', 'module\nnamespace N\nprotected theorem a : True := trivial\n' +
    'noncomputable def b : Nat := 1\npublic section\nprotected theorem c : True := trivial\nnoncomputable def d : Nat := 1\nend');
  assert.deepEqual(declarations.map(d => d.isPrivate), [true, true, false, false], 'other modifiers change nothing');
});

test('the labels of a module project are LeanArchitect’s, so its links are found, and cited results are drawn as Lean has them', () => {
  const F = P.FLAGS;
  const p = P.parseProject(moduleFixture());
  assert.equal(p.stats.compiledBlueprint, 'used');
  assert.equal(flagsOf(p, 'MyNat.add_comm', PRIVATE_ZERO_ADD), F.PROOF | F.CITED | F.BUILD, 'solid, not dotted');
  assert.equal(flagsOf(p, 'lem-zero-add-zero', PRIVATE_ZERO_ADD), F.PROOF | F.BUILD);
  assert.deepEqual(p.edges.filter(edge => edge[2] & F.UNCONFIRMED), [], 'nothing is “not in Lean’s own graph”');
  assert.deepEqual([p.stats.citedRecovered, p.stats.citedTotal], [6, 7]);
  const says = p.nodes.filter(node => node.isPrivate).map(node => node.name);
  assert.deepEqual(says, ['MyNat.succ_add', 'MyNat.add_zero_eq'], 'only what says `private` is marked so');
});

test('import all shows the private declarations of a module, and those of the modules it imports so', () => {
  const p = P.parseProject(moduleFixture(false));
  assert.ok(uses(p, 'lem-zero-add-zero').includes(PRIVATE_ZERO_ADD));
  assert.ok(uses(p, 'lem-named').includes(PRIVATE_ZERO_ADD), 'named in proofUses');
  assert.equal(p.nodes.find(node => node.id === 'lem-plain').external, undefined,
    '`attribute [blueprint]` on a private declaration tags it, and makes no library result');
  const read = (first, second) => uses(P.parseProject([
    lean('A.lean', 'module\nimport Architect\n@[blueprint "a"] theorem a : True := trivial\n'),
    lean('B.lean', 'module\n' + first + '\n'),
    lean('C.lean', 'module\nimport Architect\n' + second + '\n@[blueprint "c"] theorem c : True := a\n')]), 'c');
  // as Lean 4.37.0 does: it refuses the second and the third
  assert.deepEqual(read('import all A', 'import all B'), ['a']);
  assert.deepEqual(read('import all A', 'import B'), []);
  assert.deepEqual(read('', 'import A'), []);
});

test('a module sees what it imports, and further files only if they are passed on by `public import`, as in Lean', () => {
  const tagged = (label, code) => `@[blueprint "${label}"] public theorem ${code}\n`;
  const read = (b, c, head = 'module\n', prose = '') => uses(P.parseProject([
    lean('A.lean', 'module\nimport Architect\n' + tagged('a', 'a : True := trivial')),
    lean('B.lean', 'module\n' + b + '\n'),
    lean('C.lean', head + 'import Architect\n' + c + '\n' +
      `@[blueprint "c" (statement := /-- S. ${prose} -/)] public theorem c : True := a\n`)]), 'c');
  // Lean v4.37.0-rc2 finds `a` in C just where a link is expected here
  const sees = [['public import A', 'import B'], ['public meta import A', 'import B'], ['public\nimport A', 'import B'],
    ['import A', 'import all B'], ['', 'import A'], ['import A', 'import B\nimport A'], ['import A public import A', 'import B'],
    ['import X\npublic\nimport A', 'import B'], ['import X\npublic meta\nimport A', 'import B'],
    ['import X\npublic /- a\n-/ import A', 'import B']];
  for (const [b, c] of sees) assert.deepEqual(read(b, c), ['a'], `${b} | ${c}`);
  for (const [b, c] of [['import A', 'import B'], ['import all A', 'import B'], ['meta import A', 'import B'], ['import A', 'public import B']]) {
    assert.deepEqual(read(b, c), [], `${b} | ${c}`);
  }
  assert.deepEqual(read('import A', 'import B', ''), ['a'], 'a file that is no module sees all');
  assert.deepEqual(read('import A', 'import B', 'module\n', '\\cref{a}'), ['a'], 'a text may cite it all the same');
  // of two with one name, the one that Lean sees
  const p = P.parseProject([
    lean('A.lean', 'module\nimport Architect\n' + tagged('hidden', 'X.t : True := trivial')),
    lean('B.lean', 'module\nimport Architect\nimport A\n' + tagged('seen', 't : True := trivial')),
    lean('C.lean', 'module\nimport Architect\nimport B\nnamespace X\n' + tagged('c', 'c : True := t'))]);
  assert.deepEqual(uses(p, 'c'), ['seen']);
});

test('one warning says that results of a module file have a private label, unless they have a label, or say what they are', () => {
  const file = 'module\nimport Architect\n@[blueprint "x"] theorem labelled : True := trivial\n' +
    '@[blueprint] private theorem hidden : True := trivial\n@[blueprint] public theorem shown : True := trivial\n' +
    'theorem untagged : True := trivial\n';
  assert.deepEqual(P.parseProject([lean('A.lean', file)]).warnings, []);
  const more = '@[blueprint] theorem one : True := trivial\n@[blueprint] theorem two : True := trivial\n';
  const { warnings } = P.parseProject([lean('A.lean', file + more)]);
  assert.equal(warnings.length, 1);
  assert.deepEqual([warnings[0].path, warnings[0].line], ['A.lean', 7]);
  assert.match(warnings[0].text, /“one” has no label.*“_private\.A\.0\.one”.*The same goes for 1 more\./);
  assert.deepEqual(P.parseProject([lean('A.lean', (file + more).replace('module\n', ''))]).warnings, []);
});

test('an indented command right after `@[expose] public section` is read', () => {
  const p = P.parseProject([lean('A.lean', 'module\nimport Architect\n@[expose] public section\n  open Foo\n' +
    '@[blueprint "a"] theorem Foo.bar : True := trivial\n@[blueprint "b"] theorem b : True := bar\nend\n')]);
  assert.deepEqual(uses(p, 'b'), ['a']);
});

test('a private name that the build recorded in a module whose name needs guillemets is found', () => {
  const text = 'import Architect\n@[blueprint "h"] private def h1 : Nat := 1\n@[blueprint "t"] theorem t : foo = foo := rfl\n';
  // `foo` stands twice for h1, as notation does, so only the build can say what it means
  const ilean = JSON.stringify({ version: 6, references: [
    [0, 'Lib.«01_A»', '_private.Lib.«01_A».0.h1'], { usages: [[2, 29, 2, 32], [2, 35, 2, 38]] }] });
  const p = P.parseProject([lean('Lib/01_A.lean', text), lean('.lake/build/lib/lean/Lib/01_A.ilean', ilean)]);
  assert.deepEqual(uses(p, 't'), ['h']);
});

test('what only the proof of a second declaration with the label uses is not compared with Lean’s own graph', () => {
  // LeanArchitect leaves out that proof, as the first declaration has no proof part
  const F = P.FLAGS;
  assert.equal(flagsOf(P.parseProject(moduleFixture()), 'shared-twice', 'MyNat.add_comm'), F.PROOF | F.BUILD);
});

test('whether a proof is left out is decided in each module, by its first declaration with the label', () => {
  const F = P.FLAGS, folder = '.lake/build/blueprint/module/';
  const base = 'import Architect\n@[blueprint "u"]\ntheorem u : True := trivial\n';
  const def = name => `@[blueprint "t"]\ndef ${name} := 1\n`;
  const theorem = name => `@[blueprint "t"]\ntheorem ${name} : True := by\n  exact u\n`;
  const flags = (a, b) => flagsOf(P.parseProject([lean('U.lean', base), lean('A.lean', 'import U\n' + a),
    lean('B.lean', 'import A\n' + b), ...['A', 'B'].map(module => lean(folder + module + '.artifacts/t.tex',
      '\\begin{theorem}\n\\label{t}\n\\end{theorem}\n'))]), 't', 'u');
  assert.ok(flags(def('d'), theorem('p')) & F.UNCONFIRMED, 'B’s first has a proof, which Lean compared');
  assert.ok(!(flags(theorem('p').replace('exact u', 'trivial'), def('d') + theorem('q')) & F.UNCONFIRMED), 'B leaves out the proof of q');
});

test('a private label holds the module’s name as Lean writes it, and an instance without a name has a label of its own', () => {
  const p = P.parseProject([lean('Lib/01_A.lean', 'module\nimport Architect\n@[blueprint]\ntheorem h : True := trivial\n' +
    '@[blueprint]\ninstance : Inhabited Nat := ⟨0⟩\n')]);
  assert.deepEqual(p.nodes.map(node => node.id), ['_private.Lib.«01_A».0.h', 'Lib.01_A.instance@L6']);
  assert.ok(p.warnings.some(({ text }) => text.includes('“_private.Lib.«01_A».0.h”')));
  // as mkPrivateName of Lean 4.29 to 4.37 prints them
  const label = name => P.parseProject([lean(name + '.lean', 'module\nimport Architect\n@[blueprint]\ntheorem h : True := trivial\n')]).nodes[0].id;
  for (const name of ['Größe', 'ℝn', 'A₁', 'αβ', 'Ā']) assert.equal(label(name), `_private.${name}.0.h`);
  for (const name of ['A-B', 'Π', '証明']) assert.equal(label(name), `_private.«${name}».0.h`);
});

test('what an earlier run of LeanArchitect left in the compiled blueprint is not read', () => {
  const folder = '.lake/build/blueprint/module/';
  const list = labels => labels.map(label => `\\newleannode{${label}}{\\input{/x/A/B.artifacts/${label}}}\n`).join('') +
    '\n\\newleanmodule{A.B}{\n}';
  const files = [lean(folder + 'A/B.tex', list(['new', 'thm:é'])), lean(folder + 'A/B.artifacts/new.tex', 'n'),
    lean(folder + 'A/B.artifacts/old.tex', 'o'), lean(folder + 'A/B.artifacts/thm:e\u0301.tex', 'e'),
    lean(folder + 'C.artifacts/unlisted.tex', 'u'), lean(folder + 'D.tex', 'x'), lean(folder + 'D.artifacts/d.tex', 'd'),
    lean('A/B.lean', ''), lean('C.lean', ''), lean('D.lean', ''), lean(folder + 'Gone.artifacts/g.tex', 'g'),
    lean(folder + 'Gone.tex.trace', ''), lean(folder + 'Gone.tex', list(['g']))];
  assert.deepEqual(C.withoutLeftovers(files, '').map(file => file.path.replace(folder, '')),
    ['A/B.artifacts/new.tex', 'A/B.artifacts/thm:e\u0301.tex', 'C.artifacts/unlisted.tex', 'D.artifacts/d.tex', 'A/B.lean',
      'C.lean', 'D.lean'],
    'the lists go, and all of a module without a Lean file; one without a list, or with one in another form, keeps all');
  const renamed = [lean('A/B.lean', ''), lean(folder + 'A/B.tex', list(['lem:zero'])), lean(folder + 'A/B.artifacts/lem:Zero.tex', '')];
  assert.equal(C.withoutLeftovers(renamed, '').length, 2, 'a label changed only in case: macOS keeps the name of the old file');
  const both = [...renamed, lean(folder + 'A/B.artifacts/lem:zero.tex', '')];
  assert.deepEqual(C.withoutLeftovers(both, '').map(file => file.path.replace(folder, '')), ['A/B.lean', 'A/B.artifacts/lem:zero.tex']);
  assert.equal(C.withoutLeftovers(files, 'lean/').length, files.length);
});

test('a result that the compiled blueprint lists but has no file for is noted, by its label alone', () => {
  const folder = '.lake/build/blueprint/module/';
  const list = '\\newleannode{here}{\\input{/home/me/here}}\n\\newleannode{lost}{\\input{/home/me/lost}}\n\\newleanmodule{A}{\n}';
  const files = [lean('A.lean', ''), lean(folder + 'A.tex', list), lean(folder + 'A.artifacts/here.tex', 'h')];
  assert.deepEqual(C.withoutLeftovers(files, '').filter(({ path }) => path === folder + 'A.tex').map(({ text }) => text),
    ['% missing: lost']);
  const twice = [lean('A.lean', ''), lean(folder + 'A.tex', list.replace('{lost}', '{Here}')), files[2]];
  assert.ok(C.withoutLeftovers(twice, '').some(({ text }) => text === '% missing: Here'),
    'one file is not the file of two results');
  const three = [lean('A.lean', ''), lean(folder + 'A.tex', list.replace('{lost}', '{Here}')),
    lean(folder + 'A.artifacts/HERE.tex', '')];
  assert.equal(C.withoutLeftovers(three, '').filter(({ text }) => text === '% missing: Here').length, 1, 'nor under a third name');
  const inside = files.map(file => ({ ...file, path: 'x.artifacts/' + file.path }));
  assert.deepEqual(C.withoutLeftovers(inside, 'x.artifacts/').map(({ text }) => text).sort(), ['', '% missing: lost', 'h'],
    'no list stays whole, whatever the folder of the lakefile is called');
  const accents = [lean('é.lean', ''), lean(folder + 'e\u0301.tex', list.replace('lost', 'here')),
    lean(folder + 'é.artifacts/here.tex', 'h')];
  assert.equal(C.withoutLeftovers(accents, '').length, 2, 'macOS can give a name in either form of an accent');
});

test('a trace in a form that is not known counts as missing', () => {
  const trace = schema => C.withTraceHashes([lean('.lake/build/lib/lean/A.trace',
    `{${schema}"inputs": [["/x/A.lean", "0123456789abcdef"]], "depHash": "fedcba9876543210"}`)], '').map(file => file.text);
  const kept = ['source 0123456789abcdef\ndepHash fedcba9876543210\n'];
  assert.deepEqual(trace('"schemaVersion": "2025-09-10", '), kept);
  assert.deepEqual(trace(''), kept, 'as Lake wrote it before Lean 4.25');
  assert.deepEqual(trace('"schemaVersion": "2027-01-01", '), []);
});

test('the imports on the line of `module` or `prelude` are read', () => {
  for (const head of ['module public import Lib.A', 'prelude import Lib.A', 'module prelude\npublic import Lib.A']) {
    const p = P.parseProject([lean('Lib/A.lean', 'module\npublic import Architect\n@[blueprint "a"] public theorem a : True := trivial\n'),
      lean('Lib/B.lean', head + '\n@[blueprint "b"] theorem b : True := a\n')]);
    assert.deepEqual(uses(p, 'b'), ['a'], head);
  }
});

/* ---------- srcDir ---------- */

// two files of a library that Lean finds in src/: Lib.B imports and uses Lib.A
const LIBRARY = [['Lib/A.lean', 'import Architect\n@[blueprint "a"] theorem a : True := trivial\n'],
  ['Lib/B.lean', 'import Architect\nimport Lib.A\n@[blueprint "b"] theorem b : True := a\n']];
const inFolder = (folder, lakefile, text) => [lean(lakefile, text), ...LIBRARY.map(([path, code]) => lean(folder + path, code))];

test('a library whose srcDir hides its files from one another is named in a warning, for either lakefile', () => {
  const toml = 'name = "p"\nsrcDir = "."\n\n[[lean_lib]] # one\nname = "Other"\n\n[[lean_lib]]\nname = \'Lib\'\nsrcDir = "./src/"\n';
  const leanfile = 'import Lake\nopen Lake DSL\n\npackage p where\n  srcDir := "deep"\n\n-- lean_lib No where srcDir := "x"\n' +
    '@[default_target]\nlean_lib «Lib» where\n  srcDir := "src"\n  roots := #[`Lib]\n';
  for (const [files, folder, line] of [[inFolder('src/', 'lakefile.toml', toml), 'src', 7],
    [inFolder('deep/src/', 'lakefile.lean', leanfile), 'deep/src', 9]]) {
    const { warnings, edges } = P.parseProject(files);
    assert.equal(edges.length, 0, 'the link between the files is missing');
    assert.equal(warnings.length, 1, show(warnings));
    assert.equal(warnings[0].line, line);
    assert.match(warnings[0].text, new RegExp(`library “Lib” keeps its Lean files in “${folder}” \\(srcDir\\)`));
  }
  const flat = P.parseProject(inFolder('', 'lakefile.toml', toml));
  assert.deepEqual([flat.warnings, uses(flat, 'b')], [[], ['a']], 'once moved to the top');
});

test('the name of the package is read from either lakefile', () => {
  const nameIn = (...lakefiles) => P.parseProject([...lakefiles, ...LIBRARY].map(file => (Array.isArray(file) ? lean(...file) : file)))
    .meta.packageName;
  const toml = ['lakefile.toml', '# mine\nname = "p" # one\n[[lean_lib]]\nname = "Lib"\n'];
  assert.deepEqual([nameIn(toml), nameIn(['lakefile.lean', 'import Lake\npackage «a-b» where\n']), nameIn()], ['p', 'a-b', '']);
  assert.equal(nameIn(toml, ['lakefile.lean', 'package q\nlean_lib Lib\n']), 'q', 'Lake reads lakefile.lean if there are both');
});

test('a srcDir is warned about when the library has a file there and one beside the lakefile for the same module', () => {
  const both = [...inFolder('src/', 'lakefile.toml', '[[lean_lib]]\nname = "Lib"\nsrcDir = "src"\n'),
    lean('Lib/A.lean', 'import Architect\n@[blueprint "other"] theorem a : True := trivial\n')];
  assert.deepEqual(P.parseProject(both).warnings.map(({ text }) => /srcDir/.test(text)), [true]);
});

test('a srcDir that costs nothing is not warned about', () => {
  // as in QECLean: the files in QEC/ import one another as QEC.…, which is also the name LeanBrowse gives them
  const asInQEC = inFolder('QEC/', 'lakefile.toml', '[[lean_lib]]\nname = "QEC"\nsrcDir = "QEC"\n')
    .map(file => ({ ...file, text: file.text.replace('import Lib.A', 'import QEC.Lib.A') }));
  const p = P.parseProject(asInQEC);
  assert.deepEqual([p.warnings, uses(p, 'b')], [[], ['a']]);
  const unused = inFolder('', 'lakefile.toml', '[[lean_lib]]\nname = "Tests"\nsrcDir = "test"\n')
    .concat(lean('test/T.lean', 'import Lib.A\n'));
  assert.deepEqual(P.parseProject(unused).warnings, [], 'files that nothing imports, and that have no build');
  const built = P.parseProject(unused.concat(lean('.lake/build/lib/lean/T.ilean', '{}')));
  assert.equal(built.warnings.length, 1, 'with a build, that is lost');
});

/* ---------- the imported libraries ---------- */

/** What a project imports: '?' after a library whose modules may be the project's own. */
const imported = files => P.parseProject(files).libraries.map(({ name, isUnsure, modules }) => [name + (isUnsure ? '?' : ''),
  ...modules.map(module => module.name + ' ← ' + module.files.join(' '))]);
const tagged = 'import Architect\n@[blueprint "a"] theorem a : True := trivial\n';

test('imported libraries: by modules, or as a whole, which covers the modules; in every form of an import', () => {
  assert.deepEqual(imported([lean('A.lean', tagged.replace('import Architect', 'module\npublic import Architect\n' +
    'meta import Mathlib.Order.Basic import all Mathlib.Data.Nat.Basic\nimport Std\nimport Init.Data.Nat')),
    lean('B.lean', 'import Std.Data\nimport Mathlib.Order.Basic\n@[blueprint "b"] theorem b : True := trivial\n')]), [
    ['Architect', 'Architect ← A.lean'],
    ['Mathlib', 'Mathlib.Data.Nat.Basic ← A.lean', 'Mathlib.Order.Basic ← A.lean B.lean'],
    ['Std', 'Std ← A.lean B.lean']], 'Init is not listed');
  assert.deepEqual(imported([lean('A.lean', 'import «Odd Lib».«a b»\n' + tagged)]),
    [['Architect', 'Architect ← A.lean'], ['Odd Lib', 'Odd Lib.a b ← A.lean']], 'a name in guillemets can hold a space');
});

test('imported libraries: only what a file with results leads to, whatever else was read', () => {
  const files = [lean('A.lean', 'import B\n' + tagged), lean('B.lean', 'import C\nimport Mathlib.One\n'), lean('C.lean', 'import Mathlib.Two\n'),
    lean('D.lean', 'import Mathlib.Three\n'), lean('E.lean', '-- leanbrowse: size = small\nimport Mathlib.Four\n')];
  const expected = [['Architect', 'Architect ← A.lean'], ['Mathlib', 'Mathlib.One ← B.lean', 'Mathlib.Two ← C.lean']];
  assert.deepEqual(imported(files), expected);
  // with a srcDir in the lakefile, every file is read
  assert.deepEqual(imported([...files, lean('lakefile.toml', '[[lean_lib]]\nname = "X"\nsrcDir = "x"\n')]), expected);
  assert.deepEqual(imported([lean('A.lean', 'import B\nimport Architect\nattribute [blueprint "b"] b'),
    lean('B.lean', 'import Std\ntheorem b : True := trivial\n')]), [['Architect', 'Architect ← A.lean'], ['Std', 'Std ← B.lean']],
    'a file that only tags what stands elsewhere counts');
  assert.deepEqual(imported([lean('A.lean', 'import Std\nattribute [blueprint "n"] Nat.add\n')]), [['Std', 'Std ← A.lean']], 'or in a library');
  // a file outside the folder of the lakefile is not what an import there means
  assert.deepEqual(imported([lean('lean/lakefile.toml', 'name = "p"\n'), lean('lean/A.lean', 'import B\n' + tagged),
    lean('lean/B.lean', 'import Std\n'), lean('B.lean', 'import Mathlib\n')]), [['Architect', 'Architect ← lean/A.lean'], ['Std', 'Std ← lean/B.lean']]);
});

test('imported libraries: a module of the project is followed through a srcDir, and else not passed off as a library’s', () => {
  const src = (srcDir, helper) => [lean('lakefile.lean', `package p\nlean_lib Lib where\n  srcDir := ${srcDir}\n`),
    lean('src/Lib/A.lean', 'import Lib.B\n' + tagged), lean('src/Lib/B.lean', helper)];
  const architect = ['Architect', 'Architect ← src/Lib/A.lean'];
  assert.deepEqual(imported(src('"src"', 'import Std\n')), [architect, ['Std', 'Std ← src/Lib/B.lean']]);
  assert.deepEqual(imported(src('"." / "src"', 'import Std\n')), [architect, ['Lib?', 'Lib.B ← src/Lib/A.lean']],
    'a srcDir that is not understood');
  assert.deepEqual(imported([lean('Lib/A.lean', 'import Lib\nimport Lib.Gone\nimport scripts.X\nimport site.Y\n' + tagged)]).slice(1),
    [['Lib?', 'Lib ← Lib/A.lean', 'Lib.Gone ← Lib/A.lean'], ['scripts?', 'scripts.X ← Lib/A.lean'], ['site?', 'site.Y ← Lib/A.lean']],
    'nothing covers the modules; folders that are not read');
});
