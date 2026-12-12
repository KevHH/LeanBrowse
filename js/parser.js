/* LeanBrowse reader: from the files of a Lean project to what the page draws.        START READING HERE
 *
 * The reader never runs Lean. It reads the source as text, and draws what LeanArchitect's @[blueprint] tags
 * mark. parseProject(), the first function below, does it in seven steps. The steps are in the files of
 * js/parser/, loaded before this one, most with its main function first:
 *
 *   1. lean-file.js   cut each .lean file into declarations, with their tags and display hints
 *                     (annotations.js reads a tag or a hint; lean-text.js finds comments, brackets and names)
 *   2. build.js       if the project has been built, put the names that Lean resolved on the declarations
 *      compiled.js    if LeanArchitect has compiled the blueprint, read what it says each result uses
 *   3. latex.js       read the blueprint's title page, its headings with the prose under them, its macros
 *   4. mentions.js    look up the names in each declaration: which other declarations does it mention?
 *   5. results.js     make a result of each tagged declaration: this is what is drawn. Is it finished?
 *   6. links.js       turn mentions into links between results; untagged declarations pass links on
 *   7. outline.js     put the results under the blueprint's headings, and number them
 *
 * Then js/graph.js takes over. The files offer their functions to one another on window.LeanBrowseParser; the
 * page itself uses parseProject, buildExtIndex and FLAGS. A project can come from anyone, so the
 * reader trusts nothing in it, and whoever shows its text must escape it.
 *
 * Needs: js/config.js, js/graph.js and js/parser/.
 */

/* ---------- The data that passes between the steps ----------
 *
 * A span is [start, end]. Positions count UTF-16 units, as JavaScript strings do: from the start of the file,
 * or of the declaration's code where it says so.
 *
 * @typedef {object} LeanFile             what step 1 makes of a .lean file
 * @property {string} path                Lib/Basic.lean
 * @property {string} module              Lib.Basic
 * @property {number[]} lineStarts        the position of each line
 * @property {string[]} imports           module names
 * @property {?string} moduleDoc          its first /-! … -/ comment
 * @property {Declaration[]} declarations in the order of the text
 * @property {object[]} attributeCommands `attribute [blueprint …] a b`, which tags declarations made
 *                                        elsewhere: its tag, its targets (names), and where it stands, in
 *                                        fields named as in a Declaration
 * @property {object[]} notes             `blueprint_comment /-- text -/`, prose for the blueprint: { offset,
 *                                        text }
 * @property {object[]} warnings          hints with a mistake: { path, line, text }
 * @property {string} build               step 2: 'none', 'built', or 'stale' if it is out of date
 * @property {?object} trace              step 2: what the trace of its build says, if that has the hash of the
 *                                        text Lake compiled: { isCurrent, whether that is its text now; depHash,
 *                                        Lake's hash of the build, or null }
 *
 * @typedef {object} Declaration          a theorem, definition, structure, … of the project, tagged or not
 *   what and where it is:
 * @property {?string} fullName           Foo.bar, as Lean calls it; null for an instance without a name
 * @property {string} leanKind            theorem, lemma, def, structure, …
 * @property {string[]} modifiers         private, noncomputable, …
 * @property {boolean} isPrivate
 * @property {number} mutual              which `mutual` block of the file it is in: 1, 2, …, or 0 for none
 * @property {string} module              of its file
 * @property {string} path                of its file
 * @property {number} offset              where it starts
 * @property {number} prefixStart         where the doc comment or `@[…]` before it starts, or it itself
 * @property {number} line                of its first line
 * @property {number} endLine             of its last line
 * @property {string} code                its source, from `offset` on
 *   what its author says about it:
 * @property {?string} doc                its docstring
 * @property {?number[]} docSpan          where that is
 * @property {string[]} proofDocs         doc comments among the tactics of its proof
 * @property {?Tag} tag                   its blueprint tag
 * @property {?object} taggedBy           step 4: the attribute command that gave it the tag, if it had none
 *                                        of its own
 * @property {string[]} otherAttributes   simp, …
 * @property {object} hints               the display hints that apply to it, see parseHints in annotations.js
 * @property {object} ownHints            those of them that are not from a section, namespace or mutual
 *                                        block around it
 * @property {number[][]} hintSpans       where its own hints are
 *   what is needed to look up the names in it:
 * @property {string} signature           its text after the name, up to the proof or value, without comments
 *                                        and strings
 * @property {number} signatureOffset     where that starts in its code
 * @property {string} body                the rest of its text, without comments and strings
 * @property {number} bodyOffset          where that starts in its code; 0 if there is no body
 * @property {string} namespace           the namespace it is in
 * @property {string[]} openNamespaces    those opened with `open`
 * @property {object} variables           from `variable` lines: each variable, with the name its type starts
 *                                        with
 * @property {?string} resultType         the name its own type starts with; null without a body
 * @property {string[]} parents           the structures it extends, if it is a structure
 *   what it uses:
 * @property {object[]} libraryNames      step 2, or step 4 with an online index: names of other packages, as
 *                                        { offset (in its code), length, name, module, kind, url }
 * @property {object[]} projectNames      step 2: names of the project that the build recorded, as { offset,
 *                                        length, name }
 * @property {Map} mentions               step 4: the declarations it mentions, each with FLAGS (see
 *                                        mentions.js)
 * @property {Array} mentionSpans         step 4, only if it has a tag: where the names stand in its code that
 *                                        those mentions come from, three items each: offset, length and the
 *                                        declaration the name means
 * @property {boolean} recursive          step 4: its body uses itself
 * @property {object[]} tagUses           step 4: what its tag's `uses` and `proofUses` fields name: { flag,
 *                                        label } or { flag, target }, with isExcluded for a `-name`
 *   and only for a library declaration that the project tags, for which step 4 makes a stand-in:
 * @property {object} external            its name n, module m, kind k and page u, and how they were found:
 *                                        'build', 'index' or 'name'
 *
 * @typedef {object} Tag                  a blueprint tag. Each field the author gives is a property, as text:
 *                                        statement, proof, title, uses, proofUses, latexEnv, …
 * @property {?string} label
 * @property {object} spans               where the text of each field is: [start, end, how], with how 'doc'
 *                                        (in /-- … -/), 'string' or 'raw'. spans.tag is the span of the whole
 *                                        tag
 */

