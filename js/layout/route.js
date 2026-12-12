/* LeanBrowse layout, step 5 of 5: from layers to coordinates and right-angled lines.
 *
 *   LBLayout.route(nodes, paths, L, dir, S) → { w, h, pos, routes }
 *     nodes  [{ id, layer, c, len, br }]   c: middle across the flow · len: size along it · br: size across it
 *     paths  [{ e, rev, pts }]             pts runs from the lower layer to the higher, one point per layer:
 *                                          { id, off } for the two ends (off: where along the side, from
 *                                          the middle), { c } for the layers passed through.
 *                                          rev: the edge itself runs the other way (it closes a cycle).
 *     S      the spacings (js/layout.js)
 *
 * The lines must get from layer to layer without running over one another. A line runs straight where it can,
 * and otherwise turns twice in the gap between two layers, on a track of its own (channel routing, as on
 * circuit boards). Lines that leave a box at the same point share a track and fan out from it. Gaps are made
 * wide enough for their tracks.
 *
 * Needs: nothing.
 */
(function () {
  'use strict';
  const LB = window.LBLayout = window.LBLayout || {};
  const EPS = 0.75;                                // two places closer than this are the same

  LB.route = function (nodes, paths, L, dir, S) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const ends = ({ pts }) => [byId.get(pts[0].id), byId.get(pts[pts.length - 1].id)];
    // gaps[l] has the nets between layers l and l + 1
    const gaps = Array.from({ length: L - 1 }, () => new Map());
    const places = paths.map(path => straighten(path, ...ends(path)));
    const netsOf = paths.map((path, i) => addNets(gaps, path, places[i], i, ends(path)[0]));
    const tracks = gaps.map(nets => assignTracks([...nets.values()], S));        // how many each gap needs
    paths.forEach((path, i) => keepApart(places[i], netsOf[i], gaps, ...ends(path), S));

    // along the flow: where each layer starts and how thick it is
    const thick = new Array(L).fill(0);
    for (const { layer, len } of nodes) thick[layer] = Math.max(thick[layer], len);
    const width = tracks.map(count => Math.max(S.layer, 2 * S.chanPad + Math.max(0, count - 1) * S.track));
    const start = [0];
    for (let l = 1; l < L; l++) start[l] = start[l - 1] + thick[l - 1] + width[l - 1];
    const near = node => start[node.layer] + (thick[node.layer] - node.len) / 2;
    const trackAt = (l, track) => (
      start[l] + thick[l] + (width[l] - (tracks[l] - 1) * S.track) / 2 + track * S.track);

    // across the flow: from where to where the drawing reaches
    let lo = Infinity;
    let hi = -Infinity;
    const include = (from, to) => {
      lo = Math.min(lo, from);
      hi = Math.max(hi, to);
    };
    for (const { c, br } of nodes) include(c - br / 2, c + br / 2);
    for (const line of places) for (const c of line) include(c - 1, c + 1);

    const xy = (along, across) => (
      dir === 'DOWN' ? { x: across - lo, y: along } : { x: along, y: across - lo });
    const pos = new Map(nodes.map(node => [node.id, xy(near(node), node.c - node.br / 2)]));
    const routes = paths.map((path, i) => {
      const [first, last] = ends(path);
      const line = places[i];
      const pts = [xy(near(first) + first.len, line[0])];
      netsOf[i].forEach((net, j) => {
        if (Math.abs(line[j + 1] - line[j]) < EPS) return;               // straight through this gap
        const along = trackAt(first.layer + j, net.track);
        pts.push(xy(along, line[j]), xy(along, line[j + 1]));
      });
      pts.push(xy(near(last), line[line.length - 1]));
      if (path.rev) pts.reverse();
      return { ...path.e, pts };
    });
    const along = start[L - 1] + thick[L - 1];
    const across = hi - lo;
    return { w: dir === 'DOWN' ? across : along, h: dir === 'DOWN' ? along : across, pos, routes };
  };

  /** Where a line is across the flow in each layer it meets, with small bends taken out. */
  function straighten({ pts }, first, last) {
    const end = pts.length - 1;
    const line = pts.map(point => point.c);
    line[0] = first.c + pts[0].off;
    line[end] = last.c + pts[end].off;
    for (let j = 1; j < end; j++) if (Math.abs(line[j] - line[j - 1]) < EPS) line[j] = line[j - 1];
    // a line may meet its far box anywhere along the side, so it can arrive without turning
    const reach = Math.max(EPS, last.br / 2 - 5);
    if (!pts[end].off && Math.abs(line[end - 1] - last.c) <= reach) line[end] = line[end - 1];
    return line;
  }

  /**
   * Add the pieces of a line to the gaps they are in. Pieces that start from the same point of a box form one
   * net. Returns the line's nets: { left: where it starts, rights: where it goes, lo, hi, track }.
   */
  function addNets(gaps, { pts }, line, number, first) {
    return line.slice(1).map((right, j) => {
      const nets = gaps[first.layer + j];
      const key = j === 0 ? 'n' + first.id + '+' + pts[0].off : 'p' + number + '.' + j;
      if (!nets.has(key)) nets.set(key, { left: line[j], rights: [], lo: line[j], hi: line[j], track: -1 });
      const net = nets.get(key);
      net.rights.push(right);
      net.lo = Math.min(net.lo, right);
      net.hi = Math.max(net.hi, right);
      return net;
    });
  }

  /**
   * When two lines change places between two layers, the one that turns first goes on where the other one
   * came from. In between they run on top of each other, and the drawing seems to show two other links. So
   * let the first one go on a little to the side: at a box there is room for that, and among lines half as
   * much must do.
   */
  function keepApart(line, nets, gaps, first, last, S) {
    for (let j = 1; j < line.length; j++) {
      const { track } = nets[j - 1];
      if (Math.abs(line[j] - line[j - 1]) < EPS) continue;               // it does not turn
      const others = [...gaps[first.layer + j - 1].values()].filter(net => net.track > track);
      const isTaken = place => others.some(net => Math.abs(place - net.left) < S.track * 0.4);
      if (!isTaken(line[j])) continue;
      let end = j;                                 // it runs straight on from there to here
      while (end + 1 < line.length && Math.abs(line[end + 1] - line[j]) < EPS) end++;
      const isOnBox = place => end < line.length - 1 || Math.abs(place - last.c) <= last.br / 2 - 5;
      const step = j === line.length - 1 ? S.track : S.track / 2;
      const free = [line[j] + step, line[j] - step].find(place => isOnBox(place) && !isTaken(place));
      if (free !== undefined) line.fill(free, j, end + 1);
    }
  }

  /** Give every net that turns a track in its gap, so that few lines cross. Returns the number of tracks. */
  function assignTracks(nets, S) {
    const isInside = (place, net) => place > net.lo + EPS && place < net.hi - EPS;
    // what it costs to draw net a on a track before net b
    const cost = (a, b) => {
      if (a.hi < b.lo - S.track || b.hi < a.lo - S.track) return 0;
      let sum = isInside(b.left, a) ? 1 : 0;
      for (const right of a.rights) {
        if (Math.abs(right - a.left) < EPS) continue;
        if (isInside(right, b)) sum++;
        if (Math.abs(right - b.left) < S.track * 0.6) sum += 1000;       // they would run on top of one another
      }
      return sum;
    };

    const order = [];
    const turning = nets.filter(net => net.hi - net.lo >= EPS).sort((a, b) => a.lo - b.lo || a.hi - b.hi);
    for (const net of turning) {                   // put it where it costs least among those placed so far
      let best = 0;
      let bestCost = Infinity;
      let here = 0;                                // the cost of putting it at place i
      for (const other of order) here += cost(net, other);
      for (let i = 0; i <= order.length; i++) {
        if (here < bestCost) {
          bestCost = here;
          best = i;
        }
        if (i < order.length) here += cost(order[i], net) - cost(net, order[i]);
      }
      order.splice(best, 0, net);
    }

    let count = 0;
    order.forEach((net, i) => {                    // it comes after all earlier nets that it would touch
      net.track = 0;
      for (const other of order.slice(0, i)) {
        const isApart = other.hi < net.lo - S.track || net.hi < other.lo - S.track;
        if (!isApart) net.track = Math.max(net.track, other.track + 1);
      }
      count = Math.max(count, net.track + 1);
    });
    return count;
  }
})();
