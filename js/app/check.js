/* The view To check: what Lean cannot check for a reader, such as definitions, axioms and what is unfinished (not isProved
 * in js/parser.js): results, then declarations without a tag; and the libraries that the project imports. It does not
 * depend on how much detail is shown. The heading is in index.html.
 *
 * Needs: shared.js, settings.js (colours), views.js (the box of a result), details.js (pills, place, docsPage), js/text.js;
 * the last two only once the page runs.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const { state, $, $$, plural, nameHtml, kindName, groupTitle } = app;
  const { esc, unchecked } = window.LBText;

  const pill = (text, tip, cls = '') => `<span class="pill ${cls}" title="${esc(tip)}">${text}</span>`;

  /** Draw the view, unless it is drawn already: showProject() in open.js empties it. */
  function renderCheck() {
    const body = $('#check-body');
    if (!body.innerHTML) body.innerHTML = resultsToCheck() + untaggedDeclarations() + importedLibraries();
    markChecked();
  }

  /** Mark the chosen result, if it is in the list. `reveal`: bring it into view. */
  function markChecked(reveal) {
    for (const box of $$('#check-body .nd')) {
      const isChosen = +box.dataset.n === state.selected;
      box.classList.toggle('sel', isChosen);
      box.setAttribute('aria-current', isChosen);
      if (isChosen && reveal) box.scrollIntoView({ block: 'center' });
    }
  }

  /** The results, in reading order under their chapters. */
  function resultsToCheck() {
    const { groups, groupPath, nodes, rank } = state.graph, chapters = new Map();
    const listed = [...nodes.keys()].filter(i => !nodes[i].isProved).sort((a, b) => rank[a] - rank[b]);
    for (const i of listed) {
      const [root, first] = groupPath(nodes[i].group);
      const chapter = first && groups.get(first).kind !== 'cluster' ? first : root;
      if (!chapters.has(chapter)) chapters.set(chapter, []);
      chapters.get(chapter).push(i);
    }
    const drawn = [...chapters].map(([id, inChapter]) => {
      const group = groups.get(id), title = group.kind === 'root' ? 'Outside any chapter' : groupTitle(group);
      return `<h3>${title} <small>${inChapter.length}</small></h3>` +
        `<div class="card-grid">${inChapter.map(resultCard).join('')}</div>`;
    });
    return `<section><h2>Results <small>${listed.length}</small></h2>${drawn.join('') || '<p>None to check.</p>'}</section>`;
  }

  function resultCard(i) {
    const node = state.graph.nodes[i];
    const marks = (state.graph.tier[i] === 2 ? '<span class="pill">supporting</span>' : '') + app.pills(i, true) +
      (node.usesUntagged ? pill(`uses ${node.usesUntagged} untagged`, 'How many declarations without a @[blueprint] tag ' +
        'its Lean code names. They are not results, and may use others') : '');
    const box = app.resultBox(i, `<small>${node.title ? `<code>${esc(node.name)}</code>` : ''}` +
      `<span>${esc(kindName(node))}</span>${inLean(node)}${marks}</small>`);
    $('span', box).innerHTML = nameHtml(node);   // whole: there is room, and a box on the map cuts it
    box.classList.add('wide');
    box.style.setProperty('--c', app.colourOfResult(i));
    return box.outerHTML;
  }

  const isTheorem = kind => /^(theorem|lemma)$/.test(kind);

  /** What Lean calls it, where its kind in the blueprint says something else: an instance can stand there as a lemma.
   *  Then the other declarations with its label; theorems only if the result is unfinished, as any of them can be why. */
  function inLean({ kind, leanKind, external, hasSorry, parts = [] }) {
    const own = external ? external.k : leanKind;
    const isOther = own && (isTheorem(own) ? kind === 'definition' : !kind.startsWith(own));
    const others = parts.filter(part => hasSorry || !isTheorem(part.leanKind))
      .map(part => `<code>${esc(part.name)}</code>${part.leanKind ? ` (${esc(part.leanKind)})` : ''}`);
    return (isOther ? `<span class="in-lean">${esc(own)} in Lean</span>` : '') +
      (others.length ? `<span class="in-lean">with ${others.join(', ')}</span>` : '');
  }

  const FEW = 12;                                // so many untagged declarations show at once; more are folded by file

  function untaggedDeclarations() {
    const all = state.project.untagged, files = new Map();
    all.forEach((declaration, k) => {
      const { file } = declaration;
      if (!files.has(file)) files.set(file, []);
      files.get(file).push([declaration, k]);
    });
    const what = all.length ? 'The same for declarations without a <code>@[blueprint]</code> tag that results use, directly ' +
      'or through others. They are not results. They are read from the text, even where the arrows are Lean’s own: some ' +
      'can be missing or wrong.' : 'None to check.';
    return '<section><h2 id="untagged" tabindex="-1">Untagged declarations ' +
      `<small>${all.length}</small></h2><p>${what}</p><div class="card-grid">` +
      [...files].map(([file, inFile]) => {
        const axioms = inFile.filter(([declaration]) => isAxiom(declaration)).length;
        const gaps = inFile.filter(([{ hasSorry }]) => hasSorry).length;
        return `<details class="by-file" data-file="${esc(file)}"${all.length > FEW ? '' : ' open'}><summary>` +
          `<code>${esc(file)}</code> <small>${inFile.length}</small>` +
          (axioms ? ` <span class="pill risk">${axioms} ${plural(axioms, 'axiom')}</span>` : '') +
          (gaps ? ` <span class="pill risk">${gaps} with sorry</span>` : '') +
          `</summary><div class="card-grid">${inFile.map(untaggedCard).join('')}</div></details>`;
      }).join('') + '</div></section>';
  }

  const isAxiom = ({ leanKind }) => leanKind === 'axiom';

  /** `k`: its place in project.untagged, for showSource() in details.js. */
  function untaggedCard([declaration, k]) {
    const { name, leanKind, file, isPrivate, hasSorry } = declaration;
    return `<div class="untagged" data-untagged="${esc(JSON.stringify([file, name]))}">` +
      `<button data-untagged-source="${k}" title="Show its Lean source"><code>${esc(name)}</code></button>` +
      `<div><span class="what">${esc(leanKind)} · ${app.place(declaration)}</span>` +
      (isAxiom(declaration) ? pill('assumed, not proved', 'An axiom: what uses it rests on it', 'risk') : '') +
      (isPrivate ? pill('private', 'Its code says “private”: it is for use inside its own file') : '') +
      (declaration.unchecked ? pill(declaration.unchecked, unchecked[declaration.unchecked], 'risk') : '') +
      (hasSorry ? pill('has sorry', 'Its code has sorry, admit or sorry_using: it is not finished', 'risk') : '') + '</div></div>';
  }

  function importedLibraries() {
    const { libraries } = state.project, count = libraries.reduce((sum, { modules }) => sum + modules.length, 0);
    return `<section><h2 id="libraries" tabindex="-1">Imported libraries <small>${count} ${plural(count, 'item')}</small></h2>` +
      '<p>What the Lean files with results import, directly or through other files of the project. Lean’s own ' +
      '<code>Init</code> is not listed.</p>' +
      libraries.map(libraryHtml).join('') + '</section>';
  }

  function libraryHtml({ name, isUnsure, modules }) {
    const isWhole = !isUnsure && modules[0].name === name;
    const what = isWhole ? 'the whole library' : `${modules.length} ${plural(modules.length, 'module')}`;
    const warning = '<p class="note warn">The project uses this name for modules or a folder of its own. These may be ' +
      'files of the project that LeanBrowse did not find or does not read.</p>';
    return `<h3>${esc(name)} <small>${what}</small></h3>${isUnsure ? warning : ''}` +
      `<div class="card-grid">${modules.map(module => moduleCard(module, isWhole)).join('')}</div>`;
  }

  const FILES = 3;                               // importing files that a card names; more are folded

  /** `isWhole`: some of the files may import only modules of the library. */
  function moduleCard({ name, files }, isWhole) {
    const page = app.docsPage({ n: '', m: name }), code = `<code>${esc(name)}</code>`;
    const by = isWhole ? 'Imported, in whole or in part, by' : 'Imported by';
    const list = files.map(file => `<li>${esc(file)}</li>`).join('');
    return `<div class="module" data-module="${esc(name)}">` +
      (page ? `<a href="${esc(page)}" target="_blank" rel="noopener" title="Its documentation">${code}</a>` : code) +
      (files.length > FILES ? `<details><summary>${by} ${files.length} files</summary><ul>${list}</ul></details>`
        : `<div>${by}</div><ul>${list}</ul>`) + '</div>';
  }

  Object.assign(app, { renderCheck, markChecked });
})();
