/* LeanBrowse reader, step 5: from tagged declarations to results.
 *
 * A result is what the page draws: usually one declaration with a blueprint tag. Declarations that share a
 * label are one result, as in LeanArchitect. Untagged declarations are not drawn, but pass links on
 * (links.js), and pass on that they are not finished. The fields of a result are described in js/parser.js.
 *
 * Needs: mentions.js and latex.js.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const { FLAGS, withoutTexComments } = Parser;

  /**
   * Make the results of the project's tagged declarations, then those of the library declarations it tags.
   * `compiled` is what compiled.js read: Map(label → what LeanArchitect's compiled blueprint says), which
   * can also say that those results are not finished. Outside this file a result is a number: its place in
   * `nodes`. Returns
   *   nodes          the results
   *   declarationOf  the declaration each was made from (the first, if several share its label)
   *   clusterOf      the name of the cluster each asks for, if any
   *   resultOf       Map(declaration → result)
   *   byLabel        Map(label → result); a result's Lean name (Result.name) works too, unless it is another
   *                  result's label
   *   libs           the library declarations named in their code, which libIndex finds by name and module;
   *                  libraryUses counts how often they are named
   *   warnings       [{ path, line, text }], for the page's start panel
   */
  function makeResults(files, declarations, compiled) {
    const results = {
      nodes: [], declarationOf: [], clusterOf: [], resultOf: new Map(), byLabel: new Map(),
      libs: [], libIndex: new Map(), libraryUses: 0,
      warnings: files.flatMap(file => file.warnings),
    };
    const standIns = declarations.filter(declaration => declaration.external);
    const shown = [];                              // each result and part, and whose code it shows
    for (const declaration of files.flatMap(file => file.declarations).concat(standIns)) {
      if (declaration.tag) {
        shown.push([addDeclaration(results, declaration), declaration]);
      } else if (declaration.hintSpans.length) {
        const why = 'this declaration is not drawn (it has no @[blueprint] tag), so its hint does nothing';
        warn(results, declaration, why);
      }
    }
    // only now, as a declaration can name a result that is made after it
    for (const [shownAs, declaration] of shown) shownAs.resultNames = resultMarks(results, declaration);
    results.nodes.forEach((node, result) => {
      if (!node.proof) useProofDocs(node, results.declarationOf[result]);
      // all labels are in by now, so a Lean name cannot take the place of one
      if (!results.byLabel.has(node.name)) results.byLabel.set(node.name, result);
    });
    addEditKeys(results);
    markUnfinished(results, compiled);
    return results;
  }

  function warn(results, { path, line }, text) {
    results.warnings.push({ path, line, text });
  }

  /**
   * Make a result of a tagged declaration, or add it as a part to the one that has its label. Returns the
   * result or the part, which shows the declaration's code.
   */
  function addDeclaration(results, declaration) {
    const { nodes, byLabel } = results;
    const label = labelOf(declaration);
    let result = byLabel.get(label);
    let shownAs;
    if (result === undefined) {
      result = nodes.length;
      const node = makeNode(results, declaration);
      const { hints } = declaration;
      applyHints(node, hints);
      nodes.push(node);
      results.declarationOf.push(declaration);
      results.clusterOf.push(hints.cluster);
      byLabel.set(label, result);
      shownAs = node;
    } else {
      shownAs = addPart(results, nodes[result], declaration);
    }
    results.resultOf.set(declaration, result);
    return shownAs;
  }

  /* ---------- the parts of a result ---------- */

  function makeNode(results, declaration) {
    const { tag, module, path } = declaration;
    const name = nameOf(declaration);
    const node = {
      id: labelOf(declaration), name, short: name.slice(name.lastIndexOf('.') + 1),
      kind: kindOf(results, declaration), leanKind: declaration.leanKind,
      isPrivate: declaration.modifiers.includes('private'),
      title: tag.title || null, statement: proseIn(tag.statement), proof: proseIn(tag.proof),
      doc: declaration.doc || '', attrs: declaration.otherAttributes,
      module, file: path, line: declaration.line, endLine: declaration.endLine, code: declaration.code,
      x: libraryMarks(results, declaration), hasSorry: false, sorryInCode: false, unfinishedBy: [], assumes: [], hasAxiom: false,
      supporting: null, group: null, number: null,
      edit: {
        tag: { file: tagFile(declaration), span: tag.spans.tag },
        fields: {},
        hints: {
          file: path, spans: declaration.hintSpans, own: declaration.ownHints, all: declaration.hints,
          insertAt: declaration.prefixStart,
        },
      },
    };
    addEditableFields(node, declaration);
    if (declaration.docSpan) node.edit.fields.doc = { file: path, span: [...declaration.docSpan, 'doc'] };
    if (declaration.mutual) node.mutual = module + '#' + declaration.mutual;
    if (declaration.recursive) node.recursive = true;
    const unchecked = uncheckedIn(declaration);
    if (unchecked) node.unchecked = unchecked;
    if (declaration.external) node.external = declaration.external;
    return node;
  }

  /**
   * Add one more declaration with the label of `node`. The first speaks first: a statement, proof or title it
   * leaves out comes from the next one that gives it.
   */
  function addPart(results, node, declaration) {
    const { tag, module, path, line, endLine, code, doc, otherAttributes } = declaration;
    const part = {
      name: nameOf(declaration), module, file: path, line, endLine, code,
      doc: doc || '', attrs: otherAttributes, x: libraryMarks(results, declaration),
      leanKind: leanKindOf(declaration),
    };
    if (!node.parts) node.parts = [];
    node.parts.push(part);
    addEditableFields(node, declaration);
    node.statement = node.statement || proseIn(tag.statement);
    node.proof = node.proof || proseIn(tag.proof);
    node.title = node.title || tag.title || null;
    return part;
  }

  /** What the page shows of an untagged declaration: some of the fields of a Result. */
  function describeUntagged(declaration) {
    const { leanKind, modifiers, path, line, code, doc, otherAttributes } = declaration;
    return {
      name: nameOf(declaration), leanKind, file: path, line, code, doc: doc || '', attrs: otherAttributes,
      isPrivate: modifiers.includes('private'), unchecked: uncheckedIn(declaration),
      hasSorry: hasOwnSorry(declaration), x: [], resultNames: [],
    };
  }

  const uncheckedIn = ({ modifiers }) => modifiers.find(modifier => modifier === 'partial' || modifier === 'unsafe');

  /** The name of a declaration. An instance without one is named after its line. */
  const nameOf = declaration => declaration.fullName || declaration.module + '.instance@L' + declaration.line;

  const STRING_OR_SPACE = /('"'|"(?:\\.|[^"\\])*")|\s+/gs;      // '"' opens no string
  const evenlySpaced = code => code.replace(STRING_OR_SPACE, (_, string) => string || ' ').trim();

  /**
   * What the editor knows each result by when the files are read again: its id. But that of an instance without a name
   * holds its line, where another can stand then. So such an instance has its namespace and header instead, with one blank
   * for any white space that is in no string, and its number among those of its file with the same (isAlike). The first
   * word keeps the two kinds apart.
   */
  function addEditKeys({ nodes, declarationOf }) {
    const alike = new Map();
    nodes.forEach((node, result) => {
      const { fullName, tag, module, namespace, code, bodyOffset } = declarationOf[result];
      node.edit.key = 'id ' + node.id;
      if (fullName || tag.latexLabel || tag.label) return;
      const header = JSON.stringify([module, namespace, evenlySpaced(code.slice(0, bodyOffset || undefined))]);
      if (alike.has(header)) alike.get(header).push(node); else alike.set(header, [node]);
    });
    for (const [header, same] of alike) {
      same.forEach(({ edit }, k) => {
        edit.key = `instance ${k + 1} of ${same.length} ${header}`;
        edit.isAlike = same.length > 1;
      });
    }
  }

  /**
   * The label LeanArchitect gives a declaration: from its tag, else its Lean name, which for a private one is
   * _private.<Module>.0.<name>: also for one that a `module` file makes private without the word. An instance
   * without a name has one that Lean makes up and the text does not show, so its label is LeanBrowse's own, from
   * nameOf.
   */
  function labelOf(declaration) {
    const { tag, module, isPrivate } = declaration;
    const name = nameOf(declaration);
    if (tag.latexLabel || tag.label) return tag.latexLabel || tag.label;
    return isPrivate && declaration.fullName ? privateName(module, name) : name;
  }

  /** The name that Lean gives a private declaration, as LeanArchitect writes it: _private.Lib.«01_A».0.name. */
  const privateName = (module, name) => '_private.' + module.split('.').map(withGuillemets).join('.') + '.0.' + name;

  // Lean's isIdFirst and isIdRest (Init/Meta/Defs.lean): a part of a module's name that is no plain identifier stands
  // in guillemets. LETTER_LIKE is its isLetterLike, which leaves out × ÷ λ Π Σ; isIdRest also has the subscripts.
  const LETTER_LIKE = 'À-ÖØ-öø-ÿĀ-ſΑ-ΟΡΤ-Ωα-κμ-ω\\u03ca-\\u03fb\\u1f00-\\u1ffe\\u2100-\\u214f\\u{1d49c}-\\u{1d59f}';
  const IDENTIFIER = new RegExp(
    `^[A-Za-z_${LETTER_LIKE}][A-Za-z0-9_'!?${LETTER_LIKE}\\u2080-\\u2089\\u2090-\\u209c\\u1d62-\\u1d6a\\u2c7c]*$`, 'u');
  const withGuillemets = part => (IDENTIFIER.test(part) ? part : '«' + part + '»');

  const KIND_OF_KEYWORD = {
    lemma: 'lemma', theorem: 'theorem', instance: 'instance',
    structure: 'structure', class: 'structure', inductive: 'structure',
  };

  /**
   * The kind of a result: what the tag's latexEnv says, else what the code says. An axiom is always an
   * axiom: it is assumed, never proved, whatever the tag calls it; a library declaration is always
   * 'external'. The kind names CSS classes and is looked up in tables, so only a plain environment name is
   * taken from the tag.
   */
  function kindOf(results, declaration) {
    const { tag: { latexEnv }, leanKind, external } = declaration;
    const isPlain = /^[A-Za-z][A-Za-z0-9*_-]{0,39}$/.test(latexEnv || '') && !(latexEnv in Object.prototype);
    if (latexEnv && !isPlain) {
      const shown = latexEnv.length > 40 ? latexEnv.slice(0, 39) + '…' : latexEnv;
      const why = '” is not the name of a LaTeX environment, so it is ignored';
      warn(results, declaration, 'latexEnv “' + shown + why);
    }
    if (external) return 'external';
    if (leanKind === 'axiom') return 'axiom';
    return isPlain ? latexEnv : KIND_OF_KEYWORD[leanKind] || 'definition';
  }

  const proseIn = tex => withoutTexComments(tex || '').trim();

  /** Whether LeanArchitect gives the result a proof part: for a theorem or lemma, or when the tag has a proof field;
   *  the tag's hasProof, if it has one, decides over both. */
  function hasProofPart({ tag, leanKind }) {
    if (tag.hasProof) return tag.hasProof === 'true';
    return tag.proof !== undefined || leanKind === 'theorem' || leanKind === 'lemma';
  }

  /** Its keyword; for a library declaration, its kind in the list of library names, or null if that does not have it. */
  const leanKindOf = ({ leanKind, external }) => (external ? external.k : leanKind);

  const isTheorem = declaration => /^(theorem|lemma)$/.test(leanKindOf(declaration));

  /** Without a proof text of its own, a result with a proof part has that of the doc comments among its tactics. */
  function useProofDocs(node, declaration) {
    if (!declaration.proofDocs.length || !hasProofPart(declaration)) return;
    node.proof = proseIn(declaration.proofDocs.join('\n\n'));
    node.edit.proofFromDocs = true;                // not editable there: the editor points to the Lean source
  }

  /**
   * The library names in a declaration's code, for the highlighter in js/text.js: for each, in the order of
   * the text, its offset, its length and its place in results.libs.
   */
  function libraryMarks(results, declaration) {
    const { libs, libIndex } = results;
    const marks = [];
    declaration.libraryNames.sort((a, b) => a.offset - b.offset);
    for (const { offset, length, name, module, kind, url } of declaration.libraryNames) {
      const key = name + '\u0000' + module;
      if (!libIndex.has(key)) {
        libIndex.set(key, libs.length);
        libs.push({ n: name, m: module, k: kind, u: url });
      }
      marks.push(offset, length, libIndex.get(key));
      results.libraryUses++;
    }
    return marks;
  }

  /**
   * The names of results in a declaration's code, for the highlighter in js/text.js: for each, in the order of
   * the text, its offset, its length and the result. Where the build recorded a name, its answer counts.
   */
  function resultMarks({ resultOf }, { mentionSpans }) {
    const spans = [];
    for (let k = 0; k < mentionSpans.length; k += 3) spans.push(mentionSpans.slice(k, k + 3));
    // A tie keeps its order: only a span of the build can share a place with one of the text, and it is last
    spans.sort((a, b) => a[0] - b[0]);
    const marks = [];
    spans.forEach(([offset, length, target], k) => {
      const isReplaced = k + 1 < spans.length && spans[k + 1][0] === offset;
      if (!isReplaced && resultOf.has(target)) marks.push(offset, length, resultOf.get(target));
    });
    return marks;
  }

  /* ---------- whether it is finished ---------- */

  // The words that leave a proof unfinished: Lean then adds the axiom sorryAx, which LeanArchitect looks for.
  const SORRY = /(?<![\p{L}\p{N}_'!?.])(?:sorry(?:_using)?|admit)(?![\p{L}\p{N}_'!?])/u;

  /** Whether the code of a declaration has sorry. Its signature and body are without comments and strings; «sorry»
   *  is a name. */
  const hasOwnSorry = ({ signature, body }) => SORRY.test((signature + body).replace(/«[^«»]*»/g, ' '));

  const isAxiom = declaration => declaration.leanKind === 'axiom';

  /** Whether Lean checks all there is to check: a theorem or lemma without sorry in its code. A definition can say
   *  something else than its author means, and an axiom can be false. */
  const isProved = declaration => isTheorem(declaration) && !hasOwnSorry(declaration);

  /**
   * Set hasSorry, sorryInCode, unfinishedBy, assumes, hasAxiom, isProved and usesUntagged on each result. A result is
   * not finished when its own code has sorry (sorryInCode), or an untagged declaration that it uses has, directly or
   * through other untagged ones; unfinishedBy names those. Untagged axioms that it uses that way are in `assumes`: it rests
   * on them. A tagged declaration ends the search, as in LeanArchitect: it is a result of its own, finished or
   * not. A result is also not finished where the compiled blueprint lacks \leanok: only Lean sees an
   * unfinished instance that it finds by itself. Either can say so, because neither sees everything: with
   * `proofUses := [-sorryAx]`, LeanArchitect writes \leanok over a sorry.
   */
  function markUnfinished({ nodes, resultOf }, compiled) {
    const declarationsOf = nodes.map(() => []);
    for (const [declaration, result] of resultOf) declarationsOf[result].push(declaration);
    const { unfinished, leading } = towardsUnfinished(resultOf);
    nodes.forEach((node, result) => {
      const below = untaggedBelow(declarationsOf[result], leading);
      node.usesUntagged = new Set(declarationsOf[result].flatMap(({ mentions }) =>
        [...mentions.keys()].filter(target => !resultOf.has(target)))).size;
      node.sorryInCode = declarationsOf[result].some(hasOwnSorry);
      node.unfinishedBy = below.filter(declaration => unfinished.has(declaration)).map(declaration => declaration.fullName);
      node.assumes = below.filter(isAxiom).map(declaration => declaration.fullName);
      node.hasAxiom = declarationsOf[result].some(isAxiom);
      const entry = compiled.get(node.id);
      const isUnfinishedInLean = entry !== undefined && !entry.isFinished;
      node.hasSorry = node.sorryInCode || node.unfinishedBy.length > 0 || isUnfinishedInLean;
      node.isProved = !node.hasSorry && declarationsOf[result].every(isTheorem);
    });
  }

  /**
   * Of the untagged declarations that results use, directly or through other untagged ones: `unfinished`, those with
   * sorry, and `leading`, those that lead to one of them or to an axiom, themselves included. They are few, and only
   * they need to be looked at for each result. A mention that is only a guess is not followed: it would make a finished
   * result look unfinished.
   */
  function towardsUnfinished(resultOf) {
    const usersOf = new Map();                     // untagged declaration → the untagged ones that use it
    const seen = new Set(resultOf.keys());
    for (const declaration of seen) {              // it grows while it is walked
      for (const [target, flags] of declaration.mentions) {
        if (resultOf.has(target) || flags & FLAGS.GUESS) continue;
        seen.add(target);
        if (!usersOf.has(target)) usersOf.set(target, []);
        if (!resultOf.has(declaration)) usersOf.get(target).push(declaration);
      }
    }
    const unfinished = new Set([...usersOf.keys()].filter(hasOwnSorry));
    const leading = new Set([...usersOf.keys()].filter(declaration => unfinished.has(declaration) || isAxiom(declaration)));
    for (const declaration of leading) for (const user of usersOf.get(declaration)) leading.add(user);
    return { unfinished, leading };
  }

  /** The declarations of `leading` that these declarations use, directly or through others of them, nearest first. */
  function untaggedBelow(declarations, leading) {
    const seen = new Set(declarations);
    for (const declaration of seen) {              // grows while it is walked
      for (const [target, flags] of declaration.mentions) {
        if (leading.has(target) && !(flags & FLAGS.GUESS)) seen.add(target);
      }
    }
    return [...seen].slice(declarations.length);
  }

  /* ---------- what the editor changes ---------- */

  const tagFile = ({ taggedBy, path }) => (taggedBy ? taggedBy.path : path);

  /** Note where the text of the tag's fields is. A field that an earlier declaration gave stays there. */
  function addEditableFields(node, declaration) {
    const { spans } = declaration.tag;
    for (const field of ['statement', 'proof', 'title']) {
      if (spans[field] && !node.edit.fields[field]) {
        node.edit.fields[field] = { file: tagFile(declaration), span: spans[field] };
      }
    }
  }

  /* ---------- display hints ---------- */

  function applyHints(node, hints) {
    if (hints.size && hints.size !== 'normal') node.size = hints.size;
    if (hints.supporting) node.supporting = hints.supporting;
    if (hints.main !== undefined) node.main = hints.main;
  }

  Object.assign(Parser, { describeUntagged, hasProofPart, isProved, makeResults, labelOf });
})();
