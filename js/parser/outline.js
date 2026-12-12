/* LeanBrowse reader, step 7: the outline, a tree of groups that holds every result.
 *
 * With a blueprint, the groups are its headings, \chapter to \subsubsection, and its \inputleanmodule and
 * \inputleannode lines say where the results go. Results it does not place, or all of them when there is no
 * blueprint, are grouped by the folder and the file that declare them. Then headings and results get the
 * numbers they have in the printed blueprint, and results that ask for a cluster move into a box of their own.
 * The fields of a group are described in js/parser.js.
 *
 * Needs: mentions.js (one helper), and what latex.js and results.js return.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const { addToList } = Parser;

  /**
   * `headings` is what readHeadings in latex.js returned, or null when there is no blueprint. Returns { tree,
   * clusters }: the outermost group, and how many clusters there are. Also sets `group` and `number` on every
   * result.
   */
  function buildOutline(files, results, headings, { title, numberWithin }) {
    const outline = {                              // handed to most functions below
      results,
      groups: 0,                                   // made so far
      placed: new Set(),                           // results that have their place
      fileOf: new Map(files.map(file => [file.module, file])),
      declaredIn: new Map(),                       // module → the results declared there
      taggedIn: new Map(),                         // module → those tagged there, perhaps by `attribute […]`
    };
    results.nodes.forEach((node, result) => {
      const { taggedBy } = results.declarationOf[result];
      addToList(outline.declaredIn, node.module, result);
      addToList(outline.taggedIn, taggedBy ? taggedBy.module : node.module, result);
    });

    const tree = newGroup(outline, title, 'root');
    if (headings) placeHeading(outline, headings, tree);
    placeRest(outline, files, tree, headings !== null);
    dropEmptyGroups(tree);
    numberEverything(tree, results.nodes, numberWithin);
    return { tree, clusters: makeClusters(outline, tree) };
  }

  /* ---------- groups ---------- */

  function newGroup(outline, title, kind) {
    const id = 'g' + outline.groups;
    outline.groups++;
    return { id, title, kind, number: null, label: null, body: [], children: [], nodes: [] };
  }

  /** Make a new group at the end of `parent`. */
  function addGroup(outline, parent, title, kind) {
    const group = newGroup(outline, title, kind);
    parent.children.push(group);
    parent.body.push({ type: 'group', group: group.id });
    return group;
  }

  /**
   * Make a new group for a module. Its title is the first top-level heading (`# …`) of the module's docstring,
   * else the last part of its name, made readable.
   */
  function addModuleGroup(outline, parent, module) {
    const file = outline.fileOf.get(module);
    const heading = file && /^#\s+(.+)$/m.exec(file.moduleDoc || '');
    const title = heading ? heading[1].trim() : readable(module.slice(module.lastIndexOf('.') + 1));
    return addGroup(outline, parent, title, 'module');
  }

  /** 02_LimitTheorems → Limit Theorems */
  const readable = name => name.replace(/^\d+_/, '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');

  /** Those of these results that have no place yet. */
  const unplaced = (outline, results) => (results || []).filter(result => !outline.placed.has(result));

  /** The same, for the caller to place: from now on they count as placed. */
  function take(outline, results) {
    const taken = unplaced(outline, results);
    for (const result of taken) outline.placed.add(result);
    return taken;
  }

  /* ---------- results that the blueprint places ---------- */

  /** Copy what stands under a heading of the blueprint into its group. */
  function placeHeading(outline, heading, group) {
    const { byLabel } = outline.results;
    const boxes = heading.body.filter(part => part.type !== 'prose' && part.type !== 'heading');
    // When one module is all there is under a heading, its results go right into the heading's group.
    const isOnlyModule = boxes.length === 1 && boxes[0].type === 'module' && group.kind !== 'root';
    for (const part of heading.body) {
      if (part.type === 'module') {
        const own = isOnlyModule ? group : addModuleGroup(outline, group, part.module);
        placeModule(outline, own, part.module);
      } else if (part.type === 'node') {
        const result = byLabel.get(part.label);
        if (result === undefined || outline.placed.has(result)) continue;
        outline.placed.add(result);
        group.nodes.push(result);
        appendResult(group, result);
      } else if (part.type === 'child') {
        const child = addGroup(outline, group, part.heading.title, part.heading.kind);
        child.label = part.heading.label;
        placeHeading(outline, part.heading, child);
      } else {
        group.body.push(part);
      }
    }
  }

  /**
   * Put the results tagged in a module into `group`, with the module's blueprint_comment prose among them in
   * the order of the file. A result tagged by an `attribute` command in another file stands where that command is;
   * one tagged in its own file, at its declaration.
   */
  function placeModule(outline, group, module) {
    const { fileOf, taggedIn, results: { declarationOf } } = outline;
    group.module = module;
    group.nodes = take(outline, taggedIn.get(module));
    const notes = fileOf.has(module) ? fileOf.get(module).notes : [];
    if (!notes.length) {
      group.body.push({ type: 'nodes', group: group.id });
      return;
    }
    const offsetOf = result => {
      const declaration = declarationOf[result];
      return (declaration.module === module ? declaration : declaration.taggedBy).offset;
    };
    group.nodes.sort((a, b) => offsetOf(a) - offsetOf(b));
    const items = group.nodes.map(result => ({ offset: offsetOf(result), result })).concat(notes);
    items.sort((a, b) => a.offset - b.offset);
    for (const { text, result } of items) {
      if (text === undefined) appendResult(group, result);
      else group.body.push({ type: 'prose', tex: text });
    }
  }

  /** Put a result at the end of a group's body, in one list with the results just before it. */
  function appendResult(group, result) {
    const last = group.body[group.body.length - 1];
    if (last && last.list) last.list.push(result);
    else group.body.push({ type: 'nodes', group: group.id, list: [result] });
  }

  /* ---------- the others ---------- */

  /** Put the remaining results into a group for each file, inside groups for its folders. */
  function placeRest(outline, files, tree, hasBlueprint) {
    const { declaredIn } = outline;
    const remaining = files.filter(({ module }) => unplaced(outline, declaredIn.get(module)).length);
    if (!remaining.length) return;
    const top = hasBlueprint ? addGroup(outline, tree, 'Not placed in the blueprint', 'chapter') : tree;
    const folders = new Map();                     // Lib.Analysis → its group
    for (const { module } of remaining) {
      const parts = module.split('.');
      let group = top;
      // the outermost folder of a deep module is the library itself, and gets no group
      for (let depth = parts.length > 2 ? 2 : 1; depth < parts.length; depth++) {
        const folder = parts.slice(0, depth).join('.');
        if (!folders.has(folder)) {
          const kind = !hasBlueprint && depth <= 2 ? 'chapter' : 'section';
          folders.set(folder, addGroup(outline, group, readable(parts[depth - 1]), kind));
        }
        group = folders.get(folder);
      }
      const own = addModuleGroup(outline, group, module);
      own.module = module;
      own.nodes = take(outline, declaredIn.get(module));
      own.body.push({ type: 'nodes', group: own.id });
    }
  }

  /** Remove the groups in `group` that hold neither results nor prose. Returns whether anything is left. */
  function dropEmptyGroups(group) {
    group.children = group.children.filter(dropEmptyGroups);
    const kept = new Set(group.children.map(child => child.id));
    group.body = group.body.filter(part => part.type !== 'group' || kept.has(part.group));
    const hasProse = group.body.some(part => part.type === 'prose');
    return group.nodes.length > 0 || group.children.length > 0 || hasProse;
  }

  /* ---------- numbers ---------- */

  /**
   * Number headings 1, 1.1, 1.2, … and results as LaTeX does: in one sequence that starts again in every
   * heading down to the level `numberWithin`, which is 'chapter' or 'section' as a rule, and never when it is
   * null. When it starts again at all, it also does in the outermost headings, should these be sections:
   * LaTeX would print 0.1, 0.2, … there, under a chapter 0 that has no heading. Groups for modules are no
   * headings.
   */
  function numberEverything(tree, nodes, numberWithin) {
    const levels = ['chapter', 'section', 'subsection', 'subsubsection'];
    const isStraight = numberWithin === null;     // 1, 2, 3, … through the whole document
    const restarting = isStraight ? [] : levels.slice(0, levels.indexOf(numberWithin) + 1);
    let count = 0;
    // `heading` is the number of the heading around the group, and `counted` that of the heading where the
    // sequence of results started; '' outside any
    const visit = (group, heading, counted) => {
      const children = new Map(group.children.map(child => [child.id, child]));
      let headings = 0;
      for (const part of group.body) {
        if (part.type === 'nodes') {
          for (const result of part.list || group.nodes) {
            count++;
            nodes[result].group = group.id;
            nodes[result].number = (counted ? counted + '.' : '') + count;
          }
        } else if (part.type === 'group') {
          const child = children.get(part.group);
          if (child.kind === 'module') {
            visit(child, heading, counted);
            continue;
          }
          headings++;
          child.number = (heading ? heading + '.' : '') + headings;
          const restarts = (group === tree && !isStraight) || restarting.includes(child.kind);
          if (restarts) count = 0;
          visit(child, child.number, restarts ? child.number : counted);
        }
      }
    };
    visit(tree, '', '');
  }

  /* ---------- clusters ---------- */

  /**
   * In every group, move the results that ask for the same cluster into a group of their own. The parent's
   * body does not mention it, so numbers and reading order stay those of the blueprint. Returns how many
   * clusters were made.
   */
  function makeClusters(outline, group) {
    const { nodes, clusterOf } = outline.results;
    let made = 0;
    for (const child of group.children) made += makeClusters(outline, child);
    const clusters = new Map();                    // title → group
    for (const result of group.nodes) {
      const title = clusterOf[result];
      if (!title) continue;
      if (!clusters.has(title)) {
        const cluster = newGroup(outline, title, 'cluster');
        cluster.body.push({ type: 'nodes', group: cluster.id });
        clusters.set(title, cluster);
      }
      clusters.get(title).nodes.push(result);
      nodes[result].group = clusters.get(title).id;
    }
    group.nodes = group.nodes.filter(result => !clusterOf[result]);
    for (const cluster of clusters.values()) group.children.push(cluster);
    return made + clusters.size;
  }

  Object.assign(Parser, { buildOutline });
})();
