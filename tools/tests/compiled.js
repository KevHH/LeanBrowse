/* LeanBrowse tests: LeanArchitect's compiled blueprint (js/parser.js and js/parser/compiled.js), and what it changes
 * in the links (links.js) and in whether results are finished (results.js); which files of the build are read, and
 * what is kept of them (js/config.js, and readTrace in build.js). The helpers are in tools/tests.js. */
'use strict';

/**
 * tools/fixtures/compiled: the example (examples/first-project) with no colons in its labels, as in def-nat-add,
 * succ_add neither private nor labelled, and a second file, Example/Extra.lean, of cases for the compiled blueprint
 * (its README.txt lists them); with the files that `lake build :blueprint` wrote, and Lake's traces. A checkout
 * gives files any times, so they are set here: the compiled blueprint is newer than the code. With `withCompiled`
 * false, all of .lake/ is left out: the compiled blueprint and Lake's traces.
 */
function compiledFixture(withCompiled = true) {
  const { files } = FIX('compiled');
  for (const file of files) file.mtime = file.path.startsWith('.lake/') ? 2000 : 1000;
  return withCompiled ? files : files.filter(file => !file.path.startsWith('.lake/'));
}

/** The fixture as an older Lake leaves it, without traces: then the dates decide. */
const withoutTraces = files => files.filter(file => !file.path.endsWith('.trace'));

/** The fixture with the text of one file changed, and newer. */
const edited = (path, change) => compiledFixture().map(file => (file.path === path
  ? Object.assign({}, file, { text: change(file.text), mtime: 3000 })
  : file));

/** What the reader makes of the compiled blueprint: its state, and the modules whose files are not used. */
function compiledState(files) {
  const { compiledBlueprint, compiledStale } = P.parseProject(files).stats;
  return [compiledBlueprint, compiledStale.modules.slice().sort()];
}

/** The flags of the link from the result labelled a to the one labelled b, or undefined. */
function flagsOf(p, a, b) {
  const edge = p.edges.find(([from, to]) => p.nodes[from].id === a && p.nodes[to].id === b);
  return edge && edge[2];
}

test('the compiled blueprint is read with the project: the file of each result, Lake’s traces, and nothing else of it', () => {
  const paths = FIX('compiled').files.map(file => file.path).filter(path => path.startsWith('.lake/'));
  const traces = paths.filter(path => path.endsWith('.trace'));
  assert.equal(paths.length - traces.length, 17);
  assert.ok(paths.every(path => traces.includes(path) ||
    /^\.lake\/build\/blueprint\/module\/Example\/(MyNat|Extra)\.artifacts\/[^/]+\.tex$/.test(path)),
    'not Example.tex, Example/MyNat.tex, Example/Extra.tex or library/Example.tex');
  assert.deepEqual(traces, ['.lake/build/blueprint/module/Example.tex.trace',
    '.lake/build/blueprint/module/Example/Extra.tex.trace', '.lake/build/blueprint/module/Example/MyNat.tex.trace',
    '.lake/build/lib/lean/Example.trace', '.lake/build/lib/lean/Example/Extra.trace',
    '.lake/build/lib/lean/Example/MyNat.trace']);
  const build = 'lean/.lake/build/';
  const paths2 = [build + 'blueprint/module/A/B.artifacts/x.tex', build + 'blueprint/module/A/B.tex',
    build + 'blueprint/library/A.tex', build + 'lib/lean/A.ilean', '.lake/build/blueprint/module/A/B.artifacts/x.tex',
    build + 'blueprint/module/A/B.tex.trace', build + 'lib/lean/A/B.trace', build + 'blueprint/library/A.tex.trace',
    build + 'blueprint/module/A/B.artifacts/x.tex.trace', build + 'lib/lean/A/B.olean', build + 'ir/A/B.trace'];
  assert.deepEqual(paths2.map(path => C.isBuildFile(path, 'lean/')),
    [true, true, false, true, false, true, true, false, false, false, false],
    'A/B.tex is read too, for its list of results (withoutLeftovers), and not kept');
});

