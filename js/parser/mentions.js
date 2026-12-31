/* LeanBrowse reader, step 4: which declaration mentions which.
 *
 * Lean knows what every name means. Here the names in a declaration's text are looked up among the project's
 * own declarations, by Lean's rules: first in the namespaces around the name, then at the root, then in the opened
 * ones (for a name without a dot, where Lean takes whichever fits, the opened ones before the root: see
 * searchPrefixes), and only among what Lean has already read at that point. Two things stay uncertain:
 *   h.integrable   means T.integrable when h : T. Where neither the signature nor a `variable` line says what T
 *                  is, or the project has no T.integrable, the only declaration that Lean can see there whose
 *                  name has a dot and ends in .integrable is taken as a guess: only for a field of 6 characters
 *                  or more, and not where the build recorded a name (guessMember)
 *   library names  are left to the build (build.js), or matched by spelling with a list of library names
 *
 * Needs: js/graph.js, lean-text.js and annotations.js, and, when it runs, results.js (hasProofPart). Records
 * are described in js/parser.js.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const { namesIn, withoutGuillemets, binderTypes, readUsesField } = Parser;

  /** What is known about a mention or a link. Flags are added up: 65 is STATEMENT and BUILD. */
  const FLAGS = {
    STATEMENT: 1,   // used in the statement or definition
    PROOF: 2,       // used in the proof
    CITED: 4,       // named by the author in the prose (\ref, \cref, \Cref, \autoref, \eqref)
    GUESS: 8,       // matched by its spelling only, so only likely
    VIA: 16,        // passes through declarations that are not results
    GIVEN: 32,      // named in the tag's `uses` or `proofUses` field
    BUILD: 64,      // recorded by the project's build, or by LeanArchitect's compiled blueprint: Lean's own answer
    AUTHOR: 128,    // only on links: the author wrote it (CITED or GIVEN), and neither the code nor Lean confirms it
    UNCONFIRMED: 256,   // only on links: found in the code, but the compiled blueprint does not have it, and no
                        // `-name` in the tag explains why
  };

  // Parts of a name, declarations of one name, structures that one extends: more than any real project has.
  // Without a limit, an odd file of a megabyte could take an hour.
  const MOST = 50;

  /** What is known from two sources together. It is a guess only if both are. */
  function addFlags(a, b) {
    const isGuess = a & b & FLAGS.GUESS;
    return ((a | b) & ~FLAGS.GUESS) | isGuess;
  }

  /**
   * Find what every declaration mentions, and put it on the declaration: `mentions` with `mentionSpans`,
   * `recursive`, `tagUses`, the library names matched by spelling (`libraryNames`), and the tags that
   * `attribute [blueprint …]` commands give (`tag`, `taggedBy`). `findInLibrary(name)` answers { m: module, k:
   * kind, u: page } for a library name, or null; it is null itself when there is no list of library names, or the
   * project has a build, which knows better. When the spellings are collected to filter an online index
   * (extCollect, js/parser.js), it notes each name and answers null.
   * Returns, besides the tables that names are looked up in:
   *   declarations  all that have a name, and a stand-in for each library declaration that the project tags
   *   imports       which project modules each module imports, directly or through others: see importClosure
   *   visible       those of them whose declarations it can see: see visibleImports
   *   scanned       the Set of declarations whose mentions were looked up: the tagged ones, and what they lead to
   */
  function findMentions(files, findInLibrary) {
    const names = {
      declarations: [], byFullName: new Map(), byLastPart: new Map(), furtherPrivate: new Map(),
      imports: importClosure(files, file => file.imports),
      importsAll: importClosure(files, file => file.importsAll),       // Lean follows one `import all` to the next
      findInLibrary, words: new Map(),
    };
    names.visible = visibleImports(files, names.imports);
    const declarations = files.flatMap(file => file.declarations);
    for (const declaration of declarations) if (declaration.fullName) addDeclaration(names, declaration);
    placeAttributeTags(names, files);
    const standIns = names.declarations.filter(declaration => declaration.external);
    for (const declaration of [...declarations, ...standIns]) {
      if (declaration.tag) readTagUses(names, declaration);
    }
    // Only what a result leads to can matter for a result: the rest, nearly all of a large library, is not looked up.
    names.scanned = new Set([...declarations, ...standIns].filter(declaration => declaration.tag));
    for (const declaration of names.scanned) {     // it grows while it is walked
      if (!declaration.external) scanDeclaration(names, declaration);
      for (const target of declaration.mentions.keys()) names.scanned.add(target);
    }
    return names;
  }

  /* ---------- the project's names, and who can see them ---------- */

  function addDeclaration(names, declaration) {
    const { fullName } = declaration;
    names.declarations.push(declaration);
    const sameName = names.byFullName.get(fullName) || [];
    if (sameName.length >= MOST) {
      const place = declaration.module + '\n' + fullName;
      if (declaration.isPrivate && (names.furtherPrivate.get(place) || []).length < MOST) addToList(names.furtherPrivate, place, declaration);
      return;
    }
    addToList(names.byFullName, fullName, declaration);
    addToList(names.byLastPart, fullName.slice(fullName.lastIndexOf('.') + 1), declaration);
  }

  const NONE = [];                                 // one for all: most names that are looked up mean nothing

  /** The declarations with this full name, no more than MOST, but also the private ones of `module`: other files with
   *  such a name do not push them out. */
  function withName(names, fullName, module) {
    const found = names.byFullName.get(fullName) || NONE;
    return found.length < MOST ? found : found.concat(names.furtherPrivate.get(module + '\n' + fullName) || []);
  }

  function addToList(map, key, item) {
    if (map.has(key)) map.get(key).push(item);
    else map.set(key, [item]);
  }

  /**
   * For each module of the project, the project modules it imports, directly or through others: `importsOf(file)` gives
   * those it imports directly. Returns { sees(from, to), of(from) }: whether the module `from` imports `to`, and the set
   * of all it imports. `start(file, add)` may add a module to begin with, and its set in another closure.
   *
   * Sets of names would take 40 times the memory. A small set is a sorted list of the modules' places (Int32Array); a
   * larger one has a bit for each module (Uint32Array). So none takes more than a bit for each module, and a project of
   * very many files that import little takes little.
   */
  function importClosure(files, importsOf, start = () => {}) {
    const placeOf = new Map(files.map((file, place) => [file.module, place]));
    const places = files.map(file => importsOf(file).filter(module => placeOf.has(module))
      .map(module => placeOf.get(module)));
    const { comp, count } = window.LeanBrowseGraph.scc(places);
    const members = Array.from({ length: count }, () => []);       // files in a circle share one set
    files.forEach((file, place) => members[comp[place]].push(place));
    const words = Math.ceil(files.length / 32), foundIn = new Int32Array(files.length).fill(-1);
    const reached = [];
    for (let block = 0; block < count; block++) {  // imported files first
      const found = [];
      let bits = null;
      const add = place => {
        if (foundIn[place] !== block) found.push(place);
        foundIn[place] = block;
      };
      const addAll = set => {
        if (set instanceof Int32Array) return set.forEach(add);
        if (!bits) bits = new Uint32Array(words);
        for (let i = 0; i < words; i++) bits[i] |= set[i];
      };
      for (const member of members[block]) {
        start(files[member], (module, closure) => {
          if (!placeOf.has(module)) return;
          add(placeOf.get(module));
          addAll(closure.of(module));
        });
        for (const place of places[member]) {
          add(place);
          if (comp[place] !== block) addAll(reached[comp[place]]);
        }
      }
      if (!bits && found.length > words) bits = new Uint32Array(words);
      if (bits) for (const place of found) bits[place >> 5] |= 1 << (place & 31);
      reached.push(bits || Int32Array.from(found).sort());
    }
    const of = module => reached[comp[placeOf.get(module)]];
    return { of, sees: (from, to) => has(of(from), placeOf.get(to)) };
  }

  /** Whether a set of importClosure has a place. */
  function has(set, place) {
    if (set instanceof Uint32Array) return (set[place >> 5] >> (place & 31) & 1) === 1;
    let low = 0, high = set.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (set[middle] < place) low = middle + 1; else high = middle;
    }
    return set[low] === place;
  }

  /** The modules of `starts`, and those that import one of them, directly or through others: a Set. Of files with one
   *  module name, the last one counts. */
  function withImporters(files, starts) {
    const importers = new Map(), found = new Set(starts);
    const importsOf = new Map(files.map(({ module, imports }) => [module, imports]));
    for (const [module, imports] of importsOf) for (const imported of imports) addToList(importers, imported, module);
    for (const module of found) for (const importer of importers.get(module) || []) found.add(importer);     // it grows
    return found;
  }

  /**
   * { sees(from, to) }: whether Lean lets the module `from` see the declarations of `to`, as it imports files
   * (importModulesCore in Lean/Environment.lean). A file that starts with `module` sees each file that it imports,
   * and what that one passes on by `public import`; with `import all`, also what that one itself sees. Any other
   * file sees all that it imports, directly or through others.
   */
  function visibleImports(files, imports) {
    const modules = new Set(files.filter(file => file.isModule).map(file => file.module));
    if (!modules.size) return imports;
    const passedOn = importClosure(files, file => file.importsPublic);
    const seen = importClosure(files, file => file.importsAll,
      (file, add) => { for (const module of file.imports) add(module, passedOn); });
    return { sees: (from, to) => (modules.has(from) ? seen : imports).sees(from, to) };
  }

  /**
   * Whether Lean already knows the declaration `to` at `from` (a declaration or an attribute command): it is a
   * library's, seen from the project, or earlier in the same file, or in the same mutual block, or in an
   * imported file that is visible there and not private, or private in one imported with `import all`. So
   * declarations use each other in a circle only inside a mutual block, or between files that import each other, which
   * Lean rejects. `imports`: names.imports for a citation, as a text may name a result that its file imports only
   * through others.
   */
  function canSee(names, from, to, imports = names.visible) {
    if (to === from) return false;
    if (to.external && !from.external) return true;                      // the library comes before the project
    if (to.module !== from.module) {
      return (to.isPrivate ? names.importsAll : imports).sees(from.module, to.module);
    }
    return to.offset < from.offset || (to.mutual > 0 && to.mutual === from.mutual);
  }

  /** The last of these declarations that `from` can see; a library's stand-in only if it can see no other. */
  function lastVisible(names, from, declarations) {
    let standIn = null;
    for (let i = declarations.length - 1; i >= 0; i--) {
      if (!canSee(names, from, declarations[i])) continue;
      if (!declarations[i].external) return declarations[i];
      standIn = standIn || declarations[i];
    }
    return standIn;
  }

  /** The namespaces a dotted name is in, innermost first, ready to put before a name: A.B.c → [A.B., A.] */
  function outerPrefixes(name) {
    const prefixes = [];
    let dot = name.lastIndexOf('.');
    while (dot > 0 && prefixes.length < MOST) {
      prefixes.push(name.slice(0, dot + 1));
      dot = name.lastIndexOf('.', dot - 1);
    }
    return prefixes;
  }

  /**
   * What a name written at `place` (a declaration or an attribute command) may start with in full: the
   * namespaces around it, those opened there, or nothing. Lean tries them in the order `rootFirst` for a
   * dotted name. For others it takes an opened or a root name, whichever fits: then `openedFirst` is our
   * guess for the project's names, and `rootFirst` for library names. Where both `not_le` and `Filter.not_le`
   * exist, proofs almost always mean the first.
   */
  function searchPrefixes(place) {
    const own = outerPrefixes(place.fullName || place.namespace + '.');
    const around = outerPrefixes(place.namespace + '.');
    const opened = place.openNamespaces.flatMap(name => ['', ...around].map(outer => outer + name + '.'));
    return { openedFirst: [...own, ...opened, ''], rootFirst: [...own, '', ...opened] };
  }

  /** Whether `name`, after `prefix`, can mean at `place` a declaration with these modifiers: a protected one needs a
   *  part of its namespace in the name itself, unless `open N (a)` names it. */
  const canMean = (place, name, prefix, modifiers) => !prefix || name.includes('.') || !modifiers.includes('protected') ||
    place.openNames.some(opened => ('.' + prefix + name).endsWith('.' + opened) &&     // from one of the namespaces around
      (place.namespace + '.').startsWith((prefix + name).slice(0, -opened.length)));

  const AT_ROOT = { openedFirst: [''], rootFirst: [''] };

  /** The declaration that `name` means at `place`, or null: one of the project's, or the stand-in of a library
   *  declaration that the project tags (lastVisible). `prefixes` are searchPrefixes(place). */
  function findDeclaration(names, place, prefixes, name) {
    if (name.startsWith('_root_.')) [prefixes, name] = [AT_ROOT, name.slice('_root_.'.length)];
    if (!names.byLastPart.has(name.slice(name.lastIndexOf('.') + 1))) return null;        // most words in a proof
    for (const prefix of name.includes('.') ? prefixes.rootFirst : prefixes.openedFirst) {
      const declarations = withName(names, prefix + name, place.module);
      const found = declarations.length && lastVisible(names, place, declarations.filter(({ modifiers }) => canMean(place, name, prefix, modifiers)));
      if (found) return found;
    }
    return null;
  }

  /* ---------- tags given by `attribute [blueprint …]` ---------- */

  /**
   * Give the tag of each attribute command to the declarations it names; a declaration keeps its first tag. A
   * name that no declaration of the project could have there must be a library's, since the project compiles:
   * it gets a stand-in.
   */
  function placeAttributeTags(names, files) {
    const outside = [];
    for (const command of files.flatMap(file => file.attributeCommands)) {
      const prefixes = searchPrefixes(command);
      for (const name of command.targets) {
        const declaration = findDeclaration(names, command, prefixes, name);
        if (!declaration) {
          outside.push([command, name]);
        } else if (!declaration.tag) {
          declaration.tag = command.tag;
          declaration.taggedBy = command;
        }
      }
    }
    for (const [command, name] of outside) {
      const external = libraryDeclaration(names, command, name);
      const sameName = names.byFullName.get(external.n) || [];
      const isTagged = sameName.some(declaration => declaration.external);
      if (!isTagged) addDeclaration(names, standIn(command, external));
    }
  }

  /**
   * Which library declaration a tagged name is, and how that was found: from what the build recorded in the
   * command, from the list of library names, or only from the name as written.
   */
  function libraryDeclaration(names, command, written) {
    const name = written.replace(/^_root_\./, ''), isWhole = name !== written;
    const isMeant = recorded => recorded.name === name || (!isWhole && recorded.name.endsWith('.' + name));
    const recorded = command.libraryNames.find(isMeant);
    if (recorded) return { n: recorded.name, m: recorded.module, k: null, u: null, how: 'build' };
    for (const prefix of names.findInLibrary ? (isWhole ? AT_ROOT : searchPrefixes(command)).rootFirst : []) {
      const found = names.findInLibrary(prefix + name);
      if (found) return { n: prefix + name, m: found.m, k: found.k, u: found.u, how: 'index' };
    }
    return { n: name, m: null, k: null, u: null, how: 'name' };
  }

  /** A declaration to stand for one in a library, so that names find it. Its code is the attribute command. */
  function standIn(command, external) {
    const { module, path, offset, line, endLine, code, tag } = command;
    return {
      external, module, path, offset, line, endLine, code, tag, taggedBy: command,
      fullName: external.n, leanKind: null, modifiers: [], isPrivate: false, mutual: 0,
      doc: null, docSpan: null, proofDocs: [], otherAttributes: [], hints: {}, ownHints: {}, hintSpans: [],
      signature: '', body: '', resultType: null, parents: [],
      libraryNames: [], projectNames: [], tagUses: [], mentions: new Map(), mentionSpans: [], recursive: false,
    };
  }

  /* ---------- the tag's `uses` and `proofUses` fields ---------- */

  /**
   * Look up what the tag names, from where the tag stands. A name that means neither a declaration of the
   * project nor a library declaration that the project tags is left out, as LeanArchitect leaves out a
   * constant that has no tag. A `-name` keeps isExcluded: LeanArchitect hides that link, but here links found
   * in the code are always drawn, so it only explains what the compiled blueprint lacks (links.js).
   */
  function readTagUses(names, declaration) {
    const place = declaration.taggedBy || declaration;
    const prefixes = searchPrefixes(place);
    for (const [field, flag] of [['uses', FLAGS.STATEMENT], ['proofUses', FLAGS.PROOF]]) {
      for (const { label, name, isExcluded } of readUsesField(declaration.tag[field])) {
        const target = name ? findDeclaration(names, place, prefixes, name) : null;
        if (label !== undefined || target) declaration.tagUses.push({ flag, label, target, isExcluded });
      }
    }
  }

  /* ---------- the names in a declaration's text ---------- */

  function scanDeclaration(names, declaration) {
    const { signature, signatureOffset, body, bodyOffset, leanKind, projectNames } = declaration;
    const scan = {                                 // handed to most functions below
      names, declaration,
      prefixes: searchPrefixes(declaration),
      found: new Map(),                            // name → the declaration it means here, or null
      // variable → its type
      locals: binderTypes(signature, Object.create(declaration.variables)),
      // where the build recorded a name: there its answer counts, and no guess is needed
      recorded: new Set(declaration.libraryNames.concat(projectNames).map(name => name.offset)),
    };
    // The body is the proof only where LeanArchitect gives the result a proof part: the rule that also decides
    // whether `proofUses` counts. It is in results.js, which is loaded after this file, so it is looked up here.
    // An untagged declaration has no parts: a link through it takes the part of the result that mentions it.
    const bodyFlag = declaration.tag && Parser.hasProofPart(declaration) ? FLAGS.PROOF : FLAGS.STATEMENT;
    scanText(scan, signature, signatureOffset, FLAGS.STATEMENT);
    // In the proof, the d of `∑ d ∈ s, …` is gone, and may be the name of a result.
    for (const [variable, type] of Object.entries(scan.locals)) if (type === null) delete scan.locals[variable];
    scanText(scan, body, bodyOffset, bodyFlag);
    for (const { offset, length, name } of projectNames) {
      const target = recordedDeclaration(scan, name);
      const flag = !body || offset < bodyOffset ? FLAGS.STATEMENT : bodyFlag;
      if (target && target !== declaration) addMention(scan, target, flag | FLAGS.BUILD, offset, length);
    }
    // A type that names itself in its constructors is not called recursive: nearly every inductive type does.
    const isType = /^(structure|class|inductive)$/.test(leanKind);
    declaration.recursive = !isType && namesItself(scan);
  }

  /**
   * Note that the declaration mentions `target`, with the name that stands at `offset` in its code. Only the
   * code of a tagged declaration is shown, and only there the details panel needs to know where the name is.
   */
  function addMention({ declaration }, target, flags, offset, length) {
    const { mentions, mentionSpans } = declaration;
    mentions.set(target, mentions.has(target) ? addFlags(mentions.get(target), flags) : flags);
    if (declaration.tag) mentionSpans.push(offset, length, target);
  }

  function find({ names, declaration, prefixes, found }, name) {
    if (!found.has(name)) found.set(name, findDeclaration(names, declaration, prefixes, name));
    return found.get(name);
  }

  /** A name as the text has it, once for each spelling: a word stands in thousands of places. `isKnown`: whether it
   *  can mean anything. A name of one part can only if a declaration of the project ends in it, or a library's may. */
  function wordOf(names, text) {
    let word = names.words.get(text);
    if (!word) {
      const parts = withoutGuillemets(text).split('.').slice(0, MOST);
      word = {
        parts, written: text.split('.').slice(0, MOST),    // with the guillemets, to count positions
        isKnown: parts.length > 1 || !!names.findInLibrary || names.byLastPart.has(parts[0]),
      };
      names.words.set(text, word);
    }
    return word;
  }

  /** Look up every name in `text`, which starts at `textOffset` in the declaration's code. */
  function scanText(scan, text, textOffset, flag) {
    for (const match of namesIn(text)) {
      const { parts, written, isKnown } = wordOf(scan.names, match[0]);
      if (!isKnown) continue;
      const name = { parts, written, offset: textOffset + match.index };
      if (text[match.index - 1] === '.') {         // (expression).foo
        followFields(scan, null, name.written.slice(0, 1), flag, name.offset);
      } else if (name.parts[0] in scan.locals) {
        scanVariable(scan, name, flag);
      } else {
        scanName(scan, name, flag);
      }
    }
  }

  /** How long the first k parts of a name are, as written. */
  const partsLength = ({ written }, k) => written.slice(0, k).join('.').length;

  /** Where part k of a name starts in the declaration's code. */
  const partOffset = (name, k) => name.offset + partsLength(name, k) + 1;

  /** `h` or `h.foo`, where h is a variable: with h : T, it means T.foo. */
  function scanVariable(scan, name, flag) {
    const [variable, field] = name.parts;
    const type = scan.locals[variable];
    const offset = partOffset(name, 1);
    if (scan.names.findInLibrary && type && field && !findMember(scan, type, field)) {
      const { length } = name.written[1];
      const member = type + '.' + field;
      scan.prefixes.rootFirst.some(prefix => markLibraryName(scan, prefix + member, offset, length));
    }
    followFields(scan, type, name.written.slice(1), flag, offset);
  }

  /** Any other name. The longest part of it that names a declaration is what it means; fields may follow. */
  function scanName(scan, name, flag) {
    const { parts } = name;
    for (let k = parts.length; k >= 1; k--) {
      const target = find(scan, parts.slice(0, k).join('.'));
      if (!target) continue;
      addMention(scan, target, flag, name.offset, partsLength(name, k));
      followFields(scan, target.resultType, name.written.slice(k), flag, partOffset(name, k));
      return;
    }
    if (scan.names.findInLibrary) matchLibraryName(scan, name);
    // `x.foo` with an x that no signature explains, such as one bound by `fun` or `obtain`
    if (/^[\p{Ll}_]/u.test(parts[0])) {
      followFields(scan, null, name.written.slice(1, 2), flag, partOffset(name, 1));
    }
  }

  /**
   * Follow `.foo.bar` from an expression of this type (null: unknown). The fields are as written, with their
   * guillemets; the first is at `offset`.
   */
  function followFields(scan, type, fields, flag, offset) {
    for (const written of fields) {
      const field = withoutGuillemets(written);
      const member = type ? findMember(scan, type, field) : null;
      const found = member || guessMember(scan, field, offset);
      if (found) addMention(scan, found, member ? flag : flag | FLAGS.GUESS, offset, written.length);
      // h.toFoo is the parent structure Foo, unless the project has a declaration toFoo that fits, as
      // QECLean's Presentation.toCode does. Then what follows belongs to the type of its value, even after a
      // guess.
      const parent = /^to([A-Z].*)$/.exec(field);
      if (parent) type = found ? found.resultType : parent[1];
      else type = member ? member.resultType : null;
      offset += written.length + 1;
    }
  }

  /** The declaration `type.field`, or that of a structure which `type` extends, or null. */
  function findMember(scan, type, field) {
    const types = new Set([type]);                 // grows while it is walked
    for (const name of types) {
      const member = find(scan, name + '.' + field);
      if (member) return member;
      const structure = find(scan, name);
      if (structure && types.size < MOST) structure.parents.forEach(parent => types.add(parent));
    }
    return null;
  }

  /**
   * `.field` on an expression whose type is unknown or has no such member: if only one declaration that Lean
   * can see here has a dot in its name and ends that way, it is probably meant. Never for a field of fewer than
   * 6 characters, nor where the build recorded a name. Returns that declaration, or null.
   */
  function guessMember(scan, field, offset) {
    if (field.length < 6 || scan.recorded.has(offset)) return null;
    const fits = candidate => (
      candidate.fullName.includes('.') && canSee(scan.names, scan.declaration, candidate));
    const candidates = scan.names.byLastPart.get(field) || [];
    const first = candidates.findIndex(fits);
    const isOnly = first >= 0 && !candidates.some((candidate, i) => i > first && fits(candidate));
    return isOnly ? candidates[first] : null;
  }

  /** Whether the declaration's body uses the declaration. */
  function namesItself({ declaration, prefixes }) {
    const { fullName, body, modifiers } = declaration;
    if (!fullName || !body.includes(fullName.slice(fullName.lastIndexOf('.') + 1))) return false;
    for (const match of namesIn(body)) {
      if (body[match.index - 1] === '.') continue;
      const name = withoutGuillemets(match[0]);
      if (prefixes.rootFirst.some(prefix => prefix + name === fullName && canMean(declaration, name, prefix, modifiers))) return true;
    }
    return false;
  }

  /**
   * The declaration that a name in the build's records belongs to. A field or another part of a declaration
   * (T.mono, T.mk, f.match_1) counts as T or f.
   */
  function recordedDeclaration({ names, declaration }, recordedName) {
    const isPrivate = /^_private\.(.+?)\.0\.(.+)$/.exec(recordedName);
    const parts = (isPrivate ? isPrivate[2] : recordedName).split('.');
    for (let length = parts.length; length >= 1 && length >= parts.length - 2; length--) {
      const candidates = withName(names, parts.slice(0, length).join('.'), declaration.module)
        .filter(candidate => !candidate.external && (!isPrivate || candidate.module === withoutGuillemets(isPrivate[1])));
      const isHere = candidate => candidate.module === declaration.module;
      const found = candidates.length === 1 ? candidates[0] : candidates.find(isHere);
      if (found) return found;
    }
    return null;
  }

  /* ---------- library names, matched by spelling ---------- */

  // Words that are (also) tactics or keywords. Spelling cannot tell `rfl` the tactic from `rfl` the theorem.
  const TACTIC_WORDS = new Set((
    'rfl funext congr positivity by_cases norm_num trivial decide simp simpa simp_all simp_rw dsimp ' +
    'ring ring_nf linarith nlinarith omega exact apply intro intros cases rcases obtain rintro ' +
    'induction constructor ext symm trans subst calc show have unfold rw rwa erw gcongr field_simp ' +
    'aesop tauto contradiction exfalso absurd left right use exists refine specialize by_contra ' +
    'contrapose push_neg norm_cast push_cast exact_mod_cast measurability fun_prop continuity ' +
    'filter_upwards lift set change convert classical infer_instance assumption split split_ifs ' +
    'nth_rewrite linear_combination bound grind finiteness choose replace clear rename_i next case ' +
    'all_goals any_goals repeat first try done skip sorry admit conv').split(' '));

  /** Find the longest part of a name that the list of library names has. */
  function matchLibraryName(scan, { parts, written, offset }) {
    // short names are mostly local variables
    if (parts.length === 1 && (parts[0].length <= 2 || TACTIC_WORDS.has(parts[0]))) return;
    for (let k = parts.length; k >= 1; k--) {
      const name = parts.slice(0, k).join('.');
      const { length } = written.slice(0, k).join('.');
      if (scan.prefixes.rootFirst.some(prefix => markLibraryName(scan, prefix + name, offset, length))) return;
    }
  }

  /** If the list has this name, put it on the declaration and return true. */
  function markLibraryName({ names, declaration }, name, offset, length) {
    const found = names.findInLibrary(name);
    if (!found) return false;
    declaration.libraryNames.push({ offset, length, name, module: found.m, kind: found.k, url: found.u });
    return true;
  }

  Object.assign(Parser, { FLAGS, addFlags, canSee, addToList, findMentions, withImporters });
})();
