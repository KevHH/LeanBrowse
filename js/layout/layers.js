/* LeanBrowse layout, step 2 of 5: layers.
 *
 *   LBLayout.assignLayers(n, links) → { layer, L, steps, optimal }
 *     links    from step 1, as { u, v }: u must be in an earlier layer than v
 *     layer    Int32Array, the layer of each box, numbered 0 … L-1 with no empty layer
 *     steps    swaps made by the network simplex method
 *     optimal  true when it stopped because no swap could shorten the links: they are then as short in total as
 *              they can be. False only when the cap stopped it: from some 1,500 boxes with 10 links per box, and
 *              from some 2,000 to 3,500 or more with 2 (random graphs, 9 December 2026)
 *
 *   LBLayout.splitLong(n, links, layer, L) → { V, up, dn, layers }
 *     A link across several layers gets a point in each layer it passes (points n … V-1). The link's `chain`
 *     then lists its first box, its points and its last box.
 *     up, dn   for each box or point, its neighbours in the layer before and the layer after
 *     layers   the boxes of each layer in the order of the items, then its points
 *
 * Every box must be in a later layer than all it uses, and the links should be short. First each box goes as
 * early as it can (longest path layering). That leaves long links, so the network simplex method of Gansner,
 * Koutsofios, North and Vo (1993) then makes them as short in total as they can be. It keeps a spanning tree
 * of links that are one layer long (tight). Without one of these, the tree falls into two halves. When more
 * links run between the halves against that link than along it, all of them together get shorter if it gets
 * longer. So the halves move, until the shortest link that runs the other way is tight and can take its place
 * in the tree.
 *
 * Needs: cycles.js (LBLayout.inOrder).
 */