test('the compiled blueprint adds the links Lean found, and marks those found in the code that Lean lacks', () => {
  const F = P.FLAGS;
  const p = P.parseProject(compiledFixture());
  const text = P.parseProject(compiledFixture(false));
  assert.deepEqual([p.stats.compiledBlueprint, text.stats.compiledBlueprint], ['used', 'none']);
  assert.equal(flagsOf(text, 'lem-uses-instance', 'inst-zero'), undefined, 'the text cannot see an instance that Lean finds');
  assert.equal(flagsOf(p, 'lem-uses-instance', 'inst-zero'), F.STATEMENT | F.BUILD);
  assert.equal(flagsOf(text, 'MyNat.add_comm', 'MyNat.zero_add'), F.PROOF | F.CITED | F.AUTHOR,
    'simp uses it through its attribute: only the prose names it');
  assert.equal(flagsOf(p, 'MyNat.add_comm', 'MyNat.zero_add'), F.PROOF | F.CITED | F.BUILD, 'Lean confirms it');
  assert.equal(flagsOf(p, 'lem-unused-simp', 'MyNat.succ_add'), F.PROOF | F.UNCONFIRMED,
    'the proof names it, but simp does not use it');
  assert.equal(flagsOf(p, 'lem-excluded', 'MyNat.zero_add'), F.PROOF,
    '(proofUses := [-zero_add]) is why Lean’s blueprint lacks it: it stays, unmarked');
  assert.equal(flagsOf(p, 'lem-author', 'MyNat.succ_add'), F.STATEMENT | F.GIVEN | F.AUTHOR,
    '(uses := [succ_add]) put it in Lean’s blueprint: it is still only the author’s');
  const files = compiledFixture();
  const author = files.find(file => file.path.endsWith('/lem-author.tex'));
  author.text = author.text.replace('\\begin{proof}\n', '\\begin{proof}\n\\uses{MyNat.succ_add}\n');
  assert.equal(flagsOf(P.parseProject(files), 'lem-author', 'MyNat.succ_add'),
    F.STATEMENT | F.PROOF | F.GIVEN | F.BUILD, 'the tag’s `uses` adds to the statement only: in the proof, it is Lean’s own');
  for (const [a, b] of text.edges) {
    const [from, to] = [text.nodes[a].id, text.nodes[b].id];
    assert.ok(flagsOf(p, from, to) !== undefined, 'no link is taken away: ' + from + ' → ' + to);
  }
});

test('a result is not finished if its text says so, or if the compiled blueprint lacks \\leanok', () => {
  const unfinished = p => p.nodes.filter(n => n.hasSorry).map(n => n.id);
  const p = P.parseProject(compiledFixture());
  const text = P.parseProject(compiledFixture(false));
  assert.deepEqual(unfinished(text), ['lem-through-helper', 'lem-admit', 'lem-sorry-using']);
  assert.deepEqual(unfinished(p), ['lem-through-helper', 'lem-admit', 'lem-sorry-using', 'lem-unfinished-instance'],
    'Lean also sees the unfinished instance that it finds by itself');
  const isProved = project => project.nodes.find(n => n.id === 'lem-unfinished-instance').isProved;
  assert.deepEqual([isProved(text), isProved(p)], [true, false], 'so it is to be checked');
  assert.deepEqual(p.nodes.find(n => n.id === 'lem-through-helper').unfinishedBy, ['MyNat.helper_unfinished']);
  // with `proofUses := [-sorryAx]`, LeanArchitect writes \leanok over a sorry
  const files = compiledFixture();
  for (const file of files.filter(file => /\/lem-(admit|through-helper)\.tex$/.test(file.path))) {
    file.text = file.text.replace('\\begin{proof}\n', '\\begin{proof}\n\\leanok\n');
  }
  const covered = P.parseProject(files);
  assert.deepEqual(unfinished(covered), unfinished(p), 'the text still says that they are not finished');
  assert.deepEqual(covered.nodes.find(n => n.id === 'lem-through-helper').unfinishedBy, ['MyNat.helper_unfinished']);
});

