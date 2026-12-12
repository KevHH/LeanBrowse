/* LeanBrowse layout: where the boxes and lines of one drawing go. No library: every step is ours.
 *
 *   LBLayout.layout(items, edges, dir, dense) → { w, h, pos, routes, dir, straight }
 *     items  [{ id, w, h }]      boxes, in an order that decides which links step 1 turns round: the map gives a
 *                                box's boxes, then its results, and Focus its results, each in reading order
 *     edges  [{ s, t, … }]       s is the prerequisite, t uses it; the arrow runs s → t; one from a box to itself,
 *                                or with an end that is not among the items, is left out
 *     dir    'RIGHT' | 'DOWN'    the way the arrows run
 *     dense  true for the map's boxes of results (tighter spacing); Focus passes false
 *     pos    Map(id → { x, y })  top-left corners
 *     routes [{ s, t, …, pts }]  the same links, with right-angled lines as lists of points
 *     straight  true when links across several layers would have needed too many points (MOST_POINTS): those
 *               are drawn as straight lines from box to box, which may cross boxes
 *
 * It is a layered drawing, in the manner of Sugiyama: boxes stand in layers, and every arrow runs from an
 * earlier layer to a later one, but for those that step 1 turns round. Parts of the graph with no link between
 * them are drawn one by one and then packed. Each step is a file of its own, loaded before this one:
 *   js/layout/pack.js     find the unconnected parts, and pack their drawings
 *   js/layout/cycles.js   1. turn some links round, so that there is no cycle left
 *   js/layout/layers.js   2. give every box a layer, and every long link a point in each layer it passes
 *   js/layout/order.js    3. order each layer
 *   js/layout/place.js    4. place every box across the flow (sideways, when the arrows run down)
 *   js/layout/route.js    5. place the layers along the flow, and draw the lines between them
 * In steps 1 to 4 a box is a number, 0 … n-1 in the order of the items; step 2 numbers the points of long links
 * from n on.
 * docs/algorithms.md explains each step (part 5) and compares the drawings with dagre and ELK.
 *
 * Needs: js/layout/ and, for cycles.js, js/graph.js.
 */