(function () {
  'use strict';
  const LB = window.LBLayout = window.LBLayout || {};

  LB.assignLayers = function (n, links) {
    const layer = longestPaths(n, links);
    let steps = 0;
    let optimal = true;
    if (links.length) {
      const inTree = tightTree(n, links, layer);
      ({ steps, optimal } = shortenLinks(n, links, layer, inTree));
    }
    const used = [...new Set(layer)].sort((a, b) => a - b);
    const renumbered = new Map(used.map((l, i) => [l, i]));
    for (let v = 0; v < n; v++) layer[v] = renumbered.get(layer[v]);
    return { layer, L: used.length, steps, optimal };
  };

  /** How many layers a link is longer than it must be. */
  const slack = (layer, link) => layer[link.v] - layer[link.u] - 1;

  /** Put every box right after the latest of what it uses. */
  function longestPaths(n, links) {
    const uses = Array.from({ length: n }, () => []);
    for (const { u, v } of links) uses[v].push(u);
    const layer = new Int32Array(n);
    for (const v of LB.inOrder(uses)) {
      for (const u of uses[v]) layer[v] = Math.max(layer[v], layer[u] + 1);
    }
    return layer;
  }

  /**
   * Find a spanning tree of tight links, moving boxes until there is one. Returns, for each link, whether it
   * is in the tree, which grows from box 0.
   */
  function tightTree(n, links, layer) {
    const inTree = new Uint8Array(links.length);
    const reached = new Uint8Array(n);
    reached[0] = 1;
    let size = 1;
    const leadsOut = ({ u, v }) => reached[u] !== reached[v];
    while (size < n) {
      let grew = false;
      links.forEach((link, i) => {
        if (!leadsOut(link) || slack(layer, link) !== 0) return;
        inTree[i] = 1;
        reached[link.u] = reached[link.v] = 1;
        size++;
        grew = true;
      });
      if (grew || size === n) continue;
      // no tight link leads out of the tree: move the whole tree until the shortest one is tight
      let shortest = null;
      for (const link of links) {
        if (leadsOut(link) && (!shortest || slack(layer, link) < slack(layer, shortest))) shortest = link;
      }
      const move = reached[shortest.u] ? slack(layer, shortest) : -slack(layer, shortest);
      for (let v = 0; v < n; v++) if (reached[v]) layer[v] += move;
    }
    return inTree;
  }

  /** The swaps of the network simplex method. Changes `layer` and `inTree`. */
  function shortenLinks(n, links, layer, inTree) {
    const m = links.length;
    const hang = treeWalker(n, links, inTree);
    // A swap costs about one pass over the links, so the cap stops this after about 0.3 s on an Apple M4.
    // That is enough to finish with up to some 1,500 to 3,500 boxes, fewer the more links they have.
    const limit = Math.min(4 * n, Math.ceil(2e7 / (n + m)));
    let from = 0;                                  // search on from the last swap: all links get their turn
    for (let steps = 0; steps < limit; steps++) {
      const { parent, first, last, sum } = hang();
      let leaving = -1;                            // a tree link that more links run against than along
      let below = -1;                              // the end of it that is further from box 0
      let startsBelow = false;                     // whether the link starts there
      for (let k = 0; k < m && leaving < 0; k++) {
        const i = (from + k) % m;
        if (!inTree[i]) continue;
        startsBelow = parent[links[i].u] === i;
        below = startsBelow ? links[i].u : links[i].v;
        const cutValue = startsBelow ? sum[below] : -sum[below];         // links along it less links against it
        if (cutValue < 0) leaving = i;
      }
      if (leaving < 0) return { steps, optimal: true };
      const isBelow = v => last[v] >= first[below] && last[v] <= last[below];
      const isBefore = v => isBelow(v) === startsBelow;                  // in the half where the link starts
      let entering = -1;
      for (let i = 0; i < m; i++) {
        if (isBefore(links[i].u) || !isBefore(links[i].v)) continue;
        if (entering < 0 || slack(layer, links[i]) < slack(layer, links[entering])) entering = i;
      }
      const move = slack(layer, links[entering]);
      for (let v = 0; v < n; v++) if (isBefore(v)) layer[v] -= move;
      inTree[leaving] = 0;
      inTree[entering] = 1;
      from = leaving + 1;
    }
    return { steps: limit, optimal: false };
  }

  /**
   * Returns a function that hangs the tree from box 0 and walks over it. One walk gives, for every box v,
   *   parent       the tree link to the box above it
   *   first, last  numbers such that the boxes below v are those whose `last` is from first[v] to last[v]
   *   sum          outgoing less incoming links of all boxes below v. Links among these cancel, so this is the
   *                balance of the links between them and the rest
   * A box counts as below itself.
   */
  function treeWalker(n, links, inTree) {
    const linksAt = Array.from({ length: n }, () => []);
    const balance = new Int32Array(n);             // outgoing less incoming links of each box
    links.forEach(({ u, v }, i) => {
      linksAt[u].push(i);
      linksAt[v].push(i);
      balance[u]++;
      balance[v]--;
    });
    const [parent, first, last, sum, next] = Array.from({ length: 5 }, () => new Int32Array(n));
    const otherEnd = (i, v) => (links[i].u === v ? links[i].v : links[i].u);
    return () => {
      parent.fill(-1);
      next.fill(0);                                // how many of its links each box has looked at
      let count = 0;
      const path = [0];
      parent[0] = -2;
      first[0] = 0;
      sum[0] = balance[0];
      while (path.length) {
        const v = path[path.length - 1];
        const isDown = i => inTree[i] && parent[otherEnd(i, v)] === -1;
        while (next[v] < linksAt[v].length && !isDown(linksAt[v][next[v]])) next[v]++;
        if (next[v] < linksAt[v].length) {
          const i = linksAt[v][next[v]++];
          const w = otherEnd(i, v);
          parent[w] = i;
          first[w] = count;
          sum[w] = balance[w];
          path.push(w);
        } else {
          path.pop();
          last[v] = count++;
          if (path.length) sum[path[path.length - 1]] += sum[v];
        }
      }
      return { parent, first, last, sum };
    };
  }

  LB.splitLong = function (n, links, layer, L) {
    const up = Array.from({ length: n }, () => []);
    const dn = Array.from({ length: n }, () => []);
    const layers = Array.from({ length: L }, () => []);
    for (let v = 0; v < n; v++) layers[layer[v]].push(v);
    for (const link of links) {
      link.chain = [link.u];
      for (let l = layer[link.u] + 1; l < layer[link.v]; l++) {
        const point = up.length;
        up.push([]);
        dn.push([]);
        layers[l].push(point);
        link.chain.push(point);
      }
      link.chain.push(link.v);
      for (let j = 1; j < link.chain.length; j++) {
        dn[link.chain[j - 1]].push(link.chain[j]);
        up[link.chain[j]].push(link.chain[j - 1]);
      }
    }
    return { V: up.length, up, dn, layers };
  };
})();
