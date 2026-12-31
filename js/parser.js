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
 *      lakefile.js    the package's name, and which libraries keep their files where neither is found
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
 * @property {boolean} isModule           it starts with `module`: what does not say `public` is private
 * @property {string[]} imports           module names
 * @property {string[]} importsAll        those of them after `import all`, whose private declarations it sees
 * @property {string[]} importsPublic     those that it passes on to the files that import it: `public import`, or
 *                                        any import of a file that does not start with `module`
 * @property {?string} moduleDoc          its first /-! … -/ comment
 * @property {Declaration[]} declarations in the order of the text
 * @property {object[]} attributeCommands `attribute [blueprint …] a b`, which tags declarations made
 *                                        elsewhere: its tag, its targets (names), and where it stands, in
 *                                        fields named as in a Declaration
 * @property {object[]} notes             `blueprint_comment /-- text -/`, prose for the blueprint: { offset,
 *                                        text }
 * @property {object[]} warnings          hints with a mistake: { path, line, text }
 * @property {string} build               step 2: 'none', 'built', or 'stale' if it is out of date
 * @property {object} unreadBuild         step 2, only if its build is in a form that build.js does not know: the
 *                                        { path, version } of its .ilean file
 * @property {?object} trace              step 2: what the trace of its build says, if that has the hash of the
 *                                        text Lake compiled: { isCurrent, whether that is its text now; depHash,
 *                                        Lake's hash of the build, or null }
 *
 * @typedef {object} Declaration          a theorem, definition, structure, … of the project, tagged or not
 *   what and where it is:
 * @property {?string} fullName           Foo.bar, as Lean calls it; null for an instance without a name
 * @property {string} leanKind            theorem, lemma, def, structure, …
 * @property {string[]} modifiers         private, noncomputable, …
 * @property {boolean} isPrivate          for Lean: it says `private`, or stands in a `module` file, outside every
 *                                        `public section`, and does not say `public`
 * @property {number} mutual              which `mutual` block of the file it is in: 1, 2, …, or 0 for none
 * @property {string} module              of its file
 * @property {string} path                of its file
 * @property {number} offset              where it starts
 * @property {number} prefixStart         start of the line where it starts, with the doc comment, `@[…]`
 *                                        and modifiers before it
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
 * @property {string[]} openNames         N.a and N.b for `open N (a b)`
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
 *                                        top folder (LeanBrowseConfig.lakeRoot), and packageName: what the
 *                                        lakefile there calls the project, or ''
 * @property {object[]} untagged          the untagged declarations that results lead to and that are not proved
 *                                        (isProved), each with a name, leanKind, file, line, code, doc, attrs,
 *                                        isPrivate, unchecked and hasSorry, as in a Result
 * @property {object[]} libs              library declarations named in the code: name n, module m, kind k and
 *                                        page u
 * @property {object[]} libraries         the libraries that the results' files import: see importedLibraries
 * @property {object} lib                 where library names come from, how many there are and how often they
 *                                        are used, and which of the files that declare results are built: see
 *                                        describeLibraryNames
 * @property {object} stats               counts, of declarations only in the files that were read (readLeanFiles),
 *                                        among them latexOnly: the statements the outline writes in LaTeX only,
 *                                        which are not drawn; compiledBlueprint: 'none', 'used',
 *                                        'partial' or 'stale', compiledStale and uncompiled, see compiled.js; and two facts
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
 * @property {boolean} isPrivate          the word `private` stands before it. In a `module` file, a declaration is
 *                                        private without it too, but there most are, so that says nothing of it
 * @property {boolean} hasSorry           it is not finished: its code has sorry, admit or sorry_using, or an
 *                                        untagged declaration it uses has; or the compiled blueprint says so
 * @property {boolean} sorryInCode        its own code has sorry, admit or sorry_using
 * @property {string[]} unfinishedBy      the untagged declarations that leave it unfinished; [] when there are
 *                                        none, as when only the compiled blueprint knows why (an instance that
 *                                        Lean finds by itself)
 * @property {string[]} assumes           the untagged axioms it uses: it rests on them
 * @property {boolean} hasAxiom           it is an axiom, or one of the declarations that share its label is
 * @property {boolean} isProved           each of its declarations is a theorem or a lemma, and it is finished
 * @property {number} usesUntagged        how many untagged declarations its own code names
 * @property {?string} supporting         why it is only a supporting detail
 * @property {string} group               the id of the group that holds it
 * @property {string} number              as in the printed blueprint: 2.14
 * @property {object} edit                where its editable text is in the files, for js/edit.js
 *   and only where they apply:
 * @property {object[]} parts             the other declarations with its label: name, leanKind, module, file, line,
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
  const steps = ['lean-text', 'annotations', 'lean-file', 'build', 'compiled', 'lakefile', 'latex',
    'mentions', 'results', 'links', 'outline'];
  for (const step of steps) require('./parser/' + step + '.js');
}

