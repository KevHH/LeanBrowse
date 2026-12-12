/* LeanBrowse layout, step 4 of 5: places across the flow.
 *
 *   LBLayout.place(layers, posn, up, dn, n, br, sep, big) → { c, off, extent }
 *     layers, posn  the order from step 3; up, dn and n as there
 *     br(v)         size of point v across the flow (0 for a link's point)
 *     sep(a, b)     least distance between the middles of two neighbours in a layer
 *     big           some box is at least 120 px across the flow
 *     c             Float64Array, the middle of each point across the flow
 *     off(v, w)     where along v's side the line to its neighbour w meets it, from the middle
 *     extent        width of the drawing across the flow
 *
 * The order inside each layer is settled; now lines should be as straight as they can without boxes
 * overlapping (coordinate assignment, after Brandes and Köpf, 2002). Each point is lined up with the middle
 * one of its neighbours in the layer before, as long as that crosses no line passing straight through.
 * Lined-up points form a block, and blocks are pushed together. This is done four ways (looking back or
 * ahead, starting from either end), and each point takes the middle of its four places. In a drawing where
 * some box is at least 120 px across the flow (`big`), every box gives each neighbour a place of its own along
 * the side that faces it (a port; lines to the same neighbour share it), in the order of the neighbours, and it
 * is the ports that are lined up: otherwise a wide box would be centred on one line and pushed clear of the
 * next. In other drawings every line leaves from the middle of a side.
 *
 * Needs: cycles.js (LBLayout.inOrder).
 */
