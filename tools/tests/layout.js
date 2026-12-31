/* LeanBrowse tests: made-up graphs, from none to 12,000 results, laid out (js/layout.js and js/layout/), some of
 * the drawings measured with tools/layout-measure.js. The helpers are in tools/tests.js. */
'use strict';

/** Numbers that look random and are the same every time. */
function randomNumbers(seed) {
  let last = seed;
  return () => {
    last = (last * 1103515245 + 12345) % 2147483648;
    return last / 2147483648;
  };
}

{
  const box = (id, w = 120, h = 30) => ({ id, w, h });
  const boxes = (ids, w, h) => ids.split(' ').map(id => box(id, w, h));
  // 'A>B C>D': B uses A, and D uses C
  const links = text => text.split(' ').map(link => ({ s: link.split('>')[0], t: link.split('>')[1], n: 1 }));

  const random = randomNumbers(7);
  const sixty = Array.from({ length: 60 }, (_, i) => box('r' + i, 70 + Math.round(random() * 180)));
  const sixtyLinks = new Set();
  while (sixtyLinks.size < 110) {
    const a = Math.floor(random() * 60);
    const b = Math.min(59, a + 1 + Math.floor(random() * 12));
    if (a !== b) sixtyLinks.add('r' + a + '>r' + b);
  }
  const big = [3000, 6000, 5000, 1800, 6500, 1200].map((w, i) => box('g' + i, w, 600 + 300 * i));
  const bigLinks = [];
  for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) if ((a + b) % 4 !== 1) bigLinks.push('g' + a + '>g' + b);

  // against: how many arrows must point against the flow. Inside a circle, the links that run against
  // reading order are the ones turned round; with no circle, none is.
  const cases = [
    { name: 'two boxes that use each other', dir: 'DOWN', items: boxes('A B C', 232, 78), edges: links('A>B B>A B>C'), against: 1 },
    { name: 'a circle of three, with a tail', dir: 'DOWN', items: boxes('A B C D', 232, 78), edges: links('A>B B>C C>A C>D A>D'), against: 1 },
    { name: 'a circle of results, flowing right', dir: 'RIGHT', dense: true, items: boxes('a b c d e'), edges: links('a>b b>c c>d d>b d>e a>e'), against: 1 },
    { name: 'no circle, but listed against reading order', dir: 'RIGHT', dense: true, items: boxes('z y x'), edges: links('x>y y>z x>z'), against: 0 },
    { name: 'unconnected pieces', dir: 'RIGHT', dense: true, items: ['p', 'q', 'r', 's', 't', 'u', 'v'].map((x, i) => box(x, 80 + 30 * i)), edges: links('p>q q>r p>r'), against: 0 },
    { name: 'a link from a box to itself', dir: 'RIGHT', dense: true, items: boxes('m n'), edges: links('m>m m>n'), against: 0 },
    { name: 'one box', dir: 'DOWN', items: boxes('only', 232, 78), edges: [], against: 0 },
    { name: 'nothing', dir: 'DOWN', items: [], edges: [], against: 0 },
    { name: 'big boxes, flowing down', dir: 'DOWN', items: big, edges: links(bigLinks.join(' ')), against: 0, widthUnder: 2.2 * 6500 },
    { name: 'sixty results, flowing right', dir: 'RIGHT', dense: true, items: sixty, edges: links([...sixtyLinks].join(' ')), against: 0 },
    { name: 'sixty results, flowing down', dir: 'DOWN', items: sixty, edges: links([...sixtyLinks].join(' ')), against: 0 },
  ];
  const touches = (p, b) => b.x - 1 <= p.x && p.x <= b.x + b.w + 1 && b.y - 1 <= p.y && p.y <= b.y + b.h + 1;

  for (const c of cases) test('layout: ' + c.name, () => {
    const run = () => window.LBLayout.layout(c.items, c.edges, c.dir, !!c.dense);
    const { w, h, pos, routes } = run();
    assert.equal(pos.size, c.items.length, 'every box is placed');
    const placed = new Map(c.items.map(item => [item.id, Object.assign({}, item, pos.get(item.id))]));
    const all = [...placed.values()];
    const m = window.LBMeasure([{ dir: c.dir, boxes: all, routes: routes.map(x => x.pts) }]);
    assert.equal(m.overlaps, 0, 'boxes that overlap');
    assert.equal(m.through, 0, 'line pieces through a box');
    assert.ok(all.every(b => b.x >= -0.5 && b.x + b.w <= w + 0.5 && b.y >= -0.5 && b.y + b.h <= h + 0.5), 'every box lies inside the size reported (' + w + ' × ' + h + ')');
    assert.ok(routes.every(x => touches(x.pts[0], placed.get(x.s)) && touches(x.pts[x.pts.length - 1], placed.get(x.t))), 'every line runs from its own box to its own box');
    const links = list => list.map(x => x.s + '>' + x.t).sort();
    assert.deepEqual(links(routes), links(c.edges.filter(x => x.s !== x.t)), 'each link is drawn once (a link from a box to itself is not)');
    assert.equal(m.slanted, 0, 'line pieces that are neither level nor upright');
    assert.equal(m.against, c.against, 'arrows that point against the flow');
    const again = run();
    assert.equal(JSON.stringify([again.w, again.h, [...again.pos], again.routes]), JSON.stringify([w, h, [...pos], routes]), 'the same input gives the same drawing twice');
    if (c.widthUnder) assert.ok(w < c.widthUnder, 'big boxes stay stacked: ' + Math.round(w) + ' px wide, under ' + c.widthUnder);
  });
}

