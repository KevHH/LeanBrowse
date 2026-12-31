/* LeanBrowse reader, step 6: the links between results.
 *
 * A link [a, b, flags] says that result a uses result b. Links come from four places, in this order:
 *   1. the code    a's declarations mention b's, directly or through declarations that are not results
 *   2. the prose   a's statement or proof cites b with \ref, \cref, \Cref, \autoref or \eqref
 *   3. the tag     b is named in a's `uses` or `proofUses` field
 *   4. Lean        LeanArchitect's compiled blueprint (compiled.js), if the project has one, says that a's
 *                  compiled statement or proof uses b
 * The second and third only repeat what the author wrote: a link from them that the code does not show has the
 * flag AUTHOR, and is drawn differently. The fourth is Lean's own answer: it adds the links that the text
 * missed, takes AUTHOR off those it confirms, and marks those found in the code that Lean does not have.
 * Nothing takes a link away. The flags are explained in mentions.js.
 *
 * Needs: js/graph.js, mentions.js and results.js.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const { FLAGS, addFlags, canSee, describeUntagged, hasProofPart, isProved } = Parser;

  /**
   * `names` is what findMentions returned, `hasBuild` says whether the project has been built, and `compiled`
   * is what compiled.js read: Map(label → what the compiled blueprint says). Returns
   *   edges  the links, in the order they were found, which the drawing depends on
   *   cited  about the citations in the prose: how many there are (total), how many of them the code shows too
   *          (recovered), and which it does not (missed, pairs of result ids: Result.id in js/parser.js)
   *   untagged  Model.untagged in js/parser.js
   */
  function linkResults(results, names, hasBuild, compiled) {
    const links = new Map();                       // 'a>b' → [a, b, flags]
    const untagged = names.declarations.filter(declaration =>
      names.scanned.has(declaration) && !results.resultOf.has(declaration));
    linkFromCode(links, results, untagged, hasBuild);
    const cited = linkFromProse(links, results, names);      // second, because it compares with the code
    linkFromTags(links, results);
    linkFromCompiled(links, results, compiled);
    return {
      edges: [...links.values()], cited,
      untagged: untagged.filter(declaration => !isProved(declaration)).map(describeUntagged),
    };
  }

  const linkKey = (from, to) => from + '>' + to;

  function addLink(links, from, to, flags) {
    if (from === to) return;
    const link = links.get(linkKey(from, to));
    if (link) link[2] = addFlags(link[2], flags);
    else links.set(linkKey(from, to), [from, to, flags]);
  }

  /** Add a link that the author wrote: marked AUTHOR, unless the code shows it too. A guess stays a guess. */
  function addAuthorLink(links, from, to, flags) {
    const link = links.get(linkKey(from, to));
    addLink(links, from, to, flags | (link ? link[2] & FLAGS.GUESS : FLAGS.AUTHOR));
  }

  /* ---------- 1. the code ---------- */

  function linkFromCode(links, { resultOf }, untagged, hasBuild) {
    const reachedFrom = reachThroughUntagged(untagged, resultOf, hasBuild);
    for (const [declaration, result] of resultOf) {
      for (const [target, flags] of declaration.mentions) {
        if (resultOf.has(target)) {
          addLink(links, result, resultOf.get(target), flags | doubt(declaration, target, hasBuild));
        } else {
          const inherited = (flags & (FLAGS.STATEMENT | FLAGS.PROOF | FLAGS.GUESS)) | FLAGS.VIA;
          for (const [further, guess] of reachedFrom(target)) {
            addLink(links, result, resultOf.get(further), inherited | guess);
          }
        }
      }
    }
  }

  /**
   * A mention of a library declaration was matched by its name, so it is a guess, unless the build recorded
   * that this declaration uses exactly that one.
   */
  function doubt(declaration, target, hasBuild) {
    if (!target.external) return 0;
    const confirmed = hasBuild && declaration.libraryNames.some(library => library.name === target.fullName);
    return confirmed ? 0 : FLAGS.GUESS;
  }

  /**
   * The results that untagged declarations lead to, through one another. Returns a function from an untagged
   * declaration to Map(declaration of a result → GUESS if every way there has a guess on it, else 0).
   */
  function reachThroughUntagged(untagged, resultOf, hasBuild) {
    const placeOf = new Map(untagged.map((declaration, place) => [declaration, place]));
    const untaggedIn = ({ mentions }) => [...mentions.keys()].filter(target => placeOf.has(target));
    // Declarations that use one another (a mutual block) lead to the same results, so they are taken
    // together.
    const { comp: blocks, count } = window.LeanBrowseGraph.scc(
      untagged.map(declaration => untaggedIn(declaration).map(target => placeOf.get(target))));
    const blockOf = declaration => blocks[placeOf.get(declaration)];
    const members = Array.from({ length: count }, () => []);
    for (const declaration of untagged) members[blockOf(declaration)].push(declaration);

    const reached = [];                            // what each block leads to; it only leads to blocks before it
    members.forEach((declarations, block) => {
      const found = new Map();
      const add = (target, flags) => {
        const guess = flags & FLAGS.GUESS;
        found.set(target, found.has(target) ? addFlags(found.get(target), guess) : guess);
      };
      for (const declaration of declarations) {
        for (const [target, flags] of declaration.mentions) {
          if (resultOf.has(target)) {
            add(target, flags | doubt(declaration, target, hasBuild));
          } else if (blockOf(target) !== block) {
            for (const [further, guess] of reached[blockOf(target)]) add(further, flags | guess);
          }
        }
      }
      reached.push(found);
    });
    return declaration => reached[blockOf(declaration)];
  }

  /* ---------- 2. the prose ---------- */

  function linkFromProse(links, results, names) {
    const { nodes, declarationOf, byLabel } = results;
    const cited = { total: 0, recovered: 0, missed: [] };
    const inCode = new Set(links.keys());          // before any citation adds its own link
    nodes.forEach((node, result) => {
      for (const [prose, flag] of [[node.statement, FLAGS.STATEMENT], [node.proof, FLAGS.PROOF]]) {
        for (const label of citedLabels(prose)) {
          const target = byLabel.get(label);
          if (target === undefined || target === result) continue;
          // "used later in \ref{…}" is no dependency
          if (!canSee(names, declarationOf[result], declarationOf[target], names.imports)) continue;
          cited.total++;
          if (inCode.has(linkKey(result, target))) cited.recovered++;
          else cited.missed.push([node.id, nodes[target].id]);
          addAuthorLink(links, result, target, flag | FLAGS.CITED);
        }
      }
    });
    return cited;
  }

  // not [^}]: see NAME_PART in lean-text.js
  const citedLabels = prose => [...prose.matchAll(/\\(?:[Cc]ref|ref|autoref|eqref)\{([^{}]*)\}/g)]
    .flatMap(([, labels]) => labels.split(',').map(label => label.trim()));

  /* ---------- 3. the tag ---------- */

  function linkFromTags(links, results) {
    for (const { result, used, flag, isExcluded } of tagEntries(results)) {
      if (!isExcluded) addAuthorLink(links, result, used, flag | FLAGS.GIVEN);
    }
  }

  /**
   * The results that the tags' `uses` and `proofUses` fields name: [{ result, used, flag, isExcluded }]. A
   * result without a proof part has only statement uses: `uses` covers everything, and `proofUses` is
   * ignored.
   */
  function tagEntries({ resultOf, byLabel }) {
    const entries = [];
    for (const [declaration, result] of resultOf) {
      const hasProof = hasProofPart(declaration);
      for (const { flag, label, target, isExcluded } of declaration.tagUses) {
        if (flag === FLAGS.PROOF && !hasProof) continue;
        const used = label !== undefined ? byLabel.get(label) : resultOf.get(target);
        // undefined: a label no result has, or a declaration with no tag
        if (used !== undefined) entries.push({ result, used, flag, isExcluded });
      }
    }
    return entries;
  }

  /* ---------- 4. the compiled blueprint ---------- */

  /**
   * Its links are Lean's own: they get BUILD, and lose AUTHOR and GUESS. A link found in the code that it
   * lacks gets UNCONFIRMED. Only results it has are compared. Its \uses also hold what the tags' `uses` add,
   * and lack what their `-name` removes: those links say nothing about the code, and keep their flags. A
   * tag's `uses` adds to the statement's \uses only, and `proofUses` to the proof's: the other part's entry
   * is Lean's own. When declarations share a label and the first has no proof part, LeanArchitect leaves out the
   * proofs of the others, so what only those use is not compared.
   */
  function linkFromCompiled(links, results, compiled) {
    if (!compiled.size) return;
    const { nodes, byLabel, resultOf, declarationOf } = results;
    const partKey = (key, flag) => key + '/' + flag;
    const given = new Set();                       // partKey of the links that the tags add, with the part
    const excluded = new Set();                    // linkKey of those they remove
    for (const { result, used, flag, isExcluded } of tagEntries(results)) {
      if (isExcluded) excluded.add(linkKey(result, used));
      else given.add(partKey(linkKey(result, used), flag));
    }
    const inCompiled = new Set();
    nodes.forEach((node, result) => {
      const entry = compiled.get(node.id);
      if (!entry) return;
      for (const [labels, flag] of [[entry.statementUses, FLAGS.STATEMENT], [entry.proofUses, FLAGS.PROOF]]) {
        for (const label of labels) {
          const used = byLabel.get(label);
          if (used === undefined || used === result) continue;
          const key = linkKey(result, used);
          inCompiled.add(key);
          if (given.has(partKey(key, flag))) continue;
          addLink(links, result, used, flag | FLAGS.BUILD);
          links.get(key)[2] &= ~FLAGS.AUTHOR;      // Lean has it: it is not only the author's word any more
        }
      }
    });
    // results of which LeanArchitect leaves a proof out: in each module, the first declaration with the label decides
    const withoutProofs = new Set(), firstIn = new Map();
    for (const [declaration, result] of resultOf) {
      const place = result + ' ' + declaration.module;
      if (!firstIn.has(place)) firstIn.set(place, declaration);
      if (hasProofPart(declaration) && !hasProofPart(firstIn.get(place))) withoutProofs.add(result);
    }
    for (const [key, link] of links) {
      const isFromCode = !(link[2] & FLAGS.AUTHOR);
      const isCompared = compiled.has(nodes[link[0]].id) &&
        (link[2] & FLAGS.STATEMENT || !withoutProofs.has(link[0]));
      const isExplained = inCompiled.has(key) || excluded.has(key);
      if (isFromCode && isCompared && !isExplained) link[2] |= FLAGS.UNCONFIRMED;
    }
  }

  Object.assign(Parser, { linkResults });
})();