/* ---------- What parseProject returns ----------
 *
 * The page, the graph and the tools read these fields.
 *
 * @typedef {object} Model
 * @property {Result[]} nodes             the results. Elsewhere a result is a number: its place in this list
 * @property {Edge[]} edges               the links between them
 * @property {Group} tree                 the outermost group of the outline
 * @property {object} meta                name, title, author, github, numberWithin, packages: [{ name,
 *                                        rev }] with rev worded by versionOf, macros: the blueprint's
 *                                        own, { '\\name': expansion }, for js/text.js, and lakeRoot: the
 *                                        folder of the lakefile, where Lake runs, as 'lean/', or '' for the
 *                                        top folder (LeanBrowseConfig.lakeRoot)
 * @property {object[]} libs              library declarations named in the code: name n, module m, kind k and
 *                                        page u
 * @property {object} lib                 where library names come from, how many there are and how often they
 *                                        are used, and which of the files that declare results are built: see
 *                                        describeLibraryNames
 * @property {object} stats               counts, among them latexOnly: the statements the outline writes in
 *                                        LaTeX only, which are not drawn; compiledBlueprint: 'none', 'used',
 *                                        'partial' or 'stale', and compiledStale, see compiled.js; and two facts
 *                                        that decide whether to draw the project at all: importsArchitect, and
 *                                        versoFile, a file that uses Verso Blueprint
 * @property {object[]} warnings          for the start panel: { path, line, text }
 *
 * @typedef {number[]} Edge               [a, b, flags]: result a uses result b. The flags are in mentions.js
 *
 * @typedef {object} Result
 * @property {string} id                  its label; without one, its Lean name, or _private.Lib.Basic.0.foo for
 *                                        a private declaration, and Lib.Basic.instance@L12 for an instance
 *                                        without a name
 * @property {string} name                Foo.bar
 * @property {string} short               bar
 * @property {string} kind                theorem, definition, …; 'external' for a library declaration
 * @property {string} leanKind            the keyword in the code
 * @property {?string} title              from the tag
 * @property {string} statement           from the tag, LaTeX, or ''
 * @property {string} proof               from the tag, else, if it has a proof part, the doc comments in its proof;
 *                                        LaTeX, or ''
 * @property {string} doc                 the docstring, or ''
 * @property {string[]} attrs             other attributes
 * @property {string} module
 * @property {string} file                its path
 * @property {number} line
 * @property {number} endLine
 * @property {string} code
 * @property {number[]} x                 the library names in the code, three numbers each: offset, length,
 *                                        place in `libs`
 * @property {number[]} resultNames       the names of results in the code, as the reader resolved them, three
 *                                        numbers each: offset, length, the result
 * @property {boolean} isPrivate
 * @property {boolean} hasSorry           it is not finished: its code has sorry, admit or sorry_using, or an
 *                                        untagged declaration it uses has; or the compiled blueprint says so
 * @property {boolean} sorryInCode        its own code has sorry, admit or sorry_using
 * @property {string[]} unfinishedBy      the untagged declarations that leave it unfinished; [] when there are
 *                                        none, as when only the compiled blueprint knows why (an instance that
 *                                        Lean finds by itself)
 * @property {string[]} assumes           the untagged axioms it uses: it rests on them
 * @property {?string} supporting         why it is only a supporting detail
 * @property {string} group               the id of the group that holds it
 * @property {string} number              as in the printed blueprint: 2.14
 * @property {object} edit                where its editable text is in the files, for js/edit.js
 *   and only where they apply:
 * @property {object[]} parts             the other declarations with its label: name, module, file, line,
 *                                        code, …
 * @property {string} mutual              the same text for all results of one mutual block
 * @property {boolean} recursive          its code uses itself
 * @property {string} unchecked           'partial' or 'unsafe'
 * @property {object} external            as in a Declaration
 * @property {string} size                from a hint: small, large or huge
 * @property {boolean} main               from a hint: whether it is a main result
 *
 * @typedef {object} Group                a box on the map, and an entry of the outline
 * @property {string} id                  g0, g1, …
 * @property {string} title
 * @property {string} kind                root, chapter, section, subsection, subsubsection, module or cluster
 * @property {?string} number             of its heading
 * @property {?string} label              of its heading
 * @property {string} module              only if it holds the results of one module
 * @property {number[]} nodes             the results right in it
 * @property {Group[]} children           the groups right in it
 * @property {object[]} body              what to show, in reading order. Each part has a type: 'prose' and
 *                                        'heading' have LaTeX (tex), 'group' names a child (group), and
 *                                        'nodes' lists results (list; without it, all in `nodes` and in its
 *                                        clusters: graph.js, direct()). A cluster is a child that the body does
 *                                        not name
 */