test('without Lake’s traces, a compiled blueprint with a file older than some Lean file of the project is stale, and not used', () => {
  const text = P.parseProject(compiledFixture(false));
  // its own module's file; a file with no results of its own, which could hold a helper or `attribute [blueprint]`
  for (const newer of ['Example/Extra.lean', 'Example.lean']) {
    const files = withoutTraces(compiledFixture());
    files.find(file => file.path === newer).mtime = 3000;
    const p = P.parseProject(files);
    assert.equal(p.stats.compiledBlueprint, 'stale', newer);
    assert.deepEqual(p.stats.compiledStale, { modules: ['Example.Extra', 'Example.MyNat'], byDates: true, isIncomplete: false });
    assert.deepEqual(p.edges, text.edges);
    assert.deepEqual(p.nodes.map(n => n.hasSorry), text.nodes.map(n => n.hasSorry));
  }
  const files = withoutTraces(compiledFixture());
  files.find(file => file.path.endsWith('/lem-admit.tex')).mtime = 500;
  assert.equal(P.parseProject(files).stats.compiledBlueprint, 'stale', 'one file of it is older than the code');
  assert.deepEqual(compiledState(withoutTraces(compiledFixture())), ['used', []]);
});

test('with Lake’s traces, a module’s compiled files are used while it and the modules it imports keep the text Lake built', () => {
  const newer = compiledFixture();
  newer.find(file => file.path === 'Example/Extra.lean').mtime = 3000;
  assert.deepEqual(compiledState(newer), ['used', []], 'the dates do not decide');
  assert.deepEqual(compiledState(edited('Example/Extra.lean', text => text.replace('Cases for', 'Cases fOr'))),
    ['partial', ['Example.Extra']], 'one character, in a comment');
  assert.deepEqual(compiledState(edited('Example/MyNat.lean', text => text.replace('A tiny', 'A tinY'))),
    ['stale', ['Example.Extra', 'Example.MyNat']], 'Example/Extra.lean imports it');
  assert.deepEqual(compiledState(edited('Example.lean', text => text + '\n')), ['used', []],
    'Example.lean has no results, and no file imports it');
  const crlf = compiledFixture().map(file => (file.path.endsWith('.lean')
    ? Object.assign({}, file, { text: file.text.replace(/\n/g, '\r\n') })
    : file));
  assert.deepEqual(compiledState(crlf), ['used', []], 'Lake reads \\r\\n as \\n');
  // `lake build` after an edit, without :blueprint: the module's build is new, its compiled files are older
  const rebuilt = compiledFixture().map(file => (file.path === '.lake/build/lib/lean/Example/Extra.trace'
    ? Object.assign({}, file, { text: file.text.replace(/depHash \w+/, 'depHash 0123456789abcdef') })
    : file));
  assert.deepEqual(compiledState(rebuilt), ['partial', ['Example.Extra']], 'its compiled files name an older build');
  // a module without the trace of its compiled files, as an older LeanArchitect leaves it: the dates decide for it
  const noTrace = edited('Example.lean', text => text)
    .filter(file => file.path !== '.lake/build/blueprint/module/Example/Extra.tex.trace');
  const { compiledBlueprint, compiledStale } = P.parseProject(noTrace).stats;
  assert.deepEqual([compiledBlueprint, compiledStale], ['partial', { modules: ['Example.Extra'], byDates: true, isIncomplete: false }]);
});

test('a module whose compiled files are out of date loses Lean’s links and its word on finished; the others keep them', () => {
  const F = P.FLAGS;
  const p = P.parseProject(edited('Example/Extra.lean', text => text.replace('Cases for', 'Cases fOr')));
  assert.equal(flagsOf(p, 'lem-uses-instance', 'inst-zero'), undefined, 'in Example/Extra.lean: from the text alone');
  assert.equal(p.nodes.find(n => n.id === 'lem-unfinished-instance').hasSorry, false, 'only Lean saw why');
  assert.equal(flagsOf(p, 'MyNat.add_comm', 'MyNat.zero_add'), F.PROOF | F.CITED | F.BUILD, 'in Example/MyNat.lean');
});

