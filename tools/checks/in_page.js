/* What the checks ask of the open page's insides.
 * For people changing LeanBrowse.
 *
 * The checks are written in Python. They drive the page as a person does: they click, type and read. Where that
 * is not enough they call a function of this file, so when a field of the page's state is renamed, this is the
 * first file to change (page.py, progress.py, same_reading.py and editing.py also read LeanBrowse.state
 * directly):
 *
 *   ask(page, 'select', 'lab-e')     in Python (common.py) runs LBCheck.select('lab-e') in the page
 *
 * Needs   window.LeanBrowse, made in js/app/shared.js, and what hangs from it: the state, the drawing of the map
 *         (mapView), select, focus, renderDetails and showControls. Some functions use LeanBrowseGraph,
 *         LeanBrowseParser, LBText, the settings (LeanBrowseConfig, LEANBROWSE_CONFIG), the cached copies
 *         (LEANBROWSE_DATA, LEANBROWSE_INDEX) or the unit tests (TESTS). Each is looked up when a function runs.
 * Offers  window.LBCheck. The sections below are named after the files that use them.
 */
window.LBCheck = (() => {
  'use strict';
  const one = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const state = () => window.LeanBrowse.state;
  const project = () => state().project;
  const graph = () => state().graph;

  /* ---------------------------------------------------------------- common.py: used by many checks */

  const isIdle = () => !document.body.classList.contains('busy');
  const isReady = () => !!window.LeanBrowse && !!graph() && isIdle();
  const isShowing = id => isReady() && state().id === id;
  const isShowingFolder = name => isReady() && /^local\b/.test(state().id) && project().meta.folder === name;

  const isRefused = () => isIdle() && one('#toast').matches('.stays:not([hidden])');

  /** The text of the first element that matches, or '' when there is none. */
  function text(selector) {
    const element = one(selector);
    return element ? element.textContent : '';
  }

  /** The drawn size of an element: zero when it is hidden. */
  function size(selector) {
    const element = one(selector);
    return { width: element.offsetWidth, height: element.offsetHeight };
  }

  /** Which project is open, and how it is shown. */
  function openProject() {
    const { meta, warnings, lib } = project();
    return {
      id: state().id,
      folder: meta.folder,
      view: state().view,
      results: graph().N,
      warnings: warnings.length,
      librarySource: lib.source,
      libraryNames: lib.uses,
      hasSelection: state().selected != null,
    };
  }

  /** What the reader produced, as text, with only the title of its meta: to compare two ways of reading the same
   *  project. */
  function snapshot() {
    const P = project();
    return JSON.stringify({
      title: P.meta.title, nodes: P.nodes, edges: P.edges, untagged: P.untagged, tree: P.tree, stats: P.stats,
      lib: P.lib, libs: P.libs, libraries: P.libraries, warnings: P.warnings, config: P.config,
    });
  }

  /** Select a result by its label or its number; null selects nothing. `reveal` also moves the view to it. */
  function select(result, reveal) {
    const number = typeof result === 'string' ? graph().idIndex.get(result) : result;
    return window.LeanBrowse.select(number, { reveal: !!reveal });
  }

  const openEveryBox = () => window.LeanBrowse.mapView.setDepth(99);

  /* ---------------------------------------------------------------- unit_tests.py: on tools/tests.html */

  const testsAreDone = () => !!window.TESTS && window.TESTS.done;
  const testResults = () => window.TESTS.results;

  /** The built-in settings that decide which files are read, and leanbrowse.config.js as the browser reads it. */
  function settings() {
    const defaults = window.LeanBrowseConfig.DEFAULTS;
    return { paths: defaults.paths, skip: defaults.skipFolders, shipped: window.LEANBROWSE_CONFIG };
  }

  /* ---------------------------------------------------------------- hostile.py */

  /** Markup that came from the project's files, and how often it ran. */
  function foreignMarkup() {
    const found = new Set();
    const isHandler = ({ name }) => /^on/i.test(name);
    const isScriptLink = ({ name, value }) => /^(href|src|action|formaction|xlink:href)$/i.test(name) &&
      /^\s*(javascript|data|vbscript):/i.test(value);
    for (const element of all('*')) {
      for (const attribute of element.attributes) {
        if (isHandler(attribute) || isScriptLink(attribute)) {
          found.add(element.localName + '[' + attribute.name + ']');
        }
      }
      if (element.hasAttribute('data-pwn')) found.add(element.localName + '[data-pwn]');
    }
    const neverInPage = 'img, iframe, frame, object, embed, base, style, form:not([method=dialog]), ' +
      'link:not(head > link), meta:not(head > meta), script:not(head > script):not(body > script)';
    for (const element of all(neverInPage)) found.add('<' + element.localName + '>');
    // a name or a title in a box, a chip, a search item or a link must hold no link of its own, nor a list in a search
    // item; in the header of a card in Read, none with an address: a cross-reference there has none
    for (const element of all('a a, button a, #palette li a, .rc header a[href]')) {
      found.add('a link inside ' + element.parentElement.closest('a, button, li, header').localName);
    }
    if (one('#palette li li')) found.add('a list inside a search item');
    return { found: [...found], ran: window.__pwned || 0 };
  }

  /** Put an inline handler into the page: the Content-Security-Policy must stop it. */
  async function tryInlineHandler() {
    const violated = [];
    document.addEventListener('securitypolicyviolation', event => violated.push(event.violatedDirective));
    const probe = document.createElement('div');
    probe.innerHTML = '<img src="x" onerror="window.__csp = 1">';
    document.body.appendChild(probe);
    await new Promise(resolve => setTimeout(resolve, 400));
    probe.remove();
    return { ran: !!window.__csp, violated };
  }

  /** What the reader made of the hostile project's odd fields. */
  function hostileFields() {
    const P = project();
    const hostile = P.nodes.find(n => n.id.includes('data-pwn'));
    const second = P.nodes.find(n => n.id === 'lab-b');
    return {
      label: hostile && hostile.id,
      kind: hostile && hostile.kind,
      secondKind: second && second.kind,
      github: P.meta.github,
      warnings: P.warnings.map(w => w.text).join(' | '),
      compiled: P.stats.compiledBlueprint,
    };
  }

  const focusOn = number => window.LeanBrowse.focus(number);
  const hide = selector => { one(selector).hidden = true; };

  /** Open every fold of the start panel's list of library names, and the folds that opening them shows: how
   *  many there were. Each is filled on its toggle event, which comes a moment after it opens. */
  async function openLibraryFolds() {
    let opened = 0;
    for (let closed; (closed = all('.libnames details:not([open])')).length;) {
      for (const fold of closed) fold.open = true;
      opened += closed.length;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return opened;
  }

  /** A colour that the browser wrote, in any form, as [r, g, b, a] from 0 to 255: a canvas reads them all. */
  function rgba(colour) {
    const pen = document.createElement('canvas').getContext('2d');
    pen.fillStyle = colour;
    pen.fillRect(0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data];
  }

  /** The contrast of two colours [r, g, b], as WCAG 2 reckons it: from 1 to 21. */
  function contrast(colour, other) {
    const luminance = rgb => rgb.slice(0, 3).map(c => c / 255)
      .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, k) => sum + c * [0.2126, 0.7152, 0.0722][k], 0);
    const [light, dark] = [luminance(colour), luminance(other)].sort((a, b) => b - a);
    return (light + 0.05) / (dark + 0.05);
  }

  /** The colour behind the text of `element`: its background over those around it, as far as each lets through. */
  function groundOf(element) {
    const layers = [];
    for (let at = element; at; at = at.parentElement) {
      layers.push(rgba(getComputedStyle(at).backgroundColor));
      if (layers[layers.length - 1][3] === 255) break;
    }
    return layers.reverse().reduce((below, [r, g, b, a]) =>
      [r, g, b].map((c, k) => (c * a + below[k] * (255 - a)) / 255), [255, 255, 255]);
  }

  /** Text on the screen with less contrast than `least` with its background, in the theme in force: each colour and
   *  background once, as [contrast, the element's selector, its first words]. */
  function lowContrast(least) {
    const found = new Map(), texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const element = texts.currentNode.parentElement, words = texts.currentNode.textContent.trim();
      if (!words || !element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const ratio = contrast(rgba(getComputedStyle(element).color), groundOf(element));
      const name = element.localName + [...element.classList].map(c => '.' + c).join('');
      if (ratio < least) found.set(name, [Math.round(ratio * 100) / 100, name, words.slice(0, 30)]);
    }
    return [...found.values()];
  }

  /** Each place in the first element that matches `selector` where the page says to run lake build :blueprint
   *  (runLakeBuild in js/app/details.js), found by the command's text, with the folds around it opened: the words
   *  before the command, from the start of its paragraph or note, and after it; whether the command has a line of
   *  its own, and a monospace font; and, in the light theme and in the dark, [font weight, colour [r, g, b],
   *  contrast with the background] of the command and of the last element before it whose text is `folder` (null
   *  for none), with the colour of the words around them. */
  function lakeAdvice(selector, folder) {
    const place = one(selector);
    const commands = place ? [...place.querySelectorAll('code')] : [];
    return commands.filter(code => code.textContent === 'lake build :blueprint').map(command => {
      for (let fold = command.closest('details'); fold; fold = fold.parentElement.closest('details')) fold.open = true;
      const block = command.closest('p, div'), before = document.createRange(), after = document.createRange();
      before.setStart(block, 0);
      before.setEndBefore(command);
      after.setStartAfter(command);
      after.setEnd(block, block.childNodes.length);
      const words = range => range.toString().replace(/\s+/g, ' ').trim();
      const box = command.getBoundingClientRect();
      const ownLine = before.getBoundingClientRect().bottom <= box.top + 1 &&
        (!words(after) || after.getBoundingClientRect().top >= box.bottom - 1);
      const named = [...block.querySelectorAll('*')].filter(element => element.textContent === folder &&
        element.compareDocumentPosition(command) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || null;
      const root = document.documentElement, theme = root.dataset.theme, looks = {};
      for (const scheme of ['light', 'dark']) {
        root.dataset.theme = scheme;
        const ground = groundOf(block);
        const look = element => {
          const style = getComputedStyle(element), colour = rgba(style.color).slice(0, 3);
          return [+style.fontWeight, colour, Math.round(contrast(colour, ground) * 100) / 100];
        };
        looks[scheme] = { command: look(command), folder: named && look(named),
          words: rgba(getComputedStyle(block).color).slice(0, 3) };
      }
      if (theme === undefined) delete root.dataset.theme;
      else root.dataset.theme = theme;
      return { before: words(before), after: words(after), ownLine, looks,
        mono: /mono/i.test(getComputedStyle(command).fontFamily) };
    });
  }

  /* ---------------------------------------------------------------- same_reading.py and hostile.py */

  /** The traces of Lake that the page read, as [path, text], as far as it kept them. */
  const tracesRead = () => state().source.files.filter(file => file.path.endsWith('.trace'))
    .map(file => [file.path, file.text]).sort((a, b) => (a[0] < b[0] ? -1 : 1));

  /** The places that the compiled blueprint notes, `% at …` lines, in the files the page read. */
  const placesRead = () => state().source.files.flatMap(file => file.text.split('\n'))
    .filter(line => line.startsWith('% at ')).sort();

  /* ---------------------------------------------------------------- editing.py and hostile.py */

  /** The page has finished Apply: it wrote the files and read the project again. */
  const hasApplied = () => isIdle() && !one('.staged') && !one('[data-act="apply"]');

  /** [statement, size] of a result, as read from the files; null for a size that is not set. */
  function statementAndSize(label) {
    const node = graph().nodes[graph().idIndex.get(label)];
    return [node.statement, node.size || null];
  }

  /* ---------------------------------------------------------------- page.py, hostile.py and progress.py */

  const cachedProjects = () => window.LEANBROWSE_INDEX || [];
  const hasLibraryNames = source => isReady() && project().lib.source === source;

  /** The last library name marked in the Lean source, a link to its documentation. */
  function lastLibraryLink() {
    const link = all('#detail pre.lean a.lx').pop();
    return { href: link.href, target: link.target, cursor: getComputedStyle(link).cursor };
  }

  /** The names that are links in the Lean source of the side panel: [text, Lean name of the result] each. */
  const codeLinks = () => all('#detail pre.lean a.ld')
    .map(link => [link.textContent, graph().nodes[+link.dataset.n].name]);

  /** How recursive results are marked on their boxes, and the red pill (partial or unsafe) of the chosen one in the
   *  side panel, if it has one. */
  function recursionMarks() {
    const colour = element => getComputedStyle(element).color;
    return {
      boxes: all('#map .nd .rec').map(e => ({ risky: e.classList.contains('risk'), colour: colour(e) })),
      pills: all('#detail .pill.risk').map(e => ({ text: e.textContent, colour: colour(e), tip: e.title })),
    };
  }

  /** What the display hints of the example project changed on the map. */
  function hintEffects() {
    const cluster = one('#map .grp.cl');
    const height = name => all('#map .nd').find(e => e.textContent.includes(name)).offsetHeight;
    return {
      clusterTitle: cluster && cluster.querySelector('.gt').textContent,
      clusterCount: cluster && cluster.querySelector('.gc').textContent,
      largeHeight: height('Addition is commutative'),
      normalHeight: height('zero_add'),
    };
  }

  /** The colour a result's box is drawn in. */
  function boxColour(name) {
    const box = all('#map .nd').find(e => e.querySelector('span').textContent === name);
    return box.style.getPropertyValue('--c');
  }

  /** The settings in force, and the choices saved in this browser. */
  function look() {
    return {
      view: state().view,
      level: state().level,
      byKind: document.body.classList.contains('by-kind'),
      dark: getComputedStyle(document.body).colorScheme === 'dark',
      palette: one('[data-pref="palette"] [aria-pressed="true"]').dataset.v,
      saved: localStorage.getItem('lb-choices'),
      settingsOpen: one('#settings').open,
    };
  }

  const forgetChoices = () => localStorage.removeItem('lb-choices');
  const changeSharedSettings = settings => { window.LEANBROWSE_CONFIG = settings; };

  /** Nothing reaches past the right edge of the window. */
  function fitsTheWidth() {
    const isInside = element => !element.offsetWidth || element.getBoundingClientRect().right <= innerWidth;
    return document.documentElement.scrollWidth <= innerWidth && all('#top > *').every(isInside);
  }

  /** The Settings box lies inside the window and holds the “how much to draw” controls. */
  function settingsFit() {
    const box = one('#settings').getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && !!one('#settings [data-level]').offsetWidth;
  }

  function selectMainResult() {
    select(graph().tier.findIndex(tier => tier === 0), true);
  }

  /** On a phone: where the details lie, and where the selected result ends. */
  function detailSheet() {
    const sheet = one('#detail').getBoundingClientRect();
    const result = one('#map .nd.sel').getBoundingClientRect();
    return { top: sheet.top, height: sheet.height, resultBottom: result.bottom };
  }

  /** The entries of the open project menu, as [id, text]. */
  const projectMenu = () => all('#project-menu [data-project]')
    .map(entry => [entry.dataset.project, entry.innerText.replace(/\s+/g, ' ')]);

  /** A note as it shows, or null if there is none: its text, whether it shows, how many lines it takes, whether it
   *  reaches past its box or the window, and in `links` each of its links: [text, href, target, rel, the weight of its
   *  font, how many boxes it takes]. */
  function noteShown(selector) {
    const note = one(selector);
    if (!note) return null;
    const range = document.createRange();
    range.selectNodeContents(note);
    let lines = 0, last = -Infinity;
    for (const top of [...range.getClientRects()].map(rect => rect.top).sort((a, b) => a - b)) {
      if (top - last > 4) lines += 1;            // a piece in bold or in a link starts a little lower, not a line
      last = top;
    }
    const box = note.getBoundingClientRect();
    return {
      text: note.textContent.replace(/\s+/g, ' ').trim(),
      shown: !!note.offsetWidth,
      lines,
      overflows: note.scrollWidth > note.clientWidth || box.left < 0 || box.right > innerWidth,
      links: [...note.querySelectorAll('a')].map(a => [a.textContent, a.getAttribute('href'), a.target, a.rel,
        +getComputedStyle(a).fontWeight, a.getClientRects().length]),
    };
  }

  /** From now on, keep what the page says while it opens a project: loadingSaid() gives it back. Before the reader
   *  runs, which lets the page draw nothing, note whether the browser has drawn since the page said so. */
  function watchLoading() {
    const box = one('#loading'), said = window.loadingSaid = [], reader = window.LeanBrowseParser;
    let frames = 0;
    new MutationObserver(() => {
      const text = box && !box.hidden ? box.querySelector('p').textContent.trim().replace(/\s+/g, ' ') : null;
      if (text && text !== said[said.length - 1]) said.push(text);
      frames = 0;
      requestAnimationFrame(() => { frames += 1; });
    }).observe(box, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['hidden'] });
    const sayIfDrawn = () => said.push(box && !box.hidden && box.offsetWidth && frames ? 'drawn' : 'not drawn');
    const { parseProject } = reader, { readingBudget } = window.LeanBrowseConfig;
    window.LeanBrowseConfig.readingBudget = name => {        // the first thing before the list of a folder is gone through
      sayIfDrawn();
      return readingBudget(name);
    };
    reader.parseProject = (...given) => {
      sayIfDrawn();
      if (getComputedStyle(one('#loading button')).visibility === 'visible') said.push('a button that does nothing now');
      return parseProject(...given);
    };
  }
  const hasReadAgain = () => isReady() && window.loadingSaid.length > 0;
  const loadingSaid = () => [...window.loadingSaid];

  // The page's own messages, warnings and explanations, by where they show. Inside them, what a project wrote (a
  // statement, a docstring, Lean code) is not counted.
  const MESSAGES = [
    ['the details panel', '#detail-body :is(.note, .libnote, .how, .lede, p.none, .libnames > p, .staged)'],
    ['the warning over Map and Focus', '.from-text'],
    ['To check', '#view-check > p, #check-body section > p'],
    ['the line over Focus', '#focus-msg'],
    ['the message while a project opens', '#loading:not([hidden])'],
    ['the message at the bottom', '#toast'],
    ['the start screen', '#empty, #focus-empty'],
    ['the project menu', '#project-menu .open-note'],
    ['Settings', '#settings :is(.opts span, p)'],
    ['the hint over the map', '.keyhint'],
  ];
  const NOT_MESSAGES = '.math, pre, .doc';

  /** Each block of text in the page's own messages that is in the page, shown or in a closed fold, as [where, its
   *  text]. A block is what reads as one paragraph: the text between the edges of boxes laid out as blocks, such as
   *  a paragraph, an item of a list, a line of its own, or a heading. */
  function messageBlocks() {
    const blocks = [], counted = new Set();
    for (const [where, selector] of MESSAGES) {
      for (const message of all(selector)) {
        if ([...counted].some(outer => outer.contains(message))) continue;
        counted.add(message);
        let text = '';
        const end = () => {
          const block = text.replace(/\s+/g, ' ').trim();
          if (block) blocks.push([where, block]);
          text = '';
        };
        const walk = node => {
          if (node.nodeType === Node.TEXT_NODE) text += node.data;
          if (node.nodeType !== Node.ELEMENT_NODE || node.matches(NOT_MESSAGES)) return;
          const display = getComputedStyle(node).display;
          if (display === 'none') return;
          const isBlock = !/^(inline|contents)/.test(display) || node.localName === 'br';
          if (isBlock) end();
          node.childNodes.forEach(walk);
          if (isBlock) end();
        };
        walk(message);
        end();
      }
    }
    return blocks;
  }

  /** Where each element that matches lies in the window, as [left, top, right, bottom]: zeros when it is hidden. */
  const boxes = selector => all(selector).map(element => {
    const box = element.getBoundingClientRect();
    return [box.left, box.top, box.right, box.bottom];
  });

  /** The selected result's arrows, in the order they are drawn: the last is on top. */
  function arrowsOfSelected() {
    return all('#map .overlay g path').map(arrow => {
      const isDotted = getComputedStyle(arrow).strokeDasharray !== 'none';
      const head = one(arrow.getAttribute('marker-end').slice(4, -1) + ' path');
      const isHollow = getComputedStyle(head).stroke !== 'none';
      return (isDotted ? 'dotted' : 'solid') + (isHollow ? ' hollow' : ' filled');
    });
  }

  /** How many arrows the map draws and how many of them it hides, and the same for the counts on them. */
  function arrowsOnMap() {
    const arrows = all('#map .edges g path');
    const isHidden = element => getComputedStyle(element).display === 'none';
    const counts = all('#map .edges text');
    return { all: arrows.length, hidden: arrows.filter(isHidden).length, counts: counts.length,
      hiddenCounts: counts.filter(isHidden).length };
  }

  /* ---------------------------------------------------------------- progress.py */

  /** Each result on the map, by its id: the colour it is drawn in (--c), whether its box shows maths, and the
   *  box's text. */
  function resultBoxes() {
    const boxes = {};
    for (const box of all('#map .nd[data-n]')) {
      const node = graph().nodes[+box.dataset.n];
      boxes[node.id] = { colour: box.style.getPropertyValue('--c'), hasMaths: !!box.querySelector('.katex'),
        text: box.textContent };
    }
    return boxes;
  }

  /** The legend of progress in Settings: each state's word, its colour as drawn, and the contrast of that with the
   *  panel behind it. */
  function progressLegend() {
    return all('#set-legend .p-demo').map(demo => {
      const glyph = demo.querySelector('.gly'), colour = getComputedStyle(glyph).backgroundColor;
      return { word: demo.textContent, colour, contrast: contrast(rgba(colour), groundOf(one('#settings'))) };
    });
  }

  /** The remarks next to the kind of the chosen result: [text, class]. */
  const pills = () => all('#detail .d-kind .pill').map(pill => [pill.textContent, pill.className]);

  /** Change a field of a result, or the stats of the project, as the reader would set them; then show the details
   *  again, and after the stats also the controls over the views. To show states that the small project cannot
   *  reach on its own. */
  function fakeField(label, field, value) {
    const node = graph().nodes[graph().idIndex.get(label)];
    node[field] = value;
    window.LeanBrowse.renderDetails();
  }
  function fakeStats(stats) {
    Object.assign(project().stats, stats);
    window.LeanBrowse.renderDetails();
    window.LeanBrowse.showControls();
  }

  /** Set the flags of the link from one result to another. */
  function setLinkFlags(user, used, flags) {
    const [a, b] = [user, used].map(label => graph().idIndex.get(label));
    graph().out[a].set(b, flags);
  }

  /** Record what the page hands to LBText.useMacros, in window.__macros. */
  function watchMacros() {
    window.LBText.useMacros = macros => { window.__macros = macros; };
  }
  const macrosUsed = () => window.__macros;

  /* ---------------------------------------------------------------- large_project.py: the walk */

  /** A main result that uses at least two others and is used by at least one, or null. */
  function resultToVisit() {
    const G = graph();
    const number = G.tier.findIndex((tier, i) => tier === 0 && G.out[i].size > 1 && G.in[i].size > 0);
    if (number < 0) return null;
    const node = G.nodes[number];
    return { number, short: node.short, name: node.name, hasMaths: /\$|\\\(|\\\[/.test(node.statement || '') };
  }

  /** The selected result as the map and the side panel show it, or null when none is drawn as selected. */
  function selectedResult() {
    const box = one('#map .nd.sel');
    if (!box) return null;
    const node = graph().nodes[state().selected];
    const drawn = box.getBoundingClientRect();
    const map = one('#map').getBoundingClientRect();
    return {
      name: node.name,
      id: node.id,
      offCentreX: Math.abs(drawn.left + drawn.width / 2 - (map.left + map.width / 2)),
      offCentreY: Math.abs(drawn.top + drawn.height / 2 - (map.top + map.height / 2)),
      links: all('#map .overlay g path').length,             // a <path> outside the <g> is an arrowhead
      formulas: all('#detail .katex').length,
      sources: all('#detail pre.lean').length - (node.parts || []).length,
      glossaryHints: all('#detail .gl').length,
      address: decodeURIComponent(location.hash),
    };
  }

  const shownGraph = () => graph().view(state().level);

  /** How many results the selected one uses or is used by, as drawn. */
  function neighbourCount() {
    const view = shownGraph();
    const selected = state().selected;
    return view.out[selected].length + view.in[selected].length;
  }

  /** A result the selected one needs through another, and how many lie on the chains from one to the other, both
   *  included; or null. */
  function indirectNeed() {
    const G = graph();
    const view = shownGraph();
    const selected = state().selected;
    const far = [...G.cone(view, selected, 'needs', 3)].find(([, distance]) => distance >= 2);
    if (!far) return null;
    const number = far[0];
    return { number, name: G.nodes[number].name, between: G.between(view, selected, number).length };
  }

  /** Whether Read shows the selected result on screen, and how many formulas it typeset there; or null. */
  function readPosition() {
    const card = one('#read-body .rc.sel');
    if (!card) return null;
    const { top } = card.getBoundingClientRect();
    return { visible: top >= 0 && top < innerHeight, formulas: card.querySelectorAll('.katex').length };
  }

  /** Draw the whole map again with every box open. flow: AUTO, RIGHT or DOWN. */
  function drawEverything(flow) {
    const mapView = window.LeanBrowse.mapView;
    mapView.flow = flow;
    mapView.needsFit = true;
    mapView.layouts.clear();
    return mapView.setDepth(99);
  }

  /** The count labels on the map, and how many pairs of them overlap. */
  function countLabels() {
    const boxes = all('#map svg text').map(e => e.getBBox());
    let overlapping = 0;
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) {
        const inWidth = a.x < b.x + b.width && b.x < a.x + a.width;
        const inHeight = a.y < b.y + b.height && b.y < a.y + a.height;
        if (inWidth && inHeight) overlapping++;
      }
    });
    return { labels: boxes.length, overlapping };
  }

  /* ---------------------------------------------------------------- large_project.py: the whole project */

  /** A Lean file without its comments, and with | for [ and ] in its strings, so that no tag is seen in either. */
  function withoutComments(lean) {
    const literal = /'\\?"'|"(?:[^"\\]|\\[^])*"/y;           // the character " or a string
    let kept = '';
    let depth = 0;                                           // how many /- are open
    for (let i = 0; i < lean.length; i++) {
      literal.lastIndex = i;
      const [text] = !depth && literal.exec(lean) || [];
      if (text) {
        kept += text.replace(/[[\]]/g, '|');
        i += text.length - 1;
      } else if (lean.startsWith('/-', i)) {
        depth++;
        i++;
      } else if (depth && lean.startsWith('-/', i)) {
        depth--;
        i++;
      } else if (depth) {
        if (lean[i] === '\n') kept += '\n';
      } else if (lean.startsWith('--', i)) {
        const lineEnd = lean.indexOf('\n', i);
        i = (lineEnd < 0 ? lean.length : lineEnd) - 1;
      } else {
        kept += lean[i];
      }
    }
    return kept;
  }

  /** Where the bracket at `open` is closed, or -1. */
  function closingBracket(lean, open) {
    let depth = 0;
    for (let i = open; i < lean.length; i++) {
      if (lean[i] === '[') depth++;
      else if (lean[i] === ']') depth--;
      if (depth === 0) return i;
    }
    return -1;
  }

  /** 'simp, blueprint (uses := [a, b])' → ['simp', 'blueprint (uses := [a, b])'] */
  function splitAttributes(list) {
    const parts = [''];
    let depth = 0;
    for (const character of list) {
      if ('([{'.includes(character)) depth++;
      if (')]}'.includes(character)) depth--;
      if (character === ',' && !depth) parts.push('');
      else parts[parts.length - 1] += character;
    }
    return parts.map(part => part.trim());
  }

  // `attribute [blueprint …] a b` names declarations up to a blank line, or a line that starts another command
  const END_OF_NAMES = new RegExp(String.raw`\n[ \t]*\n|\n(?=[ \t]*(?:@\[|#|(?:end|namespace|section|open|variable|` +
    'universe|set_option|attribute|theorem|lemma|def|abbrev|instance|structure|class|inductive|example|' +
    String.raw`noncomputable|private|protected|public|mutual|import|macro|syntax|notation)\b))`);

  function countNames(lean) {
    const end = lean.search(END_OF_NAMES);
    return (lean.slice(0, end < 0 ? lean.length : end).match(/[^\s]+/g) || []).length;
  }

  /** The blueprint tags of a Lean file, as [{label, declarations}]; label is null where the tag gives none. */
  function tagsIn(lean) {
    const tags = [];
    for (const start of lean.matchAll(/@\[|^[ \t]*attribute\s*\[/gm)) {
      const open = lean.indexOf('[', start.index);
      const close = closingBracket(lean, open);
      if (close < 0) continue;
      const tag = splitAttributes(lean.slice(open + 1, close)).find(part => /^blueprint\??(?![\w'])/.test(part));
      if (!tag) continue;
      const label = /^blueprint\??\s*"((?:[^"\\]|\\.)*)"/.exec(tag);
      const declarations = start[0] === '@[' ? 1 : countNames(lean.slice(close + 1));
      tags.push({ label: label && label[1], declarations });
    }
    return tags;
  }

  /** The tags, counted without LeanBrowse's reader, and the results they make: one for each distinct label, and
   *  one for each declaration of a tag without a label. */
  function countTags(files) {
    const labels = new Set();
    let tags = 0, unlabelled = 0;
    for (const file of files) {
      if (!file.path.endsWith('.lean') || file.path.startsWith('scripts/')) continue;
      for (const { label, declarations } of tagsIn(withoutComments(file.text))) {
        tags += declarations;
        if (label === null) unlabelled += declarations;
        else labels.add(label);
      }
    }
    return { tags, results: labels.size + unlabelled };
  }

  /** The id of a result on a cycle that Lean does not allow, or null. Only the links the code shows count: a cycle
   *  through a link that only the author wrote is one Lean accepts (docs/algorithms.md, results in a cycle).
   *  Results that use one another in the code must all be in one mutual block, unless one of them is several
   *  declarations sharing a label (a later one may use what uses an earlier one). */
  function forbiddenCycle() {
    const nodes = project().nodes, view = graph().view(2);
    const inCode = view.out.map((uses, i) => [...uses].filter(j => !view.declared[i].has(j)));
    const { comp: cycleOf, count } = window.LeanBrowseGraph.scc(inCode);
    const members = Array.from({ length: count }, () => []);
    nodes.forEach((node, i) => members[cycleOf[i]].push(node));
    const isAllowed = cycle => cycle.length === 1 || cycle.some(node => node.parts) ||
      (cycle[0].mutual && cycle.every(node => node.mutual === cycle[0].mutual));
    const first = nodes.find((node, i) => !isAllowed(members[cycleOf[i]]));
    return first ? first.id : null;
  }

  /** How many dependencies the authors cite and the code scan did not find, although the citing result's code
   *  names the cited one. (Often it does not: the prose cites more than the proof uses.) */
  function citedNamedMissed(files) {
    const { config } = window.LEANBROWSE_DATA[state().id].source;
    const read = window.LeanBrowseParser.parseProject(files, { config, debug: true });
    const byId = new Map(read.nodes.map(n => [n.id, n]));
    const isNamed = ([citing, cited]) => {
      const { code, parts } = byId.get(citing);
      const name = byId.get(cited).name;
      const lastPart = name.slice(name.lastIndexOf('.') + 1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const asWord = new RegExp('(^|[^\\p{L}\\p{N}_.\'])' + lastPart + '($|[^\\p{L}\\p{N}_\'])', 'u');
      return asWord.test([code].concat((parts || []).map(part => part.code)).join('\n'));
    };
    return (read.stats.citedMissed || []).filter(isNamed).length;
  }

  /** What must hold for any project, whichever it is. Only for a cached copy: it needs the project's files. */
  function invariants() {
    const P = project();
    const { files } = window.LEANBROWSE_DATA[state().id];
    const counted = countTags(files);
    let drawnLinks = 0;
    for (const lines of graph().mapEdges(graph().view(2)).values()) {
      for (const line of lines) drawnLinks += line.n;
    }
    return {
      tags: counted.tags,
      expectedResults: counted.results,
      results: P.nodes.length,
      isComplete: P.nodes.every(n => n.group && n.code),
      withoutStatement: P.nodes.filter(n => !n.statement).length,
      hasUniqueLabels: new Set(P.nodes.map(n => n.id)).size === P.nodes.length,
      forbiddenCycle: forbiddenCycle(),
      links: graph().view(2).links,
      drawnLinks,
      cited: P.stats.citedTotal,
      citedFound: P.stats.citedRecovered,
      citedNamedMissed: citedNamedMissed(files),
    };
  }

  /* ---------------------------------------------------------------- samples.py, page.py */

  /** What the reader made of a project, in numbers, with its mode and the titles of its top-level groups. */
  function readerStats() {
    const { nodes, edges, tree, stats, warnings } = project();
    const count = condition => nodes.filter(condition).length;
    const resultsIn = group => group.children.reduce((sum, child) => sum + resultsIn(child), group.nodes.length);
    const unplaced = tree.children.find(group => group.title === 'Not placed in the blueprint');
    const kinds = {};
    for (const node of nodes) kinds[node.kind] = (kinds[node.kind] || 0) + 1;
    return {
      mode: stats.mode,
      declarations: stats.declarations,
      untagged: stats.unannotated,
      results: nodes.length,
      titled: count(n => n.title),
      withStatement: count(n => n.statement),
      withProof: count(n => n.proof),
      supporting: count(n => n.supporting),
      links: edges.length,
      linksBetweenFiles: edges.filter(([user, used]) => nodes[user].module !== nodes[used].module).length,
      cited: stats.citedTotal,
      citedFound: stats.citedRecovered,
      warnings: warnings.length,
      kinds,
      groups: tree.children.map(group => group.title),
      unplaced: unplaced ? resultsIn(unplaced) : null,
    };
  }

  /** The results as [label, Lean name] and the links as [user, used, …]. */
  const resultsAndLinks = () => ({ results: project().nodes.map(n => [n.id, n.name]), links: project().edges });

  return {
    isIdle, isReady, isShowing, isShowingFolder, isRefused, text, size, openProject, snapshot, placesRead, tracesRead, select,
    openEveryBox, lowContrast,
    testsAreDone, testResults, settings,
    foreignMarkup, tryInlineHandler, hostileFields, focusOn, hide, openLibraryFolds, lakeAdvice,
    hasApplied, statementAndSize,
    cachedProjects, hasLibraryNames, lastLibraryLink, codeLinks, recursionMarks, hintEffects, boxColour, look,
    forgetChoices,
    changeSharedSettings, fitsTheWidth, settingsFit, selectMainResult, detailSheet, projectMenu, noteShown,
    watchLoading, hasReadAgain, loadingSaid,
    messageBlocks, boxes,
    resultBoxes, progressLegend, pills, fakeField, fakeStats, setLinkFlags, watchMacros, macrosUsed,
    resultToVisit, selectedResult, arrowsOfSelected, arrowsOnMap, neighbourCount, indirectNeed, readPosition, drawEverything, countLabels,
    invariants, readerStats, resultsAndLinks,
  };
})();
