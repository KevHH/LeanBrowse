/* The page: what it shows, and what happens on a click.                              START READING HERE
 *
 * The page has a top bar, Contents on the left, one of four views in the middle (Map, Focus, Read or To check),
 * and the details panel on the right. index.html holds the empty page. The rest is in js/app/, loaded before this file:
 *
 *   shared.js      the state of the page, and small helpers that all the others use: read it next
 *   settings.js    settings, colours, theme, and showing or hiding the two side panels
 *   kept.js        the copies of opened folders that this browser keeps
 *   open.js        how a project gets into the page, and what happens when it is shown
 *   canvas.js      a surface that can be moved and zoomed, and the links drawn on it
 *   views.js       the views drawn on a canvas: Map and Focus
 *   read.js        the Read view, and Contents
 *   check.js       the view To check
 *   details.js     the details panel, and the cards that appear under the mouse
 *   edit-form.js   editing a result in the details panel, when tools/serve.py serves the page with --allow-edit
 *   place.js       the reader's place in the page, kept while the project is read again
 *
 * How they work together:
 * - What changes is in one object, `state` (shared.js), but for what each view keeps of its own (views.js: the
 *   open boxes, the flow, Focus's steps). A click changes it, then redraws what shows it.
 * - The files share one object, window.LeanBrowse, which each of them calls `app`. A file ends with the list of what
 *   it puts there, but for `state`, which shared.js makes the object with, and mapView and focusView, which start()
 *   below makes. So `app.renderDetails()` is in another file: search js/app/ for “function renderDetails”.
 *
 * This file starts the page, and says what each click and key does: CLICKS, ACTIONS and KEYS. Then come the parts
 * that concern the whole page: choosing a result, changing the view, the address, and searching.
 *
 * Needs: js/app/, and for that js/config.js, js/parser.js, js/graph.js, js/text.js, js/layout.js and js/edit.js.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const { state, $, $$, setPressed, plural, nameHtml, kindName, byRank, letterBadge, groupTitle } = app;
  const { esc, texTitle } = window.LBText;

  /* ---------- the start ---------- */
  function start() {
    app.mapView = new app.MapView($('#map'));
    app.focusView = new app.FocusView($('#focus'));
    app.startSettings();
    $('#focus-msg').after($('#view-map .from-text').cloneNode(true));       // Focus has the same warning as the map
    for (const id of ['needs-depth', 'used-depth']) {
      $('#' + id).innerHTML = [0, 1, 2, 3].map(depth => `<button data-d="${depth}">${depth}</button>`).join('') +
        '<button data-d="Infinity">all</button>';
    }
    fillProjectMenu();
    if (!app.isSite) app.listKept();

    document.addEventListener('click', click);
    document.addEventListener('keydown', keydown);
    $('#palette input').addEventListener('input', event => search(event.target.value));
    addEventListener('popstate', () => {         // Back and Forward, or a new address typed in
      const id = projectInAddress();
      if (id && id !== state.id) app.openProject(id);
      else {
        if (state.project) app.stopOpening();    // else nothing would be left on the page
        readAddress();
      }
    });
    openFirstProject();
  }

  /** List the folders opened in this browser, the projects that tools/serve.py serves, and the cached copies. */
  function fillProjectMenu() {
    if (app.isSite) {
      const pill = $('#project > button');
      pill.disabled = true;
      pill.removeAttribute('title');
      pill.removeAttribute('aria-haspopup');
      return;
    }
    const { projects: served } = state.server;
    const opened = new Map(app.kept.map(copy => [copy.id, copy]));
    for (const [id, { project, source }] of app.folders) {
      const isKept = opened.has(id) && opened.get(id).at >= source.at;
      if (!isKept) opened.set(id, { ...app.menuEntry(source, project.meta), isInTab: true });
    }
    const here = [...opened.values()].sort((a, b) => b.at - a.at);
    const copies = here.concat(served, window.LEANBROWSE_INDEX || []);
    // of two with the same id, such as two copies, in data/ and in examples/cached/, the first is the one that opens
    const projects = copies.filter((copy, k) => copies.findIndex(other => other.id === copy.id) === k);
    const items = projects.map(({ id, title, folder, cached, at, isInTab }) => {
      let about = cached ? 'cached copy of ' + cached : 'cached copy';
      if (served.some(project => project.id === id)) about = 'read from its folder';
      if (app.isFolder(id)) {
        about = `${isInTab ? 'opened in this tab' : 'copy kept in this browser'}, read ${timeOf(at)}`;
      }
      return `<button data-project="${esc(id)}"><b>${texTitle(title)}</b>` +
        `<small>${esc(folder)} · ${esc(about)}</small></button>`;
    });
    $('#project-menu').innerHTML = items.join('') + '<button data-project="@folder"><b>Open a folder…</b>' +
      '<small>Read a LeanArchitect project from this computer</small></button>' + OPEN_NOTE +
      (app.hasKept ? '<button data-act="clear-kept"><b>Clear the kept copies</b>' +
        '<small>Remove all opened folders from this browser. Your files are not changed</small></button>' : '');
  }

  const timeOf = at => new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  // Under “Open a folder…”, here and on the start screen (index.html): the browser lists every file of the folder
  // before it hands them over, Mathlib's in .lake too, and may ask whether to “upload” them (see pickFolderAsFiles
  // in open.js). Outside the button, as a link may not be inside one.
  const OPEN_NOTE = $('#empty .open-note').outerHTML;

  /**
   * The token of tools/serve.py, or null. It is a password: the page takes it out of the address at once, so that
   * it is not in the history or in a copied link, and keeps it for this tab only, so that a reload still works, unless
   * the browser refuses that.
   */
  function serverToken() {
    const fromAddress = new URLSearchParams(location.search).get('token');
    if (fromAddress) history.replaceState(null, '', location.pathname + location.hash);
    try {
      if (fromAddress) sessionStorage.setItem('lb-token', fromAddress);
      return sessionStorage.getItem('lb-token');
    } catch {
      return fromAddress;
    }
  }

  /** The project that tools/serve.py serves, or the one in the address, or the first in the menu. */
  function openFirstProject() {
    const token = location.protocol.startsWith('http') && serverToken();
    if (token) {
      state.server.token = token;
      return app.startServed();
    }
    const copies = window.LEANBROWSE_INDEX || [], wanted = projectInAddress();
    const first = copies.find(copy => copy.id === wanted) || copies[0];
    const openIt = () => (first ? app.openCached(first.id) : ($('#empty').hidden = false));
    return app.isFolder(wanted) && !app.isSite ? app.openAgain(wanted, openIt) : openIt();
  }

  /* ---------- clicks ----------
   * Every click in the page, except those in the drawings of Map and Focus (views.js). The first line that fits the
   * element clicked on, or one around it, is carried out, and no other. So the line for a part of something comes
   * before the line for the whole. */
  const CLICKS = [
    // the top bar
    ['#project > button', openMenu],
    ['[data-project]', button => openFromMenu(button.dataset.project)],
    ['#views button', tab => setView(tab.dataset.view)],
    ['[data-level]', button => app.chooseLevel(+button.dataset.level)],
    ['#search-btn', () => openSearch()],
    ['#help', showHelp],
    ['#settings-btn', () => $('#settings').showModal()],
    ['[data-panel]', button => app.togglePanel(button.dataset.panel)],
    // the Settings dialog
    ['[data-pref] [data-v]', app.chooseSetting],
    // the buttons over the map and over Focus
    ['[data-depth]', button => app.mapView.setDepth(button.dataset.depth === 'all' ? 99 : +button.dataset.depth)],
    ['[data-zoom]', button => zoom(button.dataset.zoom)],
    ['#flow', turnMap],
    ['#needs-depth button', button => changeFocus({ needs: +button.dataset.d })],
    ['#used-depth button', button => changeFocus({ usedBy: +button.dataset.d })],
    // buttons that say by name what they do: see ACTIONS
    ['[data-act]', button => ACTIONS[button.dataset.act]()],
    ['[data-copy]', copy],
    ['.untagged a', () => {}],                   // the place in the repository: the browser follows the link
    ['[data-expand], [data-untagged-source]', app.showSource],    // the Lean source in a large window; a link in it closes it
    ['#empty-open', app.openFolder],
    ['#toast button', app.hideToast],
    // Contents
    ['#outline .tw:not(.leaf)', arrow => app.toggleRow(arrow.closest('.o'))],
    ['#outline .orow', button => openInContents(button.closest('.o'))],
    // the list of the search
    ['#palette li[data-n], #palette li[data-g]', pickFound],
    // links in text, also in the title of a card in Read, so before its header. A library name can also have a
    // data-g, which is not a group: the browser follows its link.
    ['a.lx', () => {}],
    ['a[data-n]', link => select(+link.dataset.n, { reveal: !link.closest('.rc header') })],
    ['a[data-g]', link => showGroup(link.dataset.g)],
    ['#check-body .nd', box => select(+box.dataset.n)],
    ['.rc header', header => select(+header.parentNode.dataset.n)],
    // the dark area around a dialog belongs to the dialog's own element
    ['#settings', (dialog, target) => { if (target === dialog) dialog.close(); }],
    ['#palette', (dialog, target) => { if (target === dialog) closeSearch(); }],
  ];

  const ACTIONS = {
    // about the chosen result
    focus: () => focus(state.selected),
    map: showOnMap,
    read: readInContext,
    path: pickPath,
    untagged: () => goToPart('#untagged'),
    libraries: () => goToPart('#libraries'),
    unpath: () => changeFocus({ pathTo: null }),
    // editing it
    edit: () => app.openForm(state.graph.nodes[state.selected].edit.key),
    'cancel-edit': app.closeForm,
    stage: () => app.stage(state.selected),
    review: () => app.review(true),
    unreview: () => app.review(false),
    discard: app.discardStaged,
    apply: app.applyStaged,
    'read-again': app.readKeepingEdits,
    // the page
    reduce: app.toggleSimplify,
    reset: app.resetSettings,
    'online-index': app.useOnlineIndex,
    'clear-kept': app.clearKept,
    'cancel-opening': app.cancelOpening,
  };

  /** In To check. */
  function goToPart(heading) {
    $(heading).focus({ preventScroll: true });
    $(heading).scrollIntoView();
  }

  // what can be clicked while no project is open
  const ALWAYS = '#project, #empty, #loading, #toast, #settings, #settings-btn, [data-panel]';

  function click(event) {
    if (!event.target.closest('#project')) $('#project-menu').hidden = true;
    if (!state.project && !event.target.closest(ALWAYS)) return;
    for (const [selector, action] of CLICKS) {
      const element = event.target.closest(selector);
      if (element) return action(element, event.target);
    }
  }

  function openMenu() {
    $('#project-menu').hidden = !$('#project-menu').hidden;
    if (!$('#project-menu').hidden) app.listKept();                  // another tab may have kept or removed a folder
  }

  function openFromMenu(id) {
    $('#project-menu').hidden = true;
    if (id === '@folder') return app.openFolder();
    startAddress(id);
    app.openProject(id);
  }

  function showHelp() {
    select(null);
    app.choosePanel('detail', true);
  }

  function zoom(how) {
    const canvas = (state.view === 'focus' ? app.focusView : app.mapView).canvas;
    canvas.animate(() => (how === 'fit' ? canvas.fit() : canvas.zoomBy(+how)));
  }

  function turnMap(button) {
    button.textContent = { AUTO: 'Flow: auto', RIGHT: 'Flow →', DOWN: 'Flow ↓' }[app.mapView.turn()];
  }

  /** change: any of needs, usedBy and pathTo, see FocusView in views.js. */
  function changeFocus(change) {
    Object.assign(app.focusView, change);
    app.renderFocus();
  }

  function copy(button) {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(button.dataset.copy);
    button.textContent = 'copied';
    setTimeout(() => { button.textContent = 'copy'; }, 1200);
  }

  function openInContents(row) {
    app.unfoldRow(row, true);
    showGroup(row.dataset.g);
    if (app.isDrawer('side')) app.showPanel('side', false);
  }

  function showOnMap() {
    if (state.view !== 'map') setView('map', true);
    app.mapView.reveal(state.selected);
    writeAddress();
  }

  function readInContext() {
    state.view = 'read';
    showControls();
    app.readTo(state.selected);
    app.markOutline();
    writeAddress();
  }

  function pickPath() {
    openSearch(i => {
      if (i === state.selected) return;
      state.level = Math.max(state.level, state.graph.tier[i]);
      app.focusView.pathTo = i;
      setView('focus');
    }, 'Pick the other result: show every chain of links between the two…');
  }

  /* ---------- keys ---------- */
  const KEYS = {
    1: () => setView('map'),
    2: () => setView('focus'),
    3: () => setView('read'),
    4: () => setView('check'),
    f: () => { if (state.selected != null) focus(state.selected); },
    '[': () => app.togglePanel('side'),
    ']': () => app.togglePanel('detail'),
    Escape: () => select(null),
    Enter: () => {
      const box = document.activeElement;
      if (box.classList.contains('grp')) app.mapView.toggle(box.dataset.g);
    },
  };

  function keydown(event) {
    if (event.key === 'Tab') app.linksForTab();
    if (!$('#loading').hidden) return event.key === 'Escape' ? app.cancelOpening() : undefined;
    if (event.key === 'Escape' && !$('#project-menu').hidden && $('#palette').hidden) {
      $('#project-menu').hidden = true;
      return $('#project > button').focus();
    }
    if ([' ', 'Enter'].includes(event.key) && $('#palette').hidden && app.followLink()) return event.preventDefault();
    if ($('#settings').open || $('#source-box').open || !state.project) return;     // a dialog handles its own keys
    if (!$('#palette').hidden) return searchKey(event);
    const isTyping = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    const withCommand = event.metaKey || event.ctrlKey;
    if ((event.key === 'k' && withCommand) || (event.key === '/' && !isTyping)) {
      event.preventDefault();
      openSearch();
    } else if (!isTyping && !withCommand && !event.altKey && KEYS[event.key]) {
      KEYS[event.key]();
    }
  }

  /* ---------- choosing a result ---------- */
  /** Choose result i, or none (null). Options: `reveal` brings it into view; `silent` is for choices that the
   *  page makes by itself: they neither change the address nor open the drawer with the details. */
  function select(i, { reveal, silent } = {}) {
    if (i != null && state.graph.tier[i] > state.level) {       // hidden at this level of detail: show more
      state.level = state.graph.tier[i];
      showControls();
      if (state.view === 'map') app.mapView.render();
    }
    state.selected = i;
    if (i != null && !silent && app.isDrawer('detail')) app.showPanel('detail', true);
    app.renderDetails();
    app.markOutline();
    if (state.view === 'focus') app.renderFocus();
    if (state.view === 'map') {
      if (reveal && i != null) app.mapView.reveal(i);
      else app.mapView.mark();
    }
    if (state.view === 'read' && reveal && i != null) app.readTo(i);
    if (state.view === 'check') app.markChecked(reveal);
    if (!silent) writeAddress();
  }

  /** The level of detail went down: the chosen result may be hidden now, or the other end of “Path to…”. */
  function dropHiddenSelection() {
    const isHidden = i => i != null && state.graph.tier[i] > state.level;
    if (isHidden(state.selected)) state.selected = null;
    if (isHidden(app.focusView.pathTo)) app.focusView.pathTo = null;
  }

  /** Show a result and its neighbourhood. */
  function focus(i) {
    app.focusView.pathTo = null;
    select(i, { silent: true });
    setView('focus');
  }

  /* ---------- changing the view ---------- */
  const VIEWS = window.LeanBrowseConfig.CHOICES['view.start'];

  /** Show a view, and draw it. `quiet`: leave the address and the place on the map as they are. Returns a promise that
   *  waits for the drawing. */
  function setView(view, quiet) {
    state.view = view;
    showControls();                              // first, because a hidden canvas has no size to draw in
    let drawn;
    if (view === 'map') drawn = drawMap(quiet);
    else if (view === 'focus') drawn = app.renderFocus();
    else if (view === 'check') drawCheck(quiet);
    else if (state.selected != null) app.readTo(state.selected);
    else app.renderRead();
    app.markOutline();
    if (!quiet) writeAddress();
    return Promise.resolve(drawn);
  }

  async function drawMap(quiet) {
    await app.mapView.render();
    if (state.selected != null && !quiet) app.mapView.reveal(state.selected);
  }

  function drawCheck(quiet) {
    app.renderCheck();
    if (!quiet) app.markChecked(true);
  }

  /** Make the buttons and the visible parts of the page agree with the state. */
  function showControls() {
    const hasLevels = state.view !== 'check';   // that view lists the same at every level, and draws no links
    setPressed('[data-level]', button => hasLevels && +button.dataset.level === state.level);
    setPressed('[data-act="reduce"]', () => hasLevels && state.simplify);
    for (const button of $$('[data-level], [data-act="reduce"]')) button.disabled = !hasLevels;
    document.body.classList.toggle('simplify', state.simplify);      // see “Simplify links” in css/app.css
    for (const tab of $$('#views button')) tab.setAttribute('aria-selected', tab.dataset.view === state.view);
    for (const view of VIEWS) $('#view-' + view).hidden = view !== state.view;
    for (const tools of $$('[data-for]')) tools.hidden = tools.dataset.for !== state.view;
    // over Map and Focus, for as long as the arrows are not all Lean's own (see fromTextWarning in details.js)
    const isFromText = !!state.project && state.project.stats.compiledBlueprint !== 'used';
    for (const notice of $$('.from-text')) notice.hidden = !isFromText;
    // in Safari's own words when it left .lake out (see pickFolderAsFiles in open.js, fromTextWarning in details.js)
    const isLakeLeftOut = !!state.source && !!state.source.lakeLeftOut;
    for (const line of $$('.from-text .lake-read')) line.hidden = isLakeLeftOut;
    for (const line of $$('.from-text .lake-left-out')) line.hidden = !isLakeLeftOut;
  }

  /** Show a group: in Read when that is open, else on the map. */
  function showGroup(id) {
    if (state.view === 'read') {
      state.readGroup = id;
      app.renderRead();
      writeAddress(true);
    } else {
      if (state.view !== 'map') {
        setView('map', true);
        writeAddress();
      }
      app.mapView.reveal(id);
    }
    app.markGroup(id);
  }

  /* ---------- the address ----------
   * #project/view/result, or #project/read/g:group. That of a folder opened here is only its id, #local.…, because only
   * this browser can open it again, and it writes its history to the disk, history.state too, and may send it to other
   * devices. So history.state has only a number, and what it stands for is kept in memory, for Back and Forward. */
  const placesShown = new Map();                 // that number → the address in full
  let lastPlace = Date.now();                    // numbers from before a reload stand for nothing

  /** `isPage`: a page of Read was asked for, so its address is that of the page, also while a result is chosen. */
  function writeAddress(isPage) {
    let what = '';
    if (state.selected != null && !isPage) what = encodeURIComponent(state.graph.nodes[state.selected].id);
    else if (state.view === 'read' && state.readGroup) what = 'g:' + state.readGroup;
    const address = '#' + [state.id, state.view, what].join('/');
    if (address === currentAddress()) return;
    if (!app.isFolder(state.id)) return history.pushState(null, '', address);
    placesShown.set(++lastPlace, address);
    history.pushState(lastPlace, '', '#' + state.id);
  }

  /** Before another project is opened: its address, with no view, as the project's settings say which it opens in. Back
   *  leads to what the project before showed. */
  function startAddress(id) {
    if (!projectInAddress() && state.id) history.replaceState(null, '', '#' + state.id);      // the first one has none
    if (id === state.id) history.replaceState(null, '', '#' + id);
    else history.pushState(null, '', '#' + id);
  }

  const currentAddress = () => (app.isFolder(projectInAddress()) && placesShown.get(history.state)) || location.hash;

  function decode(text) {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;                               // typed by hand, with a % that means nothing
    }
  }

  const projectInAddress = () => location.hash.slice(1).split('/')[0];

  /** Show what the address says, if it is about the open project. The address that the page started with may be empty, or
   *  name no view: then the project shows as it opens. */
  function readAddress() {
    const [id, view, what] = currentAddress().slice(1).split('/');
    if (!state.project || (id && id !== state.id)) return;
    state.view = VIEWS.includes(view) ? view : state.config.view.start;
    state.selected = null;
    app.focusView.pathTo = null;
    if (!what && state.view === 'read') state.readGroup = null;            // its first page
    if (what && what.startsWith('g:')) {
      const group = what.slice(2), { groups, parent, direct } = state.graph;
      // the whole project stands for the page of the results outside any chapter, if there are some
      if (groups.has(group) && (parent.get(group) || direct(state.project.tree).length)) state.readGroup = group;
    } else if (what) {
      const i = state.graph.idIndex.get(decode(what));
      if (i !== undefined) state.selected = i;
    }
    if (state.selected != null) state.level = Math.max(state.level, state.graph.tier[state.selected]);
    app.renderDetails();
    setView(state.view, true);
    if (state.view === 'map' && state.selected != null) app.mapView.reveal(state.selected);
    if (state.view === 'check') app.markChecked(true);
  }

  /* ---------- searching ---------- */
  let whenFound = null;                          // what to do with the result that is picked; null: choose it

  function openSearch(then, hint) {
    whenFound = then || null;
    $('#palette').hidden = false;
    const input = $('#palette input');
    input.value = '';
    input.placeholder = hint || 'Search results by name, number or words in the statement…';
    search('');
    input.focus();
  }

  function closeSearch() {
    $('#palette').hidden = true;
    whenFound = null;
  }

  const LISTED = 40;                             // results in the list of a search

  /** List what fits the words typed. With none typed, some main results. */
  function search(text) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const results = words.length ? findResults(words) : mainResults();
    const groups = words.length && !whenFound ? findGroups(words) : [];
    const items = [...groups.map(foundGroup), ...results.slice(0, LISTED).map(foundResult)];
    const count = `${results.length} ${plural(results.length, 'match', 'matches')}` +
      (results.length > LISTED ? `, the best ${LISTED} listed` : '');
    $('#palette-count').textContent = words.length ? count : 'Main results';
    $('#palette ul').innerHTML = items.join('') || '<li class="none">Nothing matches.</li>';
    if (items.length) searchItems()[0].classList.add('on');
  }

  const mainResults = () =>
    [...state.graph.nodes.keys()].filter(i => state.graph.tier[i] === 0).sort(byRank).slice(0, 30);

  /** The results in which every word occurs, the best first. */
  function findResults(words) {
    const scores = new Map();
    for (const entry of state.searchText) {
      const points = words.map(word => wordScore(entry, word));
      const total = points.reduce((sum, p) => sum + p, 0);
      if (points.every(Boolean)) scores.set(entry.i, total - 5 * state.graph.tier[entry.i]);
    }
    return [...scores.keys()].sort((i, j) => scores.get(j) - scores.get(i) || byRank(i, j));
  }

  /** How well a word fits a result: 0 when it does not occur. */
  function wordScore({ short, title, names, statement }, word) {
    if (short.startsWith(word)) return 100;
    if (title.includes(word)) return 80;
    if (short.includes(word)) return 60;
    if (names.includes(word)) return 40;
    return statement.includes(word) ? 10 : 0;
  }

  function findGroups(words) {
    const text = group => `${group.title} ${group.number || ''}`.toLowerCase();
    const fits = group => group.kind !== 'root' && words.every(word => text(group).includes(word));
    return [...state.graph.groups.values()].filter(fits).slice(0, 4);
  }

  const foundGroup = group => `<li data-g="${group.id}">` +
    `<span class="pg">${esc(group.kind)}</span><span class="pn">${groupTitle(group)}</span></li>`;

  function foundResult(i) {
    const node = state.graph.nodes[i], group = state.graph.groups.get(node.group);
    const where = `<small>${esc(kindName(node))} · ${texTitle(group.title)}</small>`;
    return `<li data-n="${i}" class="k-${esc(node.kind)}" style="--c:${app.colourOfResult(i)}">` +
      `${letterBadge(node)}<span class="pn"><span>${nameHtml(node)}</span>${where}</span></li>`;
  }

  const searchItems = () => $$('#palette li[data-n], #palette li[data-g]');

  function pickFound(item) {
    if (!item) return;
    const then = whenFound || (i => select(i, { reveal: true }));
    closeSearch();
    if (item.dataset.g) showGroup(item.dataset.g);
    else then(+item.dataset.n);
  }

  function searchKey(event) {
    const items = searchItems(), k = items.findIndex(item => item.classList.contains('on'));
    if (event.key === 'Escape') closeSearch();
    if (event.key === 'Enter') pickFound(items[k]);
    if (event.key === 'Tab') {                   // the page behind it is out of reach
      event.preventDefault();
      $('#palette input').focus();
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const next = items[(k + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
    if (next) markFound(next);
  }

  function markFound(item) {
    $('#palette li.on').classList.remove('on');
    item.classList.add('on');
    item.scrollIntoView({ block: 'nearest' });
  }

  /** List again what fits the words in an open search, once the project is read again: the list had the numbers of
   *  before. `isMarked` finds the item that was highlighted, if it is still there. */
  function searchAgain(isMarked) {
    if ($('#palette').hidden) return;
    search($('#palette input').value);
    const item = searchItems().find(isMarked);
    if (item) markFound(item);
  }

  Object.assign(app, {
    select, focus, setView, searchAgain, closeSearch, showControls, dropHiddenSelection, readAddress, startAddress, fillProjectMenu, projectInAddress,
  });
  start();
})();
