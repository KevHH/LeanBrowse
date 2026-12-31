/* LeanBrowse settings: the built-in defaults, and how settings files are laid over them.
 *
 * Order, lowest first, decided setting by setting:
 *   1. DEFAULTS below
 *   2. leanbrowse.config.js beside index.html       (every project opened from this copy of LeanBrowse)
 *   3. leanbrowse.json in a project's top folder    (that project only)
 *   4. choices made in Settings or the top bar      (this browser only; see js/app/settings.js)
 * A file only needs the settings it changes. A list replaces the list below it; it is not added to it.
 *
 * The same files also decide what is read from a project's folder: see reader(). Whatever they say, lakeRoot()
 * and isBuildFile() decide which files of the build are read; readingBudget() stops past the LIMITS on how much
 * is read; withRelativePlaces() takes the paths of the disk where it was built out of the compiled blueprint,
 * and withTraceHashes() keeps only the fingerprints of Lake's traces. tools/cache.py does the same in Python.
 *
 * Needs: nothing.
 */
if (typeof module === 'object' && module.exports) globalThis.window = globalThis;      // in Node
(function () {
  'use strict';

  const DEFAULTS = {
    // files inside a project folder; '' means "this project has none"
    paths: {
      content: 'blueprint/src/content.tex',        // headings, prose, macros, \inputleanmodule and \inputleannode
      web: 'blueprint/src/web.tex',                // title, author, repository link, theorem numbering, macros
      supporting: '',                              // supporting results: { "collapsed": { label: reason } }
    },
    // labels (or Lean names) of supporting details; `leanbrowse: supporting = reason` marks one in its file
    supporting: [],
    // folders with these names are never opened, at any depth, but for the parts of .lake's build (isBuildFile)
    skipFolders: ['.lake', '.git', 'node_modules', 'site', 'tmp', '.venv', '__pycache__'],
    // the documentation site that library names link to
    docs: {
      base: 'https://leanprover-community.github.io/mathlib4_docs/',
      hosted: [
        'Mathlib', 'Lean', 'Init', 'Std', 'Batteries', 'Lake', 'Aesop', 'Archive', 'ImportGraph',
        'Counterexamples', 'ProofWidgets', 'Qq', 'Plausible', 'LeanSearchClient',
      ],
    },
    // how a project looks when it opens
    view: {
      start: 'map',
      detail: 'all',
      simplifyLinks: false,
      colorBy: 'chapter',
      palette: 'classic',
      theme: 'auto',
      contentsPanel: true,
      detailsPanel: true,
    },
  };

  const CHOICES = {
    'view.start': ['map', 'focus', 'read', 'check'],
    'view.detail': ['main', 'all', 'supporting'],
    'view.colorBy': ['chapter', 'section', 'kind', 'progress'],
    'view.palette': ['classic', 'vivid', 'distinct', 'grey'],
    'view.theme': ['auto', 'light', 'dark'],
  };

  const PROJECT_FILE = 'leanbrowse.json', REPO_FILE = 'leanbrowse.config.js';    // a project's, and LeanBrowse's

  // docs.base starts every link to the library docs, and the online index is fetched from it: only an https:
  // address, as the page may fetch nothing but its own files and https: addresses (connect-src in index.html)
  const isWebAddress = text => /^https:\/\/[^\s"'<>]+$/i.test(text);

  // a file named in the settings is read and published with the project: only a file of the kind it must be
  const PATH_TYPES = { 'paths.content': '.tex', 'paths.web': '.tex', 'paths.supporting': '.json' };
  const isProjectFile = (path, type) => path.endsWith(type) && !path.includes('\\') &&
    path.split('/').every(part => part !== '' && !part.startsWith('.'));

  const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
  // whether it is a real setting, not a name that every object has, such as __proto__
  const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

  /**
   * Lay settings files over the defaults. `layers` are [file name, value], lowest first; a value is an
   * object, the text of a JSON file, or nothing when there is no such file. Returns { config, problems }: a
   * setting with a mistake is left at the value below it and described in `problems`; everything else in its
   * file still applies.
   */
  function resolve(layers) {
    const config = JSON.parse(JSON.stringify(DEFAULTS));
    const problems = [];
    for (const [file, value] of layers) {
      if (value != null) applyLayer(config, value, text => problems.push(file + ': ' + text), file === PROJECT_FILE);
    }
    if (!config.docs.base.endsWith('/')) config.docs.base += '/';
    return { config, problems };
  }

  function applyLayer(config, value, complain, isProjects) {
    let layer = value;
    if (typeof value === 'string') {
      try {
        layer = JSON.parse(value);
      } catch (e) {
        complain('not valid JSON, so the whole file is ignored (' + e.message + ')');
        return;
      }
    }
    if (!isObject(layer)) {
      complain('must hold one { … } of settings, so the whole file is ignored');
      return;
    }
    for (const [key, given] of Object.entries(layer)) {
      if (key === 'docs' && isProjects) {
        // where library names link to, and where the online index comes from: a project's file comes from anyone
        complain('“docs” can be set only in ' + REPO_FILE + ', in the LeanBrowse folder, not in a project');
      } else if (!has(DEFAULTS, key) || !isObject(DEFAULTS[key])) {
        applySetting(config, DEFAULTS, key, key, given, complain);
      } else if (!isObject(given)) {
        complain('“' + key + '” must be a { … } group of settings');
      } else {
        for (const [inner, setting] of Object.entries(given)) {
          applySetting(config[key], DEFAULTS[key], inner, key + '.' + inner, setting, complain);
        }
      }
    }
  }

  /** Set target[key] if the value is allowed. `name` is the setting's full name, such as view.theme. */
  function applySetting(target, defaults, key, name, value, complain) {
    if (!has(defaults, key)) {
      complain('“' + name + '” is not a setting');
      return;
    }
    const wanted = wantedInstead(defaults[key], name, value);
    if (wanted) complain('“' + name + '” must be ' + wanted);
    else target[key] = value;
  }

  /** What a setting must be, if this value is not that; else null. */
  function wantedInstead(standard, name, value) {
    const rightType = typeof value === typeof standard;
    if (has(CHOICES, name)) {
      return CHOICES[name].includes(value) ? null : 'one of ' + CHOICES[name].join(', ');
    }
    if (name === 'docs.base') {
      return rightType && isWebAddress(value) ? null : 'a web address starting with https://';
    }
    if (has(PATH_TYPES, name)) {
      const type = PATH_TYPES[name];
      return rightType && (value === '' || isProjectFile(value, type)) ? null
        : `a file inside the project, ending in ${type}, with no part that starts with a dot, no empty part and ` +
          `no backslash, or ''`;
    }
    if (Array.isArray(standard)) {
      const isList = Array.isArray(value) && value.every(item => typeof item === 'string');
      return isList ? null : 'a list of names in quotes';
    }
    if (rightType) return null;
    return typeof standard === 'boolean' ? 'true or false' : 'text in quotes';
  }

  /** The folder of a path, ending in '/', or ''. Not /[^/]*$/: that tries every place before the last slash. */
  const folderOf = path => path.slice(0, path.lastIndexOf('/') + 1);

  /**
   * What to read from a project folder: isSkipped(path) says whether a folder on the way to a file, or the file itself,
   * has a name that is not entered, and want(path) whether a file is used. Whatever the settings say, .git and .lake are
   * not entered, whose build is read apart, in any case: macOS and Windows take .LAKE for .lake, and macOS a k written
   * as the sign of the kelvin too, which toLowerCase() makes a k. As in tools/cache.py (ALWAYS_SKIP).
   */
  function reader(config) {
    const { content, web, supporting } = config.paths;
    const named = new Set([content, web, supporting, 'lake-manifest.json']);
    // TeX files in the folders of web.tex and content.tex, and below them, what their \input lines may name; for one
    // in the top folder, only the .tex files there
    const texFolders = [content, web].filter(Boolean).map(folderOf);
    const isTex = path => path.endsWith('.tex') &&
      texFolders.some(folder => (folder ? path.startsWith(folder) : !path.includes('/')));
    const isLake = path => /(^|\/)(lakefile\.(toml|lean)|lake-manifest\.json)$/.test(path);
    const skip = new Set(config.skipFolders);
    return {
      isSkipped: path => path.split('/').some(part => skip.has(part) || /^\.(git|lake)$/.test(part.toLowerCase())),
      want: path => path.endsWith('.lean') || named.has(path) || isTex(path) || isLake(path),
    };
  }

  /**
   * The folder where the Lean code starts, ending in '/', or '' for the top folder: that of the shallowest
   * lakefile. Module names count from there, and the build that is read is in BUILD_FOLDERS there.
   */
  function lakeRoot(paths) {
    const depth = path => path.split('/').length;
    const lakefiles = paths.filter(path => /(^|\/)lakefile\.(toml|lean)$/.test(path));
    lakefiles.sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1));
    return lakefiles.length ? folderOf(lakefiles[0]) : '';
  }

  // The only parts of the skipped .lake folder that are read, below lakeRoot: in BUILD, the .ilean files of
  // `lake build`, and A/B.trace, where Lake notes what it built the module A.B from; in COMPILED, the file for
  // each result that LeanArchitect's `lake build :blueprint` writes, A/B.artifacts/<label>.tex, and
  // A/B.tex.trace, Lake's note of the build of A.B that they were written from. Of a trace, only its
  // fingerprints are kept: see withTraceHashes().
  // A/B.tex there lists the results of A.B: see withoutLeftovers().
  const BUILD = '.lake/build/lib/lean/';
  const COMPILED = '.lake/build/blueprint/module/';
  const BUILD_FOLDERS = [BUILD, COMPILED];

  /** Whether a file is one of those parts. `root` is lakeRoot(). */
  function isBuildFile(path, root) {
    if (path.startsWith(root + BUILD)) return /\.(ilean|trace)$/.test(path);
    if (!path.startsWith(root + COMPILED)) return false;
    if (path.includes('.artifacts/')) return /\.artifacts\/.+\.tex$/.test(path);
    return /\.tex(\.trace)?$/.test(path);
  }

  // Lake's traces also hold its log: a few kB, rarely 200 kB. One over TRACE_LIMIT is read as empty, as if it were
  // missing.
  const TRACE_LIMIT = 1000000;

  /** Whether a file is a trace too large to read. `bytes`: its size. */
  const isTooLarge = (path, bytes) => path.endsWith('.trace') && bytes > TRACE_LIMIT;

  // What one project may make the page read when it opens a folder: the same as in tools/cache.py, which gives the
  // largest of the seven projects of the demo website beside each. Past a limit, the page stops, shows nothing of the
  // project, and says which limit: only a broken or hostile folder gets there. A check lowers them for a small
  // project, so they are looked up each time they are used.
  const LIMITS = {
    ENTRY_LIMIT: 200000,          // files and folders looked at, outside the skipped folders or in .lake's build
    DEPTH_LIMIT: 64,              // folders inside one another, counted from the project's top folder
    LEAN_LIMIT: 20000,            // Lean files that are read: working out what each may see takes memory
    FILE_LIMIT: 32 * 1000000,     // bytes in one file that is read
    TOTAL_LIMIT: 256 * 1000000,   // bytes in all the files that are read
  };

  /** A project past one of the LIMITS. Its message says which, and is shown as it is. */
  class TooLarge extends Error {}

  /**
   * What the page has read so far of the project in the folder `name`, counted against the LIMITS as tools/cache.py
   * counts it (its Budget). Each function throws a TooLarge past a limit:
   *   look()             one more file or folder is looked at
   *   enter(folder)      the folder 'some/folder/' of the project is about to be read
   *   check(path, size)  whether a file of `size` bytes at `path` may be read
   *   take(path, size)   it is about to be read
   */
  function readingBudget(name) {
    let entries = 0, leanFiles = 0, bytes = 0;
    const stop = (rule, limit, why) => {
      throw new TooLarge(`“${name}” was not opened: LeanBrowse ${rule} (${limit} in js/config.js), ${why}.`);
    };
    const megabytes = limit => LIMITS[limit] / 1e6 + ' MB';
    const budget = {
      look() {
        entries += 1;
        if (entries > LIMITS.ENTRY_LIMIT) {
          stop(`looks at no more than ${LIMITS.ENTRY_LIMIT.toLocaleString('en')} files and folders, outside the ` +
            'skipped folders or in the build folders of .lake', 'ENTRY_LIMIT', 'and this folder holds more. ' +
            `Folders that hold no Lean or blueprint files can be named in “skipFolders” in its ${PROJECT_FILE}`);
        }
      },
      enter(folder) {
        if (folder.split('/').length - 1 > LIMITS.DEPTH_LIMIT) {
          stop(`enters no folder more than ${LIMITS.DEPTH_LIMIT} folders deep`, 'DEPTH_LIMIT',
            `and “${folder.split('/').slice(0, 3).join('/')}/…” goes deeper`);
        }
      },
      check(path, size) {
        if (size > LIMITS.FILE_LIMIT) {
          stop(`reads no file larger than ${megabytes('FILE_LIMIT')}`, 'FILE_LIMIT', `and “${path}” is larger`);
        }
        if (bytes + size > LIMITS.TOTAL_LIMIT) {
          stop(`reads no more than ${megabytes('TOTAL_LIMIT')} from one project`, 'TOTAL_LIMIT',
            'and the files it needs here come to more');
        }
      },
      take(path, size) {
        budget.check(path, size);
        bytes += size;
        if (path.endsWith('.lean')) leanFiles += 1;
        if (leanFiles > LIMITS.LEAN_LIMIT) {
          stop(`reads no more than ${LIMITS.LEAN_LIMIT.toLocaleString('en')} Lean files from one project`, 'LEAN_LIMIT',
            `and this folder holds more. Folders that can be left out can be named in “skipFolders” in its ${PROJECT_FILE}`);
        }
      },
    };
    return budget;
  }

  const MISSING = '% missing: ';

  /**
   * The files, without those that LeanArchitect left in the compiled blueprint from an earlier run. It writes the
   * file of each result anew, but deletes none: when a label changes, a result moves to another module, or a Lean file
   * is renamed or deleted, the old file stays. So what lies there for a module without a Lean file is left out.
   * A/B.tex lists the results of A.B, as `\newleannode{label}{…`, so a file of A/B.artifacts/ that it does
   * not list is left out too. Upper and lower case count as the same only if the listed file is missing: macOS and
   * Windows write into the old file of a label that changed only in case, and keep its name. Of A/B.tex
   * itself, which holds paths of the disk it was written on, only the labels are kept whose file is missing, each as a
   * line `% missing: label`; if there is none, it goes. tools/cache.py does the same.
   */
  function withoutLeftovers(files, root) {
    const folder = root + COMPILED;
    const folded = text => text.normalize().toLowerCase();
    const sources = new Set(files.filter(({ path }) => path.startsWith(root) && path.endsWith('.lean'))
      .map(({ path }) => folded(path.slice(root.length, -'.lean'.length))));
    /** Of a file in the compiled blueprint: ['A/B', the label of its result, or null]. */
    const placeOf = path => {
      const place = path.slice(folder.length).normalize(), at = place.indexOf('.artifacts/');
      if (at < 0) return [place.replace(/\.tex(\.trace)?$/, ''), null];
      return [place.slice(0, at), place.slice(at + '.artifacts/'.length, -'.tex'.length)];
    };
    const isList = ({ path }) => path.startsWith(folder) && path.endsWith('.tex') && placeOf(path)[1] === null;
    const inFolder = files.filter(({ path }) => path.startsWith(folder)).map(({ path }) => placeOf(path));
    const filesOf = new Map();                   // 'A/B' → the labels that have a file
    for (const [module, label] of inFolder) {
      if (!filesOf.has(module)) filesOf.set(module, new Set());
      if (label !== null) filesOf.get(module).add(label);
    }
    const listed = new Map();                    // 'A/B' → the labels of its results, and in lower case those without a file
    for (const { path, text } of files.filter(isList)) {
      if (!text.includes('\\newleanmodule{')) continue;         // not as LeanArchitect writes it
      const [module] = placeOf(path);
      const labels = new Set([...text.matchAll(/(?:^|\n)\\newleannode\{(.+?)\}\{\\input\{/g)]
        .map(([, label]) => label.normalize()));
      const missing = [...labels].filter(label => !filesOf.get(module).has(label));
      const others = new Map();                  // each other file can be that of one label, in another case
      for (const label of filesOf.get(module)) {
        if (!labels.has(label)) others.set(folded(label), (others.get(folded(label)) || 0) + 1);
      }
      const lost = missing.filter(label => {
        const left = others.get(folded(label)) || 0;
        others.set(folded(label), left - 1);
        return left <= 0;
      });
      listed.set(module, { labels, missing: new Set(missing.map(folded)), lost });
    }
    const isLeftover = ({ path }) => {
      if (!path.startsWith(folder)) return false;
      const [module, label] = placeOf(path);
      if (!sources.has(folded(module))) return true;
      const list = label === null ? null : listed.get(module);
      return !!list && !list.labels.has(label) && !list.missing.has(folded(label));
    };
    return files.filter(file => !isLeftover(file)).flatMap(file => {
      if (!isList(file)) return [file];
      const { lost } = listed.get(placeOf(file.path)[0]) || { lost: [] };
      return lost.length ? [{ ...file, text: lost.map(label => MISSING + label).join('\n') }] : [];
    });
  }

  /**
   * The files, with the places in the compiled blueprint made relative to the project. LeanArchitect notes
   * where each result is, as `% at /home/me/proj/A/B.lean:12.0-15.8`: a path on the disk where it was built,
   * which says whose disk it was. As the files are collected, the path becomes the longest end of it that
   * is a Lean file of the project, or else the file's name alone, so that no copy keeps it. tools/cache.py
   * does the same.
   */
  function withRelativePlaces(files, root) {
    const leanFiles = new Set(files.map(file => file.path).filter(path => path.endsWith('.lean')));
    const relative = place => {
      const parts = place.replace(/\\/g, '/').split('/').slice(-50);
      const ends = parts.map((_, i) => parts.slice(i).join('/'));
      return ends.find(end => leanFiles.has(end)) || parts[parts.length - 1];
    };
    const withPlaces = text => text.split('\n').map(line => {
      const at = /^% at ([^\r]+):(\d+\.\d+-\d+\.\d+)(\r?)$/.exec(line);
      return at ? `% at ${relative(at[1])}:${at[2]}${at[3]}` : line;
    }).join('\n');
    return files.map(file => (file.path.startsWith(root + COMPILED) && isBuildFile(file.path, root)
      ? Object.assign({}, file, { text: withPlaces(file.text) })
      : file));
  }

  /**
   * The files, with each trace of Lake cut down to the fingerprints that the reader compares (readTrace in
   * js/parser/build.js), one to a line, and a trace that has none left out. A trace also holds paths on the disk
   * where the project was built, and the environment of the build: none of that is kept, so that no copy keeps
   * it. tools/cache.py does the same.
   *   A/B.trace in BUILD         `source <hash>`: Lake's hash of the text of A/B.lean that it compiled, from the
   *                              input named by that file's path; `depHash <hash>`: its hash of the whole build
   *   A/B.tex.trace in COMPILED  `depHash <hash>`: that of the build of A.B that the files were written from,
   *                              from the input named A.B
   */
  function withTraceHashes(files, root) {
    const kept = [];
    for (const file of files) {
      if (!file.path.endsWith('.trace') || !isBuildFile(file.path, root)) {
        kept.push(file);
        continue;
      }
      const text = traceHashes(file.text, file.path, root);
      if (text) kept.push(Object.assign({}, file, { text }));
    }
    return kept;
  }

  // An input of a trace, as Lake writes it: ["/home/me/proj/A/B.lean", "0123456789abcdef"]. The same
  // expressions as in tools/cache.py, with the same meaning there: only JSON's own spaces, and \\ followed by
  // anything.
  const TRACE_INPUT = /\[[ \t\n\r]*"((?:[^"\\]|\\[\s\S])*)"[ \t\n\r]*,[ \t\n\r]*"([0-9a-f]{16})"[ \t\n\r]*\]/g;
  // The form of a trace, which it names since Lean 4.25: one in a form unknown here counts as missing.
  const TRACE_SCHEMA = /"schemaVersion"[ \t\n\r]*:[ \t\n\r]*"([^"]*)"/, KNOWN_SCHEMA = '2025-09-10';
  const DEP_HASH = /"depHash"[ \t\n\r]*:[ \t\n\r]*"([0-9a-f]{16})"/;

  /** The fingerprints in the text of a trace at `path`, as withTraceHashes() keeps them, or ''. */
  function traceHashes(text, path, root) {
    const schema = TRACE_SCHEMA.exec(text);
    if (schema && schema[1] !== KNOWN_SCHEMA) return '';
    const isBuild = path.startsWith(root + BUILD);
    const module = isBuild
      ? path.slice((root + BUILD).length, -'.trace'.length)
      : path.slice((root + COMPILED).length, -'.tex.trace'.length);
    const isSource = key => ('/' + key.replace(/\\/g, '/')).endsWith('/' + module + '.lean');
    const isModule = key => key === module.split('/').join('.');
    let input = null;
    for (const [, written, hash] of text.matchAll(TRACE_INPUT)) {
      const key = jsonText(written);
      if (key !== null && (isBuild ? isSource(key) : isModule(key))) {
        input = hash;
        break;
      }
    }
    if (!isBuild) return input ? 'depHash ' + input + '\n' : '';
    const depHash = DEP_HASH.exec(text);
    return (input ? 'source ' + input + '\n' : '') + (depHash ? 'depHash ' + depHash[1] + '\n' : '');
  }

  /** The text that a JSON string holds, given what stands between its quotes; null if that is not JSON. */
  function jsonText(written) {
    try {
      return JSON.parse('"' + written + '"');
    } catch (e) {
      return null;
    }
  }

  /** The file on the docs site that lists every declaration, for the opt-in online index. */
  const docsIndex = config => config.docs.base + 'declarations/declaration-data.bmp';

  window.LeanBrowseConfig = {
    DEFAULTS, CHOICES, PROJECT_FILE, REPO_FILE, folderOf,
    BUILD, COMPILED, BUILD_FOLDERS, TRACE_LIMIT, isBuildFile, isTooLarge,
    withoutLeftovers, MISSING, withRelativePlaces, withTraceHashes,
    LIMITS, TooLarge, readingBudget, resolve, reader, lakeRoot, docsIndex,
  };
})();
if (typeof module === 'object' && module.exports) module.exports = window.LeanBrowseConfig;
