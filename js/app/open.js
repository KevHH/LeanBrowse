/* How a project gets into the page, and what happens when it is shown.
 *
 * There are three ways in. Each collects the files of a project as a “source”, and ends in showProject():
 *   openCached   a copy made by tools/cache.py, listed in data/index.js or examples/cached/index.js
 *   openFolder   a folder chosen in this browser
 *   openServed   the folder that tools/serve.py serves
 * useOnlineIndex() reads the open project a second time, with a list of library names from the internet.
 *
 * A source is { files: [{ path, text, mtime }], name, config, own, id }: name is the folder's name, config the
 * settings to read it with, own the text of its leanbrowse.json, and id becomes state.id. A folder that came through
 * Safari's file input also has lakeLeftOut: see pickFolderAsFiles().
 *
 * Needs: shared.js, settings.js, js/config.js, js/parser.js, js/graph.js, js/text.js; once the page runs, also what
 * read.js, details.js and app.js, which load after it, put on `app`.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const { state, $, busy, toast, hideToast, plural } = app;
  const Config = window.LeanBrowseConfig;
  const Parser = window.LeanBrowseParser;

  /* ---------- reading and showing ---------- */
  /** The settings to read a project with. `own`: the text of its leanbrowse.json, if it has one. */
  const settingsFor = own => Config.resolve([
    [Config.REPO_FILE, window.LEANBROWSE_CONFIG],
    [Config.PROJECT_FILE, own],
  ]).config;

  /**
   * Read a project from its source. `options`: more options for the parser. A project's files can hold
   * anything: if the reader fails on them, the page says so and stops being busy, and this returns null.
   */
  function readProject(source, options) {
    let project;
    try {
      project = Parser.parseProject(source.files, { name: source.name, config: source.config, ...options });
    } catch (e) {
      notOpened(`“${source.name}” could not be read: the reader stopped with “${e.message}”.`);
      return null;
    }
    project.meta.id = source.id;
    project.meta.folder = source.name;
    project.config = source.own;
    return project;
  }

  /** Why a project is not shown, or null when it is: LeanBrowse draws LeanArchitect blueprints only. */
  function refusal(project, name) {
    const { importsArchitect, versoFile, leanFiles } = project.stats;
    const because = why => `“${name}” was not opened: ${why}. LeanBrowse draws LeanArchitect blueprints only. ` +
      'To draw a project, add LeanArchitect to it and tag its results with @[blueprint]:';
    if (versoFile) return because(`it uses Verso Blueprint (${versoFile})`);
    if (importsArchitect === false) return because('none of its Lean files imports Architect');
    if (project.nodes.length) return null;
    return because(`no @[blueprint] tags in its ${leanFiles} ${plural(leanFiles, 'Lean file')}`);
  }

  // where a refusal sends the reader next
  const HOW_TO_PREPARE = {
    text: 'Getting started, 3. Prepare a project', href: 'docs/getting-started.md#3-prepare-a-project',
  };

  /** Say why a project did not open. What was open stays on the page, so the message stays too. `link`: a page that
   *  says what to do, as toast() takes it. */
  function notOpened(message, link) {
    busy(false);
    if (!state.project) $('#empty').hidden = false;
    toast(message, true, link);
  }

  /** Put a project on the page. `again`: it is the open one, read a second time, so the view stays as it is. */
  function showProject(project, source, again) {
    if (!again) {
      hideToast();
      $('#empty').hidden = true;
      state.editing = null;
      state.reviewing = false;
    }
    state.source = source;
    state.id = source.id;
    state.project = project;
    state.graph = window.LeanBrowseGraph.build(project);
    state.selected = null;
    state.readGroup = null;
    app.focusView.pathTo = null;
    app.useSettings(project);
    window.LBText.useMacros(project.meta.macros || {});      // the project's own LaTeX macros
    if (!again) state.view = state.config.view.start;
    app.chooseColours();
    state.searchText = state.graph.nodes.map(searchText);
    $('#project-name').innerHTML = window.LBText.texTitle(project.meta.title);     // maths, but no link
    document.title = project.meta.title + ' · LeanBrowse';
    $('#read-body').innerHTML = '';              // its cards are known by numbers of the project before
    app.renderOutline();
    app.mapView.reset();
    app.renderDetails();
    app.setView(state.view, true);
  }

  /** What searching looks at for one result, in lower case. */
  function searchText(node, i) {
    const names = [node.name, ...(node.parts || []).map(part => part.name), node.number || ''];
    if (!node.id.startsWith('_private.')) names.push(node.id);
    return {
      i,
      short: node.short.toLowerCase(),
      title: (node.title || '').toLowerCase(),
      names: names.join(' ').toLowerCase(),
      statement: node.statement.toLowerCase(),
    };
  }

  // Numbers change when a project is read again; ids do not.
  const selectedId = () => (state.selected == null ? null : state.graph.nodes[state.selected].id);
  function selectAgain(id, options) {
    const i = state.graph.idIndex.get(id);
    if (i !== undefined) app.select(i, { silent: true, ...options });
  }

  /* ---------- a cached copy ---------- */
  /** Open a cached copy. Its file is a script that puts the project's files in LEANBROWSE_DATA[id]. */
  function openCached(id) {
    if (window.LEANBROWSE_DATA && window.LEANBROWSE_DATA[id]) return showCached(id);
    const entry = (window.LEANBROWSE_INDEX || []).find(copy => copy.id === id);
    if (!entry) return;
    busy(true);
    const script = document.createElement('script');
    script.src = entry.file;
    script.onload = () => {
      busy(false);
      showCached(id);
    };
    script.onerror = () => notOpened(`Could not load ${entry.file}.`);
    document.head.appendChild(script);
  }

  /** Show a copy whose file has loaded. It is read the first time; `source` and `project` keep the result. */
  function showCached(id) {
    const copy = window.LEANBROWSE_DATA[id];
    if (!copy.files) {
      return notOpened(`The cached copy “${id}” cannot be read. ` +
        'Run tools/cache.py on that project again.');
    }
    if (!copy.project) {
      copy.source = { files: copy.files, name: copy.name, config: settingsFor(copy.own), own: copy.own, id };
      copy.project = readProject(copy.source);
      if (!copy.project) return;
    }
    const why = refusal(copy.project, copy.name);
    if (why) return notOpened(why, HOW_TO_PREPARE);
    showProject(copy.project, copy.source);
    app.readAddress();
  }

  /* ---------- a folder on this computer ---------- */
  async function openFolder() {
    let source;
    try {
      source = await pickFolderAsFiles();
    } catch (e) {
      return notOpened(e instanceof Config.TooLarge ? e.message : `The folder was not opened: ${e.message}`);
    }
    if (!source) return;
    source.files.sort((a, b) => (a.path < b.path ? -1 : 1));
    const project = readProject(source);
    if (!project) return;
    busy(false);
    const why = refusal(project, source.name);
    if (why) return notOpened(why, HOW_TO_PREPARE);
    history.replaceState(null, '', location.pathname);
    showProject(project, source);
    const { leanFiles, nodes } = project.stats;
    toast(`Read ${leanFiles} ${plural(leanFiles, 'Lean file')} from “${source.name}”: ` +
      `${nodes} ${plural(nodes, 'result')}.`);
  }

  /** Read a file of the folder, a File. `budget` counts it against Config.LIMITS. */
  async function readFile(path, file, budget) {
    const unreadable = () => new Error(`${path} could not be read.`);     // a link that leads nowhere, for example
    if (Config.isTooLarge(path, file.size)) return { path, text: '', mtime: file.lastModified };  // Config.TRACE_LIMIT
    budget.take(path, file.size);             // before reading, so that a file past the limits is not read at all
    const text = await textOf(file).catch(() => { throw unreadable(); });
    return { path, text, mtime: file.lastModified };
  }

  // The text of a file, as far as the size that was counted: Firefox reads on into a file that grew since it was
  // chosen.
  const textOf = file => file.slice(0, file.size).text();

  /** Whether a file is part of the project's own build: the only parts of .lake that are read. */
  const isBuilt = (path, root) => Config.isBuildFile(path, root);

  /** The files as they are kept: no path of the disk the project was built on, and of a trace only its hashes. */
  const collected = (files, root) => Config.withTraceHashes(Config.withRelativePlaces(files, root), root);

  // Safari, and not Chrome, Edge or Firefox, which on an iPhone or iPad are built on Safari's engine too
  const isSafari = navigator.vendor.startsWith('Apple') && !/CriOS|EdgiOS|FxiOS/.test(navigator.userAgent);

  // Said while the browser lists the files of the folder, before it hands them over, with the faster way that the
  // note under “Open a folder…” also gives (OPEN_NOTE in app.js, and index.html)
  const WAITING = 'Waiting for the browser to list the folder’s files… A built project can take ~30\u00a0s.';
  const FASTER = { text: 'Faster: tools/serve.py', href: 'docs/user-guide.md#see-your-changes', className: 'faster' };

  /** Let the reader choose a folder, and read what is needed from it. The browser hands over a list of every file in
   *  the folder, and lists them all first, Mathlib's in .lake too: meanwhile a message says what the page waits for.
   *  Safari leaves out every file and folder whose name starts with a dot, and so .lake, where Lake keeps the build:
   *  for a project that has a lakefile, lakeLeftOut then has the warning about arrows from the text say so
   *  (details.js, fromTextWarning). The input must open as the direct result of a click: nothing is awaited before. */
  async function pickFolderAsFiles() {
    const picked = await new Promise(resolve => {
      const input = $('#folder-input');
      input.value = '';
      const answer = files => {
        hideToast();                             // the message that the page waits
        resolve(files);
      };
      input.onchange = () => answer([...input.files]);
      // closed without choosing. Every browser the page runs in fires it: Chrome 113, Firefox 91 and Safari 16.4 do,
      // and the page needs Chrome 123, Firefox 121 or Safari 17.5, so nothing else is needed.
      input.oncancel = () => answer([]);
      toast(WAITING, false, FASTER, true);
      input.click();
    });
    if (!picked.length) return null;
    busy(true);
    const name = picked[0].webkitRelativePath.split('/')[0], budget = Config.readingBudget(name);
    const ownFile = picked.find(file => file.webkitRelativePath === name + '/' + Config.PROJECT_FILE);
    if (ownFile) budget.check(Config.PROJECT_FILE, ownFile.size);
    const own = ownFile ? await textOf(ownFile) : undefined, config = settingsFor(own);
    const { skip, want } = Config.reader(config), files = [];

    const pathOf = file => file.webkitRelativePath.split('/').slice(1).join('/');
    const isSkipped = path => path.split('/').some(part => skip.has(part));
    const root = Config.lakeRoot(picked.map(pathOf).filter(path => !isSkipped(path)));
    // The list holds files only, every one in the folder. Much as tools/cache.py counts what it looks at, these are
    // counted before anything is read: the files outside the skipped folders and in the build folders, and the
    // folders above them.
    const inBuild = path => Config.BUILD_FOLDERS.some(part => path.startsWith(root + part));
    const folders = new Set();
    for (const path of picked.map(pathOf)) {
      if (isSkipped(path) && !inBuild(path)) continue;
      budget.look();
      for (let folder = Config.folderOf(path); folder && !folders.has(folder);
        folder = Config.folderOf(folder.slice(0, -1))) {
        folders.add(folder);
        budget.enter(folder);
        budget.look();
      }
    }
    for (const file of picked) {
      const path = pathOf(file);
      if (isBuilt(path, root) || (!isSkipped(path) && want(path))) files.push(await readFile(path, file, budget));
    }
    const lakeLeftOut = isSafari && files.some(file => /(^|\/)lakefile\.(toml|lean)$/.test(file.path));
    return { files: collected(files, root), name, config, own, id: 'local', lakeLeftOut };
  }

  /* ---------- the folder that tools/serve.py serves ---------- */
  /** `again`: it is open already, and its files have changed. */
  async function openServed(again) {
    busy(true);
    let answer;
    try {
      const response = await fetch('api/project', {
        headers: { 'X-LeanBrowse-Token': state.server.token },
        cache: 'no-store',
      });
      answer = await response.json();
      if (!response.ok) throw new Error(answer.error || response.status);
    } catch (e) {
      return notOpened('Could not read the project from tools/serve.py: ' + e.message);
    }
    busy(false);
    const { files, name, own } = answer;
    const source = { files, name, config: settingsFor(own), own, id: 'served' };
    const project = readProject(source);
    if (!project) return;
    const why = refusal(project, name);
    if (why) return notOpened(why, HOW_TO_PREPARE);
    state.server.editable = !!answer.editable;
    const selected = again ? selectedId() : null;
    showProject(project, source, again);
    if (again) selectAgain(selected);
    else app.readAddress();                     // a link or a reload that names a view or a result
  }

  /* ---------- library names from the internet ---------- */
  /** Read the open project again, with the list of declarations in the online Mathlib docs. */
  async function useOnlineIndex() {
    if (!state.source) return;
    const selected = selectedId();
    busy(true);
    toast('Downloading the Mathlib index…');
    try {
      const { source } = state;                  // the project the index is for
      const { files, name, config } = source;
      const wanted = new Set();                  // the names this project uses: the only ones kept from the list
      Parser.parseProject(files, { name, config, extCollect: wanted });
      const response = await fetch(Config.docsIndex(config));
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const text = await response.text();
      if (state.source !== source) return;      // another project was opened during the download
      const extIndex = Parser.buildExtIndex(text, wanted);
      const changed = new Date(response.headers.get('last-modified') || Date.now());
      const extIndexInfo = { indexDate: changed.toISOString().slice(0, 10) };
      const project = readProject(source, { extIndex, extIndexInfo });
      if (!project) return;
      const copy = (window.LEANBROWSE_DATA || {})[source.id];
      if (copy) copy.project = project;          // a cached copy stays matched when it is opened again
      showProject(project, source, true);
      selectAgain(selected, { reveal: true });
      toast(`Matched ${project.lib.names.toLocaleString()} library names by name. ` +
        'They are not checked against this project’s Mathlib version.');
    } catch {
      toast('Could not download the Mathlib index. Check the internet connection and try again.');
    } finally {
      busy(false);
    }
  }

  Object.assign(app, { openCached, openFolder, openServed, useOnlineIndex });
})();
