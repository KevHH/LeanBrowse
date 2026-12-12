/* LeanBrowse graph: what the views ask about the links between results. Pure data, no DOM.
 *
 * build(project) takes what parseProject returned (js/parser.js) and answers questions such as: which results
 * are shown at this level of detail, what does this one rest on, which links does the map draw between two
 * boxes, how far is each result (progress)? A result is a number, its place in project.nodes. A link from a to b
 * means that a uses b; drawings put b first.
 *
 * Needs: nothing to load. build() uses the FLAGS of the reader (js/parser/mentions.js).
 */
if (typeof module === 'object' && module.exports) globalThis.window = globalThis;      // in Node
(function () {
  'use strict';

  /**
   * The graph of a project. Its view(level) is the graph at one level of detail, which most questions
   * are about:
   *   mask     for each result, whether it is shown
   *   out, in  for each result, the shown results it uses, and those that use it
   *   via      for each result, those of `out` that the code shows it reaching only through hidden results (a Set)
   *   declared for each result, those of `out` that only the author says it uses (a Set): without the links
   *            marked AUTHOR, no link would lead there, directly or through hidden results
   *   implied  for each result, those of `out` that longer chains already give (a Set): see makeView()
   *   count    how many results are shown
   *   links    how many links there are between them
   *   scc      what scc() says about `out`
   *   key      tells views apart
   */
  function build(project) {
    const { nodes } = project;
    const { groups, parent, depth, rank } = walkOutline(project.tree, nodes.length);
    const tier = nodes.map(tierOf);
    const out = nodes.map(() => new Map());        // for each result: what it uses → the flags of the link
    const usedBy = nodes.map(() => new Map());     // and the reverse
    const outInCode = nodes.map(() => new Map());  // as `out`, without what only the author says
    for (const [a, b, flags] of project.edges) {
      out[a].set(b, flags);
      usedBy[b].set(a, flags);
      if (!(flags & window.LeanBrowseParser.FLAGS.AUTHOR)) outInCode[a].set(b, flags);
    }

    /** The ids of the groups around a group, from the outermost to itself. */
    const groupPath = remember(id => (id ? [...groupPath(parent.get(id)), id] : []));
    /** All results in a group and the groups inside it. */
    const nodesIn = remember(id => {
      const group = groups.get(id);
      return group.nodes.concat(group.children.flatMap(child => nodesIn(child.id)));
    });

    const views = new Map();
    /** The results of tier `level` and below. */
    const view = level => {
      if (!views.has(level)) views.set(level, makeView(level, out, outInCode, tier.map(t => t <= level)));
      return views.get(level);
    };

    return {
      project, nodes, N: nodes.length, groups, parent, depth, rank, tier, out, in: usedBy,
      progress: progressOf(nodes, out),
      idIndex: new Map(nodes.map((node, i) => [node.id, i])),
      groupPath, nodesIn, direct,
      view, cone, between,
      readingOrder: (v, i) => readingOrder(v, i, rank),
      mapEdges: remember(v => mapEdges(v, nodes.map(node => groupPath(node.group)))),
    };
  }

  /** The same function, which works out the answer for each argument only once. */
  function remember(work) {
    const known = new Map();
    return argument => {
      if (!known.has(argument)) known.set(argument, work(argument));
      return known.get(argument);
    };
  }

  /* ---------- results in the outline ---------- */

  /** The results right in a group, in the order of the source, with those that moved into its clusters. */
  function direct(group) {
    const clusters = group.children.filter(child => child.kind === 'cluster');
    if (!clusters.length) return group.nodes;
    return group.nodes.concat(...clusters.map(cluster => cluster.nodes)).sort((a, b) => a - b);
  }

  /** Every group by its id, its parent's id and its depth, and the place of each result in reading order. */
  function walkOutline(tree, count) {
    const groups = new Map();
    const parent = new Map();
    const depth = new Map();
    const rank = new Int32Array(count);
    let next = 0;
    const walk = (group, parentId, level) => {
      groups.set(group.id, group);
      parent.set(group.id, parentId);
      depth.set(group.id, level);
      const children = new Map(group.children.map(child => [child.id, child]));
      for (const part of group.body) {
        if (part.type === 'group') {
          walk(children.get(part.group), group.id, level + 1);
        } else if (part.type === 'nodes' && group.kind !== 'cluster') {  // a cluster's results are its parent's
          for (const i of part.list || direct(group)) rank[i] = next++;
        }
      }
      for (const child of group.children) if (child.kind === 'cluster') walk(child, group.id, level + 1);
    };
    walk(tree, null, 0);
    return { groups, parent, depth, rank };
  }

  /**
   * 0 for a main result, 1 for an ordinary one, 2 for a supporting detail or a private one. A
   * `leanbrowse: main = …` hint overrides the rule for main results, but not those for supporting details and
   * private results. A title does not make a result main: in most projects nearly every result has one, and
   * “Main results” would then hide next to nothing.
   */
  function tierOf(node) {
    if (node.supporting || node.isPrivate) return 2;
    const isMain = ['theorem', 'proposition', 'corollary'].includes(node.kind);
    return (node.main === undefined ? isMain : node.main) ? 0 : 1;
  }

  /* ---------- how far each result is ---------- */

  /**
   * For each result, one of:
   *   'unfinished'  not finished (hasSorry), and something it needs is not finished either; the page calls it
   *                 “blocked”
   *   'ready'       not finished, but only in its own code, which takes in the untagged declarations it uses:
   *                 everything it needs is finished, or is an axiom, so it can be worked on now
   *   'resting'     finished, but something it rests on is not finished, or is an axiom
   *   'finished'    finished, and so is everything it rests on
   *   'assumed'     an axiom: assumed, never proved
   * “Needs” are its own links; “rests on”, all that they lead to and the untagged axioms it uses. Every link
   * counts, those that only the author wrote too, and every result, whatever the level of detail.
   */
  function progressOf(nodes, out) {
    const isGap = j => nodes[j].hasSorry || nodes[j].kind === 'axiom';
    const { comp, count } = scc(out.map(uses => [...uses.keys()]));
    const members = Array.from({ length: count }, () => []);
    nodes.forEach((node, i) => members[comp[i]].push(i));
    // By component, whether a gap lies below it. A link only leads to a component with a lower number, which is
    // known by then; results that use one another (one component) rest on the same things.
    const hasGapBelow = [];
    members.forEach((results, c) => {
      const leadsToGap = j => isGap(j) || (comp[j] !== c && hasGapBelow[comp[j]]);
      const restsOnGap = i => nodes[i].assumes.length > 0 || [...out[i].keys()].some(leadsToGap);
      hasGapBelow.push(results.some(restsOnGap));
    });
    // A sorry in an untagged declaration that it uses is its own: LeanArchitect counts such declarations as
    // part of the result, and the map has no box for them. So is a gap that only the compiled blueprint knows:
    // then Lean's own links are drawn, so a tagged result it needs would show, and the gap lies in something
    // untagged, such as an instance. Either way it is ready once every result it needs is finished, or is an axiom.
    const isReady = i => [...out[i].keys()].every(j => !nodes[j].hasSorry);
    return nodes.map((node, i) => {
      if (node.kind === 'axiom') return 'assumed';
      if (node.hasSorry) return isReady(i) ? 'ready' : 'unfinished';
      return hasGapBelow[comp[i]] ? 'resting' : 'finished';
    });
  }

  /* ---------- levels of detail ---------- */

  /**
   * Every link is in the view: none is ever left out. `implied` has those that longer chains say already, which
   * “Simplify links” hides. A link that the code shows counts as implied only if other such links imply it; one
   * that only the author wrote, if links of either kind do.
   */
  function makeView(key, out, outInCode, mask) {
    const all = bridgeHidden(out, mask).links;
    const { links: inCode, via } = bridgeHidden(outInCode, mask);
    const declared = all.map((uses, i) => new Set([...uses].filter(j => !inCode[i].has(j))));
    const neededOfAll = transitiveReduction(all);
    const neededInCode = neededOfAll && transitiveReduction(inCode);
    // past the limit in either, no link counts as implied: “Simplify links” then hides nothing
    const isNeeded = (i, j) => !neededInCode || (inCode[i].has(j) ? neededInCode : neededOfAll)[i].has(j);
    const implied = all.map((uses, i) => new Set([...uses].filter(j => !isNeeded(i, j))));
    const shown = all.map(uses => [...uses]);
    const reversed = shown.map(() => []);
    shown.forEach((uses, i) => {
      for (const j of uses) reversed[j].push(i);
    });
    return {
      key, mask, out: shown, in: reversed, via, declared, implied,
      count: mask.filter(Boolean).length,
      links: shown.reduce((sum, uses) => sum + uses.length, 0),
      scc: scc(shown),
    };
  }

  /**
   * The links between shown results: those there are, and new ones where a path runs through hidden results
   * only (`via`). Both are lists of Sets.
   */
  function bridgeHidden(out, mask) {
    const reachedFrom = reachThroughHidden(out, mask);
    const links = out.map(() => new Set());
    const via = out.map(() => new Set());
    out.forEach((uses, i) => {
      if (!mask[i]) return;
      for (const j of uses.keys()) {
        if (mask[j]) {
          links[i].add(j);
          continue;
        }
        for (const k of reachedFrom(j)) {
          if (k === i || uses.has(k)) continue;
          links[i].add(k);
          via[i].add(k);
        }
      }
    });
    return { links, via };
  }

  /** A function from a hidden result to the shown ones it leads to through hidden results. */
  function reachThroughHidden(out, mask) {
    // Hidden results that use one another (a mutual block) lead to the same results, so they are taken
    // together.
    const hiddenIn = uses => [...uses.keys()].filter(j => !mask[j]);
    const { comp, count } = scc(out.map((uses, i) => (mask[i] ? [] : hiddenIn(uses))));
    const members = Array.from({ length: count }, () => []);
    out.forEach((uses, i) => {
      if (!mask[i]) members[comp[i]].push(i);
    });
    const reached = [];                            // what each component leads to; only to those before it
    members.forEach((hidden, c) => {
      const found = new Set();
      for (const i of hidden) {
        for (const j of out[i].keys()) {
          if (mask[j]) found.add(j);
          else if (comp[j] !== c) for (const k of reached[comp[j]]) found.add(k);
        }
      }
      reached.push(found);
    });
    return i => reached[comp[i]];
  }

  /* ---------- questions about a view ---------- */

  /**
   * The results within `maxDepth` links of i, as Map(result → distance). `direction` is 'needs' for what i
   * uses, or 'usedBy' for what uses i.
   */
  function cone(v, i, direction, maxDepth) {
    const next = direction === 'needs' ? v.out : v.in;
    const distance = new Map([[i, 0]]);
    let last = [i];
    for (let d = 1; d <= maxDepth && last.length; d++) {
      const reached = [];
      for (const a of last) {
        for (const b of next[a]) {
          if (distance.has(b)) continue;
          distance.set(b, d);
          reached.push(b);
        }
      }
      last = reached;
    }
    return distance;
  }

  /** Every result on some chain of links from a down to b (a uses … uses b), or null if there is none. */
  function between(v, a, b) {
    const below = cone(v, a, 'needs', Infinity);
    const above = cone(v, b, 'usedBy', Infinity);
    return below.has(b) ? [...below.keys()].filter(i => above.has(i)) : null;
  }

  /**
   * Everything i rests on, and i, ordered so that each result comes after what it uses. Results that use one
   * another (a cycle) come together, in reading order.
   */
  function readingOrder(v, i, rank) {
    const { comp } = v.scc;
    const byRank = (a, b) => rank[a] - rank[b];
    const seen = new Set();
    const order = [];
    /** A result with those it is in a cycle with, and what they use, for the loop below to go through. */
    const enter = a => {
      seen.add(comp[a]);
      const cycle = [a];                           // just a, for most results
      for (const b of cycle) {                     // grows while it is walked
        for (const c of v.out[b]) if (comp[c] === comp[a] && !cycle.includes(c)) cycle.push(c);
      }
      cycle.sort(byRank);
      return { cycle, uses: cycle.flatMap(b => v.out[b].slice().sort(byRank)), next: 0 };
    };
    const path = [enter(i)];                       // from i to here
    while (path.length) {
      const here = path[path.length - 1];
      if (here.next < here.uses.length) {
        const used = here.uses[here.next++];
        if (!seen.has(comp[used])) path.push(enter(used));
      } else {
        for (const result of here.cycle) order.push(result);      // after all that it uses
        path.pop();
      }
    }
    return order;
  }

  /**
   * The links that the map draws: Map(group id → [{ s, t, n, declared, implied }]). A link is drawn in the
   * innermost group that holds both results, between the boxes there that hold one each: s has the used result, t
   * the one that uses it, and n such links are drawn as one. `declared` of them are only the author's word, and
   * `implied` of them follow from longer chains. A box is a group id, or 'n' and the number of a result. paths[i]
   * are the groups around i.
   */
  function mapEdges(v, paths) {
    const drawn = new Map();                       // group id → Map('s>t' → link)
    v.out.forEach((uses, a) => {
      for (const b of uses) {
        let common = 0;                            // how many groups hold both
        while (common < paths[a].length && paths[a][common] === paths[b][common]) common++;
        const boxOf = i => (common < paths[i].length ? paths[i][common] : 'n' + i);
        const group = paths[a][common - 1];
        const s = boxOf(b);
        const t = boxOf(a);
        if (!drawn.has(group)) drawn.set(group, new Map());
        const links = drawn.get(group);
        if (!links.has(s + '>' + t)) links.set(s + '>' + t, { s, t, n: 0, declared: 0, implied: 0 });
        const link = links.get(s + '>' + t);
        link.n++;
        if (v.declared[a].has(b)) link.declared++;
        if (v.implied[a].has(b)) link.implied++;
      }
    });
    return new Map([...drawn].map(([group, links]) => [group, [...links.values()]]));
  }

  /* ---------- graph algorithms ---------- */

  /**
   * Strongly connected components: nodes that reach one another. Tarjan's method, without recursion because
   * graphs can be deep. successors[v] are the nodes that v links to. comp[v] numbers the components so that a
   * link between two of them always runs from a higher number to a lower one.
   */
  function scc(successors) {
    const next = successors.map(nodes => [...nodes]);
    const N = next.length;
    const comp = new Int32Array(N).fill(-1);
    const num = new Int32Array(N).fill(-1);        // the order in which nodes are reached
    const low = new Int32Array(N);                 // the lowest num known to be in the same component
    const open = [];                               // nodes whose component is not complete
    const path = [];                               // from `start` to here: [node, how many links are done]
    let reached = 0;
    let count = 0;
    const enter = v => {
      num[v] = low[v] = reached++;
      open.push(v);
      path.push([v, 0]);
    };
    for (let start = 0; start < N; start++) {
      if (num[start] < 0) enter(start);
      while (path.length) {
        const here = path[path.length - 1];
        const v = here[0];
        if (here[1] < next[v].length) {
          const w = next[v][here[1]++];
          if (num[w] < 0) enter(w);
          else if (comp[w] < 0) low[v] = Math.min(low[v], num[w]);
          continue;
        }
        path.pop();
        if (path.length) {
          const before = path[path.length - 1][0];
          low[before] = Math.min(low[before], low[v]);
        }
        if (low[v] === num[v]) {                   // v was the way in: what is open since then is a component
          while (comp[v] < 0) comp[open.pop()] = count;
          count++;
        }
      }
    }
    return { comp, count };
  }

  const MOST_REACHABLE = 2000000;

  /**
   * Drop every link from a to c where another link from a already leads to c (transitive reduction). Nodes
   * that reach one another are taken together: the links between components are reduced, and those inside one
   * are kept. null past MOST_REACHABLE pairs of components where one leads to the other.
   */
  function transitiveReduction(successors) {
    const { comp, count } = scc(successors);
    const links = Array.from({ length: count }, () => new Set());        // between components
    successors.forEach((targets, v) => {
      for (const w of targets) if (comp[v] !== comp[w]) links[comp[v]].add(comp[w]);
    });
    const reach = [];                              // all that each component leads to, lower numbers first
    let pairs = 0;
    for (const targets of links) {
      const reached = new Set(targets);
      for (const c of targets) for (const further of reach[c]) reached.add(further);
      reach.push(reached);
      pairs += reached.size;
      // n²/2 for a chain of n: past this, give up (null: none counts as implied) rather than run out of memory.
      // HironakaLean-public, the public project with the most links, has 64,226 (9 December 2026).
      if (pairs > MOST_REACHABLE) return null;
    }
    const kept = links.map(targets => {
      const list = [...targets];
      return new Set(list.filter(c => !list.some(other => other !== c && reach[other].has(c))));
    });
    const isKept = (v, w) => comp[v] === comp[w] || kept[comp[v]].has(comp[w]);
    return successors.map((targets, v) => new Set([...targets].filter(w => isKept(v, w))));
  }

  window.LeanBrowseGraph = { build, scc };
})();
if (typeof module === 'object' && module.exports) module.exports = window.LeanBrowseGraph;
