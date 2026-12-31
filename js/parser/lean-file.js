/* LeanBrowse reader, step 1: one Lean file.
 *
 * readLeanFile() cuts the file into commands (`theorem …`, `namespace …`, `open …`) and reads them in order.
 * Besides the hints not yet taken and the number of mutual blocks so far, two things are remembered from one
 * command to the next:
 *   the scopes   which namespaces, sections and mutual blocks are open, with what they open, declare and hint
 *   the prefix   doc comments, `@[…]`, `open … in` lines and modifiers such as `private`, which belong to the
 *                next declaration
 *
 * Needs: lean-text.js and annotations.js. The records it makes are described in js/parser.js.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const {
    nameAtStart, withoutGuillemets, lineStartsOf, lineEnd, lastStartingBy, blankComments, commentText,
    bracketSpans, closingBracket, binderTypes, bodyStart, resultType, extendedStructures, readAttributes,
    parseHints,
  } = Parser;

  // The header of a file of Lean's module system: there, a declaration is private unless it says `public`
  const IS_MODULE = /^\s*module(?![\p{L}\p{N}_'!?.])/u;
  const HEADER = /^\s*(?:module(?![\p{L}\p{N}_'!?.])\s*)?(?:prelude(?![\p{L}\p{N}_'!?.]))?/u;       // up to the imports

  /** Read a Lean file into a LeanFile. */
  function readLeanFile(path, module, source) {
    const { masked: code, comments, hints } = blankComments(source);
    const masked = code.replace(HEADER, words => words.replace(/\S/g, ' '));               // imports may follow on the line
    const brackets = bracketSpans(masked);
    const file = {
      path, module, lineStarts: lineStartsOf(source), isModule: IS_MODULE.test(code),
      imports: [], importsAll: [], importsPublic: [], moduleDoc: null, declarations: [], attributeCommands: [], notes: [], warnings: [],
    };
    const reading = {                              // handed to most functions below
      file, source, masked, comments,
      brackets, closeOf: new Map(brackets),        // of the outermost brackets
      hints, nextHint: 0,                          // the first hint that nothing has taken yet
      scopes: [FILE_SCOPE],                        // the open ones, outermost first
      mutualBlocks: 0,                             // seen so far
      prefix: null,                                // of the next declaration, see newPrefix
    };
    for (const command of splitIntoCommands(reading)) {
      if (command.doc && command.doc.kind === 'mod') {
        file.moduleDoc = file.moduleDoc || commentText(source, command.doc);
      } else {
        const rest = readPrefix(reading, command);
        if (rest < 0) continue;                    // all of it belongs to the next declaration
        readCommand(reading, rest, command.end);
      }
      reading.prefix = null;
    }
    for (const hint of hints.slice(reading.nextHint)) {
      warnAt(reading, hint.start, 'no declaration, section, namespace or mutual block follows this hint');
    }
    return file;
  }

  function warnAt({ file }, offset, text) {
    file.warnings.push({ path: file.path, line: lineOf(file, offset), text });
  }

  const lineOf = (file, offset) => 1 + lastStartingBy(offset, file.lineStarts, start => start);

  /* ---------- where commands start ---------- */

  const MODIFIER = '(?:private|protected|noncomputable|public|nonrec|unsafe|partial|scoped|local|meta)';
  const KEYWORD = '(?:theorem|lemma|def|abbrev|structure|class|instance|inductive|opaque|axiom|' +
    'irreducible_def)';
  const OTHER_COMMAND = '(?:' +
    'namespace|section|end|variable|universe|omit|include|attribute|export|example|alias|' +
    'notation|infix|infixl|infixr|prefix|postfix|macro|macro_rules|syntax|elab|initialize|mutual|' +
    'import|run_cmd|suppress_compilation|unseal|seal|add_decl_doc|library_note|assert_not_exists|' +
    'declare_syntax_cat|blueprint_comment|initialize_simps_projections|grind_pattern|elab_rules|' +
    'simproc|register_option|builtin_initialize|compile_inductive|unif_hint|add_aesop_rules|' +
    'mk_iff_of_inductive_prop)';
  const WORD_END = "(?![\\p{L}\\p{N}_'!?.])";     // `end'` and `instance₂` are names like any other
  const command = words => new RegExp('^(?:' + MODIFIER + '\\s+)*(?:' + words + ')' + WORD_END, 'u');
  const COMMAND = command(KEYWORD + '|' + OTHER_COMMAND);
  const OPENS_SCOPE = command('namespace|section|mutual');
  // these start lines inside declarations too: a field may have attributes, and a proof may say `open Foo in`
  const MAYBE_COMMAND = new RegExp(
    '^(?:@\\[|#|(?:open|set_option|deriving\\s+instance|' + MODIFIER + ')' + WORD_END + ')', 'u');

  /**
   * The commands of the file: [{ start, end, doc }], each running up to the next one. A command starts where
   * a line does, outside all brackets, with a whole command word. Attributes, a doc comment (`doc`) and a few
   * words start lines inside declarations too. They count if they are indented no deeper than the command
   * before them (at any depth at the start of the file, or after a command that opens a scope), or if they lead
   * to a command word.
   */
  function splitIntoCommands(reading) {
    const { file, source, masked, comments, brackets } = reading;
    const docAt = new Map();
    for (const comment of comments) if (comment.kind !== 'block') docAt.set(comment.start, comment);
    const commands = [];
    let next = 0;                                  // the first brackets that do not end before the line
    let margin = Infinity;                         // the indentation of the last command, unless it opens a scope
    let word = 0;                                  // what follows the attributes, doc comments and so on up to here
    for (const lineStart of file.lineStarts) {
      // a doc comment counts as text, other comments as spaces
      const inSource = lineStart + spacesAt(source, lineStart);
      const start = docAt.has(inSource) ? inSource : lineStart + spacesAt(masked, lineStart);
      const indent = start - lineStart;
      while (next < brackets.length && brackets[next][1] < start) next++;
      if (next < brackets.length && brackets[next][0] < start) continue;
      const text = masked.slice(start, start + LONGEST);
      if (!COMMAND.test(text)) {
        if (!docAt.has(start) && !MAYBE_COMMAND.test(text)) continue;
        if (indent > margin) {
          if (word <= start) word = skipPrefix(reading, start);
          if (!COMMAND.test(masked.slice(word, word + LONGEST))) continue;
        }
      }
      if (commands.length) commands[commands.length - 1].end = start;
      commands.push({ start, end: source.length, doc: docAt.get(start) });
      const first = attributesEnd(reading, start);           // of `@[expose] public section`, what follows it
      margin = OPENS_SCOPE.test(first ? masked.slice(first, first + LONGEST).trimStart() : text) ? Infinity : indent;
    }
    return commands;
  }

  const LONGEST = 80;                              // enough for a few modifiers and a command word
  const SPACES = /[ \t]*/y;
  function spacesAt(text, offset) {
    SPACES.lastIndex = offset;
    return SPACES.exec(text)[0].length;
  }

  /** The end of the doc comments, attributes, `open … in` and the like that start at `start`. */
  function skipPrefix(reading, start) {
    const { masked } = reading;
    let position = start;
    for (;;) {
      position += /^\s*/.exec(masked.slice(position))[0].length;       // a doc comment is blank here
      const end = attributesEnd(reading, position) || scopedCommandEnd(reading, position);
      if (!end) return position;
      position = end;
    }
  }

  /** Where the attributes `@[…]` that start at `start` end, or 0 if there are none. */
  function attributesEnd({ masked, closeOf }, start) {
    return masked.startsWith('@[', start) && closeOf.has(start + 1) ? closeOf.get(start + 1) + 1 : 0;
  }

  const SCOPED = /(?:open|set_option|omit|include|variable|universe)(?=\s)/y;

  /** Where `open Foo in`, `set_option … in` and the like end, if one starts at `start`; else 0. */
  function scopedCommandEnd({ masked, closeOf }, start) {
    SCOPED.lastIndex = start;
    if (!SCOPED.test(masked)) return 0;
    const end = lineEnd(masked, start);
    for (let i = start; i < end; i++) {
      if (closeOf.has(i)) i = closeOf.get(i);
      if (masked[i] === 'i' && /^\sin\s$/.test(masked.slice(i - 1, i + 3))) return i + 2;
    }
    return 0;
  }

  /* ---------- what comes before a declaration ---------- */

  const newPrefix = start => (
    { start, doc: null, docSpan: null, attributes: [], openNamespaces: [], openNames: [], modifiers: [] });

  const ONLY_MODIFIERS = new RegExp('^' + MODIFIER + '(?:\\s+' + MODIFIER + ')*$');

  /**
   * Add to reading.prefix what this command says about the next declaration: its doc comment, its attributes,
   * modifiers on a line of their own, and lines such as `open Foo in`. Returns where the rest of the command
   * starts, or -1 when nothing is left.
   */
  function readPrefix(reading, { start, end, doc }) {
    const { source, masked } = reading;
    let prefix = reading.prefix || newPrefix(start);
    let position = start;
    if (doc) {
      position = doc.end;
      const alone = !masked.slice(position, end).trim();
      // A doc comment on its own drops what came before it, except an `open … in`.
      if (alone) prefix = Object.assign(newPrefix(start), { openNamespaces: prefix.openNamespaces, openNames: prefix.openNames });
      prefix.doc = commentText(source, doc);
      prefix.docSpan = [doc.start + 3, doc.end - 2];
    }
    reading.prefix = prefix;
    const skipSpace = () => { position += /^\s*/.exec(masked.slice(position, end))[0].length; };
    for (;;) {
      skipSpace();
      if (position >= end) return -1;
      const scopedEnd = scopedCommandEnd(reading, position);
      if (scopedEnd) {                             // it stands before the doc comment and the attributes
        const open = /^open\s([^]*)\sin$/.exec(masked.slice(position, scopedEnd));
        const opened = openedBy(open ? open[1] : '');
        prefix.openNamespaces.push(...opened.namespaces);
        prefix.openNames.push(...opened.names);
        position = scopedEnd;
        skipSpace();
        prefix.start = position;
        continue;
      }
      const attributes = attributesEnd(reading, position);
      if (!attributes) break;
      prefix.attributes.push(readAttributes(source, masked, position + 2, attributes - 1));
      position = attributes;
    }
    const rest = masked.slice(position, end).trim();
    if (ONLY_MODIFIERS.test(rest)) {
      for (const modifier of rest.split(/\s+/)) prefix.modifiers.push(modifier);
      return -1;
    }
    return position;
  }

  const wordsIn = text => text.match(/(?:«[^«»]*»|[^\s«]+|«)+/g) || [];                   // «a b» is one

  /** What the text after `open` opens: { namespaces, names }. `N (a b)` is read as `N`, with N.a and N.b as names.
   *  Nothing after `open scoped`, which brings notation but no names. */
  function openedBy(text) {
    if (/^\s*scoped\s/.test(text)) return { namespaces: [], names: [] };
    const [list, some = ''] = text.replace(/\b(hiding|renaming)\b[^]*$/, '').split(/[()]/);
    const namespaces = list.split(/\s+/).filter(nameAtStart).slice(-MOST);
    return { namespaces, names: wordsIn(some).slice(-MOST).map(name => withoutGuillemets(namespaces[0] + '.' + name)) };
  }

  /* ---------- commands ---------- */

  const MODIFIERS = new RegExp('^(?:' + MODIFIER + '\\s+)+');
  // several on a line, perhaps; before « no space is needed
  const IMPORT = /(\bpublic\s+)?(?:\bmeta\s+)?\bimport(?:\s+(all(?:\s+|(?=«)))?|(?=«))((?:«[^«»]*»|[^\s«]+|«)+)/g;

  /** Read the command at `start`, whose prefix has been read. */
  function readCommand(reading, start, end) {
    const { file, scopes } = reading;
    const { namespace, openNamespaces, openNames, variables } = currentScope(reading);
    const text = reading.masked.slice(start, end).trimEnd();
    const afterModifiers = text.replace(MODIFIERS, '');
    const keyword = (/^\w+/.exec(text) || [''])[0];

    if (/^import\b/.test(afterModifiers)) {
      let isPublicBefore = reading.prefix.modifiers.includes('public');      // on a line before the first import
      for (const [, isPublic, all, name] of text.matchAll(IMPORT)) {
        const module = withoutGuillemets(name), isPassedOn = !file.isModule || isPublic || isPublicBefore;
        isPublicBefore = false;
        file.imports.push(module);
        if (all) file.importsAll.push(module);
        if (isPassedOn) file.importsPublic.push(module);
      }
    } else if (/^section\b/.test(afterModifiers)) {
      // `public section`: all in it is public, also in the scopes inside it
      const isPublic = currentScope(reading).isPublic || /\bpublic\b/.test(text.slice(0, -afterModifiers.length)) ||
        reading.prefix.modifiers.includes('public');
      scopeNames(afterModifiers).forEach(() => openScope(reading, start, { isPublic }));
    } else if (keyword === 'namespace') {
      let inner = namespace;
      for (const name of scopeNames(text)) {
        inner = inNamespace(inner, name);
        openScope(reading, start, { namespace: inner });
      }
    } else if (keyword === 'mutual') {
      reading.mutualBlocks++;
      openScope(reading, start, { mutual: reading.mutualBlocks });
    } else if (keyword === 'end') {
      scopes.length = Math.max(1, scopes.length - scopeNames(text).length);
    } else if (keyword === 'open') {
      const { namespaces, names } = openedBy(text.slice('open'.length));
      changeScope(reading, { openNamespaces: openNamespaces.concat(namespaces).slice(-MOST),
        openNames: openNames.concat(names).slice(-MOST) });
    } else if (keyword === 'variable') {
      const more = binderTypes(text.slice('variable'.length), { __proto__: null, ...variables });
      if (Object.keys(more).length < MOST) changeScope(reading, { variables: more });
    } else if (keyword === 'blueprint_comment') {
      const [comment] = docsBetween(reading, start, end);
      if (comment !== undefined) file.notes.push({ offset: start, text: comment });
    } else if (keyword === 'attribute') {
      readAttributeCommand(reading, start, text);
    } else {
      readDeclaration(reading, start, text);
    }
  }

  /**
   * `attribute [blueprint "label" (statement := …)] A.b c` tags declarations made elsewhere. LeanArchitect
   * accepts only this global form, so `local blueprint` and `scoped blueprint` tag nothing.
   */
  function readAttributeCommand(reading, start, text) {
    const { file, source, masked } = reading;
    const open = text.indexOf('[');
    const close = open < 0 ? -1 : closingBracket(text, open);
    if (close < 0) return;
    const { tag } = readAttributes(source, masked, start + open + 1, start + close);
    const targets = wordsIn(text.slice(close + 1)).filter(word => nameAtStart(word) === word);
    if (!tag || !targets.length) return;
    const { namespace, openNamespaces, openNames } = currentScope(reading);
    const end = start + text.length;
    file.attributeCommands.push({
      tag, targets: targets.map(withoutGuillemets),
      module: file.module, path: file.path,
      offset: start, line: lineOf(file, start), endLine: lineOf(file, end), code: source.slice(start, end),
      fullName: inNamespace(namespace, ''), namespace, openNamespaces, openNames,
      libraryNames: [],                            // filled in by build.js
    });
  }

  // the keyword may be followed by a second one, or by a priority, before the name comes
  const DECLARATION = new RegExp('^((?:' + MODIFIER + '\\s+)*)(' + KEYWORD + ')' + WORD_END + '\\s*' +
    '(?:(?:inductive|abbrev)\\s+|\\(\\s*priority\\s*:=[^)]*\\)\\s*)?', 'u');

  function readDeclaration(reading, start, text) {
    const match = DECLARATION.exec(text);
    if (!match) return;                            // any other command, such as `#eval` or `notation`
    const { file, source, prefix } = reading;
    const [beforeName, modifiersHere, leanKind] = match;
    const modifiers = prefix.modifiers.concat(modifiersHere.split(/\s+/).filter(Boolean));
    const written = nameAtStart(text.slice(beforeName.length)) || '';
    const parts = splitDeclaration(text, beforeName.length + written.length, leanKind);
    const end = start + text.length;
    const scope = currentScope(reading);
    const hints = takeHints(reading, end);         // before it, inside it, or on its last line
    const tagged = prefix.attributes.find(attribute => attribute.tag);
    const isPublic = !file.isModule || scope.isPublic || modifiers.includes('public');

    file.declarations.push({
      module: file.module, path: file.path,
      fullName: written ? inNamespace(scope.namespace, withoutGuillemets(written)) : null,
      leanKind, modifiers, isPrivate: modifiers.includes('private') || !isPublic, mutual: scope.mutual,
      prefixStart: lineStartBefore(source, prefix.start),
      offset: start, line: lineOf(file, start), endLine: lineOf(file, end), code: source.slice(start, end),
      doc: prefix.doc, docSpan: prefix.docSpan,
      proofDocs: parts.body ? docsBetween(reading, start + parts.bodyOffset, end) : [],
      tag: tagged ? tagged.tag : null,
      otherAttributes: prefix.attributes.flatMap(attribute => attribute.others),
      hints: Object.assign({}, scope.hints, hints.values), ownHints: hints.values, hintSpans: hints.spans,
      namespace: scope.namespace, openNamespaces: scope.openNamespaces.concat(prefix.openNamespaces),
      openNames: scope.openNames.concat(prefix.openNames),
      variables: scope.variables,
      ...parts,
      // filled in by build.js and mentions.js
      libraryNames: [], projectNames: [], taggedBy: null, tagUses: [], mentions: new Map(), mentionSpans: [],
      recursive: false,
    });
  }

  /** The start of the line, if there are only spaces between that and `offset`; else `offset`. */
  function lineStartBefore(source, offset) {
    const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
    return source.slice(lineStart, offset).trim() ? offset : lineStart;
  }

  /** Lean's name for what is called `name` there: `_root_.foo` is foo wherever it stands. */
  function inNamespace(namespace, name) {
    if (name.startsWith('_root_.')) return name.slice('_root_.'.length);
    return namespace ? namespace + '.' + name : name;
  }

  /**
   * What follows a declaration's name, from `signatureOffset` on: its signature and body, its type, and the
   * structures it extends.
   */
  function splitDeclaration(text, signatureOffset, leanKind) {
    const isType = /^(structure|class|inductive)$/.test(leanKind);       // all of it counts as its statement
    const bodyOffset = isType ? -1 : bodyStart(text, signatureOffset);
    if (bodyOffset < 0) {
      const signature = text.slice(signatureOffset);
      const parents = extendedStructures(signature);
      return { signature, signatureOffset, body: '', bodyOffset: 0, resultType: null, parents };
    }
    const signature = text.slice(signatureOffset, bodyOffset);
    const body = text.slice(bodyOffset);
    return { signature, signatureOffset, body, bodyOffset, resultType: resultType(signature), parents: [] };
  }

  /** The doc comments between `start` and `end`: among the tactics of a proof, LeanArchitect's proof text when the
   *  tag has none; after `blueprint_comment`, its text. */
  function docsBetween({ source, comments }, start, end) {
    const docs = [];
    for (let i = lastStartingBy(start, comments, comment => comment.start) + 1; i < comments.length; i++) {
      if (comments[i].end > end) break;
      if (comments[i].kind === 'doc') docs.push(commentText(source, comments[i]));
    }
    return docs;
  }

  /* ---------- scopes and hints ---------- */

  // What holds at some point of a file. `namespace`, `section` and `mutual` open a new scope, which starts
  // with all that holds around it and is gone at its `end`. Its parts are never changed but replaced, for
  // declarations keep them.
  const FILE_SCOPE = { namespace: '', openNamespaces: [], openNames: [], variables: { __proto__: null }, hints: {}, mutual: 0,
    isPublic: false };
  // Nested scopes, opened namespaces, variables: more than any real file has. Every declaration looks at all
  // of them, so without a limit an odd file could take very long.
  const MOST = 200;

  const currentScope = ({ scopes }) => scopes[scopes.length - 1];

  function openScope(reading, start, change) {
    const around = currentScope(reading);
    const { values } = takeHints(reading, start);  // hints written just before it cover everything inside
    reading.scopes.push({ ...around, hints: { ...around.hints, ...values } });
    if (reading.scopes.length < MOST) changeScope(reading, change);
  }

  function changeScope(reading, change) {
    reading.scopes.push({ ...reading.scopes.pop(), ...change });
  }

  /**
   * The parts of the name after `namespace`, `section` or `end`. Lean opens or closes a scope for each: `end
   * B` leaves A open after `namespace A.B`. Without a name there is one scope.
   */
  function scopeNames(text) {
    const name = /^\w+[^\S\n]+((?:«[^»]*»|[^\s«])+)/.exec(text);
    const parts = name && name[1].match(/«[^»]*»|[^.«]+/g);
    return parts ? parts.map(withoutGuillemets) : [''];
  }

  /** Take the hints up to the end of the line that holds `offset`: their values, and where each one is. */
  function takeHints(reading, offset) {
    const { source, hints } = reading;
    const end = lineEnd(source, offset);
    const taken = { values: {}, spans: [] };
    while (reading.nextHint < hints.length && hints[reading.nextHint].start < end) {
      const hint = hints[reading.nextHint];
      Object.assign(taken.values, parseHints(hint.text, text => warnAt(reading, hint.start, text)));
      taken.spans.push([hint.start, hint.end]);
      reading.nextHint++;
    }
    return taken;
  }

  Object.assign(Parser, { readLeanFile });
})();
