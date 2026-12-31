/* The state of the page, and small helpers that the other files use. js/app.js says how the files fit together.
 *
 * - A result (a tagged declaration) is known by its number: its place in state.graph.nodes. Such a number is called
 *   i or j. A group is a chapter, a section, a subsection, a subsubsection, a module or a cluster: whatever can be a
 *   box on the map. js/parser.js lists the fields of a project, a result and a group.
 * - HTML is built as text, by small functions. Project files are untrusted: every piece of text that comes from
 *   them goes through esc(), or through typeset(), texTitle() or lean(), which do the same.
 *
 * Needs: js/text.js; settings.js (colours), which loads after it, only once the page runs.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const { esc, tex, texTitle } = window.LBText;

  const state = {
    // The open project: filled by showProject() in open.js.
    id: null,               // a cached copy's id, 'local.…' (a folder opened here) or an id in server.projects
    project: null,          // the project, as js/parser.js read it
    graph: null,            // its dependency graph (js/graph.js)
    source: null,           // what it was read from: see the start of open.js
    searchText: [],         // for each result, what searching looks at: see searchText() in open.js

    // What the page shows.
    view: 'map',            // 'map', 'focus', 'read' or 'check'
    selected: null,         // the number of the chosen result, or null
    level: 1,               // how much detail: 0 main results, 1 all results, 2 supporting results too
    simplify: false,        // whether “Simplify links” is on: implied links are hidden
    readGroup: null,        // the id of the group shown in Read

    // Settings: see settings.js.
    config: null,           // the value of every setting; js/config.js lists them
    configProblems: [],     // mistakes found in the settings files, as sentences
    choices: {},            // what was clicked in this browser, for example { theme: 'dark' }

    // Editing: see edit-form.js.
    // tools/serve.py: its password for this page, --allow-edit, and what it serves, as [{ id, title, folder }]
    server: { token: null, editable: false, projects: [] },
    staged: new Map(),      // a result's edit.key → { changes, label, isOvertaken }: what “Apply” writes to this project
    editing: null,          // the edit.key of the result whose form is open, or null
    typed: {},              // what was typed in that form and not staged yet: field or hint → text
    isTypedOvertaken: false,       // whether the files have changed there since: see markOvertaken() in edit-form.js
    reviewing: false,       // whether the details panel shows the staged changes
    editError: '',          // why the last change was refused
    applyError: '',         // why the last “Apply” failed, and what it wrote, until the files are read again
  };
  const app = window.LeanBrowse = { state };

  // a site of one project, made by tools/website.py: no other project can be opened in it (css/app.css hides the menu
  // and “Open a folder…”)
  const isSite = document.documentElement.hasAttribute('data-site');

  /** Whether an id is that of a folder opened in the browser: see folderId() in open.js. No copy that tools/cache.py
   *  makes and no project of tools/serve.py has such an id. Only “local” is one of an earlier version of LeanBrowse. */
  const isFolder = id => /^local(\.|$)/.test(id);

  /** Whether tools/serve.py serves the open project. */
  const isServed = () => state.server.projects.some(project => project.id === state.id);

  /* ---------- the document ---------- */
  /** The first element that matches a CSS selector, in the page or in one element. */
  const $ = (selector, inside) => (inside || document).querySelector(selector);
  /** All of them, as an array. */
  const $$ = (selector, inside) => [...(inside || document).querySelectorAll(selector)];

  /** Show which of the buttons that match `selector` are on. */
  function setPressed(selector, isOn) {
    for (const button of $$(selector)) button.setAttribute('aria-pressed', isOn(button));
  }

  /** Show that the page is working. The checks wait for this mark to go: isIdle in tools/checks/in_page.js. */
  const busy = on => document.body.classList.toggle('busy', on);

  /** While a project opens, say over the page what it is doing; null: nothing any more. Nothing else can be clicked or
   *  have the focus meanwhile. `link`: as for toast(). Wait for it before work that keeps the browser from drawing: it
   *  is then on the screen. */
  function loading(what, link) {
    $('#loading').hidden = !what;
    for (const part of document.body.children) part.inert = !!what && part.id !== 'loading';
    if (!what) return undefined;
    $('#loading button').hidden = false;
    $('#loading p').textContent = what;
    if (link) $('#loading p').append(' ', anchor(link));
    // a hidden tab draws nothing, so do not wait for ever
    return new Promise(done => {
      requestAnimationFrame(() => setTimeout(done));
      setTimeout(done, 200);
    });
  }

  function anchor(link) {
    const more = document.createElement('a');
    if (link.act) more.dataset.act = link.act;
    else Object.assign(more, { href: link.href, target: '_blank', rel: 'noopener' });
    more.textContent = link.text;
    if (link.className) more.className = link.className;
    return more;
  }

  let toastTimer;
  const hideToast = () => { $('#toast').hidden = true; };
  /** Show a short message at the bottom of the page, for a few seconds or until it is closed. `link`: { text, href,
   *  className } of a page that says more, which opens in a new tab, or { text, act } for one of the ACTIONS in
   *  app.js. */
  function toast(message, untilClosed, link) {
    const text = $('#toast span');
    text.textContent = message;
    if (link) text.append(' ', anchor(link));
    $('#toast').classList.toggle('stays', !!untilClosed);
    $('#toast').hidden = false;
    clearTimeout(toastTimer);
    if (!untilClosed) toastTimer = setTimeout(hideToast, 3200);
  }

  /* ---------- words ---------- */
  /** The word that fits a number: plural(2, 'file') is 'files'. */
  const plural = (count, one, many) => (count === 1 ? one : many || one + 's');

  // The kinds of result, in the order of the legend. `slot`: which of five colours a kind gets when colours
  // show the kind; those without one stay grey. An axiom has the colour of the text in every palette.
  const KINDS = {
    definition: { letter: 'D', slot: 0, name: 'Definition' },
    lemma: { letter: 'L', slot: 1, name: 'Lemma' },
    theorem: { letter: 'T', slot: 2, name: 'Theorem' },
    proposition: { letter: 'P', slot: 3, name: 'Proposition' },
    corollary: { letter: 'C', slot: 4, name: 'Corollary' },
    axiom: { letter: 'X', colour: 'var(--fg)', name: 'Axiom' },
    instance: { letter: 'I', name: 'Instance' },
    structure: { letter: 'S', slot: 0, name: 'Structure' },
    external: { letter: 'E', name: 'From a library' },
    sublemma: { letter: 'L', slot: 1, name: 'Sublemma' },
    remark: { letter: 'R', name: 'Remark' },
    assumption: { letter: 'A', name: 'Assumption' },
  };

  // How far a result is: the states of js/graph.js (progressOf), in the order of the legend. Their colours are
  // fixed, the same in every palette (--progress-… in css/app.css), and each has a word, so that colour is never
  // the only sign.
  const PROGRESS = {
    unfinished: { word: 'blocked', help: 'Not finished, and something it needs is not finished either.' },
    ready: { word: 'ready to prove', help: 'Not finished, but everything it needs is finished, or is an axiom.' },
    resting: { word: 'finished, rests on gaps', help: 'Finished itself, but something it rests on is not finished, ' +
      'or is an axiom.' },
    finished: { word: 'fully finished', help: 'Finished, and so is everything it rests on.' },
    assumed: { word: 'assumed, not proved', help: 'An axiom: Lean accepts it without a proof.' },
  };

  /** The name a result is shown by: its title, or else the last part of its Lean name. */
  function label(node) {
    if (node.title) return node.title;
    return node.short.startsWith('instance@') ? 'instance · line ' + node.line : node.short;
  }

  /** That name as HTML: a title can hold maths. Without any link, for it stands in a box, a chip or a link. */
  const nameHtml = node => (node.title ? texTitle(node.title) : esc(label(node)));

  /** A result's kind and number, such as “Theorem 2.1”. A blueprint can name kinds that are not in the list. */
  function kindName(node) {
    const kind = KINDS[node.kind];
    return (kind ? kind.name : node.kind) + (node.number ? ' ' + node.number : '');
  }

  /** Sorts results into the order of the blueprint. */
  const byRank = (i, j) => state.graph.rank[i] - state.graph.rank[j];

  /* ---------- pieces of HTML ----------
   * Colour: an element with the style --c:<colour> is tinted with it; css/app.css makes the shades. */

  /** Blueprint LaTeX as HTML, with maths typeset and cross-references linked. */
  const typeset = latex => tex(latex, crossReference);

  /** A \ref to a result or a group. `withKind`: “Theorem 2.1” or “Chapter 2” instead of “2.1” or “2”, for \cref,
   *  \Cref and \autoref, which also call a subsection a section. */
  function crossReference(target, withKind) {
    const i = state.graph.idIndex.get(target);
    if (i !== undefined) {
      const node = state.graph.nodes[i];
      return `<a class="ref" data-n="${i}">${esc(withKind ? kindName(node) : node.number || label(node))}</a>`;
    }
    for (const group of state.graph.groups.values()) {
      if (group.label !== target) continue;
      const kind = group.kind === 'chapter' ? 'Chapter ' : 'Section ';
      const name = group.number ? (withKind ? kind : '') + group.number : group.title;
      return `<a class="ref" data-g="${group.id}">${esc(name)}</a>`;
    }
    return `<span class="ref missing" title="No result with this label">${esc(target)}</span>`;
  }

  /** The letter that stands for a result's kind. */
  function letterBadge(node) {
    const kind = KINDS[node.kind];
    return `<i class="gly">${kind ? kind.letter : '•'}</i>`;
  }

  /** The line that says what kind of result this is. `more`: HTML that follows on the same line. */
  function kindLine(i, more) {
    const node = state.graph.nodes[i];
    return `<div class="d-kind k-${esc(node.kind)}" style="--c:${app.colourOfResult(i)}">` +
      letterBadge(node) + esc(kindName(node)) + more + '</div>';
  }

  /** A link to a result. `note`: HTML that follows its name. */
  function chip(i, note) {
    const node = state.graph.nodes[i];
    return `<a class="lk k-${esc(node.kind)}" data-n="${i}" style="--c:${app.colourOfResult(i)}">` +
      `${letterBadge(node)}<span>${nameHtml(node)}</span>${note || ''}</a>`;
  }
  const chipWithKind = i => chip(i, `<small>${esc(kindName(state.graph.nodes[i]))}</small>`);

  /** A group's number and title, without any link, for it stands in a link or a search item. */
  const groupTitle = group => (group.number ? group.number + ' ' : '') + texTitle(group.title);

  /** The groups around something, as a row of links. */
  function breadcrumbs(groups) {
    const links = groups.map(group => `<a data-g="${group.id}">${groupTitle(group)}</a>`);
    return `<nav class="crumbs">${links.join('<span>›</span>')}</nav>`;
  }

  Object.assign(app, {
    isSite, isFolder, isServed, $, $$, setPressed, busy, loading, toast, hideToast,
    plural, KINDS, PROGRESS, label, nameHtml, kindName, byRank,
    typeset, crossReference, letterBadge, kindLine, chip, chipWithKind, groupTitle, breadcrumbs,
  });
})();
