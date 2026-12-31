/* The details panel on the right, its Lean source in a large window, and the cards that appear under the mouse.
 *
 * The panel shows one of three things: the changes about to be written (edit-form.js), everything about the
 * chosen result, or, with nothing chosen, an introduction to the project. A function that is named after a part
 * of the panel returns its HTML.
 *
 * Needs: shared.js, settings.js, js/text.js, js/graph.js, js/parser.js (what a link's flags mean); edit-form.js,
 * which loads after it, only once the page runs.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const { state, $, $$, plural, label, byRank, PROGRESS } = app;
  const { typeset, kindLine, chip, chipWithKind, groupTitle, breadcrumbs } = app;
  const { esc, lean, glossary, unchecked } = window.LBText;
  const { FLAGS } = window.LeanBrowseParser;

  function renderDetails() {
    const body = $('#detail-body');
    if ($('#source-box').open) $('#source-box').close();       // it shows code of the panel that goes
    $('#tip').hidden = true;                     // it may be about a word that goes
    if (state.reviewing) {
      body.innerHTML = app.reviewPanel();
      $('#detail').scrollTop = 0;
    } else if (state.selected == null) {
      body.innerHTML = startPanel();
      fillWhenOpened(body);
    } else {
      showResult(body, state.selected);
      $('#detail').scrollTop = 0;
    }
  }

  /* ---------- nothing chosen: the project ---------- */
  function startPanel() {
    const { meta, stats, tree } = state.project;
    const chapters = tree.children.filter(({ kind }) => kind !== 'cluster').length;
    return app.stagedBar() + '<div class="welcome">' +
      `<div class="eyebrow">${meta.author ? 'Lean project by ' + esc(meta.author) : 'Lean project'}</div>` +
      `<h2>${typeset(meta.title)}</h2>` +
      `<p class="lede">${stats.nodes.toLocaleString()} ${plural(stats.nodes, 'result')} ` +
      (chapters ? `in ${chapters} ${plural(chapters, 'chapter')}, ` : '') +
      `connected by ${stats.edges.toLocaleString()} links.</p>` + fromTextWarning(stats) + HOW_TO_EXPLORE +
      `<h3>Kinds of result</h3>${app.kindLegend()}` + progressSection() +
      finalResults() + aboutLinks(stats) + latexOnlyNote(stats) + warnings() + settingsProblems() + libraryNote() +
      libraryList() + '</div>';
  }

  const HOW_TO_EXPLORE = '<div class="how"><h3>How to explore</h3><ol>' +
    '<li><b>Open a box</b> on the map to see what is inside. Click its title bar to fold it again.</li>' +
    '<li><b>Click a result</b> to read its statement, its proof idea and the Lean code here.</li>' +
    '<li><b>Arrows point from what is needed to what uses it.</b> ' +
    'A number on an arrow counts the links it stands for.</li>' +
    '<li><b>A dotted arrow with a hollow head</b> is stated only by the author. The code does not show that link. ' +
    'In a number such as 7+2, the last part counts those.</li>' +
    '<li>Press <kbd>/</kbd> to search by name or by words in a statement.</li></ol>' +
    '<p class="none">To open a project of your own, or to prepare one, see ' +
    '<a href="docs/getting-started.md" target="_blank" rel="noopener">Getting started</a>.</p></div>';

  /** How far the results are, in words and in colour; when the map has other colours, a hint that Settings can
   *  colour it by progress. */
  function progressSection() {
    const how = app.showsProgress() ? '' : ' <small>Settings can colour the map by it</small>';
    return `<h3>Progress${how}</h3>${app.progressLegend()}`;
  }

  /** Main results that nothing uses: those the outline places first, the last in the blueprint first. */
  function finalResults() {
    const isFinal = i => state.graph.tier[i] === 0 && !state.graph.in[i].size;
    const unplaced = unplacedResults();
    const lastFirst = (i, j) => Number(unplaced.has(i)) - Number(unplaced.has(j)) || byRank(j, i);
    const finals = [...state.graph.nodes.keys()].filter(isFinal).sort(lastFirst);
    if (!finals.length) return '';
    const chips = finals.map(chipWithKind), what = `<small>main result${finals.length > 1 ? 's' : ''} that nothing uses</small>`;
    return `<h3>Final results <b>${chips.length}</b> ${what}</h3>` +
      `<div class="links">${chips.slice(0, 10).join('')}${more(chips.slice(10))}</div>`;
  }

  const UNPLACED = 'Not placed in the blueprint';     // the title of that chapter, in js/parser/outline.js

  /** The results in the chapter that the reader adds for those the blueprint's outline does not place. */
  function unplacedResults() {
    const chapters = state.project.tree.children, last = chapters[chapters.length - 1];
    const isUnplaced = state.project.stats.mode === 'leanarchitect' && last && last.title === UNPLACED;
    return new Set(isUnplaced ? state.graph.nodesIn(last.id) : []);
  }

  /** Short paragraphs, from pieces of HTML; those that are '' are left out. A new line between them keeps a space
   *  between their sentences in the text of the note that holds them. */
  const paragraphs = (...texts) => texts.filter(Boolean).map(text => `<p>${text}</p>`).join('\n');

  // Safari's file input leaves out .lake (open.js, pickFolderAsFiles), and so the build and the compiled blueprint.
  // The note on library names says so in these words; the warning about arrows from the text, “About the links”
  // and the notes .from-text (index.html) say it in their own.
  const USE_THE_BUILD = 'To use the build, open the project with <code>tools/serve.py</code>, or in Chrome, Edge ' +
    'or Firefox.';
  const LEFT_OUT = 'Safari does not hand over the <code>.lake</code> folder, where Lake keeps the build.';
  const SAFARI_LEFT_OUT = `${LEFT_OUT} ${USE_THE_BUILD}`;

  /** Near the top, when the arrows are not all Lean's own: the project has no compiled blueprint, or one that
   *  is out of date for some or all of its files, or lacks some (`uncompiled`). The notes .from-text over Map and Focus
   *  (index.html) say it in short. When Safari left .lake out, both say Safari's own words instead: the page cannot
   *  know whether there is a build, only that Safari would not hand one over, so building and reading the project
   *  again would not help. */
  function fromTextWarning({ compiledBlueprint, compiledStale, uncompiled }) {
    if (compiledBlueprint === 'used') return '';
    const isPartial = compiledBlueprint === 'partial';
    const heading = `<b>${isPartial ? 'Some arrows are' : 'The arrows are'} read from the source text, not from ` +
      'the compiled blueprint.</b>';
    const missing = 'Uses that Lean fills in silently, such as instances, can be missing, and so can uses through ' +
      'a library. A few arrows can be wrong.';
    const more = '<a href="docs/user-guide.md#arrows" target="_blank" rel="noopener">More about arrows</a>';
    if (state.source.lakeLeftOut) {
      const safari = 'Safari does not hand over the <code>.lake</code> folder, where Lake keeps the build, so the ' +
        'arrows are read from the text even if the project is built.';
      return `<div class="note warn">${paragraphs(heading, safari, missing, `${USE_THE_BUILD} ${more}`)}</div>`;
    }
    let why = 'This project has no blueprint compiled by LeanArchitect. ';
    let notCompiled = '';
    let fix = runLakeBuild('To draw Lean’s own graph, ');
    if (compiledBlueprint !== 'none') {
      notCompiled = uncompiled.length ? whyNotCompiled(uncompiled) : '';
      why = !isPartial || compiledStale.modules.length ? whyOutOfDate(isPartial, compiledStale) : '';
      // Lake's traces tell which files changed. Without them the dates decide, and as Lake rewrites only the
      // modules whose content changed, an old blueprint's older files would stay older.
      const blueprint = esc(state.project.meta.lakeRoot) + '.lake/build/blueprint';
      fix = compiledStale.byDates || compiledStale.isIncomplete ? `Delete the folder <code>${blueprint}</code>. ${runLakeBuild()}` : runLakeBuild();
    }
    const links = isPartial ? 'the links of their results' : 'the links';
    const inferred = `${why}So LeanBrowse inferred ${links} from the text of the Lean files, and from Lean’s build ` +
      'if one was found.';
    return `<div class="note warn">${paragraphs(heading, notCompiled, inferred, missing, `${fix} ${more}`)}</div>`;
  }

  /** Why the compiled blueprint is not used, or not for some Lean files (`isPartial`). */
  function whyOutOfDate(isPartial, { modules: { length: count }, byDates, isIncomplete }) {
    const which = isPartial ? `, for ${count} ${plural(count, 'Lean file')}` : '';
    if (isIncomplete) {
      return `The blueprint that LeanArchitect compiled is incomplete, and not used${which}: files of some results are ` +
        'missing or cut short. ';
    }
    let since = 'some Lean files have changed since. ';
    if (byDates) {
      since = 'some Lean files are newer. ';
    } else if (isPartial) {
      since = `${plural(count, 'it has', 'they have')} changed since, or ${plural(count, 'imports', 'import')} ` +
        'one that has. ';
    }
    return `The blueprint that LeanArchitect compiled is out of date, and not used${which}: ${since}`;
  }

  /** Which files with results the compiled blueprint has nothing of: the first three by name. */
  function whyNotCompiled(paths) {
    const count = paths.length;
    const named = paths.slice(0, 3).map(path => `<code>${esc(path)}</code>`).join(', ');
    return `The compiled blueprint has no part for ${count} ${plural(count, 'Lean file')} with results: ${named}` +
      `${count > 3 ? ` and ${count - 3} more` : ''}. Lake compiles a file only if its library imports it.`;
  }

  /** How to run lake build :blueprint, the same way in every message. Where Lake runs: “go to formal/, the folder
   *  of the lakefile, and run:” when that is a subfolder of the project, else “in the project’s folder, run:”,
   *  after `lead`, or as a sentence of its own. Then the command, on a line of its own, and `then`. The folder and
   *  the command are bold and coloured, and one click selects the command (.lake-command in app.css). The folder's
   *  name comes from the project's files. */
  function runLakeBuild(lead = '', then = `Then ${readAgain()}.`) {
    const { lakeRoot } = state.project.meta;
    const where = lakeRoot
      ? `go to <code class="lake-folder">${esc(lakeRoot)}</code>, the folder of the lakefile, and run:`
      : 'in the project’s folder, run:';
    const start = lead ? lead + where : where[0].toUpperCase() + where.slice(1);
    return `${start} <code class="lake-command">lake build :blueprint</code> ${then}`;
  }

  /** How to read the project again after a change to its files: it depends on how it was opened. */
  function readAgain() {
    if (app.isFolder(state.id)) return 'choose “Open a folder…” again';
    if (app.isServed()) return 'the page reads the project again by itself';
    return 'run <code>tools/cache.py</code> on it again';
  }

  function aboutLinks({ citedTotal, citedRecovered, guessedEdges, compiledBlueprint }) {
    const check = `As a check, the code shows the link for ${citedRecovered} of the ${citedTotal} ` +
      `${plural(citedTotal, 'citation')} of other results in statements and proof ideas (a result cited twice ` +
      'counts twice). The links of the others are drawn too, as dotted arrows, unless Lean’s compiled blueprint ' +
      'confirms them.';
    const guesses = `${guessedEdges} ${plural(guessedEdges, 'link is a guess', 'links are guesses')}, ` +
      `matched by spelling only, and ${plural(guessedEdges, 'is', 'are')} marked “likely”.`;
    return `<div class="note">${paragraphs('<b>About the links.</b> ' + linkSource(compiledBlueprint),
      notInCompiled(compiledBlueprint), citedTotal ? check : '', guessedEdges ? guesses : '')}</div>`;
  }

  /** Where the links come from: the source text and Lean's build, completed from and checked against
   *  LeanArchitect's compiled blueprint where that is up to date; the text alone when Safari left .lake out. */
  function linkSource(compiledBlueprint) {
    if (compiledBlueprint === 'used' || compiledBlueprint === 'partial') {
      const where = compiledBlueprint === 'partial' ? ', where it is up to date (see the warning above)' : '';
      return 'Dependencies are read from the Lean source text, and from Lean’s build if one was found, then ' +
        'completed from and checked against the blueprint that LeanArchitect compiled ' +
        `(<code>lake build :blueprint</code>)${where}.`;
    }
    if (state.source.lakeLeftOut) {                // Safari would not hand over a build (see fromTextWarning)
      return 'Dependencies are read from the Lean source text, not from the compiled blueprint: Safari does not ' +
        'hand over the <code>.lake</code> folder (see the warning above).';
    }
    return 'Dependencies are read from the Lean source text, and from Lean’s build if one was found, not from the ' +
      'compiled blueprint (see the warning above).';
  }

  /** How many links that compiled blueprint, where it is used, does not have; '' for none. */
  function notInCompiled(compiledBlueprint) {
    if (compiledBlueprint !== 'used' && compiledBlueprint !== 'partial') return '';
    const unconfirmed = state.project.edges.filter(edge => edge[2] & FLAGS.UNCONFIRMED).length;
    if (!unconfirmed) return '';
    return `${unconfirmed} ${plural(unconfirmed, 'link is', 'links are')} not in that blueprint, ` +
      `and ${plural(unconfirmed, 'is', 'are')} marked “not in Lean’s own graph”.`;
  }

  /** Statements that the blueprint writes in LaTeX only, with no Lean declaration: the map cannot show them. */
  function latexOnlyNote({ latexOnly: count }) {
    if (!count) return '';
    return `<div class="note">${count} ${plural(count, 'statement is', 'statements are')} written only in ` +
      'LaTeX, with no Lean declaration, and not drawn. Read shows them as text.</div>';
  }

  /** What the reader found wrong in the project's files. */
  function warnings() {
    const all = state.project.warnings;
    if (!all.length) return '';
    const items = all.map(warning =>
      `<li><code>${esc(warning.path)}:${warning.line}</code> ${esc(warning.text)}</li>`);
    const rest = items.slice(8);
    const what = plural(all.length, 'thing needs', 'things need');
    return `<div class="note warn"><b>${all.length} ${what} attention in the Lean files.</b> ` +
      `A display hint or tag field with a mistake is ignored.<ul>${items.slice(0, 8).join('')}</ul>` +
      `${more(rest, `<ul>${rest.join('')}</ul>`)}</div>`;
  }

  function settingsProblems() {
    const problems = state.configProblems;
    if (!problems.length) return '';
    const items = problems.map(problem => `<li>${esc(problem)}</li>`);
    const what = plural(items.length, 'mistake', 'mistakes');
    return `<div class="note warn"><b>${items.length} ${what} in the settings: the settings concerned are ignored.` +
      `</b><ul>${items.join('')}</ul></div>`;
  }

  /* ---------- one result ---------- */
  function showResult(body, i) {
    body.innerHTML = resultPanel(i);
    for (const name of $$('a.lx', body)) linkToDocs(name);
    const order = $('[data-order]', body);
    if (order) order.parentNode.addEventListener('toggle', () => fillOrder(order, i));
  }

  function resultPanel(i) {
    const node = state.graph.nodes[i];
    const around = state.graph.groupPath(node.group).slice(1).map(id => state.graph.groups.get(id));
    return app.stagedBar() + breadcrumbs(around) + kindLine(i, pills(i)) +
      `<h2>${node.title ? typeset(node.title) : esc(label(node))}</h2>` +
      `<div class="d-name"><code>${esc(node.name)}</code>` +
      `<button class="icon" data-copy="${esc(node.name)}" title="Copy the Lean name">copy</button></div>` +
      '<div class="d-actions"><button data-act="focus">Neighbourhood</button>' +
      '<button data-act="map">Show on map</button><button data-act="read">Read in context</button>' +
      `<button data-act="path">Path to…</button>${app.editButton(node)}</div>` +
      app.editSection(node) + unfinishedNote(node) + assumesNote(node) +
      (node.supporting ? `<div class="note"><b>Supporting detail.</b> ${esc(node.supporting)}</div>` : '') +
      statement(node) + links(i) + library(node) + source(i);
  }

  /** The remarks behind a result's kind: first, how far it is. `onlyMarks`: not when it is fully finished. */
  function pills(i, onlyMarks) {
    const node = state.graph.nodes[i];
    const pill = (cls, text, tip) => `<span class="pill${cls}" title="${esc(tip)}">${text}</span>`;
    const progress = state.graph.progress[i];
    let html = onlyMarks && progress === 'finished' ? '' : progressPill(progress);
    if (node.isPrivate) {
      html += pill('', 'private',
        'Its code says “private”: it is for use inside its own file. In a file that starts with “module”, ' +
        'results without the word can be private too, and have no such mark');
    }
    if (node.unchecked) {
      html += pill(' risk', node.unchecked, unchecked[node.unchecked]);
    } else if (node.recursive) {
      html += pill('', 'recursive', 'Its own Lean code uses it, because it is defined or proved by recursion. ' +
        'No arrow is drawn from a result to itself.');
    }
    return html;
  }

  /** How far a result is, in words, with the colour that progress has on the map. */
  function progressPill(progress) {
    const { word, help } = PROGRESS[progress];
    return `<span class="pill progress" style="--c:${app.colourOfProgress(progress)}" title="${esc(help)}">` +
      `${word}</span>`;
  }

  /** Lean names that end a sentence: the first eight, then “N more”, which opens to show the rest. */
  function someNames(names) {
    const codes = names.map(name => `<code>${esc(name)}</code>`), rest = codes.slice(8);
    if (!rest.length) return codes.join(', ') + '.';
    return codes.slice(0, 8).join(', ') + ',' + more(rest, `<span>${rest.join(', ')}.</span>`);
  }

  /** Why a result is not finished, when its own code does not say it all: declarations without a tag that it
   *  uses, or something that only Lean sees. */
  function unfinishedNote(node) {
    const by = node.unfinishedBy;
    if (!node.hasSorry || node.sorryInCode && !by.length) return '';
    if (!by.length) {
      return '<div class="note warn"><b>Not finished:</b> LeanArchitect’s compiled blueprint shows this, but its Lean ' +
        'code and the declarations it names have no sorry. Something that Lean finds by itself, such as an ' +
        'instance, is not finished.</div>';
    }
    const what = plural(by.length, 'a declaration', 'declarations'), are = plural(by.length, 'is', 'are');
    return `<div class="note warn"><b>Not finished:</b> it uses ${what} without a blueprint tag that ${are} ` +
      `not finished: ${someNames(by)}</div>`;
  }

  /** The axioms without a tag that a result uses: it rests on them. */
  function assumesNote({ assumes, hasAxiom, kind }) {
    const what = plural(assumes.length, 'an axiom', 'axioms');
    return (hasAxiom && kind !== 'axiom' ? '<div class="note warn"><b>Rests on an assumption:</b> one of the declarations ' +
      'that share its label is an axiom, assumed and never proved.</div>' : '') +
      (assumes.length ? `<div class="note warn"><b>Rests on an assumption:</b> it uses ${what} without a blueprint tag, ` +
      `assumed and never proved: ${someNames(assumes)}</div>` : '');
  }

  function statement(node) {
    let text = '<span class="none">No written statement; see the Lean source below.</span>';
    if (node.statement) text = typeset(node.statement);
    else if (node.doc) text = esc(node.doc);
    let html = `<section><h3>Statement</h3><div class="math">${text}</div></section>`;
    if (node.proof) {
      html += '<section><details open><summary><h3>Proof idea</h3></summary>' +
        `<div class="math">${typeset(node.proof)}</div></details></section>`;
    }
    return html;
  }

  /* ----- what it needs, and what uses it ----- */
  function links(i) {
    const needs = state.graph.out[i], usedBy = state.graph.in[i];      // result → the link's flags
    const chipWithNote = j => chip(j, `<small>${linkNote(needs.get(j))}</small>`);
    return '<section>' +
      linkList('Needs', [...needs.keys()].sort(byRank).map(chipWithNote),
        'It uses no other result of this project.') +
      linkList('Used by', [...usedBy.keys()].sort(byRank).map(chipWithKind),
        'Nothing in this project uses it. It is a final result or an unused helper.') +
      everythingBelow(i) + '</section>';
  }

  /** The first 14 show; the rest are folded away. */
  function linkList(title, chips, ifNone) {
    const heading = `<h3>${title} <b>${chips.length}</b></h3>`;
    if (!chips.length) return `${heading}<p class="none">${ifNone}</p>`;
    return `${heading}<div class="links">${chips.slice(0, 14).join('')}${more(chips.slice(14))}</div>`;
  }

  /** “N more”, which opens to show the rest of a list, so that no item is out of reach; '' when there is no
   *  rest. `html` shows those items: one after another unless given. */
  function more(rest, html = rest.join('')) {
    if (!rest.length) return '';
    return `<details class="more"><summary>${rest.length} more</summary>${html}</details>`;
  }

  /** Where a link was found, such as “statement + proof · cited”. */
  function linkNote(flags) {
    const has = flag => flags & FLAGS[flag];
    const places = [];
    if (has('STATEMENT')) places.push('statement');
    if (has('PROOF')) places.push('proof');
    return places.join(' + ') +
      (has('CITED') ? ' · cited' : '') +
      (has('GUESS') ? ' · likely' : '') +
      (has('VIA') ? ' · via helper' : '') +
      (has('GIVEN') ? ' · given in the tag' : '') +
      (has('BUILD') ? ' · recorded by Lean' : '') +
      (has('UNCONFIRMED') ? ' · not in Lean’s own graph' : '') +
      (has('AUTHOR') ? ' · not found in the code' : '');
  }

  /** Everything a result rests on, without the result itself, in an order where each comes after what it uses;
   *  results that use one another come together, in reading order, so the result need not be last. */
  const restsOn = i => state.graph.readingOrder(state.graph.view(2), i).filter(j => j !== i);

  function everythingBelow(i) {
    const below = restsOn(i);
    if (below.length <= 1) return '';            // what it needs is listed already
    // a result outside every chapter has no second group on its path, or a cluster there
    const chapters = new Set(below.map(j => state.graph.groups.get(state.graph.groupPath(state.graph.nodes[j].group)[1]))
      .filter(group => group && group.kind !== 'cluster')).size;
    const where = chapters ? ` in ${chapters} ${plural(chapters, 'chapter')}` : '';
    return `<details class="order"><summary>Everything it rests on: ${below.length} results${where}</summary>` +
      '<p class="none">In an order where each result comes after what it uses; results that use one another ' +
      'stand together, in reading order.</p>' +
      '<div class="links" data-order></div></details>';
  }

  /** Fill that list when it is opened: it can be long. */
  function fillOrder(list, i) {
    if (!list.innerHTML) list.innerHTML = restsOn(i).map(chipWithKind).join('');
  }

  /* ----- the Lean source ----- */
  function source(i) {
    const node = state.graph.nodes[i];
    const heading = node.external ? 'Where this project tags it' : 'Lean source';
    return `<section><details open><summary><h3>${heading}</h3>` +
      `<span class="src">${placeAndLength(node)}</span></summary>` +
      code(node, i, 0) + (node.parts ? otherParts(node.parts, i) : '') +
      '<p class="none">Hover a dotted word for a plain explanation. ' +
      'Names with a solid underline are results in this project.</p>' +
      libraryNote() + '</details></section>';
  }

  function otherParts(parts, i) {
    const sources = parts.map((part, k) =>
      `<p class="part-src"><code>${esc(part.name)}</code> · ${place(part)}</p>${code(part, i, k + 1)}`);
    return `<p class="none">${parts.length + 1} declarations share this label, ` +
      `and LeanArchitect makes one result of them. The others:</p>${sources.join('')}`;
  }

  /** File and line of a declaration: a link to the repository when the blueprint names one. */
  function place({ file, line }) {
    const text = `${esc(file)}:${line}`, { github } = state.project.meta;
    if (!github) return text;
    const path = file.split('/').map(encodeURIComponent).join('/');
    const address = `${github.replace(/\/$/, '')}/blob/HEAD/${path}#L${line}`;
    return `<a href="${esc(address)}" target="_blank" rel="noopener">${text}</a>`;
  }

  /** That place, and how many lines the code has. */
  function placeAndLength(declaration) {
    const lines = declaration.code.split('\n').length;
    return `${place(declaration)} · ${lines} ${plural(lines, 'line')}`;
  }

  /** A declaration's docstring and code. Where the reader found the name of a result that result i needs, it
   *  is a link. In the details panel, `part` says which declaration of the result it is, 0 for its own and k for
   *  its k-th part, for the button under the code that shows it in the large window. That window leaves it out. */
  function code(declaration, i, part) {
    const { doc, attrs, resultNames } = declaration, needs = state.graph.out[i];
    const links = [];
    for (let k = 0; k < resultNames.length; k += 3) {
      if (needs.has(resultNames[k + 2])) links.push(...resultNames.slice(k, k + 3));
    }
    const pre = '<pre class="lean">' +
      (attrs.length ? `<span class="lc">@[${esc(attrs.join(', '))}]</span>\n` : '') +
      lean(declaration.code, links, declaration.x) + '</pre>';
    return (doc ? `<p class="doc">${esc(doc)}</p>` : '') +
      (part === undefined ? pre : `<div class="lean-preview">${pre}${expandButton(part)}</div>`);
  }

  const expandButton = part => `<button class="icon expand" data-expand="${part}" ` +
    'title="Show the Lean source in a large window" aria-label="Show the Lean source in a large window">' +
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" ' +
    'stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9"/>' +
    '</svg></button>';

  /* ----- the Lean source in a large window ----- */
  let opener = null;                             // the button that opened it

  /** Show a declaration in #source-box, made by code() as in the details panel: one of the chosen result, for the button
   *  under its code there, or an untagged one, for its button in To check. */
  function showSource(button) {
    const i = state.selected, node = state.graph.nodes[i], part = +button.dataset.expand, k = button.dataset.untaggedSource;
    const declaration = k ? state.project.untagged[k] : part ? node.parts[part - 1] : node;
    const box = $('#source-box'), holder = $('.sb-code', box);
    $('#source-title').innerHTML = `<code>${esc(declaration.name)}</code>`;
    $('.src', box).innerHTML = placeAndLength(declaration);
    holder.innerHTML = code(declaration, i);
    for (const name of $$('a.lx', holder)) linkToDocs(name);
    // a dialog is drawn above everything outside it: the cards under the mouse go into it while it is open
    box.append($('#hover'), $('#tip'));
    opener = button;
    box.showModal();
    const pre = $('pre.lean', holder);
    pre.tabIndex = 0;                            // so that the keys scroll the code
    pre.focus();
  }

  $('#source-box').addEventListener('close', () => {
    $('#toast').before($('#hover'), $('#tip'));
    $('#hover').hidden = $('#tip').hidden = true;
    if (opener && opener.isConnected) opener.focus();
    opener = null;
  });

  /* ---------- names from a library (Mathlib and others) ----------
   * Such a name is recorded as { n: name, m: module, k: kind, u: page }. state.project.lib says how they were found:
   * from the project's own build, from the online index, or not at all. */
  function libraryOf(moduleName) {
    const top = (moduleName || '').split('.')[0];
    return /^(Init|Std|Lean)$/.test(top) ? 'Lean core' : top;
  }

  /** The address of a name's page in the online docs, or null when there is none; with n: '', that of the module m. The name's module comes from the
   *  project's files, and its page from the online index: neither may lead out of the folder of the docs. */
  function docsPage(name) {
    const { base, hosted } = state.config.docs, parts = name.m.split('.');
    if (!name.u && name.n.startsWith('_private.')) return null;  // the docs leave private declarations out
    if (!name.u && !hosted.includes(parts[0])) return null;
    const encoded = text => encodeURIComponent(text.toWellFormed());       // half a character has no address
    const page = name.u || `${parts.map(encoded).join('/')}.html${name.n && '#' + encoded(name.n)}`;
    return new URL(base + page).href.startsWith(new URL(base).href) ? base + page : null;
  }

  /** Make a library name in the code a real link, which can also be opened in a new tab or copied. */
  function linkToDocs(element) {
    const address = docsPage(state.project.libs[+element.dataset.x]);
    if (!address) return;
    element.href = address;
    element.target = '_blank';
    element.rel = 'noopener';
  }

  /** The project's Mathlib, { name, rev }, if it uses Mathlib. */
  const findMathlib = () => (state.project.meta.packages || []).find(dependency => dependency.name === 'mathlib');

  /** The online docs exist only for the newest Mathlib, which need not be the one a project uses. */
  function docsCaveat() {
    const mathlib = findMathlib();
    const version = mathlib ? `and this project uses Mathlib ${esc(mathlib.rev)}`
      : 'which may not be the version this project uses';
    return `They describe the newest Mathlib, ${version}, ` +
      'so a page can differ from what the project sees, or be missing.';
  }

  /** Where library names come from, or how to get them. In Safari, building and opening the folder again would not
   *  help: Safari does not hand over the build. */
  function libraryNote() {
    const { lib } = state.project, mathlib = findMathlib(), inSafari = state.source.lakeLeftOut;
    const version = mathlib ? ` This project uses Mathlib ${esc(mathlib.rev)}.` : '';
    if (lib.source === 'build') return buildNote(lib);
    if (lib.source === 'index') {
      const heading = '<b>Library names here are matched by name, not checked.</b>';
      const matched = 'Names with a green dashed underline were looked up in the online Mathlib docs of ' +
        `${esc(lib.indexDate)}; click one to open its page there.${version} ` +
        'A name can be missed or wrong, and its module may have moved since.';
      const exact = inSafari ? `For exact results, use the build. ${SAFARI_LEFT_OUT}`
        : runLakeBuild('For exact results, ');
      return `<div class="none libnote">${paragraphs(heading, matched, exact)}</div>`;
    }
    // the two ways to identify them, as a list
    const [lead, build] = inSafari
      ? [`This project has no Lean build that LeanBrowse can read. ${LEFT_OUT}`,
        `${USE_THE_BUILD} ${runLakeBuild('If the project has no build yet, ', 'A build is exact, and works offline.')}`]
      : lib.unreadModules
        ? ['This project has a Lean build, but LeanBrowse cannot read it (see the warning above).',
          'For exact results, look for a newer LeanBrowse, which may read it.']
        : ['This project has no Lean build that LeanBrowse can read.',
          runLakeBuild('', `Then ${readAgain()} (exact, works offline).`)];
    const index = 'Or <a data-act="online-index">use the online Mathlib index</a>. ' +
      'The online index needs an internet connection, downloads about 6 MB, and matches by name ' +
      `against the latest Mathlib docs, which may differ from the version this project uses.${version}`;
    return '<details class="libnote"><summary>Library names (Mathlib and others) are not identified</summary>' +
      `<div class="none">${paragraphs(lead)}\n<ul><li>${build}</li>\n<li>${index}</li></ul></div></details>`;
  }

  function buildNote({ builtModules, modules, staleModules }) {
    const built = builtModules < modules ? ` (${builtModules} of ${modules} files built)` : '';
    const recorded = 'Names with a green dashed underline come from a library, ' +
      `as recorded by this project’s Lean build${built}.`;
    const docs = `Click one to open its page in the online docs. ${docsCaveat()}`;
    const stale = staleModules.length ? `${staleModules.length} ` +
      `${plural(staleModules.length, 'file has', 'files have')} changed since the last build and may show few ` +
      `or none. ${runLakeBuild()}` : '';
    return `<div class="none libnote">${paragraphs(recorded, docs, stale)}</div>`;
  }

  /**
   * On the start panel: the library names in the code of the results, with a fold for each part of Mathlib (the
   * second part of a module's name, such as MeasureTheory) and for each other library, then for each module, then
   * each name with the results that use it. '' when there are none, or the names are not identified: libraryNote()
   * says why.
   */
  function libraryList() {
    const { lib, libs } = state.project;
    if (lib.source === 'none' || !libs.length) return '';
    const { groups, libraries, modules } = libraryGroups();
    const counts = libraries.map(([library, count]) => ` · ${esc(library)} ${count.toLocaleString()}`).join('');
    const isPartial = lib.builtModules < lib.modules || lib.staleModules.length;
    const how = lib.source !== 'build'
      ? `Matched by name against the online Mathlib docs of ${esc(lib.indexDate)}: ` +
        'some names are missed and some can be wrong.'
      : 'As this project’s Lean build recorded them' +
        (isPartial ? '; names in files that are not built, or have changed since, can be missing.' : '.');
    const folds = groups.map((group, g) =>
      libraryFold(`group ${g}`, `${esc(group.title)} <small>${namesIn(group.count, group.modules.length)}</small>`));
    return '<div class="libnames">' +
      `<h3>Library names in its results’ code <b>${libs.length.toLocaleString()}</b> ` +
      `<small>from ${modules.toLocaleString()} ${plural(modules, 'module')}${counts}</small></h3>` +
      `<p class="none">${how}</p>${folds.join('')}</div>`;
  }

  const namesIn = (names, modules) =>
    `${names.toLocaleString()} ${plural(names, 'name')} in ${modules} ${plural(modules, 'module')}`;

  /** A Lean name or a module as HTML that a narrow panel breaks after a dot rather than inside a word. */
  const breakable = text => esc(text).replace(/\./g, '.<wbr>');

  /** A fold of that list. `what` says what fills it when it first opens (fillLibraryFold): Mathlib can give
   *  thousands of names. */
  const libraryFold = (what, summary, holder = '<div></div>') =>
    `<details data-lib="${what}"><summary>${summary}</summary>${holder}</details>`;

  /** Fill each fold of the library list in `inside` when it first opens. */
  function fillWhenOpened(inside) {
    for (const fold of $$('details[data-lib]', inside)) {
      fold.addEventListener('toggle', () => fillLibraryFold(fold), { once: true });
    }
  }

  /** A part of Mathlib or a library gets its modules; a module its names; a name the results that use it. */
  function fillLibraryFold(fold) {
    const { libs } = state.project, { groups, usersOf } = libraryGroups();
    const [what, a, b] = fold.dataset.lib.split(' '), holder = fold.lastElementChild;
    if (what === 'group') {
      holder.innerHTML = groups[a].modules.map(([module, names], k) => libraryFold(`module ${a} ${k}`,
        `${breakable(module)} <small>${names.length} ${plural(names.length, 'name')}</small>`, '<ul></ul>'))
        .join('');
    } else if (what === 'module') {
      holder.innerHTML = groups[a].modules[b][1].map(x => {
        const users = usersOf[x].length;
        return `<li><a class="lx" data-x="${x}">${breakable(libs[x].n)}</a>` +
          libraryFold(`users ${x}`, `used by ${users} ${plural(users, 'result')}`, '<div class="links"></div>') +
          '</li>';
      }).join('');
      for (const name of $$('a.lx', holder)) linkToDocs(name);
    } else {
      holder.innerHTML = [...usersOf[a]].sort(byRank).map(chipWithKind).join('');
    }
    fillWhenOpened(holder);
  }

  let grouped = null;         // what libraryGroups() made, and for which project

  /**
   * The library names of the open project, sorted for that list: { project, usersOf, libraries, groups, modules }.
   * project: the project they are of. usersOf: for each name in project.libs, the results whose code has it.
   * libraries: [library, how many names], the most first. groups: { title, library, count, modules: [[module, the
   * names' places in project.libs]] }, those of the library with the most names first, and in a library the
   * largest first. modules: how many in all.
   */
  function libraryGroups() {
    const { project } = state;
    if (grouped && grouped.project === project) return grouped;
    const { libs } = project, usersOf = libs.map(() => []);
    project.nodes.forEach((node, i) => {
      for (const { x } of [node, ...(node.parts || [])]) {
        for (let k = 2; k < x.length; k += 3) {
          const users = usersOf[x[k]];
          if (users[users.length - 1] !== i) users.push(i);
        }
      }
    });
    const counts = new Map(), byTitle = new Map();
    libs.forEach(({ m }, x) => {
      const library = libraryOf(m), area = m.split('.')[1];
      const title = library === 'Mathlib' && area ? 'Mathlib.' + area : library;
      if (!byTitle.has(title)) byTitle.set(title, { title, library, count: 0, modules: new Map() });
      const group = byTitle.get(title);
      group.count++;
      if (!group.modules.has(m)) group.modules.set(m, []);
      group.modules.get(m).push(x);
      counts.set(library, (counts.get(library) || 0) + 1);
    });
    const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const libraries = [...counts].sort((a, b) => b[1] - a[1] || compare(a[0], b[0]));
    const order = new Map(libraries.map(([library], k) => [library, k]));
    const groups = [...byTitle.values()].sort((a, b) =>
      order.get(a.library) - order.get(b.library) || b.count - a.count || compare(a.title, b.title));
    for (const group of groups) {
      group.modules = [...group.modules].sort((a, b) => compare(a[0], b[0]));
      for (const [, names] of group.modules) names.sort((a, b) => compare(libs[a].n, libs[b].n));
    }
    const modules = groups.reduce((sum, group) => sum + group.modules.length, 0);
    grouped = { project, usersOf, libraries, groups, modules };
    return grouped;
  }

  /** For a library declaration that the project tags: where it is declared, and how LeanBrowse knows. */
  function library({ external }) {
    if (!external) return '';
    const how = {
      build: 'The project’s Lean build recorded which declaration this is.',
      index: 'Matched by name in the online Mathlib docs, not checked against this project’s version.',
      name: 'Known by the name the tag gives; links to it are matched by name and marked likely.',
    }[external.how];
    return `<section><h3>In a library</h3><p>${libraryPlace(external)}</p><p class="none">${how}</p>` +
      (external.m ? '' : libraryNote()) + '</section>';
  }

  function libraryPlace(name) {
    if (!name.m) return 'Declared outside this project, in a library LeanBrowse could not identify.';
    const page = docsPage(name);
    return `Declared in <b>${esc(libraryOf(name.m))}</b> <span class="none">${esc(name.m)}</span>` +
      (page ? ` · <a href="${esc(page)}" target="_blank" rel="noopener">its documentation</a>` : '');
  }

  /* ---------- cards under the mouse ----------
   * #tip explains a word of Lean or a library name at once; #hover shows a result after a moment. */
  let hoverTimer = null;

  document.addEventListener('mouseover', event => {
    const name = event.target.closest('a.lx'), word = event.target.closest('.gl');
    if (name) return showCard($('#tip'), name, libraryTip(name));
    if (word) return showCard($('#tip'), word, glossaryTip(word.dataset.g));
    const result = event.target.closest('.nd[data-n], a.ref[data-n], a.lk[data-n], a.ld[data-n]');
    clearTimeout(hoverTimer);
    const isTouch = matchMedia('(hover: none)').matches;
    if (result && !result.classList.contains('demo') && !isTouch) {
      hoverTimer = setTimeout(() => showCard($('#hover'), result, resultCard(+result.dataset.n)), 320);
    }
  });

  document.addEventListener('mouseout', event => {
    if (event.target.closest('.gl, a.lx')) $('#tip').hidden = true;
    if (event.target.closest('[data-n]')) hideResultCard();
  });
  document.addEventListener('pointerdown', hideResultCard, true);

  function hideResultCard() {
    clearTimeout(hoverTimer);
    $('#hover').hidden = true;
  }

  /** Show a card under an element, or above it when there is no room below. */
  function showCard(card, element, html) {
    card.innerHTML = html;
    card.hidden = false;
    const around = element.getBoundingClientRect(), width = card.offsetWidth, height = card.offsetHeight;
    const left = around.left + around.width / 2 - width / 2, below = around.bottom + 8;
    const fits = below + height <= innerHeight - 8;
    card.style.left = Math.min(Math.max(8, left), innerWidth - width - 8) + 'px';
    card.style.top = (fits ? below : Math.max(8, around.top - height - 8)) + 'px';
  }

  function resultCard(i) {
    const node = state.graph.nodes[i], group = state.graph.groups.get(node.group);
    return kindLine(i, `<span class="where">${groupTitle(group)}</span>`) +
      `<b>${node.title ? typeset(node.title) : esc(node.name)}</b>` +
      `<div class="math">${node.statement ? typeset(node.statement) : esc(node.doc)}</div>` +
      `<footer>needs ${state.graph.out[i].size} · used by ${state.graph.in[i].size}</footer>`;
  }

  const glossaryTip = word => `<code>${esc(word)}</code> ${esc(glossary[word])}`;

  function libraryTip(element) {
    const name = state.project.libs[+element.dataset.x], { lib } = state.project, shown = element.textContent;
    const remark = text => `<div class="dim">${text}</div>`;
    let html = `<code>${esc(name.n)}</code>${name.k ? ` <span class="dim">${esc(name.k)}</span>` : ''}` +
      `<div>from <b>${esc(libraryOf(name.m))}</b> <span class="dim">${esc(name.m)}</span></div>`;
    if (name.n !== shown && !name.n.endsWith('.' + shown)) {          // notation, such as ∑
      const meaning = glossary[element.dataset.g];
      html += `<div>“${esc(shown)}” here stands for this name.${meaning ? ' ' + esc(meaning) : ''}</div>`;
    }
    html += remark(lib.source === 'build' ? 'Recorded by this project’s Lean build.'
      : `Matched by name against the Mathlib docs of ${esc(lib.indexDate)}; ` +
        'not checked against this project’s version.');
    if (docsPage(name)) html += remark(`Click the name to open its page in the online docs. ${docsCaveat()}`);
    return html;
  }

  Object.assign(app, { renderDetails, showSource, pills, place, docsPage });
})();
