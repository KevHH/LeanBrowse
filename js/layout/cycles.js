/* LeanBrowse layout, step 1 of 5: cycles of links.
 *
 *   LBLayout.breakCycles(n, edges, indexOf) → [{ e, rev, u, v }]
 *     n        the number of boxes; indexOf maps the id of a box to its place among the items (js/layout.js)
 *     e        the edge as given; u → v is how the layout treats it
 *     rev      the edge was turned round for the layout, and is drawn the right way afterwards
 *
 * Layers can only be ordered if no chain of links comes back to where it started. (Choosing which links to
 * turn round is the feedback arc set problem.) Inside a group of boxes that all depend on each other, a link
 * from a box to one earlier among the items is turned round. Nothing else is touched, so a graph without
 * cycles keeps every link.
 *
 *
 *   LBLayout.inOrder(uses) → the numbers 0, 1, …, each after all those in uses[i], if there are no cycles
 *
 * Needs: js/graph.js, which finds those groups.
 */
(function () {
  'use strict';
  const LB = window.LBLayout = window.LBLayout || {};

  LB.breakCycles = function (n, edges, indexOf) {
    const uses = Array.from({ length: n }, () => []);
    for (const e of edges) uses[indexOf.get(e.s)].push(indexOf.get(e.t));
    const { comp } = window.LeanBrowseGraph.scc(uses);
    return edges.map(e => {
      const s = indexOf.get(e.s);
      const t = indexOf.get(e.t);
      const rev = comp[s] === comp[t] && s > t;
      return { e, rev, u: rev ? t : s, v: rev ? s : t };
    });
  };

  LB.inOrder = function (uses) {
    const { comp } = window.LeanBrowseGraph.scc(uses);                   // lower for what i uses than for i
    return uses.map((_, i) => i).sort((a, b) => comp[a] - comp[b]);
  };
})();
