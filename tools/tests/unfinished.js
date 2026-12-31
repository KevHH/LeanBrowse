/* LeanBrowse tests: whether a result is finished, read from the code (js/parser.js and js/parser/results.js), and
 * the progress this gives (js/graph.js). LeanArchitect's compiled blueprint can also say it is not: see
 * tests/compiled.js. The helpers are in tools/tests.js. */
'use strict';

const result = (p, id) => p.nodes.find(n => n.id === id);

test('unfinished: sorry, admit or sorry_using in the code; not in comments, strings or other names', () => {
  const tagged = (name, proof) => `@[blueprint (statement := /-- s -/)]\ntheorem ${name} : True := by\n  ${proof}\n`;
  const p = P.parseProject([lean('A.lean', [
    tagged('withSorry', 'sorry'),
    tagged('withAdmit', 'admit'),
    tagged('withSorryUsing', 'sorry_using [withSorry]'),
    tagged('inComment', '-- sorry\n  /- admit -/\n  trivial'),
    tagged('inString', 'have _ : String := "sorry"\n  trivial'),
    tagged('quoted', 'have «sorry» : True := trivial\n  exact «sorry»'),
    tagged('otherNames', 'have h_sorry : True := trivial\n  exact sorry_free h_sorry'),
  ].join(''))]);
  assert.deepEqual(p.nodes.map(n => [n.id, n.hasSorry]), [['withSorry', true], ['withAdmit', true],
    ['withSorryUsing', true], ['inComment', false], ['inString', false], ['quoted', false], ['otherNames', false]]);
  assert.deepEqual(result(p, 'withAdmit').unfinishedBy, [], 'its own code');
});

test('unfinished through untagged declarations, which unfinishedBy names; a tagged one ends the search', () => {
  const p = P.parseProject([lean('A.lean', `
theorem helper : True := sorry
theorem step : True := helper
theorem other : True := sorry
@[blueprint (statement := /-- s -/)]
theorem viaTwo : True := step
@[blueprint (statement := /-- s -/)]
theorem tagged : True := sorry
@[blueprint (statement := /-- s -/)]
theorem usesTagged : True := tagged
@[blueprint (statement := /-- s -/)]
theorem both : True := by
  have := other
  have := step
  sorry
@[blueprint "parts" (statement := /-- s -/)]
theorem partOne : True := trivial
@[blueprint "parts"]
theorem partTwo : True := other
`)]);
  assert.deepEqual([result(p, 'viaTwo').hasSorry, result(p, 'viaTwo').unfinishedBy], [true, ['helper']],
    'through step, which is finished itself');
  assert.deepEqual([result(p, 'usesTagged').hasSorry, result(p, 'usesTagged').unfinishedBy], [false, []],
    'tagged is a result of its own: it is unfinished, not what uses it');
  assert.deepEqual([result(p, 'both').sorryInCode, result(p, 'both').unfinishedBy], [true, ['other', 'helper']],
    'its own code, and the helpers too');
  assert.deepEqual([result(p, 'viaTwo').sorryInCode, result(p, 'tagged').sorryInCode], [false, true]);
  assert.deepEqual([result(p, 'parts').hasSorry, result(p, 'parts').unfinishedBy], [true, ['other']],
    'any declaration with its label counts');
});

test('an untagged axiom that a result uses, directly or through untagged declarations, is one it rests on', () => {
  const p = P.parseProject([lean('A.lean', `
axiom choice : True
theorem step : True := choice
@[blueprint (statement := /-- s -/)]
theorem usesIt : True := step
@[blueprint (statement := /-- s -/)]
theorem above : True := usesIt
@[blueprint (statement := /-- s -/)]
theorem directly : True := choice
@[blueprint (statement := /-- s -/)]
axiom tagged : True
`)]);
  assert.deepEqual(p.nodes.map(n => [n.id, n.assumes]), [['usesIt', ['choice']], ['above', []], ['directly', ['choice']], ['tagged', []]]);
  assert.deepEqual(G.build(p).progress, ['resting', 'resting', 'resting', 'assumed'], 'and so does what uses it');
});

test('a result is never finished when one of the declarations with its label is an axiom, in either order', () => {
  const parts = ['theorem t : True := trivial', 'axiom bad : False'].map(code => '@[blueprint "same"] ' + code + '\n');
  for (const [order, progress] of [[parts, 'resting'], [[...parts].reverse(), 'assumed']]) {
    const p = P.parseProject([lean('A.lean', order.join('') + '@[blueprint "user"] theorem user : False := bad\n')]);
    assert.deepEqual([p.nodes.map(n => n.id), G.build(p).progress], [['same', 'user'], [progress, 'resting']]);
  }
});

test('a link that is only a guess does not make a result unfinished', () => {
  const p = P.parseProject([lean('A.lean', `
theorem Gadget.unproved (x : Nat) : True := sorry
@[blueprint (statement := /-- s -/)]
theorem guessed (f : Nat → Nat) : True := (f 0).unproved
`)]);
  assert.equal(result(p, 'guessed').hasSorry, false);
});