test('layout: in a large box the links are still made as short in total as they can be', () => {
  // a box that feeds only the end of a long chain belongs just before that end, not at its start
  const chain = []; for (let i = 0; i + 1 < 12; i++) chain.push({ u: i, v: i + 1 }); chain.push({ u: 12, v: 11 });
  const r = window.LBLayout.assignLayers(13, chain);
  assert.ok(r.optimal && r.layer[12] === r.layer[11] - 1);
  // made-up boxes of 1,000 and 2,000 results, each using up to three of the 40 before it: a network simplex step
  // that stopped after a few swaps would leave them close to the longest chain of prerequisites
  const rnd = randomNumbers(5);
  for (const n of [1000, 2000]) {
    const E = [];
    for (let i = 1; i < n; i++) { const k = 1 + Math.floor(rnd() * 3); for (let j = 0; j < k; j++) E.push({ u: Math.max(0, i - 1 - Math.floor(rnd() * Math.min(i, 40))), v: i }); }
    const g = window.LBLayout.assignLayers(n, E);
    assert.ok(g.optimal, n + ' results: the step finished, after ' + g.steps + ' swaps (no swap can shorten the links)');
    assert.ok(E.every(x => g.layer[x.v] > g.layer[x.u]), 'every link still runs forward');
  }
});

test('layout: thousands of results in one box, in a chain or side by side, do not run out of stack', () => {
  const items = Array.from({ length: 12000 }, (_, i) => ({ id: i, w: 100, h: 30 }));
  const chain = items.slice(1).map((item, i) => ({ s: i + 1, t: i, n: 1 }));       // against reading order
  const sideBySide = items.slice(1).map((item, i) => ({ s: 0, t: i + 1, n: 1 }));
  for (const edges of [chain, sideBySide]) assert.equal(window.LBLayout.layout(items, edges, 'RIGHT', true).pos.size, 12000);
});

test('layout: in a drawing too large to route, a link that closes a cycle still starts at its own result', () => {
  const items = Array.from({ length: 12000 }, (_, i) => ({ id: i, w: 40, h: 20 }));
  const uses = step => items.slice(step).map((item, i) => ({ s: i, t: i + step, n: 1 }));
  const { straight, pos, routes } = window.LBLayout.layout(items, [...uses(1), ...uses(50), { s: 60, t: 3, n: 1 }], 'DOWN', true);
  assert.ok(straight, 'its long links are straight lines');
  const { pts } = routes.find(route => route.s === 60 && route.t === 3), apart = (p, id) => Math.abs(p.y - pos.get(id).y);
  assert.ok(apart(pts[0], 60) <= 20 && apart(pts[1], 3) <= 20, 'from 60 to 3');
});