test('a module with a result’s compiled file missing is not used, and said to be incomplete: its links and sorries could be missing', () => {
  const F = P.FLAGS, folder = '.lake/build/blueprint/module/Example/Extra';
  const text = P.parseProject(compiledFixture(false));
  for (const lost of ['lem-uses-instance', 'lem-unfinished-instance']) {
    const files = compiledFixture().filter(file => file.path !== `${folder}.artifacts/${lost}.tex`);
    const p = P.parseProject([...files, lean(folder + '.tex', '% missing: ' + lost)]);
    assert.deepEqual([p.stats.compiledBlueprint, p.stats.compiledStale],
      ['partial', { modules: ['Example.Extra'], byDates: false, isIncomplete: true }], lost);
    assert.equal(flagsOf(p, 'lem-through-tagged', 'lem-admit'), flagsOf(text, 'lem-through-tagged', 'lem-admit'),
      'from the text');
    assert.equal(p.nodes.find(n => n.id === 'lem-unfinished-instance').hasSorry, false,
      'nor its word on unfinished results');
    assert.equal(flagsOf(p, 'MyNat.add_comm', 'MyNat.zero_add'), F.PROOF | F.CITED | F.BUILD, 'in Example/MyNat.lean, whole');
  }
  // a file cut short counts as missing: with nothing in it, before the \end of its statement, or before that of its proof
  for (const end of [0, 'in{', '{theorem}', '}', '\\end{theorem}', '\\end{proof}']) {
    const cut = compiledFixture().map(file => (file.path === folder + '.artifacts/lem-unfinished-instance.tex'
      ? { ...file, text: file.text.slice(0, end && file.text.indexOf(end)) } : file));
    assert.deepEqual(P.parseProject(cut).stats.compiledStale,
      { modules: ['Example.Extra'], byDates: false, isIncomplete: true }, 'cut before ' + (end || 'its first line'));
  }
  const none = compiledFixture().filter(file => !file.path.includes('.artifacts/'));
  assert.equal(P.parseProject([...none, lean(folder + '.tex', '% missing: a')]).stats.compiledBlueprint, 'stale', 'not one file left');
  const odd = P.parseProject(compiledFixture().map(file => (file.path.endsWith('/lem-admit.tex')
    ? { ...file, text: '% missing: x\n' + file.text } : file)));
  assert.equal(odd.stats.compiledStale.isIncomplete, false, 'only a list of results can say so');
});

test('a file with results that has no part in the compiled blueprint is named, whether it holds them or tags them', () => {
  const read = (path, text) => {
    const { compiledBlueprint, compiledStale, uncompiled } = P.parseProject([...compiledFixture(), lean(path, text)]).stats;
    return [compiledBlueprint, compiledStale.modules, uncompiled];
  };
  const tag = '@[blueprint "new"]\ntheorem new : True := trivial\n';
  assert.deepEqual(read('Example/New.lean', tag), ['partial', [], ['Example/New.lean']]);
  assert.deepEqual(read('Example/New.lean', 'import Architect\n@[blueprint "new"] instance : Inhabited Nat := ⟨0⟩\n'),
    ['partial', [], ['Example/New.lean']], 'an instance without a name');
  assert.deepEqual(read('Example/New.lean', 'theorem new : True := trivial\nattribute [blueprint] new\n'),
    ['partial', [], ['Example/New.lean']]);
  assert.deepEqual(read('Example/Tags.lean', 'import Example.MyNat\nattribute [blueprint] MyNat.helper_unfinished Nat.le_refl\n'),
    ['partial', [], ['Example/Tags.lean']], 'the command’s file, not that of the declaration');
  assert.deepEqual(read('Example/New.lean', tag.replace('new', 'lem-admit')), ['partial', [], ['Example/New.lean']],
    'a label that another file has too');
  assert.deepEqual(read('Example/Plain.lean', 'import Example.MyNat\ntheorem plain : True := trivial\n'), ['used', [], []],
    'a file without results needs no part');
  assert.deepEqual(P.parseProject([...compiledFixture(false), lean('Example/New.lean', tag)]).stats.uncompiled, [],
    'without a compiled blueprint, the page says that instead');
});

test('compiled files that give no result are no evidence: when the others are out of date, none of it is used', () => {
  const junk = files => files.map(file => (file.path.includes('.artifacts/')
    ? Object.assign({}, file, { text: 'not LeanArchitect’s' })
    : file));
  assert.deepEqual(compiledState(junk(compiledFixture())), ['none', []], 'all of it up to date');
  assert.deepEqual(compiledState(junk(edited('Example/Extra.lean', text => text.replace('Cases for', 'Cases fOr')))),
    ['stale', ['Example.Extra']], 'not partial: the page would say that the links were checked against it');
});