(function () {
  'use strict';
  const LB = window.LBLayout = window.LBLayout || {};
  const STEPS = {
    components: 'pack', pack: 'pack', breakCycles: 'cycles', assignLayers: 'layers', splitLong: 'layers',
    order: 'order', place: 'place', route: 'route',
  };
  for (const [step, file] of Object.entries(STEPS)) {
    if (typeof LB[step] !== 'function') {
      throw new Error('js/layout.js needs js/layout/' + file + '.js to be loaded before it');
    }
  }

  const spacing = dense => ({
    layer: dense ? 38 : 56,      // between two layers
    node: dense ? 10 : 18,       // between two boxes of one layer
    edgeNode: 10, edgeEdge: 7,   // between a line and a box, or two lines, inside a layer
    chanPad: 12, track: 7,       // between layers: line to box, and line to line
    comp: 22, aspect: 1.7,       // between unconnected parts, and the shape they are packed towards
  });

  // A link across several layers gets a point in each layer it passes, and the later steps work on every point.
  // In the public projects one drawing needs at most 34,679 points (Focus on a result of HironakaLean-public,
  // every step both ways), and a box of the map 357. A crafted project can ask for millions: 3,000 results that each
  // use the one before and the first need 4.5 million, which took 22 s. So one drawing gets at most this many,
  // ten times the most a real one needs; past that, long links are drawn straight.
  const MOST_POINTS = 350000;

  function layout(items, edges, dir, dense) {
    const S = spacing(dense);
    // shared by the parts, so that many parts cannot add up to more
    const budget = { points: MOST_POINTS };
    const parts = LB.components(items, edges).map(part => layPart(part, dir, S, budget));
    const drawing = { w: 0, h: 0, pos: new Map(), routes: [], dir, straight: parts.some(part => part.straight) };
    if (parts.length) {
      const packed = LB.pack(parts, S);
      drawing.w = packed.w;
      drawing.h = packed.h;
      parts.forEach((part, i) => {
        const move = ({ x, y }) => ({ x: x + packed.at[i].x, y: y + packed.at[i].y });
        for (const [id, corner] of part.pos) drawing.pos.set(id, move(corner));
        for (const link of part.routes) drawing.routes.push({ ...link, pts: link.pts.map(move) });
      });
    }
    return drawing;
  }

  /** The drawing of one connected part. `budget`: how many points its long links may still have. */
  function layPart({ items, edges }, dir, S, budget) {
    if (items.length === 1) {
      const [{ id, w, h }] = items;
      return { single: true, w, h, pos: new Map([[id, { x: 0, y: 0 }]]), routes: [] };
    }
    const n = items.length;
    const isDown = dir === 'DOWN';
    const indexOf = new Map(items.map((item, i) => [item.id, i]));
    const links = LB.breakCycles(n, edges, indexOf);
    const { layer, L } = LB.assignLayers(n, links);
    // Count the points before making them. If there are too many, only the links between neighbouring layers are
    // routed; the others are drawn straight once the boxes are placed.
    const span = ({ u, v }) => layer[v] - layer[u];
    let points = 0;
    for (const link of links) points += span(link) - 1;
    const straight = points > budget.points;
    if (!straight) budget.points -= points;
    const routed = straight ? links.filter(link => span(link) === 1) : links;
    const { V, up, dn, layers } = LB.splitLong(n, routed, layer, L);
    // the size of a box across the flow; a link's point has none
    const sizes = items.map(({ w, h }) => (isDown ? w : h));
    const breadth = v => (v < n ? sizes[v] : 0);

    // the least space between two neighbours in a layer, edge to edge; separation() is that between their middles
    const gap = (a, b) => {
      if (a < n && b < n) return S.node;
      return a >= n && b >= n ? S.edgeEdge : S.edgeNode;
    };
    const separation = (a, b) => breadth(a) / 2 + breadth(b) / 2 + gap(a, b);
    // Some box is at least 120 px across the flow. When the arrows run down, that is nearly every drawing: a
    // closed box is 232 px wide, and most results are 120 px or wider. When they run right, only an open box
    // can be that tall; a result never is.
    const isBig = sizes.some(size => size >= 120);
    const arrange = aside => {
      const { layers: ordered, posn, crossings } = LB.order(layers, up, dn, n, aside);
      return { ...LB.place(ordered, posn, up, dn, n, breadth, separation, isBig), crossings };
    };
    let placed = arrange(false);
    if (isBig && V > n) {
      // Lines that pass big boxes can force them far apart. If gathering those lines on one side makes the
      // drawing clearly narrower without adding a crossing, do that.
      const aside = arrange(true);
      if (aside.extent < 0.8 * placed.extent && aside.crossings <= placed.crossings) placed = aside;
    }

    const { c, off } = placed;
    const nodes = items.map(({ id, w, h }, v) => (
      { id, layer: layer[v], c: c[v], len: isDown ? h : w, br: breadth(v) }));
    const paths = routed.map(({ e, rev, chain }) => {
      const last = chain.length - 1;
      const pts = chain.map(v => ({ c: c[v] }));
      pts[0] = { id: items[chain[0]].id, off: off(chain[0], chain[1]) };
      pts[last] = { id: items[chain[last]].id, off: off(chain[last], chain[last - 1]) };
      return { e, rev, pts };
    });
    const drawing = LB.route(nodes, paths, L, dir, S);
    if (straight) drawStraight(drawing, items, links, span, isDown);
    return drawing;
  }

  /** Put the long links back among the routed ones, in the order given, each as a straight line from the middle
   *  of the side its arrow leaves by to the middle of the side it comes in by. */
  function drawStraight(drawing, items, links, span, isDown) {
    const side = (v, isStart) => {
      const { id, w, h } = items[v];
      const { x, y } = drawing.pos.get(id);
      return isDown ? { x: x + w / 2, y: isStart ? y + h : y } : { x: isStart ? x + w : x, y: y + h / 2 };
    };
    const routed = drawing.routes.values();
    drawing.routes = links.map(link => {
      if (span(link) === 1) return routed.next().value;
      const pts = [side(link.u, true), side(link.v, false)];
      if (link.rev) pts.reverse();
      return { ...link.e, pts };
    });
    drawing.straight = true;
  }

  LB.layout = layout;
})();