/** The pairs of lines, as 'a>b c>d', that share a stretch although their links have no box in common. */
function linesOnTopOfEachOther(routes) {
  const pieces = routes.flatMap(route => route.pts.slice(1).map((end, i) => ({ route, start: route.pts[i], end })));
  const shared = (p, q, along, across) => Math.abs(p.start[across] - p.end[across]) < 1 && Math.abs(q.start[across] - q.end[across]) < 1 &&
    Math.abs(p.start[across] - q.start[across]) < 1.5 &&
    Math.min(Math.max(p.start[along], p.end[along]), Math.max(q.start[along], q.end[along])) -
      Math.max(Math.min(p.start[along], p.end[along]), Math.min(q.start[along], q.end[along])) > 2;
  const found = new Set();
  for (const p of pieces) for (const q of pieces) {
    const [a, b] = [p.route, q.route];
    if (new Set([a.s, a.t, b.s, b.t]).size < 4) continue;
    if (shared(p, q, 'x', 'y') || shared(p, q, 'y', 'x')) found.add(a.s + '>' + a.t + ' ' + b.s + '>' + b.t);
  }
  return [...found];
}

test('layout: lines that change places between two layers do not run on top of each other', () => {
  const draw = (count, links, dir) => {
    const items = Array.from({ length: count }, (_, i) => ({ id: i, w: 100, h: 30 }));
    return linesOnTopOfEachOther(window.LBLayout.layout(items, links.map(([s, t]) => ({ s, t, n: 1 })), dir, true).routes);
  };
  assert.deepEqual(draw(6, [[1, 3], [0, 4], [2, 4], [1, 5], [2, 5]], 'RIGHT'), [], 'the smallest case: 1>3 and 0>4 looked like 1>4 and 0>3');
  const random = randomNumbers(11);
  for (let k = 0; k < 300; k++) {
    const links = [];
    for (let t = 1; t < 12; t++) for (let s = Math.max(0, t - 5); s < t; s++) if (random() < 0.3) links.push([s, t]);
    assert.deepEqual(draw(12, links, k % 2 ? 'RIGHT' : 'DOWN'), [], links.map(link => link.join('>')).join(' '));
  }
});

test('layout: lines are gathered on one side of big boxes only if that adds no crossing', () => {
  // A chain A → B → C → D with two shortcuts, A → C and B → D, flowing down. Each shortcut passes one wide
  // box, and on opposite sides they do not cross. Gathered on one side, they would make the drawing 24%
  // narrower (515 px instead of 681), but cross once.
  const items = [['A', 300], ['B', 500], ['C', 500], ['D', 300]].map(([id, w]) => ({ id, w, h: 78 }));
  const edges = ['A>B', 'B>C', 'C>D', 'A>C', 'B>D'].map(link => ({ s: link[0], t: link[2], n: 1 }));
  const { pos, routes } = window.LBLayout.layout(items, edges, 'DOWN', false);
  const boxes = items.map(item => Object.assign({}, item, pos.get(item.id)));
  const drawn = window.LBMeasure([{ dir: 'DOWN', boxes, routes: routes.map(route => route.pts) }]);
  assert.equal(drawn.crossings, 0, 'crossings');
});

test('layout: the order step counts the crossings of the order it returns', () => {
  const LB = window.LBLayout;
  const random = randomNumbers(13);
  for (let k = 0; k < 200; k++) {
    const n = 3 + Math.floor(random() * 20);
    const links = [];
    for (let v = 1; v < n; v++) {
      const uses = 1 + Math.floor(random() * 3);
      for (let j = 0; j < uses; j++) links.push({ u: Math.floor(random() * v), v });
    }
    const { layer, L } = LB.assignLayers(n, links);
    const { up, dn, layers } = LB.splitLong(n, links, layer, L);
    for (const aside of [false, true]) {
      const { layers: ordered, posn, crossings } = LB.order(layers, up, dn, n, aside);
      // every two lines between neighbouring layers, one by one
      const crossed = (a, b) => dn[a].reduce((sum, p) => sum + dn[b].filter(q => posn[p] > posn[q]).length, 0);
      let counted = 0;
      for (const row of ordered) {
        row.forEach((a, i) => row.slice(i + 1).forEach(b => { counted += crossed(a, b); }));
      }
      const graph = links.map(link => link.u + '>' + link.v).join(' ');
      assert.equal(crossings, counted, graph + (aside ? ', lines on one side' : ''));
    }
  }
});
