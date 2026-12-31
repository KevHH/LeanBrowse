/* LeanBrowse tests: levels of detail, reading order, the links on the map and progress (js/graph.js).
 * The helpers are in tools/tests.js. */
'use strict';

function toy() {
  // d0 ← l1 ← s2(supporting) ← t3 ; t3 also uses d0 directly ; l4 uses l1 (another group)
  const mk = (id, kind, group, extra) => Object.assign({ id, name: id, short: id, kind, group, supporting: null, isPrivate: false, title: null,
    hasSorry: false, sorryInCode: false, unfinishedBy: [], assumes: [] }, extra);
  const nodes = [mk('d0', 'definition', 'g1'), mk('l1', 'lemma', 'g1'), mk('s2', 'lemma', 'g1', { supporting: 'why' }), mk('t3', 'theorem', 'g2'), mk('l4', 'lemma', 'g3')];
  const grp = (id, nodesIdx, children = []) => ({ id, title: id, kind: 'section', nodes: nodesIdx, children, body: [...children.map(c => ({ type: 'group', group: c.id })), { type: 'nodes', group: id }] });
  const tree = grp('root', [], [grp('c1', [], [grp('g1', [0, 1, 2]), grp('g2', [3])]), grp('g3', [4])]);
  return G.build({ nodes, tree, edges: [[1, 0, 1], [2, 1, 2], [3, 2, 2], [3, 0, 1], [4, 1, 2]] });
}

test('views: hidden tiers are bridged; implied links are marked, and none is left out', () => {
  const g = toy();
  assert.deepEqual(g.tier, [1, 1, 2, 0, 1]);
  const all = g.view(2);
  assert.equal(g.view(2), all, 'each view is made once');
  assert.deepEqual(all.out[3].sort(), [0, 2]);
  const std = g.view(1);
  assert.equal(std.mask[2], false);
  assert.deepEqual(std.out[3].sort(), [0, 1], 't3 reaches l1 through the hidden s2');
  assert.ok(std.via[3].has(1));
  assert.deepEqual([...std.implied[3]], [0], 't3 → d0 is implied by t3 → l1 → d0');
  assert.deepEqual(g.view(0).out[3], [], 'at the top tier the theorem t3 uses nothing that is visible');
});

test('cone, between and reading order', () => {
  const g = toy(), v = g.view(2);
  assert.deepEqual([...g.cone(v, 3, 'needs', 0).keys()], [3], 'no steps: the result alone');
  assert.deepEqual([...g.cone(v, 3, 'needs', 1).keys()], [3, 2, 0]);
  assert.deepEqual([...g.cone(v, 3, 'needs', Infinity).keys()].sort(), [0, 1, 2, 3]);
  assert.deepEqual([...g.cone(v, 1, 'usedBy', Infinity).keys()].sort(), [1, 2, 3, 4]);
  assert.deepEqual(g.between(v, 3, 1).sort(), [1, 2, 3]);
  assert.equal(g.between(v, 4, 3), null);
  assert.deepEqual(g.readingOrder(v, 3), [0, 1, 2, 3]);
});

test('map links are merged at the lowest common group', () => {
  const g = toy(), e = g.mapEdges(g.view(2));
  assert.deepEqual(e.get('g1').map(x => x.s + '>' + x.t).sort(), ['n0>n1', 'n1>n2']);
  assert.deepEqual(e.get('c1'), [{ s: 'g1', t: 'g2', n: 2, declared: 0, implied: 1 }]);
  assert.deepEqual(e.get('root'), [{ s: 'c1', t: 'g3', n: 1, declared: 0, implied: 0 }]);
});

test('progress: from all links and all results, whatever the level of detail', () => {
  // ax, an axiom, used only by t6 ; d0 ← l2 (sorry, ready) ← l3 (sorry, needs l2) ;
  // t4 uses l2 only through s5 (supporting); t6 uses d0 and ax ; c7 and c8 use each other, and c8 uses l3
  const mk = (id, kind, extra) => Object.assign({ id, name: id, short: id, kind, group: 'g', supporting: null, isPrivate: false, title: null,
    hasSorry: false, sorryInCode: false, unfinishedBy: [], assumes: [] }, extra);
  const sorry = { hasSorry: true, sorryInCode: true };
  const nodes = [mk('d0', 'definition'), mk('ax', 'axiom'), mk('l2', 'lemma', sorry), mk('l3', 'lemma', sorry),
    mk('t4', 'theorem'), mk('s5', 'lemma', { supporting: 'a step' }), mk('t6', 'theorem'), mk('c7', 'lemma'), mk('c8', 'lemma'), mk('t9', 'theorem'),
    mk('h10', 'lemma', { ...sorry, unfinishedBy: ['helper'] }), mk('i11', 'lemma', { hasSorry: true }),
    mk('a12', 'lemma', { assumes: ['Untagged.axiom'] }), mk('t13', 'theorem'),
    mk('u14', 'lemma', { hasSorry: true, unfinishedBy: ['helper'] }), mk('b15', 'lemma', { ...sorry, unfinishedBy: ['helper'] }),
    mk('i16', 'lemma', { hasSorry: true })];
  const tree = { id: 'g', title: 'g', kind: 'root', nodes: nodes.map((_, i) => i), children: [], body: [{ type: 'nodes' }] };
  const edges = [[2, 0, 1], [3, 2, 2], [4, 5, 2], [5, 2, 2], [6, 0, 1], [6, 1, 2], [7, 8, 2], [8, 7, 2], [8, 3, 128], [9, 0, 1],
    [10, 0, 1], [11, 0, 1], [13, 12, 2], [14, 0, 1], [15, 3, 2], [16, 3, 2]];
  const g = G.build({ nodes, tree, edges });
  assert.deepEqual(g.progress, ['finished', 'assumed', 'ready', 'unfinished', 'resting', 'resting', 'resting', 'resting', 'resting', 'finished',
    'ready', 'ready', 'resting', 'resting', 'ready', 'unfinished', 'unfinished'],
    'a link only the author wrote counts (c8 → l3); a hidden supporting result does not hide a gap (t4); an axiom below is a gap (t6); ' +
    'a sorry in an untagged helper is the result’s own, beside its own sorry (h10) or alone (u14), so it is ready when what it ' +
    'needs is finished, and blocked when not (b15); so is a gap that only the compiled blueprint knows (i11 ready, i16 ' +
    'blocked); an untagged axiom is a gap too (a12, t13)');
});
