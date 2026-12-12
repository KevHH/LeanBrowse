/* LeanBrowse layout, step 3 of 5: order inside the layers.
 *
 *   LBLayout.order(base, up, dn, n, aside) → { layers, posn, crossings }
 *     base       each layer's points as step 2 lists them: boxes in the order of the items, then long links' points
 *     up, dn     each point's neighbours in the layer before and the layer after
 *     n          numbers below n are boxes; the others are where a long link passes a layer
 *     aside      keep the link points of every layer to one side of its boxes
 *     layers     the new order of each layer; posn[v] is v's place in its layer
 *     crossings  how often lines between neighbouring layers cross in that order
 *
 * Lines between two layers cross or not depending on the order of both, and the fewest crossings are hard to
 * find exactly. The barycentre method of Sugiyama, Tagawa and Toda (1981) comes close: start from `base`, then
 * sweep down and up, placing each point at the average place of its neighbours in the layer before. The order
 * with fewest crossings is kept, and improved by swapping neighbours wherever that removes a crossing, where the
 * part has at most 1,500 items and points in all.
 *
 * Needs: nothing.
 */
(function () {
  'use strict';
  const LB = window.LBLayout = window.LBLayout || {};

  LB.order = function (base, up, dn, n, aside) {
    const L = base.length;
    const posn = new Int32Array(up.length);
    const copy = layers => layers.map(layer => layer.slice());
    const setOrder = (layers, l, layer) => {
      layers[l] = layer;
      layer.forEach((v, i) => { posn[v] = i; });
    };
    const layers = copy(base);
    layers.forEach((layer, l) => setOrder(layers, l, layer));
    let best = copy(layers);
    let fewest = countCrossings(layers, dn, posn);

    // at most 24 rounds; it stops after 3 rounds in a row without fewer crossings than a round that had fewer
    // (which sets stale to 0, and the loop counts it to 1 at once), or after the first 4 if none has fewer
    for (let round = 0, stale = 0; fewest > 0 && stale < 4 && round < 24; round++, stale++) {
      const sweep = (l, neighbours) => setOrder(layers, l, byBarycentre(layers[l], neighbours, posn, n, aside));
      if (round % 2 === 0) for (let l = 1; l < L; l++) sweep(l, up);
      else for (let l = L - 2; l >= 0; l--) sweep(l, dn);
      const crossings = countCrossings(layers, dn, posn);
      if (crossings < fewest) {
        fewest = crossings;
        best = copy(layers);
        stale = 0;
      }
    }
    best.forEach((layer, l) => setOrder(layers, l, layer));
    if (fewest > 0 && up.length <= 1500) fewest -= swapNeighbours(layers, up, dn, posn, n, aside);
    return { layers, posn, crossings: fewest };
  };

  /** How often the lines between neighbouring layers cross. A Fenwick tree counts the line ends so far. */
  function countCrossings(layers, dn, posn) {
    let total = 0;
    for (let l = 0; l + 1 < layers.length; l++) {
      const size = layers[l + 1].length;
      const tree = new Int32Array(size + 1);
      const endsUpTo = place => {
        let sum = 0;
        for (let i = place; i > 0; i -= i & -i) sum += tree[i];
        return sum;
      };
      for (const u of layers[l]) {
        const places = dn[u].map(v => posn[v]);
        for (const place of places) total += endsUpTo(size) - endsUpTo(place + 1);       // those further on
        for (const place of places) for (let i = place + 1; i <= size; i += i & -i) tree[i]++;
      }
    }
    return total;
  }

  /** A layer in the order of the average place of each point's neighbours. Points without any stay put. */
  function byBarycentre(layer, neighbours, posn, n, aside) {
    const average = v => {
      let sum = 0;
      for (const u of neighbours[v]) sum += posn[u];
      return sum / neighbours[v].length;
    };
    const moving = layer.filter(v => neighbours[v].length).map((v, i) => ({ v, i, at: average(v) }));
    moving.sort((a, b) => a.at - b.at || a.i - b.i);
    let next = 0;
    const ordered = layer.map(v => (neighbours[v].length ? moving[next++].v : v));
    return aside ? [...ordered.filter(v => v < n), ...ordered.filter(v => v >= n)] : ordered;
  }

  /** Swap two neighbours in a layer wherever that removes a crossing. Returns how many it removed. */
  function swapNeighbours(layers, up, dn, posn, n, aside) {
    const crossings = (a, b, neighbours) => {      // of the lines from a and b, with a before b
      let count = 0;
      for (const p of neighbours[a]) for (const q of neighbours[b]) if (posn[p] > posn[q]) count++;
      return count;
    };
    const cost = (a, b) => crossings(a, b, up) + crossings(a, b, dn);
    let removed = 0;
    let better = true;
    for (let pass = 0; better && pass < 6; pass++) {
      better = false;
      for (const layer of layers) {
        for (let i = 0; i + 1 < layer.length; i++) {
          const a = layer[i];
          const b = layer[i + 1];
          if (aside && (a < n) !== (b < n)) continue;
          // only the lines of a and b change places, so only crossings between those change
          const fewer = cost(a, b) - cost(b, a);
          if (fewer <= 0) continue;
          layer[i] = b;
          layer[i + 1] = a;
          posn[a] = i + 1;
          posn[b] = i;
          removed += fewer;
          better = true;
        }
      }
    }
    return removed;
  }
})();