test('the compiled blueprint: a title on two lines, a label in two modules, files that are not LeanArchitect’s', () => {
  const F = P.FLAGS;
  const artifact = (module, label, text) => ({ path: `.lake/build/blueprint/module/${module}.artifacts/${label}.tex`, text });
  const files = [
    lean('A.lean', ['a', 'b', 'c'].map(x => `@[blueprint "${x}" (statement := /-- ${x} -/)]\ntheorem ${x} : True := trivial\n`).join('')),
    lean('B.lean', 'import A\n@[blueprint "c" (statement := /-- c -/)]\ntheorem c2 : True := trivial\n'),
    artifact('A', 'a', '\\begin{theorem}[A title\non two lines]\n\\uses{b}\n\\label{a}\n\\lean{a}\n% at A.lean:1.0-2.27\n\\leanok\n' +
      'a\n\\end{theorem}\n\\begin{proof}\n\\uses{c,nobody}\n\\leanok\n\\end{proof}\n'),
    artifact('A', 'c', '\\begin{theorem}\n\\label{c}\n\\lean{c}\n\\leanok\nc\n\\end{theorem}\n\\begin{proof}\n\\leanok\n\\end{proof}\n'),
    artifact('B', 'c', '\\begin{theorem}\n\\uses{a}\n\\label{c}\n\\lean{c,c2}\n\\leanok\nc\n\\end{theorem}\n\\begin{proof}\n\\end{proof}\n'),
    artifact('A', 'b', '\\begin{theorem}\n\\label{b}\n\\lean{b}\n\\leanok\n\\uses{c}\n\\label{a}\nb\n\\end{theorem}\n'),
    artifact('A', 'junk', HOSTILE + '\n\\uses{a}\n\\leanok\n'),
    { path: '.lake/build/blueprint/module/A.tex', text: '\\begin{theorem}\n\\uses{c}\n\\label{b}\n\\end{theorem}\n' },
  ];
  const p = P.parseProject(files);
  assert.equal(p.stats.compiledBlueprint, 'used');
  assert.deepEqual(p.edges.map(([a, b, flags]) => [p.nodes[a].id, p.nodes[b].id, flags]),
    [['a', 'b', F.STATEMENT | F.BUILD], ['a', 'c', F.PROOF | F.BUILD], ['c', 'a', F.STATEMENT | F.BUILD]],
    'what the files of both modules say about c counts; a \\uses in the text is the author’s; a module’s own file ' +
    'and odd files are passed over');
  assert.deepEqual(p.nodes.map(n => [n.id, n.hasSorry, n.isProved]), [['a', false, true], ['b', false, true], ['c', true, false]],
    'c is finished only if all its files say so');
});

test('security: a label in two files of the compiled blueprint, each with 200,000 uses, is read', () => {
  const uses = Array.from({ length: 200000 }, (_, i) => 'x' + i).join(',');
  const artifact = module => ({
    path: `.lake/build/blueprint/module/${module}.artifacts/a.tex`,
    text: `\\begin{theorem}\n\\uses{${uses}}\n\\label{a}\n\\lean{a}\n\\leanok\na\n\\end{theorem}\n`,
  });
  const p = P.parseProject([lean('A.lean', '@[blueprint "a"]\ntheorem a : True := trivial\n'), artifact('A'), artifact('B')]);
  assert.equal(p.stats.compiledBlueprint, 'used');
});

test('the places that the compiled blueprint notes are made relative to the project as the files are collected', () => {
  const places = files => files.flatMap(file => file.text.split('\n')).filter(line => line.startsWith('% at '));
  const collected = places(FIX('compiled').files);
  assert.ok(collected.length === 17 && collected.every(line => /^% at Example\/(MyNat|Extra)\.lean:[\d.-]+$/.test(line)),
    'tools/cache.py: ' + collected.slice(0, 2));
  const artifact = text => ({ path: 'lean/.lake/build/blueprint/module/A/B.artifacts/x.tex', text });
  const files = [
    { path: 'lean/lakefile.toml', text: '' }, { path: 'lean/A/B.lean', text: '% at /home/me/A/B.lean:1.0-2.0' },
    artifact('% at /home/me/proj/lean/A/B.lean:1.0-2.0\r\nx\n% at C:\\Users\\me\\proj\\lean\\A\\B.lean:3.0-4.5'),
    artifact('% at /home/me/.elan/toolchains/lean/src/Init/Prelude.lean:5.0-6.0\n% at lean/A/B.lean:1.0-2.0\n% at '),
  ];
  assert.deepEqual(C.withRelativePlaces(files, 'lean/').map(file => file.text), [
    '', '% at /home/me/A/B.lean:1.0-2.0',
    '% at lean/A/B.lean:1.0-2.0\r\nx\n% at lean/A/B.lean:3.0-4.5',
    '% at Prelude.lean:5.0-6.0\n% at lean/A/B.lean:1.0-2.0\n% at ',
  ], 'a Lean file of the project, or else the name alone; only in the compiled blueprint');
});

