/* Settings, colours, theme, and showing or hiding the two side panels.
 *
 * The value of a setting comes from the last of these that gives one (js/config.js lays them over each other):
 *   1. the built-in defaults
 *   2. leanbrowse.config.js
 *   3. the open project's own leanbrowse.json
 *   4. state.choices: what was clicked in the Settings dialog or the top bar. It is saved in this browser.
 * The result is state.config. Its `view` group says how the page looks.
 *
 * Needs: shared.js, js/config.js, js/text.js; once the page runs, also what views.js, read.js, details.js and
 * app.js, which load after it, put on `app`.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const { state, $, $$, setPressed, KINDS, PROGRESS } = app;
  const { esc } = window.LBText;
  const Config = window.LeanBrowseConfig;

  /* ---------- settings ---------- */
  const SAVED_CHOICES = 'lb-choices';            // their name in this browser's storage
  try {
    state.choices = JSON.parse(localStorage.getItem(SAVED_CHOICES)) || {};
  } catch { /* nothing saved, or a private window that does not allow it */ }

  /** Keep what was just clicked, for example { theme: 'dark' }. */
  function saveChoice(choice) {
    Object.assign(state.config.view, choice);
    Object.assign(state.choices, choice);
    try {
      localStorage.setItem(SAVED_CHOICES, JSON.stringify(state.choices));
    } catch { /* a private window: the choice lasts until the page closes */ }
  }

  /** Work out the settings for a project (none at the start) and apply them. It does not redraw the project. */
  function useSettings(project) {
    const resolved = Config.resolve([
      [Config.REPO_FILE, window.LEANBROWSE_CONFIG],
      [Config.PROJECT_FILE, project && project.config],
      ['Choices saved in this browser', { view: state.choices }],
    ]);
    state.config = resolved.config;
    state.configProblems = resolved.problems;
    state.level = DETAIL_NAMES.indexOf(state.config.view.detail);
    state.simplify = state.config.view.simplifyLinks;
    for (const which of ['side', 'detail']) {
      if (!isDrawer(which)) showPanel(which, state.config.view[PANEL_SETTING[which]]);
    }
    applyTheme();
  }

  // The Settings dialog has a block for each setting, with a button for each value.
  const settingOf = button => button.closest('[data-pref]').dataset.pref;

  /** One of those buttons was clicked. */
  function chooseSetting(button) {
    saveChoice({ [settingOf(button)]: button.dataset.v });
    applyTheme();
    if (state.project) repaint();
  }

  /** Forget everything that was clicked: back to the settings files. */
  function resetSettings() {
    state.choices = {};
    try {
      localStorage.removeItem(SAVED_CHOICES);
    } catch { /* a private window */ }
    useSettings(state.project);
    if (!state.project) return;
    app.dropHiddenSelection();
    repaint();
    app.setView(state.view, true);
  }

  function applyTheme() {
    const { view } = state.config, page = document.documentElement;
    if (view.theme === 'auto') delete page.dataset.theme;
    else page.dataset.theme = view.theme;
    setPressed('[data-pref] [data-v]', button => view[settingOf(button)] === button.dataset.v);
  }

  /** Redraw everything that shows a colour. */
  function repaint() {
    chooseColours();
    app.renderOutline();
    app.markOutline();
    app.renderDetails();
    app.mapView.recolour();
    app.recolourRead();
    if (state.view === 'focus') app.renderFocus();
  }

  /* ---------- how much detail ---------- */
  const DETAIL_NAMES = Config.CHOICES['view.detail'];       // what the settings files call levels 0, 1 and 2
  // The button of each level, and its tip. The rule is in js/graph.js (tier); the guide has it in full.
  const DETAIL_BUTTONS = [
    ['Main results', 'Only main results: theorems, propositions and corollaries, ' +
      'unless a main = no hint says otherwise; and any result with main = yes. ' +
      'Private and supporting results stay hidden.'],
    ['All results', 'Also every other result: definitions, lemmas, structures, instances and the rest. ' +
      'Private and supporting results stay hidden.'],
    ['+ Supporting', 'Also the supporting details: private results, ' +
      'and results marked as supporting.'],
  ];

  function chooseLevel(level) {
    state.level = level;
    saveChoice({ detail: DETAIL_NAMES[level] });
    app.showControls();
    if (!state.project) return;
    app.dropHiddenSelection();
    app.renderDetails();
    app.setView(state.view, true);
  }

  function toggleSimplify() {
    state.simplify = !state.simplify;
    saveChoice({ simplifyLinks: state.simplify });
    app.showControls();
  }

  /* ---------- colours ----------
   * The setting `colorBy` says what the colour of a result shows: its chapter, its section, its kind, or its
   * progress. The colours come from a palette, a function that gives n of them; those of progress are fixed. */
  const GREY = 'var(--faint)';

  /** n hues round the colour wheel, starting at blue; darker on a light page. */
  const colourWheel = chroma => n => [...Array(n).keys()].map(k => {
    const hue = Math.round((215 + k * 299 / n) % 360);
    return `light-dark(oklch(50% ${chroma} ${hue}), oklch(76% ${chroma * 0.75} ${hue}))`;
  });

  // Five colours (light page, dark page) found by search and checked with a palette validator: every pair stays
  // apart for full and for red-green colour-blind vision, and each has 3:1 contrast with the page and the panels
  // (--bg and --surface).
  const DISTINCT = [
    'light-dark(#004bbc,#226fb3)',
    'light-dark(#189e8c,#49a478)',
    'light-dark(#f65400,#de6907)',
    'light-dark(#bd67f4,#a568f9)',
    'light-dark(#9a0064,#af3679)',
  ];
  const PALETTES = {
    classic: {
      name: 'Classic',
      about: 'Soft colours spread around the colour wheel.',
      colours: colourWheel(0.16),
    },
    vivid: {
      name: 'Vivid',
      about: 'The same wheel, stronger.',
      colours: colourWheel(0.24),
    },
    distinct: {
      name: 'Distinct',
      about: 'Five strong colours chosen to stay apart, also for red-green colour-blind readers. ' +
        'They repeat after five.',
      colours: () => DISTINCT,
    },
    grey: {
      name: 'Greyscale',
      about: 'Chapters, sections and kinds in grey. Letters and shapes still tell the kinds apart.',
      colours: () => [GREY],
    },
  };

  let groupColours = new Map();                  // group id → colour
  let kindColours = {};                          // kind → colour
  const colourOfGroup = id => groupColours.get(id) || GREY;
  const colourOfKind = kind => kindColours[kind] || GREY;
  const colourOfProgress = progress => `var(--progress-${progress})`;
  const showsKinds = () => state.config.view.colorBy === 'kind';
  const showsProgress = () => state.config.view.colorBy === 'progress';
  function colourOfResult(i) {
    const node = state.graph.nodes[i];
    if (showsProgress()) return colourOfProgress(state.graph.progress[i]);
    return showsKinds() ? colourOfKind(node.kind) : colourOfGroup(node.group);
  }

  /** Give every group or every kind its colour. Progress needs none: its colours are fixed. */
  function chooseColours() {
    const palette = PALETTES[state.config.view.palette].colours;
    groupColours = new Map();
    kindColours = {};
    if (showsKinds()) colourKinds(palette);
    else if (!showsProgress()) colourGroups(palette);
    document.body.classList.toggle('by-kind', showsKinds());
    document.body.classList.toggle('by-progress', showsProgress());
    let legend = '';
    if (showsKinds()) legend = kindLegend();
    if (showsProgress()) legend = progressLegend();
    $('#set-legend').innerHTML = legend;
  }

  function colourKinds(palette) {
    const colours = palette(5);
    for (const kind in KINDS) {
      const { slot, colour } = KINDS[kind];
      if (colour) kindColours[kind] = colour;
      else if (slot !== undefined) kindColours[kind] = colours[slot % colours.length];
    }
  }

  /** One colour for each chapter or section, and for everything inside it. */
  function colourGroups(palette) {
    const chapters = state.project.tree.children;
    const sections = chapters.flatMap(chapter => chapter.children.filter(group => group.kind !== 'cluster'));
    const groups = state.config.view.colorBy === 'section' ? sections : chapters;
    const colours = palette(Math.min(groups.length, 12) || 1);
    const paint = (group, colour) => {
      groupColours.set(group.id, colour);
      for (const child of group.children) paint(child, colour);
    };
    groups.forEach((group, k) => paint(group, colours[k % colours.length]));
  }

  const KIND_HELP = {
    definition: 'Introduces an object or a property. Nothing to prove.',
    lemma: 'A stepping stone used by later results.',
    theorem: 'A main result.',
    proposition: 'A result of independent interest.',
    corollary: 'Follows quickly from a theorem.',
    axiom: 'Assumed, not proved: Lean accepts it without a proof.',
    instance: 'A fact Lean applies automatically, without being named.',
    structure: 'A definition that bundles several fields into one object.',
    external: 'A declaration from a library, such as Mathlib, that this project tags as one of its results.',
    sublemma: 'A small step inside a longer proof.',
    remark: 'A comment or observation, usually with nothing to prove.',
    assumption: 'A hypothesis the project takes as given.',
  };

  /** The kinds of result in the open project: a sample box, what the kind means, and how many there are. */
  function kindLegend() {
    const count = {};
    for (const node of state.graph.nodes) count[node.kind] = (count[node.kind] || 0) + 1;
    // with progress, any colour would look like a state of progress
    const neutral = showsProgress() ? GREY : 'var(--accent)';
    const row = kind => {
      const { name, letter } = KINDS[kind];
      const colour = showsKinds() ? colourOfKind(kind) : neutral;
      return `<div><span class="nd k-${kind} demo" style="--c:${colour}">` +
        `<i class="gly">${letter}</i><span>${name}</span></span>` +
        `<span>${KIND_HELP[kind]} <em>${count[kind]}</em></span></div>`;
    };
    return `<div class="legend">${Object.keys(KINDS).filter(kind => count[kind]).map(row).join('')}</div>`;
  }

  /** How far the results of the open project are: a sample box in the colour of each state, what it means, and
   *  how many results are in it. */
  function progressLegend() {
    const count = {};
    for (const progress of state.graph.progress) count[progress] = (count[progress] || 0) + 1;
    const row = progress => {
      const { word, help } = PROGRESS[progress];
      return `<div><span class="nd demo p-demo" style="--c:${colourOfProgress(progress)}">` +
        `<i class="gly"></i><span>${word}</span></span><span>${help} <em>${count[progress]}</em></span></div>`;
    };
    return `<div class="legend progress">${Object.keys(PROGRESS).filter(p => count[p]).map(row).join('')}</div>`;
  }

  /* ---------- the side panels ----------
   * 'side' is Contents and 'detail' is the details panel, as in data-panel in index.html. On a wide screen
   * the page remembers which are shown. On a narrow one they are drawers, which always start closed. */
  const PANEL_SETTING = { side: 'contentsPanel', detail: 'detailsPanel' };
  const NARROW = { side: matchMedia('(max-width: 1180px)'), detail: matchMedia('(max-width: 820px)') };
  const isDrawer = which => NARROW[which].matches;

  function showPanel(which, on) {
    document.body.classList.toggle(which + '-off', !on);
    setPressed(`[data-panel="${which}"]`, () => on);
  }

  /** Show or hide a panel because someone asked for it, and remember that. */
  function choosePanel(which, on) {
    showPanel(which, on);
    if (!isDrawer(which)) saveChoice({ [PANEL_SETTING[which]]: on });
  }
  const togglePanel = which => choosePanel(which, document.body.classList.contains(which + '-off'));

  /* ---------- at the start ---------- */
  /** Fill in the buttons that index.html leaves empty, and apply the settings. */
  function startSettings() {
    const levels = DETAIL_BUTTONS.map(([name, tip], level) =>
      `<button data-level="${level}" title="${esc(tip)}">${name}</button>`);
    for (const buttons of $$('[data-levels]')) buttons.innerHTML = levels.join('');
    $('[data-pref="palette"]').innerHTML = Object.keys(PALETTES).map(paletteButton).join('');
    useSettings();
    for (const which of ['side', 'detail']) {
      const followWidth = () => showPanel(which, !isDrawer(which) && state.config.view[PANEL_SETTING[which]]);
      NARROW[which].addEventListener('change', followWidth);
      followWidth();
    }
  }

  function paletteButton(id) {
    const { name, about, colours } = PALETTES[id];
    const samples = colours(5).map(colour => `<i style="background:${colour}"></i>`);
    return `<button data-v="${id}"><b>${name}</b><span class="sw">${samples.join('')}</span>` +
      `<span>${about}</span></button>`;
  }

  Object.assign(app, {
    startSettings, useSettings, chooseSetting, resetSettings, chooseLevel, toggleSimplify,
    chooseColours, colourOfGroup, colourOfKind, colourOfProgress, colourOfResult, showsKinds, showsProgress,
    kindLegend, progressLegend,
    showPanel, choosePanel, togglePanel, isDrawer,
  });
})();
