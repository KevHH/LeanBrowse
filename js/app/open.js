/* How a project gets into the page, and what happens when it is shown.
 *
 * There are three ways in. Each collects the files of a project as a “source”, and ends in showProject(), unless
 * another project was chosen meanwhile (newOpening):
 *   openCached   a copy made by tools/cache.py, listed in data/index.js or examples/cached/index.js
 *   openFolder   a folder chosen in this browser; openAgain() opens it another time, from the page's memory or from the
 *                copy that the browser keeps (kept.js)
 *   openServed   a folder that tools/serve.py serves; followChanges() reads it again when its files change
 * useOnlineIndex() reads the open project a second time, with a list of library names from the internet.
 *
 * A source is { files: [{ path, text, mtime }], name, config, own, id }: name is the folder's name, config the
 * settings to read it with, own the text of its leanbrowse.json, and id becomes state.id. A folder that came through
 * the file input also has lakeLeftOut, which is true only in Safari: see pickFolderAsFiles(). One that tools/serve.py
 * serves has a stamp, by which the page knows that its files have changed. A folder opened in this browser has at, the
 * time when it was read. online: that list, if it is used.
 *
 * Needs: shared.js, settings.js, kept.js, js/config.js, js/parser.js, js/graph.js, js/text.js; once the page runs, also
 * what read.js, details.js, edit-form.js, place.js and app.js, which load after it, put on `app`.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const { state, $, busy, loading, toast, hideToast, plural } = app;
  const Config = window.LeanBrowseConfig;
  const Parser = window.LeanBrowseParser;

  /* ---------- reading and showing ---------- */
  /** The settings to read a project with. `own`: the text of its leanbrowse.json, if it has one. */
  const settingsFor = own => Config.resolve([
    [Config.REPO_FILE, window.LEANBROWSE_CONFIG],
    [Config.PROJECT_FILE, own],
  ]).config;

  /** What the reader makes of a source. With the online list, the project is read twice: the first time for the names
   *  it uses, the only ones kept from the list. */
  function parsed({ files, name, config, online }) {
    if (!online) return Parser.parseProject(files, { name, config });
    const wanted = new Set();
    Parser.parseProject(files, { name, config, extCollect: wanted });
    const extIndex = Parser.buildExtIndex(online.text, wanted), extIndexInfo = { indexDate: online.date };
    return Parser.parseProject(files, { name, config, extIndex, extIndexInfo });
  }

  function withSource(project, source) {
    project.meta.id = source.id;
    project.meta.folder = source.name;
    project.config = source.own;
    return project;
  }

  /** Read a project from its source. A project's files can hold anything: if the reader fails on them, the page says
   *  so and stops being busy, and this returns null. */
  function readProject(source) {
    try {
      return withSource(parsed(source), source);
    } catch (e) {
      notOpened(`“${source.name}” could not be read: the reader stopped with “${e.message}”.`);
      return null;
    }
  }

  /** Say what readProject() is about to do: it can take seconds, in which the page can draw nothing. */
  function sayReading(files) {
    const count = files.filter(file => file.path.endsWith('.lean')).length;
    const isDrawn = loading(
      `Finding the results and links in ${count.toLocaleString('en')} ${plural(count, 'Lean file')}…`);
    $('#loading button').hidden = true;      // “Cancel” cannot be answered meanwhile
    return isDrawn;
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

  /* Of several projects chosen one after another, the last one opens, whichever is there first. */
  let latest = 0, pending = null;                // the number of the last opening, and of the one under way
  // When the page starts with the address of a folder whose copy has gone: what it opens in its place, and what it says
  // once that is shown, as toast() takes it
  let instead = null, unsaid = null;

  /** A project was chosen: `what` the page does first, for loading(). Returns whether it is still the last one. */
  function newOpening(what) {
    const number = pending = ++latest;
    busy(true);
    instead = null;
    loading(what);
    return () => pending === number;
  }

  function endOpening() {
    if (!pending) return;
    pending = null;
    loading(null);
  }

  /** The reader went back to the project that is open: another one that was chosen is not wanted any more. */
  function stopOpening() {
    if (!pending) return;
    endOpening();
    busy(false);
  }

  /** “Cancel”, or Esc, while a project opens or the browser lists a folder: what was open stays, with its address. */
  function cancelOpening() {
    latest += 1;                                 // a folder that the browser still lists is not wanted any more
    stopOpening();
    loading(null);
    if (!state.project) $('#empty').hidden = false;
    else if (app.projectInAddress() !== state.id) app.startAddress(state.id);
  }

  /** Say why a project did not open. What was open stays on the page, so the message stays too. `link`: a page that
   *  says what to do, as toast() takes it. */
  function notOpened(message, link) {
    const openOther = instead;
    busy(false);
    endOpening();
    toast(message, true, link);
    unsaid = openOther && [message, true, link];
    if (openOther) return openOther();
    if (!state.project) $('#empty').hidden = false;
    return undefined;
  }

  /** Put a project on the page. `again`: it is the open one, read a second time, so the view stays as it is. */
  function showProject(project, source, again) {
    const place = again ? app.readersPlace() : null, chosen = place && state.graph.nodes[state.selected];
    if (state.project) app.rememberTexts();
    state.editError = '';                        // it was about the files as they were
    if (!state.source || state.source.files !== source.files) state.applyError = '';
    if (!again) {
      app.closeSearch();                         // its list has the numbers of the project before
      endOpening();
      hideToast();
      if (unsaid) toast(...unsaid);
      unsaid = null;
      $('#empty').hidden = true;
      if (state.project) editsIn.set(state.id, editsNow());
      Object.assign(state, editsIn.get(source.id) ||
        { staged: new Map(), editing: null, typed: {}, isTypedOvertaken: false });
      editsIn.delete(source.id);
      state.reviewing = false;
    }
    state.source = source;
    state.id = source.id;
    state.project = project;
    state.graph = window.LeanBrowseGraph.build(project);
    app.markOvertaken();
    state.selected = null;
    state.readGroup = null;
    if (chosen) state.selected = state.graph.idIndex.get((app.resultOf(chosen.edit.key) || chosen).id) ?? null;
    app.focusView.pathTo = null;
    app.useSettings(project);
    if (place) state.level = Math.max(place.level, state.selected == null ? 0 : state.graph.tier[state.selected]);
    window.LBText.useMacros(project.meta.macros || {});      // the project's own LaTeX macros
    if (!again) state.view = state.config.view.start;
    app.chooseColours();
    state.searchText = state.graph.nodes.map(searchText);
    $('#project-name').innerHTML = window.LBText.texTitle(project.meta.title);     // maths, but no link
    document.title = project.meta.title.split('\\\\').map(line => line.trim()).join(' ') + ' · LeanBrowse';
    // the cards there are known by numbers of the project before
    for (const id of ['#read-body', '#check-body']) $(id).innerHTML = '';
    app.renderOutline();
    app.mapView.reset();
    app.renderDetails();
    if (place) app.returnTo(place);
    else app.setView(state.view, true);
  }

  const editsIn = new Map();                     // a project's id → its edits, while another is open
  const editsNow = () => {
    const { staged, editing, typed, isTypedOvertaken } = state;
    return { staged, editing, typed, isTypedOvertaken };
  };

  /** What searching looks at for one result, in lower case. */
  function searchText(node, i) {
    const names = [node.name, ...(node.parts || []).map(part => part.name), node.number || ''];
    if (!node.id.startsWith('_private.')) names.push(node.id);
    return {
      i,
      short: node.short.toLowerCase(),
      title: (node.title || '').toLowerCase(),
      names: names.join(' ').toLowerCase(),
      statement: (node.statement || node.doc).toLowerCase(),        // what the page shows as the statement
    };
  }

  /** Open a project of the menu or the address, by its id. */
  function openProject(id) {
    if (app.isFolder(id)) openAgain(id);
    else if (state.server.projects.some(project => project.id === id)) openServed(id);
    else openCached(id);
  }

  /* ---------- a cached copy ---------- */
  /** What the script of a copy put there, or undefined: `id` may come from the address, and an object has properties of
   *  its own that no script put there, such as constructor. */
  const loadedCopy = id => (Object.hasOwn(window.LEANBROWSE_DATA || {}, id) ? window.LEANBROWSE_DATA[id] : undefined);

  /** Open a cached copy. Its file is a script that puts the project's files in LEANBROWSE_DATA[id]. */
  function openCached(id) {
    if (loadedCopy(id)) return showCached(id, newOpening());
    const entry = (window.LEANBROWSE_INDEX || []).find(copy => copy.id === id);
    if (!entry) return;
    const isNewest = newOpening('Loading the cached copy…');
    const script = document.createElement('script');
    script.src = entry.file;
    script.onload = () => showCached(id, isNewest);
    script.onerror = () => { if (isNewest()) notOpened(`Could not load ${entry.file}.`); };
    document.head.appendChild(script);
  }

  /** Show a copy whose file has loaded. It is read the first time; `source` and `project` keep the result. */
  async function showCached(id, isNewest) {
    if (!isNewest()) return;
    const copy = loadedCopy(id);
    if (!copy || !copy.files) {
      return notOpened(`The cached copy “${id}” cannot be read. ` +
        'Run tools/cache.py on that project again.');
    }
    if (!copy.project) {
      copy.source = { files: copy.files, name: copy.name, config: settingsFor(copy.own), own: copy.own, id };
      await sayReading(copy.files);
      if (!isNewest()) return;
      copy.project = readProject(copy.source);
      if (!copy.project) return;
    }
    busy(false);
    const why = refusal(copy.project, copy.name);
    if (why) return notOpened(why, HOW_TO_PREPARE);
    showProject(copy.project, copy.source);
    app.readAddress();
  }

  /* ---------- a folder on this computer ---------- */
  // The folders opened since the page was loaded: the id of each → { project, source }. After a reload, there are only
  // the copies that the browser keeps.
  const folders = new Map();

  /** The id of a folder, by which its copy is kept and its address leads to it. The browser gives no path, only the
   *  folder's name, and many are called lean. So two folders count as the same if that name and the name of the Lake
   *  package agree, or the title if there is no package. The address holds only a fingerprint of the two. */
  const folderId = (name, { packageName, title }) =>
    'local.' + Parser.lakeHash(JSON.stringify([name, packageName || title]));

  /** Read a folder, as it was just chosen or as it was kept. Returns whether it can be shown. */
  async function readFolder(source, isNewest) {
    await sayReading(source.files);
    if (!isNewest()) return false;
    const project = readProject(source);
    if (!project) return false;
    busy(false);
    const why = refusal(project, source.name);
    if (why) {
      notOpened(why, HOW_TO_PREPARE);
      return false;
    }
    source.id = project.meta.id = source.id || folderId(source.name, project.meta);
    folders.set(source.id, { project, source });
    app.fillProjectMenu();
    return true;
  }

  /** Open a folder of the menu or the address again: as it is in memory, unless another tab has kept a later copy.
   *  `openOther`: at the start of the page, what to open if there is no copy. */
  async function openAgain(id, openOther) {
    if (app.isSite) return undefined;            // it opens no folder
    const inMemory = folders.get(id), kept = app.kept.find(copy => copy.id === id);
    if (inMemory && !(kept && kept.at > inMemory.source.at)) {
      latest += 1;                               // a folder that the browser still lists is not wanted any more
      stopOpening();
      loading(null);
      showProject(inMemory.project, inMemory.source);
      return app.readAddress();
    }
    const isNewest = newOpening('Reading the copy of the folder…');
    instead = openOther;
    let copy;
    try {
      copy = await app.readCopy(id);
    } catch (e) {
      if (!isNewest()) return undefined;
      return notOpened(e instanceof Config.TooLarge ? e.message
        : 'The copy of that folder could not be read from this browser’s storage. ' +
          'Choose “Open a folder…” again.');
    }
    if (!isNewest()) return undefined;
    if (!copy) {
      app.listKept();                            // it was removed in another tab, perhaps
      return notOpened('This browser has no copy of that folder now. Choose “Open a folder…” again.');
    }
    const source = { ...copy, config: settingsFor(copy.own) };
    if (!await readFolder(source, isNewest)) return undefined;
    showProject(folders.get(id).project, source);
    return app.readAddress();
  }

  /** Remove the copies that this browser keeps. A folder that is on the screen stays until the page is left. */
  async function clearKept() {
    $('#project-menu').hidden = true;
    try {
      await app.removeCopies();
    } catch {
      return toast('The copies could not be removed here. The browser’s own settings can clear this page’s data.', true);
    }
    for (const id of folders.keys()) if (id !== state.id) folders.delete(id);
    app.fillProjectMenu();
    await app.listKept();
    return toast('The copies of opened folders are removed from this browser.' + (folders.size
      ? ` “${state.source.name}” stays open until you reload or close the page.` : ''), true);
  }

  async function openFolder() {
    const before = latest, picked = await pickFolderAsFiles();
    if (!picked.length || latest !== before) return;            // closed, or another project was chosen meanwhile
    const isNewest = newOpening(READING);
    await loading(READING);                      // so that it is drawn: going through a long list takes seconds
    if (!isNewest()) return;
    let source;
    try {
      source = await readPicked(picked, isNewest);
    } catch (e) {
      if (!isNewest()) return;
      return notOpened(e instanceof Config.TooLarge ? e.message : `The folder was not opened: ${e.message}`);
    }
    if (!isNewest()) return;
    source.files.sort((a, b) => (a.path < b.path ? -1 : 1));
    if (!await readFolder(source, isNewest)) return;
    const { project } = folders.get(source.id);
    app.startAddress(source.id);
    showProject(project, source);
    const { leanFiles, nodes } = project.stats;
    const said = `Read ${leanFiles} ${plural(leanFiles, 'Lean file')} from “${source.name}”: ` +
      `${nodes} ${plural(nodes, 'result')}.`;
    toast(said);
    try {
      await app.keepCopy(source, project.meta);
    } catch {                                    // no storage, as in some private windows, or no room in it
      toast(said + ' This browser could not keep a copy of this: it stays in the menu until you reload or close the page.',
        true);
    }
    app.listKept();
  }

  /** Read a file of the folder, a File. `budget` counts it against Config.LIMITS. */
  async function readFile(path, file, budget) {
    const unreadable = () => new Error(`${path} could not be read.`);     // a link that leads nowhere, for example
    const { size, lastModified: mtime } = file;                          // asked once: the browser asks the disk
    if (Config.isTooLarge(path, size)) return { path, text: '', mtime };                    // Config.TRACE_LIMIT
    budget.take(path, size);                  // before reading, so that a file past the limits is not read at all
    const text = await textOf(file, size).catch(() => { throw unreadable(); });
    return { path, text, mtime };
  }

  // The text of a file, as far as the size that was counted: Firefox reads on into a file that grew since it was
  // chosen.
  const textOf = (file, size = file.size) => file.slice(0, size).text();

  /** The files as they are kept: no leftovers of an earlier build, no path of the disk the project was built on, and of
   *  a trace only its hashes. */
  const collected = (files, root) =>
    Config.withTraceHashes(Config.withRelativePlaces(Config.withoutLeftovers(files, root), root), root);

  // Safari, and not Chrome, Edge or Firefox, which on an iPhone or iPad are built on Safari's engine too
  const isSafari = navigator.vendor.startsWith('Apple') && !/CriOS|EdgiOS|FxiOS/.test(navigator.userAgent);

  // Said while the browser lists the files of the folder, before it hands them over, with the faster way that the
  // note under “Open a folder…” also gives (index.html)
  const WAITING = 'Waiting for the browser to list the folder’s files… A built project can take ~30\u00a0s.';
  const FASTER = { text: 'Faster: tools/serve.py', href: 'docs/user-guide.md#see-your-changes', className: 'faster' };

  /** Let the reader choose a folder: the files in it, or none. The browser hands over a list of every file in the
   *  folder, and lists them all first, Mathlib's in .lake too: meanwhile a message says what the page waits for.
   *  Safari leaves out every file and folder whose name starts with a dot, and so .lake, where Lake keeps the build:
   *  for a project that has a lakefile, lakeLeftOut then has the warning about arrows from the text say so
   *  (details.js, fromTextWarning). The input must open as the direct result of a click: nothing is awaited before. */
  function pickFolderAsFiles() {
    return new Promise(resolve => {
      const input = $('#folder-input');
      input.value = '';
      const before = latest;
      const answer = files => {
        if (latest === before) loading(null);    // else another project was chosen, or this was cancelled
        resolve(files);
      };
      // The list is kept, and the input emptied at once: the browser keeps what the input holds with the page's entry
      // in its history (history.replaceState, openFolder), and Chrome closed itself over a folder of 919,118 files.
      // The files stay readable.
      input.onchange = () => {
        const files = [...input.files];
        input.value = '';
        answer(files);
      };
      // closed without choosing. Every browser the page runs in fires it: Chrome 113, Firefox 91 and Safari 16.4 do,
      // and the page needs Chrome 123, Firefox 121 or Safari 17.5, so nothing else is needed.
      input.oncancel = () => answer([]);
      hideToast();
      loading(WAITING, FASTER);
      input.click();
    });
  }

  const AT_ONCE = 100;                           // files read together: one after another takes several times as long

  /** Read what is needed of those files, as a source. */
  async function readPicked(picked, isNewest) {
    const name = picked[0].webkitRelativePath.split('/')[0], budget = Config.readingBudget(name);
    const ownFile = picked.find(file => file.webkitRelativePath === name + '/' + Config.PROJECT_FILE);
    if (ownFile) budget.check(Config.PROJECT_FILE, ownFile.size);
    const own = ownFile ? await textOf(ownFile) : undefined, config = settingsFor(own);
    const { isSkipped, want } = Config.reader(config), files = [];

    const pathOf = file => file.webkitRelativePath.split('/').slice(1).join('/');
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
    const wanted = picked.filter(file => {
      const path = pathOf(file);
      return Config.isBuildFile(path, root) || (!isSkipped(path) && want(path));
    });
    if (isNewest()) loading(`Reading ${wanted.length.toLocaleString('en')} ${plural(wanted.length, 'file')}…`);
    for (let i = 0; i < wanted.length && isNewest(); i += AT_ONCE) {
      files.push(...await Promise.all(wanted.slice(i, i + AT_ONCE).map(file => readFile(pathOf(file), file, budget))));
    }
    const lakeLeftOut = isSafari && files.some(file => /(^|\/)lakefile\.(toml|lean)$/.test(file.path));
    return { files: collected(files, root), name, config, own, at: Date.now(), lakeLeftOut };
  }

  /* ---------- the folders that tools/serve.py serves ---------- */
  /** Ask tools/serve.py: its answer, or an Error that says why there is none, with the `status` of a refusal. */
  async function askServer(path) {
    const response = await fetch(path, {
      headers: { 'X-LeanBrowse-Token': state.server.token },
      cache: 'no-store',
    });
    const answer = await response.json();
    if (!response.ok) throw Object.assign(new Error(answer.error || response.status), { status: response.status });
    return answer;
  }

  /** The files of a project, as { source, editable }. */
  async function askForProject(id) {
    const { files, name, own, stamp, editable } = await askServer('api/project?id=' + encodeURIComponent(id));
    return { source: { files, name, config: settingsFor(own), own, id, stamp }, editable: !!editable };
  }

  const FAILED = 'Could not read the project from tools/serve.py: ';
  const READING = 'Reading the project’s files…';

  /** Open the project that tools/serve.py serves; of several, the one in the address, or else the first. */
  async function startServed() {
    const isNewest = newOpening(READING);
    try {
      state.server.projects = await askServer('api/projects');
    } catch (e) {
      return notOpened(FAILED + e.message);
    }
    app.fillProjectMenu();
    const { projects } = state.server, wanted = app.projectInAddress();
    const openIt = () => openServed((projects.find(project => project.id === wanted) || projects[0]).id);
    if (isNewest()) await (app.isFolder(wanted) ? openAgain(wanted, openIt) : openIt());
    followChanges();
  }

  async function openServed(id) {
    const isNewest = newOpening(READING);
    let answer;
    try {
      answer = await askForProject(id);
    } catch (e) {
      if (isNewest()) notOpened(FAILED + e.message);
      return;
    }
    if (!isNewest()) return;
    await sayReading(answer.source.files);
    if (isNewest() && showServed(answer)) app.readAddress();       // a link or a reload that names a view or a result
  }

  /** Show what tools/serve.py answered. Returns whether it is a project that LeanBrowse draws. */
  function showServed({ source, editable }, again) {
    const project = readProject(source);
    if (!project) return false;
    busy(false);
    const why = refusal(project, source.name);
    if (why) {
      notOpened(why, HOW_TO_PREPARE);
      return false;
    }
    state.server.editable = editable;
    showProject(project, source, again);
    return true;
  }

  /** Read the open project again, with what is staged and typed kept. `isWanted`: asked once the files are there.
   *  Returns whether it was read; throws if tools/serve.py does not give it. */
  async function readServedAgain(isWanted = () => true) {
    const { source: opened } = state;
    let answer;
    busy(true);
    try {
      answer = await askForProject(opened.id);
    } finally {
      if (!pending) busy(false);
    }
    if (pending || state.source !== opened || !isWanted()) return false;     // another project was chosen meanwhile
    opened.stamp = answer.source.stamp;          // whatever comes of these files, they are not read twice
    answer.source.online = opened.online;
    return showServed(answer, true);
  }

  /** The reader asks for it, with edits under way. */
  async function readKeepingEdits() {
    let isRead;
    try {
      isRead = await readServedAgain();
    } catch (e) {
      return toast(FAILED + e.message, true);
    }
    if (!isRead) return;
    const gone = state.editing && !app.resultOf(state.editing);
    if (gone) {
      toast('The result that you were editing is not in the project now. Its form opens again if it returns.', true);
    } else if (app.isOvertaken()) {
      toast('Read again. A text that you edited has changed in the files too: see its note.', true);
    } else {
      toast('Read again. Your edits are kept.');
    }
  }

  // a form of a result that is no longer in the project does not show, and holds nothing up
  const isEdited = () => state.staged.size > 0 || !!app.resultOf(state.editing);

  // what was typed or staged, in any project, is in this page alone: the browser asks
  addEventListener('beforeunload', event => {
    if ([editsNow(), ...editsIn.values()].some(edits => edits.staged.size || app.isTyped(edits))) event.preventDefault();
  });

  const ASK_EVERY = 2000;                        // milliseconds between two questions, from answer to question
  const ASK_AGAIN = 1000;                        // after an answer that a file has changed
  const FAILURES = 3;                            // the page says so after as many in a row: a build causes one or two
  const NO_ANSWER = 'tools/serve.py does not answer. The page follows changes again once it does.';
  const RESTARTED = 'tools/serve.py was started again, with a new address. Open the address that it printed.';
  let lastStamp = null, saidStamp = null, isChanging = false;

  /** As long as the page is open: ask tools/serve.py whether a file of the open project has changed, and read the
   *  project again once two answers in a row are the same, so not in the middle of a build. */
  async function followChanges() {
    let failures = 0, said = null;
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, isChanging ? ASK_AGAIN : ASK_EVERY));
      isChanging = false;
      try {
        if (!await readIfChanged()) continue;
        if (said && $('#toast span').textContent === said) hideToast();
        failures = 0;
        said = null;
      } catch (e) {
        if (e.status === 403) return toast(RESTARTED, true);       // a new server has a new token
        failures++;
        if (failures !== FAILURES) continue;
        said = e.status ? `The page cannot follow changes now: ${e.message}.` : NO_ANSWER;
        toast(said, true);
      }
    }
  }

  /** Not while an edit is open or staged: then the page says so, once, and the reader decides. Nor under an open
   *  search or dialog. Returns whether tools/serve.py was asked. */
  async function readIfChanged() {
    const { source } = state, isCovered = () => !!$('dialog[open]') || !$('#palette').hidden;
    const isBusy = () => document.body.classList.contains('busy') || !$('#loading').hidden || isCovered() ||
      state.source !== source;
    if (document.hidden || !app.isServed() || isBusy()) return false;
    const { stamp } = await askServer('api/stamp?id=' + encodeURIComponent(source.id));
    const hasSettled = stamp === lastStamp;
    lastStamp = stamp;
    isChanging = stamp !== source.stamp && !hasSettled;
    if (stamp === source.stamp || !hasSettled || isBusy()) return true;
    if (isEdited()) {
      if (stamp !== saidStamp) {
        toast('Files of this project have changed. The page reads them again once no edit is open or staged.', true,
          { text: 'Read them now and keep the edits', act: 'read-again' });
      }
      saidStamp = stamp;
      return true;
    }
    try {
      const isRead = await readServedAgain(() => !isEdited() && !isCovered());
      if (isRead) toast('Files of this project have changed, so the page has read the project again.');
    } catch (e) {
      if (!e.status || e.status === 503) throw e;                  // it may pass, as while Lake builds
      source.stamp = stamp;                      // such as a project past a limit: not again until a file changes
      if (state.source === source) toast(FAILED + e.message, true);
    }
    return true;
  }

  /* ---------- library names from the internet ---------- */
  /** Read the open project again, with the list of declarations in the online Mathlib docs. */
  async function useOnlineIndex() {
    const { source: opened } = state;            // the project the list is for
    if (!opened) return;
    busy(true);
    toast('Downloading the Mathlib index…');
    try {
      const response = await fetch(Config.docsIndex(opened.config));
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const text = await response.text();
      if (state.source !== opened) return;      // another project was opened during the download
      const changed = new Date(response.headers.get('last-modified') || Date.now());
      const source = { ...opened, online: { text, date: changed.toISOString().slice(0, 10) } };
      const project = withSource(parsed(source), source), copy = loadedCopy(source.id);
      if (copy) Object.assign(copy, { project, source });         // it stays matched when it is opened again
      if (folders.has(source.id)) folders.set(source.id, { project, source });
      showProject(project, source, true);
      toast(`Matched ${project.lib.names.toLocaleString()} library names by name. ` +
        'They are not checked against this project’s Mathlib version.');
    } catch {
      toast('Could not download the Mathlib index. Check the internet connection and try again.');
    } finally {
      if (!pending) busy(false);
    }
  }

  Object.assign(app, {
    openProject, openCached, openFolder, openAgain, folders, clearKept, stopOpening, cancelOpening, startServed,
    readServedAgain, readKeepingEdits, useOnlineIndex,
  });
})();