test('of Lake’s traces, only the hashes are kept as the files are collected: no path, no environment', () => {
  const collected = FIX('compiled').files.filter(file => file.path.endsWith('.trace'));
  assert.ok(collected.length === 6 && collected.every(file => /^(source [0-9a-f]{16}\n)?depHash [0-9a-f]{16}\n$/.test(file.text)),
    'tools/cache.py: ' + show(collected.map(file => file.text)));
  const trace = (path, text) => ({ path: 'lean/.lake/build/' + path, text, mtime: 1 });
  const log = '"log": [{"message": ".> ELAN_HOME=/home/me/.elan LEAN_PATH=/home/me/proj/lean/.lake/build/lib/lean ' +
    'lean /home/me/proj/lean/A/B.lean", "level": "trace"}]';
  const files = [
    { path: 'lean/lakefile.toml', text: '' },
    trace('lib/lean/A/B.trace', '{"synthetic": false,\n ' + log + ',\n "inputs":\n [["Lean 4.35.0, commit x",\n' +
      '   "1111111111111111"],\n  ["/home/me/proj/lean/A/B.lean",\n   "2222222222222222"]],\n "depHash": "3333333333333333"}'),
    trace('lib/lean/A/C.trace', '{"inputs": [["C:\\\\Users\\\\me\\\\proj\\\\lean\\\\A\\\\C.lean", "4444444444444444"]], ' +
      '"depHash": "5555555555555555"}'),
    trace('lib/lean/A/D.trace', '{"inputs": [["/home/me/proj/lean/A/B.lean", "6666666666666666"]], "depHash": "77777777"}'),
    trace('blueprint/module/A/B.tex.trace', '{' + log + ', "inputs": [["/home/me/extract_blueprint", "8888888888888888"], ' +
      '["A.B", "9999999999999999"]]}'),
    trace('blueprint/module/A/C.tex.trace', '{"inputs": [["A.B", "9999999999999999"], ["' + HOSTILE.replace(/"/g, '\\"') +
      '", "aaaaaaaaaaaaaaaa"]], "depHash": "bbbbbbbbbbbbbbbb"}'),
    trace('lib/lean/A/E.trace', '['.repeat(100000) + '"' + 'x'.repeat(100000)),
    { path: 'lean/A/notes.trace', text: 'not in a build folder' },
  ];
  assert.deepEqual(C.withTraceHashes(files, 'lean/').map(file => [file.path, file.text]), [
    ['lean/lakefile.toml', ''],
    ['lean/.lake/build/lib/lean/A/B.trace', 'source 2222222222222222\ndepHash 3333333333333333\n'],
    ['lean/.lake/build/lib/lean/A/C.trace', 'source 4444444444444444\ndepHash 5555555555555555\n'],
    ['lean/.lake/build/blueprint/module/A/B.tex.trace', 'depHash 9999999999999999\n'],
    ['lean/A/notes.trace', 'not in a build folder'],
  ], 'A/D.trace names another file, and a depHash too short; A/C.tex.trace another module; A/E.trace is no JSON');
  assert.deepEqual([C.isTooLarge('lean/.lake/build/lib/lean/A/B.trace', C.TRACE_LIMIT + 1),
    C.isTooLarge('lean/.lake/build/lib/lean/A/B.trace', C.TRACE_LIMIT), C.isTooLarge('A/B.lean', 1e9)], [true, false, false]);
  assert.deepEqual(P.readTrace('source ' + HOSTILE + '\n__proto__ 0123456789abcdef\ndepHash 0123456789ABCDEF\n'), {});
  assert.deepEqual(P.readTrace('depHash 0123456789abcdef\n'), { depHash: '0123456789abcdef' });
});