/* In Node, require('./js/parser.js') gives the reader. This loads the reader's own files, which index.html loads
 * before this one: js/config.js, js/graph.js and js/parser/*. */
if (typeof module === 'object' && module.exports) {
  require('./config.js');
  require('./graph.js');
  const steps = ['lean-text', 'annotations', 'lean-file', 'build', 'compiled', 'latex',
    'mentions', 'results', 'links', 'outline'];
  for (const step of steps) require('./parser/' + step + '.js');
}

(function () {
  'use strict';
  const Config = window.LeanBrowseConfig;
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const {
    FLAGS, blankComments, readLeanFile, addBuildNames, readTrace, lakeHash, readCompiledBlueprint, followInputs,
    readTitlePage, readHeadings, countLatexOnly, readMacros, findMentions, makeResults, linkResults, buildOutline,
  } = Parser;

  /**
   * Read a project into a Model. `inputFiles` are [{ path, text, mtime }], with paths from the project's
   * folder. Options:
   *   name          the project's name, for a blueprint without a title
   *   config        settings: the `config` that LeanBrowseConfig.resolve returns
   *   extCollect    a Set to fill with every spelling a library name could have, to filter an online index with
   *   extIndex      the filtered index (see buildExtIndex), used if there is no build
   *   extIndexInfo  about that index: added to Model.lib when the index is used
   *   debug         list the citations that the code does not confirm, in stats.citedMissed
   */
  function parseProject(inputFiles, options = {}) {
    const config = options.config || Config.DEFAULTS;
    const files = inputFiles.map(({ path, text, mtime }) => (
      { path: path.replace(/\\/g, '/').replace(/^\.\//, ''), text, mtime }));
    const textOf = path => (files.find(file => file.path === path) || { text: null }).text;
    const lakeRoot = Config.lakeRoot(files.map(file => file.path));      // the folder module names start from

    const leanFiles = readLeanFiles(files, lakeRoot, config.skipFolders);                     // steps 1 and 2
    const hasBuild = leanFiles.some(file => file.build !== 'none');
    const { titlePage, headings, latexOnly, macros } = readBlueprint(textOf, config.paths);   // step 3
    const names = findMentions(leanFiles, libraryLookup(options, hasBuild));                  // step 4
    // step 2 too, once step 4 knows which modules each imports
    const compiled = readCompiledBlueprint(files, lakeRoot, builtAsIs(leanFiles, names.imports));
    const results = makeResults(leanFiles, names.declarations, compiled.byLabel);             // step 5
    const { edges, cited } = linkResults(results, names, hasBuild, compiled.byLabel);         // step 6
    const name = options.name || titlePage.title || 'Lean project';
    const meta = Object.assign({}, titlePage, { name, title: titlePage.title || name, macros, lakeRoot });
    const { tree, clusters } = buildOutline(leanFiles, results, headings, meta);              // step 7
    markSupporting(results, config, textOf);

    const { nodes, libs, warnings } = results;
    const isArchitect = importsArchitect(files);
    if (isArchitect) warnWithoutArchitect(warnings, leanFiles, names.imports);
    meta.packages = packagesIn(textOf(lakeRoot + 'lake-manifest.json') || textOf('lake-manifest.json'));
    return {
      meta, tree, nodes, edges, libs, warnings,
      lib: describeLibraryNames(leanFiles, results, hasBuild, options),
      stats: {
        leanFiles: leanFiles.length,
        declarations: names.declarations.length,
        unannotated: names.declarations.filter(declaration => !declaration.tag).length,
        nodes: nodes.length,
        edges: edges.length,
        guessedEdges: edges.filter(edge => edge[2] & FLAGS.GUESS).length,
        citedTotal: cited.total,
        citedRecovered: cited.recovered,
        citedMissed: options.debug ? cited.missed : undefined,
        latexOnly,
        compiledBlueprint: compiled.state,
        compiledStale: compiled.stale,
        mode: headings ? 'leanarchitect' : 'annotated',
        clusters,
        importsArchitect: isArchitect,
        versoFile: versoFile(leanFiles),
      },
    };
  }

  /* ---------- steps 1 and 2: the Lean files ---------- */

  /** Lib/Basic.lean → Lib.Basic; also for Lib/Basic.ilean and Lib/Basic.trace */
  const moduleAt = path => path.replace(/\.(i?lean|trace)$/, '').split('/').join('.');

  function readLeanFiles(files, lakeRoot, skipFolders) {
    const isSkipped = path => path.startsWith('scripts/') ||
      path.split('/').slice(0, -1).some(folder => skipFolders.includes(folder));
    const sources = files.filter(({ path }) => path.endsWith('.lean') && !isSkipped(path));
    const moduleOf = ({ path }) => moduleAt(path.startsWith(lakeRoot) ? path.slice(lakeRoot.length) : path);
    const modules = new Set(sources.map(moduleOf));

    const buildFolder = lakeRoot + Config.BUILD;
    const inBuild = extension => files
      .filter(({ path }) => path.startsWith(buildFolder) && path.endsWith(extension))
      .map(file => [moduleAt(file.path.slice(buildFolder.length)), file]);
    const buildOf = new Map(inBuild('.ilean'));
    const traceOf = new Map(inBuild('.trace'));

    return sources.map(source => {
      const file = readLeanFile(source.path, moduleOf(source), source.text);
      file.trace = readTraceOf(traceOf.get(file.module), source.text);
      const build = buildOf.get(file.module);
      const ilean = build ? parseJson(build.text) : null;
      file.build = 'none';
      if (ilean && ilean.references) {
        const sourceIsNewer = !!(build.mtime && source.mtime && build.mtime < source.mtime);
        const isCurrent = file.trace ? file.trace.isCurrent : null;
        const isStale = addBuildNames(file, source.text, ilean, module => modules.has(module), isCurrent,
          sourceIsNewer);
        file.build = isStale ? 'stale' : 'built';
      }
      return file;
    });
  }

  /** LeanFile.trace: what the trace of a file's build says about its text `text`; null without its hash. */
  function readTraceOf(traceFile, text) {
    const trace = traceFile ? readTrace(traceFile.text) : {};
    if (!trace.source) return null;
    return { isCurrent: lakeHash(text) === trace.source, depHash: trace.depHash || null };
  }

  /**
   * For the compiled blueprint: a function that gives, for a module, the depHash of its build when Lake's traces
   * show that it, and each module of the project that it imports, was built from its text as it is now; null when
   * one of them has changed since; undefined when the traces cannot tell (one of them has no trace, its trace
   * has no depHash, or it has no Lean file), so that the files' dates must decide.
   */
  function builtAsIs(leanFiles, importsOf) {
    const fileOf = new Map(leanFiles.map(file => [file.module, file]));
    return module => {
      const file = fileOf.get(module);
      if (!file) return undefined;
      const traces = [file, ...[...importsOf.get(module)].map(imported => fileOf.get(imported))]
        .map(({ trace }) => trace);
      if (traces.some(trace => trace && !trace.isCurrent)) return null;
      if (traces.some(trace => !trace) || !file.trace.depHash) return undefined;
      return file.trace.depHash;
    };
  }

  /** The content of a JSON file, or null if it cannot be read: the reader can do without these files. */
  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  }

  /* ---------- step 3: the blueprint ---------- */

  /**
   * `textOf(path)` gives a file's text, or null. Returns { titlePage, headings, latexOnly, macros }, where
   * `headings` is null when there is no blueprint.
   */
  function readBlueprint(textOf, paths) {
    const web = textOf(paths.web);
    const content = textOf(paths.content);
    // \input names are relative to the folder LaTeX runs in, the one that holds web.tex
    const folder = Config.folderOf(web === null ? paths.content : paths.web);
    const find = name => {
      const parts = [];
      for (const part of (folder + name).split('/')) {
        if (part === '..') parts.pop();
        else if (part && part !== '.') parts.push(part);
      }
      const text = textOf(parts.join('/'));
      return text === null ? textOf(parts.join('/') + '.tex') : text;
    };
    const webTex = followInputs(web || '', find);
    const tex = followInputs(content || '', find) || documentIn(webTex);
    return {
      titlePage: readTitlePage(webTex),
      headings: tex ? readHeadings(tex) : null,
      latexOnly: countLatexOnly(tex, webTex),
      macros: readMacros(webTex + '\n' + tex),    // web.tex usually inputs the outline, but need not
    };
  }

  /** The outline of a project without content.tex: web.tex between \begin{document} and \end{document}. */
  function documentIn(webTex) {
    const begin = /\\begin\{document\}/.exec(webTex);
    if (!begin) return '';
    const end = webTex.indexOf('\\end{document}');
    const text = webTex.slice(begin.index + begin[0].length, end > begin.index ? end : webTex.length);
    return /\\(?:chapter|section|inputleanmodule|inputleannode)\b/.test(text) ? text : '';
  }

  /* ---------- around the other steps ---------- */

  /** How findMentions looks up library names by their spelling, if at all. */
  function libraryLookup({ extCollect, extIndex }, hasBuild) {
    if (extCollect) {
      return name => {
        extCollect.add(name);
        return null;
      };
    }
    return extIndex && !hasBuild ? name => extIndex.get(name) || null : null;
  }

  /** Mark the supporting details that the settings list, and those in the file that the settings name. */
  function markSupporting({ nodes, byLabel }, config, textOf) {
    for (const label of config.supporting) {
      const node = nodes[byLabel.get(label)];
      if (node && !node.supporting) node.supporting = 'Listed as supporting in the project’s settings.';
    }
    const list = parseJson(textOf(config.paths.supporting));             // { "collapsed": { label: reason } }
    for (const [label, reason] of Object.entries((list && list.collapsed) || {})) {
      const node = nodes[byLabel.get(label)];
      if (node && typeof reason === 'string' && reason) node.supporting = reason;      // a file from anyone
    }
  }

  /** The packages the project depends on, from its lake-manifest.json; undefined if that cannot be read. */
  function packagesIn(manifest) {
    try {
      const packages = JSON.parse(manifest).packages || [];
      const text = value => (typeof value === 'string' ? value : '');               // a file from anyone
      return packages.filter(pack => pack && typeof pack.name === 'string')
        .map(({ name, inputRev, rev }) => ({ name, rev: versionOf(text(inputRev), text(rev)) }));
    } catch (e) {
      return undefined;                            // it is only used for a hint
    }
  }

  /**
   * A package's version as a person reads it, from what the lakefile asked for (inputRev) and the commit Lake
   * chose (rev). The manifest does not say whether a name is a branch or a tag, so:
   *   7 to 40 hexadecimal digits are a commit:          its first 7, such as e8a0dfd
   *   a name that starts with a digit, or v and a digit,
   *   is a version tag, which names one commit:          as it is, such as v4.35.0 or v4.36.0-rc2
   *   any other name is a branch, which moves:           with the commit, such as master at 527b85a, or
   *                                                      alone if there is no commit
   *   nothing asked for:                                 the commit's first 7
   * A tag of another shape is shown with its commit too, which is still true.
   */
  function versionOf(inputRev, rev) {
    const commit = (rev || '').slice(0, 7);
    if (!inputRev) return commit;
    if (/^[0-9a-f]{7,40}$/.test(inputRev)) return inputRev.slice(0, 7);
    if (/^v?\d/.test(inputRev) || !commit) return inputRev;
    return `${inputRev} at ${commit}`;
  }

  /** Model.lib: where library names come from, and how many of the files that declare results are built. */
  function describeLibraryNames(leanFiles, results, hasBuild, { extIndex, extIndexInfo }) {
    const modules = new Set(results.nodes.map(node => node.module));
    const files = leanFiles.filter(file => modules.has(file.module));
    const lib = {
      source: 'none',
      modules: files.length,
      builtModules: files.filter(file => file.build !== 'none').length,
      staleModules: files.filter(file => file.build === 'stale').map(file => file.module),
      names: results.libs.length,
      uses: results.libraryUses,
    };
    if (hasBuild) lib.source = 'build';
    else if (extIndex) Object.assign(lib, { source: 'index' }, extIndexInfo);
    return lib;
  }

  /**
   * Whether a Lean file imports Architect, which defines @[blueprint]: if none does, this is no LeanArchitect
   * project. An import in a comment or a string does not count. tools/cache.py has the same test (why_refused).
   */
  function importsArchitect(files) {
    const architect = /(?<![\p{L}\p{N}_])import\s+(?:all\s+)?Architect(?![\p{L}\p{N}_])/u;
    return files.some(({ path, text }) =>
      path.endsWith('.lean') && architect.test(text) && architect.test(blankComments(text).masked));
  }

  /** A file that uses Verso Blueprint, or null. Its @[blueprint] tags look like LeanArchitect's, but are not. */
  function versoFile(leanFiles) {
    const file = leanFiles.find(({ imports }) => imports.some(module => /^VersoBlueprint(\.|$)/.test(module)));
    return file ? file.path : null;
  }

  /** One warning for the files that have tags but do not import Architect, not even through other files. */
  function warnWithoutArchitect(warnings, leanFiles, importsOf) {
    const importing = new Set(leanFiles
      .filter(file => file.imports.some(module => /^Architect(\.|$)/.test(module)))
      .map(file => file.module));
    const canSeeIt = ({ module }) => importing.has(module) ||
      [...importsOf.get(module)].some(imported => importing.has(imported));
    const firstTag = ({ attributeCommands, declarations }) => [...attributeCommands, ...declarations]
      .filter(({ tag, taggedBy }) => tag && !taggedBy)
      .reduce((first, tagged) => (first && first.line < tagged.line ? first : tagged), null);
    const without = leanFiles.filter(file => firstTag(file) && !canSeeIt(file));
    if (!without.length) return;
    const { path, line } = firstTag(without[0]);
    const which = without.length > 1 ? `this is the first of ${without.length} files that have` : 'this file has';
    const text = which + ' @[blueprint] tags without importing Architect. Lean rejects such a file, ' +
      'unless another package provides Architect';
    warnings.unshift({ path, line, text });
  }

  Object.assign(Parser, { parseProject });
})();
if (typeof module === 'object' && module.exports) module.exports = window.LeanBrowseParser;