(function () {
  'use strict';
  const LB = window.LBLayout = window.LBLayout || {};

  LB.place = function (layers, posn, up, dn, n, br, sep, big) {
    const V = up.length;
    const off = big ? portPlaces(posn, up, dn, n, br) : () => 0;
    const clashes = findClashes(layers, posn, up, n);
    const tries = [];
    for (const ahead of [false, true]) {
      for (const fromEnd of [false, true]) {
        // turn the layers round, so that the rest can look back and start from the first end
        let turned = ahead ? layers.slice().reverse() : layers;
        if (fromEnd) turned = turned.map(layer => layer.slice().reverse());
        const isFree = (v, w) => !clashes.has(ahead ? v * V + w : w * V + v);
        const mirror = fromEnd ? -1 : 1;
        const portShift = (v, w) => mirror * (off(w, v) - off(v, w));
        const blocks = alignInBlocks(turned, ahead ? dn : up, isFree, portShift);
        const places = pushTogether(turned, blocks, sep);
        const x = new Float64Array(V);
        for (let v = 0; v < V; v++) x[v] = mirror * places[v];
        tries.push({ x, fromEnd, ...extentOf(x, br) });
      }
    }
    // move the four so that they touch the narrowest one at the end they start from, then take the middle
    const narrowest = tries.reduce((a, b) => (b.hi - b.lo < a.hi - a.lo ? b : a));
    for (const { x, lo, hi, fromEnd } of tries) {
      const move = fromEnd ? narrowest.hi - hi : narrowest.lo - lo;
      for (let v = 0; v < V; v++) x[v] += move;
    }
    const c = new Float64Array(V);
    for (let v = 0; v < V; v++) {
      const places = tries.map(({ x }) => x[v]).sort((a, b) => a - b);
      c[v] = (places[1] + places[2]) / 2;
    }
    const { lo, hi } = extentOf(c, br);
    return { c, off, extent: hi - lo };
  };

  function extentOf(x, br) {
    let lo = Infinity;
    let hi = -Infinity;
    x.forEach((middle, v) => {
      lo = Math.min(lo, middle - br(v) / 2);
      hi = Math.max(hi, middle + br(v) / 2);
    });
    return { lo, hi };
  }

  /** Spread the lines of every box over the sides they meet: the one facing the layer before, and the one after. */
  function portPlaces(posn, up, dn, n, br) {
    const V = up.length;
    const port = new Map();
    for (let v = 0; v < n; v++) {
      const room = br(v) - 2 * Math.min(14, br(v) / 4);
      for (const side of [up[v], dn[v]]) {
        const neighbours = [...new Set(side)].sort((a, b) => posn[a] - posn[b]);
        neighbours.forEach((w, i) => port.set(v * V + w, room * ((i + 1) / (neighbours.length + 1) - 0.5)));
      }
    }
    return (v, w) => port.get(v * V + w) || 0;
  }

  /** The links, as u * V + v, that cross a line passing straight through two layers: they have to bend. */
  function findClashes(layers, posn, up, n) {
    const V = up.length;
    const clashes = new Set();
    for (let l = 1; l < layers.length; l++) {
      const layer = layers[l];
      let from = 0;                                // the last such line ends here in the layer before
      let next = 0;                                // the first point of this layer that has not been looked at
      layer.forEach((v, i) => {
        const passing = v >= n && up[v][0] >= n;   // on such a line: check what is between it and the last one
        if (!passing && i < layer.length - 1) return;
        const to = passing ? posn[up[v][0]] : layers[l - 1].length;
        for (; next <= i; next++) {
          const w = layer[next];
          for (const u of up[w]) {
            const isPassing = u >= n && w >= n;
            if ((posn[u] < from || posn[u] > to) && !isPassing) clashes.add(u * V + w);
          }
        }
        from = to;
      });
    }
    return clashes;
  }

  /**
   * Line up each point with the middle one of its neighbours in the layer before. Returns, for every point,
   * the first point of its block (root) and how far it is moved inside the block so that ports line up
   * (shift).
   */
  function alignInBlocks(layers, neighbours, isFree, portShift) {
    const V = neighbours.length;
    const place = new Int32Array(V);
    const root = new Int32Array(V);
    const shift = new Float64Array(V);
    for (const layer of layers) {
      layer.forEach((v, i) => {
        place[v] = i;
        root[v] = v;
      });
    }
    for (const layer of layers) {
      let last = -1;                               // straight lines may not cross: the next ends after this
      for (const v of layer) {
        const sorted = neighbours[v].slice().sort((a, b) => place[a] - place[b]);
        if (!sorted.length) continue;
        const middle = (sorted.length - 1) / 2;    // of an even number there are two to try
        for (const w of sorted.slice(Math.floor(middle), Math.ceil(middle) + 1)) {
          if (root[v] !== v || place[w] <= last || !isFree(v, w)) continue;
          root[v] = root[w];
          shift[v] = shift[w] + portShift(v, w);
          last = place[w];
        }
      }
    }
    return { root, shift };
  }

  /** Put every block as near to the first end as it can be, then close gaps. Returns the place of each point. */
  function pushTogether(layers, { root, shift }, sep) {
    const before = new Map();                      // block → Map(block next to it → least distance)
    const after = new Map();
    const keepApart = (map, a, b, distance) => {
      if (!map.has(a)) map.set(a, new Map());
      const distances = map.get(a);
      distances.set(b, distances.has(b) ? Math.max(distances.get(b), distance) : distance);
    };
    for (const layer of layers) {
      for (let i = 1; i < layer.length; i++) {
        const a = layer[i - 1];
        const b = layer[i];
        const distance = sep(a, b) + shift[a] - shift[b];
        keepApart(before, root[b], root[a], distance);
        keepApart(after, root[a], root[b], distance);
      }
    }
    const at = new Float64Array(root.length);      // the place of each block, kept at its first point
    const order = LB.inOrder(Array.from(root, (_, v) => (before.has(v) ? [...before.get(v).keys()] : [])));
    for (const block of order) {
      let place = 0;
      for (const [other, distance] of before.get(block) || []) place = Math.max(place, at[other] + distance);
      at[block] = place;
    }
    for (const block of order.reverse()) {
      let place = Infinity;
      for (const [other, distance] of after.get(block) || []) place = Math.min(place, at[other] - distance);
      if (place < Infinity) at[block] = Math.max(at[block], place);
    }
    return at.map((_, v) => at[root[v]] + shift[v]);
  }
})();