(function () {
  'use strict';
  const Config = window.LeanBrowseConfig;
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const {
    FLAGS, blankComments, readLeanFile, isReadableIlean, addBuildNames, readTrace, lakeHash, readCompiledBlueprint,
    packageName, libraryNames, librariesElsewhere, modulesElsewhere, followInputs, readTitlePage, readHeadings,
    countLatexOnly, readMacros,
    findMentions, withImporters, makeResults, linkResults, buildOutline,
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
    const tagging = [...names.scanned].filter(({ tag }) => tag).map(declaration => declaration.taggedBy || declaration);
    const compiled = readCompiledBlueprint(files, lakeRoot, builtAsIs(leanFiles), tagging);
    const results = makeResults(leanFiles, names.declarations, compiled.byLabel);             // step 5
    const { edges, cited, untagged } = linkResults(results, names, hasBuild, compiled.byLabel);         // step 6
    const name = options.name || titlePage.title || 'Lean project';
    const meta = Object.assign({}, titlePage, { name, title: titlePage.title || name, macros, lakeRoot });
    const lakefile = lakefileOf(files, lakeRoot);
    meta.packageName = lakefile ? packageName(lakefile) : '';
    const { tree, clusters } = buildOutline(leanFiles, results, headings, meta);              // step 7
    markSupporting(results, config, textOf);

    const { nodes, libs, warnings } = results;
    warnUnreadBuilds(warnings, leanFiles);
    warnPrivateLabels(warnings, leanFiles, names.declarations);
    if (lakefile) warnElsewhere(warnings, lakefile, files, leanFiles, lakeRoot);
    const isArchitect = importsArchitect(files);
    if (isArchitect) warnWithoutArchitect(warnings, leanFiles);
    meta.packages = packagesIn(textOf(lakeRoot + 'lake-manifest.json') || textOf('lake-manifest.json'));
    return {
      meta, tree, nodes, edges, untagged, libs, warnings,
      libraries: importedLibraries(leanFiles, results.resultOf, lakeRoot, lakefile, config.skipFolders),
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
        uncompiled: compiled.uncompiled,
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

  /**
   * The project's Lean files, in order. Only what a result can lead to is read: the files with a tag or a hint, those
   * with a compiled blueprint, and all that these import, directly or through others. Any other stays an empty
   * LeanFile, which only says whether it is built.
   */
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

    const compiledFolder = lakeRoot + Config.COMPILED;
    const compiled = new Set(files.filter(({ path }) => path.startsWith(compiledFolder))
      .map(({ path }) => path.slice(compiledFolder.length).split(/\.artifacts\/|\.tex\b/)[0].split('/').join('.')));
    // warnElsewhere() needs every import where a library has a folder of its own
    const readsAll = files.some(({ path, text }) => /(^|\/)lakefile\.(lean|toml)$/.test(path) && text.includes('srcDir'));
    const sourcesOf = new Map();
    for (const source of sources) Parser.addToList(sourcesOf, moduleOf(source), source);
    const wanted = new Set(sources.filter(source => readsAll || compiled.has(moduleOf(source)) ||
      /blueprint|leanbrowse:|VersoBlueprint/.test(source.text)));
    const read = new Map();
    for (const source of wanted) {                 // it grows while it is walked
      const file = readLeanFile(source.path, moduleOf(source), source.text);
      read.set(source, file);
      // another file of the same module too: in the tables by module, the last one stands for both
      for (const module of [file.module, ...file.imports]) {
        for (const further of sourcesOf.get(module) || []) wanted.add(further);
      }
    }

    return sources.map(source => {
      const isRead = read.has(source);
      const file = isRead ? read.get(source) : readLeanFile(source.path, moduleOf(source), '');
      file.trace = isRead ? readTraceOf(traceOf.get(file.module), source.text) : null;
      const build = buildOf.get(file.module);
      const ilean = build ? parseJson(build.text) : null;
      file.build = 'none';
      if (ilean && !isReadableIlean(ilean)) {
        file.unreadBuild = { path: build.path, version: ilean.version };
      } else if (ilean && !isRead) {
        file.build = 'built';
      } else if (ilean) {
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
  function builtAsIs(leanFiles) {
    const fileOf = new Map(leanFiles.map(file => [file.module, file]));
    const files = [...fileOf.values()];
    const affectedBy = isSo => withImporters(files, files.filter(isSo).map(file => file.module));
    const changed = affectedBy(({ trace }) => trace && !trace.isCurrent), untraced = affectedBy(({ trace }) => !trace);
    return module => {
      const file = fileOf.get(module);
      if (!file) return undefined;
      if (changed.has(module)) return null;
      if (untraced.has(module) || !file.trace.depHash) return undefined;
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
      // not a Lean file, nor one of the compiled blueprint. The same in tools/cache.py (blueprint_title)
      const texOf = path => (path.endsWith('.tex') && !parts.includes('.lake') ? textOf(path) : null);
      const text = texOf(parts.join('/'));
      return text === null ? texOf(parts.join('/') + '.tex') : text;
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
    const modules = new Set([...results.resultOf.keys()].map(({ module }) => module));   // also those that share a label
    const files = leanFiles.filter(file => modules.has(file.module));
    const lib = {
      source: 'none',
      modules: files.length,
      builtModules: files.filter(file => file.build !== 'none').length,
      unreadModules: files.filter(file => file.unreadBuild).length,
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
    const architect = /(?<![\p{L}\p{N}_«])import(?:\s+(?:all(?:\s+|(?=«)))?|(?=«))(?:Architect|«Architect»)(?![\p{L}\p{N}_'!?])/u;
    return files.some(({ path, text }) =>
      path.endsWith('.lean') && text.includes('Architect') &&                 // first, as it is quick
      architect.test(blankComments(text).masked));
  }

  /** A file that uses Verso Blueprint, or null. Its @[blueprint] tags look like LeanArchitect's, but are not. */
  function versoFile(leanFiles) {
    const file = leanFiles.find(({ imports }) => imports.some(module => /^VersoBlueprint(\.|$)/.test(module)));
    return file ? file.path : null;
  }

  /** One warning for the files whose build is in a form that build.js does not know: they count as not built. */
  function warnUnreadBuilds(warnings, leanFiles) {
    const unread = leanFiles.filter(file => file.unreadBuild);
    if (!unread.length) return;
    const { path, version } = unread[0].unreadBuild;
    const files = unread.length > 1 ? `this is the first of ${unread.length} build files that` : 'this build file';
    const text = `${files} LeanBrowse cannot read (.ilean version ${versionShown(version)}): the project’s Lean may be ` +
      'newer than this LeanBrowse. The names that Lean recorded there are not used';
    warnings.unshift({ path, line: 1, text });
  }

  /**
   * One warning for the results of `module` files that have no label and are private only because nothing makes them
   * public: LeanArchitect labels them _private.<Module>.0.<name>, so a \cref to their Lean name names no label.
   */
  function warnPrivateLabels(warnings, leanFiles, declarations) {
    const modules = new Set(leanFiles.filter(file => file.isModule).map(file => file.module));
    const hidden = declarations.filter(({ tag, module, isPrivate, modifiers, fullName }) => tag && isPrivate &&
      modules.has(module) && !modifiers.includes('private') && !tag.label && !tag.latexLabel && fullName);
    if (!hidden.length) return;
    const { path, line, fullName } = hidden[0];
    const more = hidden.length > 1 ? ` The same goes for ${hidden.length - 1} more.` : '';
    const text = `“${fullName}” has no label and is not public. In a file that starts with “module”, Lean then makes it ` +
      `private, and its label is “${Parser.labelOf(hidden[0])}”. Give it a label, or mark it public.${more}`;
    warnings.push({ path, line, text });
  }

  /** The lakefile that Lake reads, or undefined: it takes the first if there are both. */
  const lakefileOf = (files, lakeRoot) => ['lakefile.lean', 'lakefile.toml']
    .map(name => files.find(({ path }) => path === lakeRoot + name)).find(Boolean);

  /** The paths of the Lean files in the folder of the lakefile, counted from there. */
  const pathsFrom = (lakeRoot, leanFiles) => leanFiles.filter(({ path }) => path.startsWith(lakeRoot))
    .map(({ path }) => path.slice(lakeRoot.length));

  /** One warning for each library that keeps its files in a folder (srcDir) where Lean's names for them are not found:
   *  see lakefile.js. tools/cache.py says the same. */
  function warnElsewhere(warnings, lakefile, files, leanFiles, lakeRoot) {
    const buildFolder = lakeRoot + Config.BUILD;
    const built = files.filter(({ path }) => path.startsWith(buildFolder) && path.endsWith('.ilean'))
      .map(({ path }) => moduleAt(path.slice(buildFolder.length)));
    const named = new Set([...leanFiles.flatMap(file => file.imports), ...built]);
    for (const { name, folder, line } of librariesElsewhere(lakefile, pathsFrom(lakeRoot, leanFiles), named)) {
      const text = `the library “${name}” keeps its Lean files in “${folder}” (srcDir), which LeanBrowse does not follow: ` +
        'links between its files are missing, and its build is not used. To show them, move what is in that folder ' +
        'beside the lakefile, and take out the srcDir line';
      warnings.push({ path: lakefile.path, line, text });
    }
  }

  /**
   * The libraries that the project rests on: what the files that hold results import, and the project's files that these
   * lead to by their imports. A file holds a result if it has its code, or the `attribute` command that tags it. An
   * import is looked up from the folder of the lakefile, as Lake does, and from the folders of its libraries (srcDir).
   * Returns [{ name, isUnsure, modules: [{ name, files }] }], sorted, where a library is the first part of a module's
   * name, and `files` are the paths of the files that import the module. An import of the whole library (Mathlib) covers
   * its modules, and is then the only entry. Init is left out: Lean imports it by default.
   *
   * isUnsure: its name is also the first part of the names of the project's own modules, a library of its lakefile, or a
   * folder that is not read. So they may be files of the project, and are all listed: nothing covers them.
   */
  function importedLibraries(leanFiles, resultOf, lakeRoot, lakefile, skipFolders) {
    const filesOf = new Map(), importersOf = new Map(), paths = pathsFrom(lakeRoot, leanFiles);
    const fileAt = new Map(leanFiles.map(file => [file.path, file]));
    for (const path of paths) Parser.addToList(filesOf, moduleAt(path), fileAt.get(lakeRoot + path));
    for (const { module, path } of lakefile ? modulesElsewhere(lakefile, paths) : []) {
      Parser.addToList(filesOf, module, fileAt.get(lakeRoot + path));
    }
    const withResults = new Set([...resultOf.keys()].flatMap(({ path, taggedBy }) => [path, taggedBy && taggedBy.path]));
    const reached = new Set(leanFiles.filter(({ path }) => withResults.has(path)));
    for (const { path, imports } of reached) {     // it grows while it is walked
      for (const module of new Set(imports)) {
        if (!filesOf.has(module)) Parser.addToList(importersOf, module, path);
        else for (const file of filesOf.get(module)) reached.add(file);
      }
    }
    const libraryOf = module => module.split('.')[0];
    const own = new Set([...filesOf.keys(), ...(lakefile ? libraryNames(lakefile) : [])].map(libraryOf)
      .concat('scripts', skipFolders));
    const libraries = new Map();
    for (const module of [...importersOf.keys()].sort()) {       // Mathlib before Mathlib.Order.Basic
      const name = libraryOf(module), isUnsure = own.has(name);
      if (name === 'Init') continue;
      if (!libraries.has(name)) libraries.set(name, { name, isUnsure, modules: [] });
      const { modules } = libraries.get(name), isCovered = !isUnsure && modules.length && modules[0].name === name;
      if (!isCovered) modules.push({ name: module, files: new Set() });
      for (const path of importersOf.get(module)) modules[modules.length - 1].files.add(path);
    }
    for (const { modules } of libraries.values()) for (const module of modules) module.files = [...module.files].sort();
    return [...libraries.values()];
  }

  /** The version that an .ilean file gives for itself, as a warning shows it: a file from anyone. */
  const versionShown = version => (['string', 'number'].includes(typeof version)
    ? String(version).slice(0, 20) : 'not given');

  /** One warning for the files that have tags but do not import Architect, not even through other files. */
  function warnWithoutArchitect(warnings, leanFiles) {
    const importsIt = file => file.imports.some(module => /^Architect(\.|$)/.test(module));
    const lastOfModule = new Map(leanFiles.map(file => [file.module, file]));             // as in withImporters
    const importing = withImporters(leanFiles, [...lastOfModule.values()].filter(importsIt).map(file => file.module));
    const firstTag = ({ attributeCommands, declarations }) => [...attributeCommands, ...declarations]
      .filter(({ tag, taggedBy }) => tag && !taggedBy)
      .reduce((first, tagged) => (first && first.line < tagged.line ? first : tagged), null);
    const without = leanFiles.filter(file => firstTag(file) && !importsIt(file) && !file.imports.some(module => importing.has(module)));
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
